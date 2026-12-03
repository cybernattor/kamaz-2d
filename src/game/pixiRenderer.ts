import {
  Application,
  Container,
  Graphics,
  RenderTexture,
  Sprite,
  Texture,
} from 'pixi.js';
import {
  DestructibleObject,
  Particle,
  Pedestrian,
  PlayerCharacter,
  PointOfInterest,
  RemotePlayer,
  SkidMark,
  TrafficLight,
  VehicleInstance,
} from '../types';
import { StaticSceneBaker } from './staticScene';
import {
  TILE_PAD, TILE_SIZE, chooseTileScale, tileBudget, tileKey, tilesToEvict, visibleTiles,
} from './staticTiles';
import type { WorldRect } from './staticTiles';
import {
  atBridgeRampFoot, coveringStructure, GradeEntity, GradeStructure, isAboveCovering, locateOnGradeStructure, updateGradeLevel,
} from './gradeSeparation';

/** Opacity of a bridge deck / tunnel roof while the local player is under it. */
const GRADE_OVERLAY_SEE_THROUGH_ALPHA = 0.35;
import { CityMap, WORLD_SIZE } from './cityMap';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import type { Building } from './cityMap';
import {
  BAR_TEXTURE_HEIGHT,
  BAR_TEXTURE_WIDTH,
  BEAM_TEXTURE_SIZE,
  HIGH_BEAM_LENGTH,
  LOW_BEAM_LENGTH,
  LightShape,
  RADIAL_TEXTURE_SIZE,
  SIGNAL_AMBER,
  SODIUM,
  TAIL_RED,
  ambientColor,
  colorFromCss,
  createLightCanvas,
  headlampColor,
  lightStrength,
  signalColor,
} from './nightLighting';
import { LabelOverlay } from './pixiLabels';
import { Bounds, colorNumber, isVisible, lineVisible } from './pixiUtils';
import {
  WHEEL_LENGTH, WHEEL_WIDTH, drawProp, drawTrafficLight, drawVehicle, drawVehicleIndicators, frontWheelPoses,
} from './pixiShapes';

type EntityView = {
  container: Container;
  sprite?: Sprite;
  steeringWheels?: Container;
  indicator?: Sprite;
  indicatorKey?: string;
};

export type PerformanceTier = 'high' | 'balanced' | 'low';

export type RendererPerformanceStats = {
  tier: PerformanceTier;
  renderScale: number;
  p50RenderMs: number;
  p95RenderMs: number;
  activeParticles: number;
  activeSkids: number;
};

const createEntityView = (layer: Container, texture?: Texture): EntityView => {
  const container = new Container();
  const sprite = texture ? new Sprite(texture) : undefined;
  sprite?.anchor.set(0.5);
  if (sprite) container.addChild(sprite);
  layer.addChild(container);
  return { container, sprite };
};

const createSteeringWheelLayer = (layer: Container) => {
  const steeringWheels = new Container();
  steeringWheels.addChild(new Graphics(), new Graphics());
  // Under the body sprite, so the wheels never lie on top of the car.
  layer.addChildAt(steeringWheels, 0);
  return steeringWheels;
};

/**
 * GPU renderer for the moving part of the city.
 *
 * The existing Canvas renderer is deliberately used once to produce the
 * static city snapshot. Pixi then uploads that snapshot as a GPU texture and
 * keeps all moving objects in pooled display objects. This gives us a safe,
 * incremental migration without touching the simulation or map model.
 */
export class PixiGameRenderer {
  public cameraX = 1200;
  public cameraY = 1200;
  private lookAheadX = 0;
  private lookAheadY = 0;
  public zoom = 1;
  public frameDelta = 1 / 60;
  public isNightMode = false;

  public readonly ready: Promise<void>;

  private readonly app = new Application();
  private readonly world = new Container();
  private readonly labels = new LabelOverlay();
  private readonly staticLayer = new Container();
  private readonly staticBackground = new Graphics();
  private readonly skidLayer = new Container();
  private readonly propLayer = new Container();
  private readonly vehicleLayer = new Container();
  private readonly pedestrianLayer = new Container();
  private readonly particleLayer = new Container();
  // Grade separation, bottom to top: cars in a tunnel, the tunnel roof (the
  // road above it), ground traffic, the bridge deck, cars on the bridge.
  private readonly tunnelVehicleLayer = new Container();
  private readonly tunnelRoofLayer = new Container();
  private readonly bridgeDeckLayer = new Container();
  private readonly bridgeVehicleLayer = new Container();
  private readonly bridgeWalkerLayer = new Container();
  private gradeOverlayTextures: Texture[] = [];
  /** Deck / roof sprites with the structure each one covers, for see-through fading. */
  private gradeOverlaySprites: { sprite: Sprite; structure: GradeStructure }[] = [];
  /** Remote players carry no level over the wire; track it from their path. */
  private readonly remoteGrade = new Map<string, GradeEntity>();
  private readonly beaconLayer = new Container();
  /** Same camera transform as `world`, drawn above the light map. */
  private readonly overlayWorld = new Container();
  /** Additive glow on light sources themselves (lenses, lamp heads, neon). */
  private readonly glowLayer = new Container();
  /** Off-stage container rendered into the light map texture each frame. */
  private readonly lightRoot = new Container();

  private readonly vehicleViews = new Map<string, EntityView>();
  private readonly pedestrianViews = new Map<string, EntityView>();
  private readonly remoteCharacterViews = new Map<string, EntityView>();
  private readonly propViews = new Map<string, EntityView>();
  private readonly trafficLightViews = new Map<string, EntityView>();
  private readonly vehicleTextures = new Map<string, Texture>();
  private readonly pedestrianTextures = new Map<string, Texture>();
  private readonly propTextures = new Map<string, Texture>();
  private readonly trafficLightTextures = new Map<string, Texture>();
  private readonly indicatorTextures = new Map<string, Texture>();
  private readonly effectTextures = new Map<string, Texture>();
  private readonly skidSprites = new Map<string, Sprite>();
  private readonly particleSprites = new Map<string, Sprite>();
  private readonly lightShapeTextures = new Map<LightShape, Texture>();
  private readonly lightPool: Sprite[] = [];
  private readonly glowPool: Sprite[] = [];
  private lightCursor = 0;
  private glowCursor = 0;
  private lightMap: RenderTexture | null = null;
  private lightMapSprite: Sprite | null = null;
  /** The light map is soft by nature, so it renders below screen resolution. */
  private readonly lightMapScale = 0.5;
  /** 0 = day, 1 = full night; eases toward `isNightMode` for a dusk fade. */
  private nightAmount = -1;
  private readonly effectPool: Sprite[] = [];
  private beaconRing: Sprite | null = null;
  private beaconDot: Sprite | null = null;
  private playerCharacterTexture: Texture | null = null;
  private playerCharacterView: EntityView | null = null;
  private static readonly SURFACE_BOOST = 0.2;

  private staticBaker: StaticSceneBaker | null = null;
  private staticTexture: Texture | null = null;
  private staticSprite: Sprite | null = null;
  /** Sharp tiles over the base snapshot (see staticTiles.ts). */
  private readonly tileLayer = new Container();
  private readonly tiles = new Map<string, { sprite: Sprite; texture: Texture; scale: number }>();
  private tileScale: number | null = null;
  private tileJob: { key: string; tx: number; ty: number; scale: number; steps: ReturnType<StaticSceneBaker['bakeTile']> } | null = null;
  private currentMap: CityMap | null = null;
  private initialized = false;
  private destroyed = false;
  private appDestroyed = false;
  private viewportWidth = 1;
  private viewportHeight = 1;
  private pixelRatio = 1;
  private spriteResolution = 2;
  private visibleFrameProbe: boolean | null = null;
  private renderScale = 1;
  private slowFrameStreak = 0;
  private goodFrameStreak = 0;
  private performanceTier: PerformanceTier = 'high';
  private readonly renderSamples: number[] = [];

  public constructor(private readonly canvas: HTMLCanvasElement) {
    this.canvas.dataset.pixiStatus = 'initializing';
    this.ready = this.initialize();
  }

  private async initialize() {
    this.pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      window.innerWidth < 768 ? 1.5 : 2
    );
    // Sprite templates are rasterised above screen density so they stay sharp
    // when the camera zooms in; they are small, so the memory cost is tiny.
    this.spriteResolution = Math.min(3, Math.max(2, this.pixelRatio * 2));
    this.labels.spriteResolution = this.spriteResolution;
    this.viewportWidth = canvasWidth(this.canvas);
    this.viewportHeight = canvasHeight(this.canvas);

    await this.app.init({
      canvas: this.canvas,
      width: this.viewportWidth,
      height: this.viewportHeight,
      resolution: this.pixelRatio,
      autoDensity: true,
      autoStart: false,
      antialias: false,
      // Keep the clear color distinct from the static-world green so the
      // one-time framebuffer health probe can detect a blank WebGL surface.
      backgroundColor: 0x000000,
      preference: 'webgl',
      webgl: {
        preferWebGLVersion: 2,
        // The scene uses no advanced blend modes, so the back buffer would only
        // add a full-screen copy of every frame.
        useBackBuffer: false,
        powerPreference: 'high-performance',
      },
    });

    if (this.destroyed) {
      this.disposeApplication();
      return;
    }

    // Everything that should be lit sits in `world`. At night a light map
    // (ambient sky colour + additive lights) is multiplied over it, then the
    // overlay draws source glows and labels that must stay readable.
    this.world.addChild(
      this.staticLayer,
      this.skidLayer,
      this.propLayer,
      this.tunnelVehicleLayer,
      this.tunnelRoofLayer,
      this.vehicleLayer,
      this.pedestrianLayer,
      this.particleLayer,
      this.bridgeDeckLayer,
      this.bridgeVehicleLayer,
      this.bridgeWalkerLayer
    );
    this.overlayWorld.addChild(
      this.glowLayer,
      this.labels.nameLabelLayer,
      this.labels.speechLayer,
      this.beaconLayer
    );
    this.staticBackground.rect(0, 0, WORLD_SIZE, WORLD_SIZE).fill(0x0f3822);
    this.staticLayer.addChildAt(this.staticBackground, 0);
    this.lightMap = RenderTexture.create({
      width: Math.max(1, Math.round(this.viewportWidth * this.lightMapScale)),
      height: Math.max(1, Math.round(this.viewportHeight * this.lightMapScale)),
      resolution: 1,
      dynamic: true,
    });
    this.lightMapSprite = new Sprite(this.lightMap);
    this.lightMapSprite.blendMode = 'multiply';
    this.lightMapSprite.visible = false;
    this.app.stage.addChild(this.world, this.lightMapSprite, this.overlayWorld);
    this.initialized = true;
    this.canvas.dataset.pixiStatus = 'ready';
    this.resize(this.viewportWidth, this.viewportHeight);
  }

  public resize(width: number, height: number) {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    if (this.initialized && !this.destroyed) {
      this.app.renderer.resize(
        this.viewportWidth,
        this.viewportHeight,
        this.pixelRatio * this.renderScale
      );
      this.resizeLightMap();
    }
  }

  private resizeLightMap() {
    if (!this.lightMap || !this.lightMapSprite) return;
    const width = Math.max(1, Math.round(this.viewportWidth * this.lightMapScale));
    const height = Math.max(1, Math.round(this.viewportHeight * this.lightMapScale));
    if (this.lightMap.width !== width || this.lightMap.height !== height) {
      this.lightMap.resize(width, height);
    }
    this.lightMapSprite.texture = this.lightMap;
    this.lightMapSprite.width = this.viewportWidth;
    this.lightMapSprite.height = this.viewportHeight;
  }

  public setZoom(value: number) {
    this.zoom = value;
  }

  public setNightMode(value: boolean) {
    this.isNightMode = value;
  }

  /**
   * A renderer can initialize successfully while the browser's WebGL
   * surface still produces an empty framebuffer. The app uses this one-time
   * probe to switch to the preserved Canvas surface in that case.
   */
  public hasVisibleFrame() {
    if (this.destroyed || !this.initialized) return false;
    // Only report a blank surface once the probe below has actually run
    // immediately after a draw call; a readPixels outside that window reads an
    // undefined drawing buffer and would drop a healthy GPU to Canvas.
    return this.visibleFrameProbe !== false;
  }

  private probeVisibleFrame() {
    if (this.visibleFrameProbe !== null) return;
    const gl = this.canvas.getContext('webgl2') || this.canvas.getContext('webgl');
    if (!gl) return;
    const pixel = new Uint8Array(4);
    gl.readPixels(
      Math.floor(this.canvas.width / 2),
      Math.floor(this.canvas.height / 2),
      1,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixel
    );
    this.visibleFrameProbe = pixel[0] + pixel[1] + pixel[2] > 0;
  }

  public render(
    canvasWidth: number,
    canvasHeight: number,
    cityMap: CityMap,
    playerVehicle: VehicleInstance | null,
    playerChar: PlayerCharacter,
    inVehicle: boolean,
    trafficCars: VehicleInstance[],
    remotePlayers: RemotePlayer[],
    pedestrians: Pedestrian[],
    destructibles: DestructibleObject[],
    particles: Particle[],
    skidMarks: SkidMark[],
    targetPoi: PointOfInterest | null
  ) {
    if (!this.initialized || this.destroyed) return;

    const renderStarted = performance.now();

    const frameDelta = Math.min(Math.max(this.frameDelta, 1 / 120), 0.05);
    // Look ahead along the direction of travel. A trailing camera showed more
    // road behind a fast car than in front of it, so corners and traffic
    // appeared too late to react to. The offset grows with speed, is capped
    // to a fraction of the screen and eases in so it never jerks.
    let targetLookX = 0;
    let targetLookY = 0;
    if (inVehicle && playerVehicle) {
      const viewSpan = Math.min(canvasWidth || this.viewportWidth, canvasHeight || this.viewportHeight) / this.zoom;
      const lead = Math.max(-0.12, Math.min(0.28, playerVehicle.speed * 60 * 0.00022)) * viewSpan;
      targetLookX = Math.cos(playerVehicle.angle) * lead;
      targetLookY = Math.sin(playerVehicle.angle) * lead;
    }
    const lookEase = 1 - Math.exp(-2.5 * frameDelta);
    this.lookAheadX += (targetLookX - this.lookAheadX) * lookEase;
    this.lookAheadY += (targetLookY - this.lookAheadY) * lookEase;
    const focusX = (inVehicle && playerVehicle ? playerVehicle.x : playerChar.x) + this.lookAheadX;
    const focusY = (inVehicle && playerVehicle ? playerVehicle.y : playerChar.y) + this.lookAheadY;
    const follow = 1 - Math.exp(-9 * frameDelta);
    this.cameraX += (focusX - this.cameraX) * follow;
    this.cameraY += (focusY - this.cameraY) * follow;

    if (this.currentMap !== cityMap) this.rebuildStaticScene(cityMap);

    const width = canvasWidth || this.viewportWidth;
    const height = canvasHeight || this.viewportHeight;
    // Keep the view inside the world: the northern ring road runs close to
    // the top edge, and following a car up there showed a band of empty
    // canvas past it. A view larger than the world stays centred on it.
    const keepInside = (center: number, half: number) =>
      half * 2 >= WORLD_SIZE ? WORLD_SIZE / 2 : Math.max(half, Math.min(WORLD_SIZE - half, center));
    const viewX = keepInside(this.cameraX, width / (2 * this.zoom));
    const viewY = keepInside(this.cameraY, height / (2 * this.zoom));
    this.world.scale.set(this.zoom);
    this.world.position.set(
      width / 2 - viewX * this.zoom,
      height / 2 - viewY * this.zoom
    );
    this.overlayWorld.scale.copyFrom(this.world.scale);
    this.overlayWorld.position.copyFrom(this.world.position);

    const bounds = {
      left: viewX - width / (2 * this.zoom) - 160,
      top: viewY - height / (2 * this.zoom) - 160,
      right: viewX + width / (2 * this.zoom) + 160,
      bottom: viewY + height / (2 * this.zoom) + 160,
    };

    this.updateTiles({
      left: viewX - width / (2 * this.zoom),
      top: viewY - height / (2 * this.zoom),
      right: viewX + width / (2 * this.zoom),
      bottom: viewY + height / (2 * this.zoom),
    });

    this.renderSkidMarks(skidMarks, bounds);
    this.renderProps(destructibles, bounds);
    this.renderTrafficLights(cityMap.trafficLights, bounds);
    // The player's own vehicle keeps existing in the world after they step
    // out of it — it stays parked where they left it, not vanish — so it
    // renders regardless of inVehicle, same as any other vehicle.
    const ownVehicle = playerVehicle ? [playerVehicle] : [];
    const covering = coveringStructure(cityMap.gradeStructures, inVehicle && playerVehicle ? playerVehicle : playerChar);
    this.renderVehicles(trafficCars, ownVehicle, remotePlayers, bounds, covering, frameDelta);
    this.renderPedestrians(pedestrians, bounds);
    if (!inVehicle) {
      this.renderPlayerCharacter(playerChar, bounds);
    } else {
      this.hidePlayerCharacter();
    }
    this.labels.renderChatBubbles(playerVehicle, playerChar, inVehicle, remotePlayers, bounds);
    this.fadeGradeOverlays(covering, frameDelta);
    this.renderParticles(particles, bounds);
    this.renderBeacon(targetPoi, bounds);
    this.renderLighting(
      cityMap,
      trafficCars,
      ownVehicle,
      remotePlayers,
      destructibles,
      targetPoi,
      bounds,
      frameDelta
    );
    // Drive Pixi directly from the existing game loop. This avoids relying on
    // the TickerPlugin and is the documented manual-render path for v8.
    this.app.renderer.render(this.app.stage);
    this.probeVisibleFrame();
    this.canvas.dataset.pixiStatus = 'rendered';
    const renderMs = performance.now() - renderStarted;
    this.recordRenderSample(renderMs);
    this.adjustResolution(renderMs);
  }

  private adjustResolution(frameTimeMs: number) {
    if (frameTimeMs > 20) {
      this.slowFrameStreak += 1;
      this.goodFrameStreak = 0;
    } else if (frameTimeMs < 12) {
      this.goodFrameStreak += 1;
      this.slowFrameStreak = 0;
    } else {
      this.slowFrameStreak = 0;
      this.goodFrameStreak = 0;
    }

    if (this.slowFrameStreak >= 8 && this.renderScale > 0.8) {
      this.renderScale = Math.max(0.8, this.renderScale - 0.1);
      this.slowFrameStreak = 0;
      this.resize(this.viewportWidth, this.viewportHeight);
    } else if (this.goodFrameStreak >= 120 && this.renderScale < 1) {
      this.renderScale = Math.min(1, this.renderScale + 0.1);
      this.goodFrameStreak = 0;
      this.resize(this.viewportWidth, this.viewportHeight);
    }
    this.performanceTier = this.renderScale <= 0.8 ? 'low' : this.renderScale < 1 ? 'balanced' : 'high';
  }

  private recordRenderSample(renderMs: number) {
    this.renderSamples.push(renderMs);
    if (this.renderSamples.length > 120) this.renderSamples.shift();
  }

  public getPerformanceStats(): RendererPerformanceStats {
    const sorted = [...this.renderSamples].sort((a, b) => a - b);
    const at = (percentile: number) => sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * percentile))];
    return {
      tier: this.performanceTier,
      renderScale: this.renderScale,
      p50RenderMs: at(0.5),
      p95RenderMs: at(0.95),
      activeParticles: this.particleSprites.size,
      activeSkids: this.skidSprites.size,
    };
  }

  private effectLimit(kind: 'particles' | 'skids') {
    if (this.performanceTier === 'low') return kind === 'particles' ? 120 : 160;
    if (this.performanceTier === 'balanced') return kind === 'particles' ? 260 : 320;
    return kind === 'particles' ? 500 : 500;
  }

  private maxTextureSize() {
    const gl = (this.app.renderer as unknown as { gl?: WebGLRenderingContext }).gl;
    const reported = gl?.getParameter(gl.MAX_TEXTURE_SIZE);
    return typeof reported === 'number' && reported > 0 ? reported : 2048;
  }

  private rebuildStaticScene(cityMap: CityMap) {
    this.currentMap = cityMap;
    this.clearTiles();
    if (!this.staticBaker) {
      this.staticBaker = new StaticSceneBaker();
      this.staticBaker.bakeBridges = false;
    }

    // Render the city snapshot at screen density instead of one texel per world
    // unit. Anything less is upscaled by the camera and reads as a blurred map.
    // The budget caps VRAM: 4096px is ~67MB, still 2x the old 2048px snapshot.
    const budget = window.innerWidth < 768 ? 2560 : 4096;
    const maxScale = Math.min(this.maxTextureSize(), budget) / WORLD_SIZE;
    const scale = Math.max(0.5, Math.min(this.pixelRatio, maxScale));
    this.staticBaker.setScale(scale);

    const snapshot = this.staticBaker.getStaticScene(cityMap);
    if (!snapshot) return;

    try {
      if (this.staticSprite) {
        this.staticLayer.removeChild(this.staticSprite);
        this.staticSprite.destroy();
      }
      this.staticTexture?.destroy(true);
      this.staticTexture = Texture.from(snapshot);
      this.staticSprite = new Sprite(this.staticTexture);
      this.staticSprite.position.set(0, 0);
      // The snapshot is in scaled pixels; map it back onto world coordinates.
      this.staticSprite.scale.set(WORLD_SIZE / snapshot.width, WORLD_SIZE / snapshot.height);
      this.staticLayer.addChild(this.staticSprite);
      this.staticLayer.addChild(this.tileLayer);
      this.rebuildGradeOverlays(cityMap);
    } catch (error) {
      console.error('Pixi static scene upload failed; continuing with dynamic GPU layers.', error);
    }
  }

  private clearTiles() {
    for (const tile of this.tiles.values()) {
      this.tileLayer.removeChild(tile.sprite);
      tile.sprite.destroy();
      tile.texture.destroy(true);
    }
    this.tiles.clear();
    this.tileJob = null;
    this.tileScale = null;
  }

  /**
   * Keeps sharp tiles under the camera. One tile at a time is baked in slices,
   * a few milliseconds per frame, so the game never stalls; until a tile is
   * ready the base snapshot shows through.
   */
  private updateTiles(view: WorldRect) {
    const baker = this.staticBaker;
    const map = this.currentMap;
    if (!baker || !map || !this.staticSprite) return;

    const phone = window.innerWidth < 768;
    // Tile memory: phones are tighter, and their base snapshot is smaller already.
    const budget = (phone ? 56 : 96) * 1024 * 1024;
    const scale = chooseTileScale(this.pixelRatio, this.zoom, baker.getScale(), phone ? 2.5 : 3);
    if (scale === null) {
      if (this.tiles.size) this.clearTiles();
      return;
    }
    this.tileScale = scale;
    this.canvas.dataset.tiles = `${this.tiles.size}@${scale}`;

    const wanted = visibleTiles(view, 200, WORLD_SIZE);
    const keep = new Set(wanted.map((tile) => tileKey(tile.tx, tile.ty)));
    if (this.tileJob && (!keep.has(this.tileJob.key) || this.tileJob.scale !== scale)) this.tileJob = null;

    // Memory: drop the oldest tiles that are not on screen.
    const limit = Math.max(wanted.length, tileBudget(budget, scale));
    for (const key of tilesToEvict([...this.tiles.keys()], keep, limit)) {
      const tile = this.tiles.get(key);
      if (!tile) continue;
      this.tileLayer.removeChild(tile.sprite);
      tile.sprite.destroy();
      tile.texture.destroy(true);
      this.tiles.delete(key);
    }

    const deadline = performance.now() + 5;
    while (performance.now() < deadline) {
      if (!this.tileJob) {
        const next = wanted.find((tile) => this.tiles.get(tileKey(tile.tx, tile.ty))?.scale !== scale);
        if (!next) return;
        this.tileJob = {
          key: tileKey(next.tx, next.ty), tx: next.tx, ty: next.ty, scale,
          steps: baker.bakeTile(map, next.tx, next.ty, scale, TILE_SIZE, TILE_PAD),
        };
      }
      const step = this.tileJob.steps.next();
      if (!step.done) continue;
      const job = this.tileJob;
      this.tileJob = null;
      const baked = step.value;
      if (!baked) return;
      const old = this.tiles.get(job.key);
      if (old) {
        this.tileLayer.removeChild(old.sprite);
        old.sprite.destroy();
        old.texture.destroy(true);
        this.tiles.delete(job.key);
      }
      const texture = Texture.from(baked.canvas);
      const sprite = new Sprite(texture);
      sprite.position.set(baked.originX, baked.originY);
      sprite.scale.set(1 / job.scale);
      this.tileLayer.addChild(sprite);
      // Re-inserted last: Map order doubles as "oldest first" for eviction.
      this.tiles.set(job.key, { sprite, texture, scale: job.scale });
      return; // one upload per frame
    }
  }

  /** Bridge decks and tunnel roofs, cut from the snapshot, drawn over lower-level traffic. */
  private rebuildGradeOverlays(cityMap: CityMap) {
    this.bridgeDeckLayer.removeChildren().forEach((child) => child.destroy());
    this.tunnelRoofLayer.removeChildren().forEach((child) => child.destroy());
    this.gradeOverlayTextures.forEach((texture) => texture.destroy(true));
    this.gradeOverlayTextures = [];
    this.gradeOverlaySprites = [];
    if (!this.staticBaker) return;
    for (const overlay of this.staticBaker.getGradeOverlays(cityMap)) {
      const texture = Texture.from(overlay.canvas);
      const sprite = new Sprite(texture);
      sprite.position.set(overlay.x, overlay.y);
      sprite.scale.set(overlay.width / overlay.canvas.width, overlay.height / overlay.canvas.height);
      (overlay.kind === 'bridge' ? this.bridgeDeckLayer : this.tunnelRoofLayer).addChild(sprite);
      this.gradeOverlayTextures.push(texture);
      this.gradeOverlaySprites.push({ sprite, structure: overlay.structure });
    }
  }

  /**
   * A deck or tunnel roof over the local player turns see-through, so they
   * do not vanish while driving or walking underneath it. Eases both ways.
   */
  private fadeGradeOverlays(covering: GradeStructure | null, frameDelta: number) {
    const ease = 1 - Math.exp(-8 * frameDelta);
    for (const { sprite, structure } of this.gradeOverlaySprites) {
      const target = structure === covering ? GRADE_OVERLAY_SEE_THROUGH_ALPHA : 1;
      sprite.alpha += (target - sprite.alpha) * ease;
      if (Math.abs(target - sprite.alpha) < 0.005) sprite.alpha = target;
    }
  }

  /**
   * Vehicles on top of the deck/roof the player is under fade with it, so
   * the player is not hidden by the traffic crossing over them.
   */
  private fadeWithCovering(view: EntityView, covering: GradeStructure | null, entity: GradeEntity, frameDelta: number) {
    const structures = this.currentMap?.gradeStructures ?? [];
    const target = isAboveCovering(structures, covering, entity) ? GRADE_OVERLAY_SEE_THROUGH_ALPHA : 1;
    const alpha = view.container.alpha + (target - view.container.alpha) * (1 - Math.exp(-8 * frameDelta));
    view.container.alpha = Math.abs(target - alpha) < 0.005 ? target : alpha;
  }

  /**
   * Covered by a deck or a tunnel roof, so its headlights must not light up
   * the road drawn on top of it.
   */
  private isUnderStructure(cityMap: CityMap, entity: GradeEntity) {
    if (entity.gradeZone !== 'covered') return false;
    if (entity.gradeLevel === 'tunnel') return true;
    if ((entity.gradeLevel ?? 'ground') !== 'ground') return false;
    return locateOnGradeStructure(cityMap.gradeStructures, entity.x, entity.y)?.structure.kind === 'bridge';
  }

  /**
   * Puts an entity's view on the layer for its bridge/tunnel level. On the
   * ground at the foot of a ramp it is drawn over the deck too: there it is
   * half on the ramp, and the deck would hide it while it goes up or down.
   */
  private placeOnGradeLayer(
    view: EntityView,
    level: VehicleInstance['gradeLevel'],
    ground: Container,
    onBridge: Container,
    at?: { x: number; y: number }
  ) {
    const atRampFoot = (level ?? 'ground') === 'ground' && at && this.currentMap
      && atBridgeRampFoot(this.currentMap.gradeStructures, at.x, at.y);
    const target = level === 'bridge' || atRampFoot ? onBridge : level === 'tunnel' ? this.tunnelVehicleLayer : ground;
    if (view.container.parent !== target) target.addChild(view.container);
  }

  private renderSkidMarks(skids: SkidMark[], bounds: Bounds) {
    const active = new Set<string>();
    let rendered = 0;
    for (let index = 0; index < skids.length; index += 1) {
      if (rendered >= this.effectLimit('skids')) break;
      const skid = skids[index];
      if (!lineVisible(skid.x1, skid.y1, skid.x2, skid.y2, bounds)) continue;
      const id = `${index}:${skid.x1}:${skid.y1}`;
      const sprite = this.acquireEffectSprite(this.skidSprites, id, this.skidLayer, this.getEffectTexture('skid'));
      active.add(id);
      const dx = skid.x2 - skid.x1;
      const dy = skid.y2 - skid.y1;
      sprite.visible = true;
      sprite.position.set((skid.x1 + skid.x2) * 0.5, (skid.y1 + skid.y2) * 0.5);
      sprite.rotation = Math.atan2(dy, dx);
      sprite.alpha = skid.alpha;
      sprite.scale.set(Math.max(0.01, Math.hypot(dx, dy) / 16), Math.max(0.01, skid.width / 2));
      rendered += 1;
    }
    this.releaseEffects(this.skidSprites, active);
  }

  private renderProps(props: DestructibleObject[], bounds: Bounds) {
    const active = new Set<string>();
    for (const prop of props) {
      const view = this.getView(this.propViews, prop.id, this.propLayer, this.getPropTexture(prop));
      view.container.visible = !prop.isDestroyed && isVisible(prop.x, prop.y, prop.width + 24, prop.height + 24, bounds);
      if (!view.container.visible) continue;
      active.add(prop.id);
      view.container.position.set(prop.x, prop.y);
      view.container.rotation = prop.angle;
      if (view.sprite) view.sprite.texture = this.getPropTexture(prop);
    }
    this.hideInactive(this.propViews, active);
  }

  private renderTrafficLights(lights: TrafficLight[], bounds: Bounds) {
    const active = new Set<string>();
    for (const light of lights) {
      const view = this.getView(this.trafficLightViews, light.id, this.propLayer, this.getTrafficLightTexture(light));
      view.container.visible = isVisible(light.x, light.y, 30, 30, bounds);
      if (!view.container.visible) continue;
      active.add(light.id);
      view.container.position.set(light.x, light.y);
      if (view.sprite) view.sprite.texture = this.getTrafficLightTexture(light);
    }
    this.hideInactive(this.trafficLightViews, active);
  }

  private renderVehicles(
    npcVehicles: VehicleInstance[],
    playerVehicles: VehicleInstance[],
    remotePlayers: RemotePlayer[],
    bounds: Bounds,
    covering: GradeStructure | null,
    frameDelta: number
  ) {
    const active = new Set<string>();
    const activeLabels = new Set<string>();
    const activeCharacters = new Set<string>();
    for (const vehicle of [...npcVehicles, ...playerVehicles]) {
      active.add(vehicle.id);
      const view = this.getView(this.vehicleViews, vehicle.id, this.vehicleLayer, this.getVehicleTexture(vehicle));
      this.placeOnGradeLayer(view, vehicle.gradeLevel, this.vehicleLayer, this.bridgeVehicleLayer, vehicle);
      this.fadeWithCovering(view, covering, vehicle, frameDelta);
      this.updateVehicleView(view, vehicle, bounds);
    }
    const remoteIds = new Set(remotePlayers.map((remote) => remote.id));
    for (const id of this.remoteGrade.keys()) if (!remoteIds.has(id)) this.remoteGrade.delete(id);
    for (const remote of remotePlayers) {
      activeLabels.add(remote.id);
      const grade = this.remoteGrade.get(remote.id) ?? { x: remote.x, y: remote.y };
      grade.x = remote.x;
      grade.y = remote.y;
      if (this.currentMap) updateGradeLevel(this.currentMap.gradeStructures, grade);
      this.remoteGrade.set(remote.id, grade);
      if (!remote.inVehicle) {
        activeCharacters.add(remote.id);
        const view = this.getView(
          this.remoteCharacterViews,
          remote.id,
          this.pedestrianLayer,
          this.getPlayerCharacterTexture()
        );
        this.placeOnGradeLayer(view, grade.gradeLevel, this.pedestrianLayer, this.bridgeWalkerLayer, grade);
        view.container.visible = isVisible(remote.x, remote.y, 40, 40, bounds);
        if (view.container.visible) {
          view.container.position.set(remote.x, remote.y);
          view.container.rotation = remote.angle;
        }
        this.labels.updateNameLabel(remote, bounds, 20);
        continue;
      }
      const dummy: VehicleInstance = {
        id: `remote_${remote.id}`,
        type: remote.vehicleType,
        x: remote.x,
        y: remote.y,
        angle: remote.angle,
        speed: remote.speed,
        steeringAngle: remote.steering,
        angularVelocity: 0,
        color: remote.vehicleColor,
        health: remote.condition,
        maxHealth: 100,
        headlights: remote.headlights,
        turnSignal: remote.turnSignal as VehicleInstance['turnSignal'],
        isBraking: false,
        isReversing: false,
        isHonking: remote.isHonking,
        isSiren: remote.isSiren,
        isPlayer: false,
        isRemotePlayer: true,
        playerName: remote.name,
        smokeTimer: 0,
      };
      active.add(dummy.id);
      const dummyView = this.getView(this.vehicleViews, dummy.id, this.vehicleLayer, this.getVehicleTexture(dummy));
      this.placeOnGradeLayer(dummyView, grade.gradeLevel, this.vehicleLayer, this.bridgeVehicleLayer, grade);
      this.fadeWithCovering(dummyView, covering, grade, frameDelta);
      this.updateVehicleView(dummyView, dummy, bounds);
      const vehicleConfig = VEHICLE_CONFIGS[remote.vehicleType] || VEHICLE_CONFIGS.sedan;
      this.labels.updateNameLabel(remote, bounds, vehicleConfig.width / 2 + 14);
    }
    this.hideInactive(this.vehicleViews, active);
    this.hideInactive(this.remoteCharacterViews, activeCharacters);
    this.labels.releaseNameLabels(activeLabels);
  }



  private updateVehicleView(view: EntityView, vehicle: VehicleInstance, bounds: Bounds) {
    view.container.visible = isVisible(vehicle.x, vehicle.y, 110, 110, bounds);
    if (!view.container.visible) return;
    view.container.position.set(vehicle.x, vehicle.y);
    view.container.rotation = vehicle.angle;
    if (view.sprite) view.sprite.texture = this.getVehicleTexture(vehicle);
    if (!view.steeringWheels) view.steeringWheels = createSteeringWheelLayer(view.container);
    this.updateSteeringWheels(view.steeringWheels, vehicle);
    const indicatorKey = `${vehicle.type}:${vehicle.headlights}:${vehicle.isBraking}:${vehicle.turnSignal}:${vehicle.isCrashed ? 1 : 0}:${Math.floor(Date.now() / 350) % 2}:${Math.floor(Date.now() / 150) % 2}`;
    if (!view.indicator) {
      view.indicator = new Sprite(this.getVehicleIndicatorTexture(vehicle));
      view.indicator.anchor.set(0.5);
      view.container.addChild(view.indicator);
      view.indicatorKey = indicatorKey;
    } else if (view.indicatorKey !== indicatorKey) {
      view.indicator.texture = this.getVehicleIndicatorTexture(vehicle);
      view.indicatorKey = indicatorKey;
    }
  }

  private updateSteeringWheels(layer: Container, vehicle: VehicleInstance) {
    const poses = frontWheelPoses(vehicle);
    const wheels = layer.children as Graphics[];
    for (const [index, wheel] of wheels.entries()) {
      wheel.clear();
      wheel.rect(-WHEEL_LENGTH / 2, -WHEEL_WIDTH / 2, WHEEL_LENGTH, WHEEL_WIDTH).fill(0x111827);
      wheel.position.set(poses[index].x, poses[index].y);
      wheel.rotation = poses[index].rotation;
    }
  }

  /**
   * The Canvas renderer has always drawn the on-foot player (a trucker
   * figure + name tag), but this GPU path never did — stepping out of the
   * vehicle just left nothing on screen. Mirrors the vehicle/pedestrian
   * pooled-sprite pattern above instead of the Canvas immediate-mode draw.
   */
  private renderPlayerCharacter(playerChar: PlayerCharacter, bounds: Bounds) {
    if (!isVisible(playerChar.x, playerChar.y, 40, 40, bounds)) {
      this.hidePlayerCharacter();
      return;
    }
    if (!this.playerCharacterView) {
      this.playerCharacterView = createEntityView(this.pedestrianLayer, this.getPlayerCharacterTexture());
    }
    const view = this.playerCharacterView;
    this.placeOnGradeLayer(view, playerChar.gradeLevel, this.pedestrianLayer, this.bridgeWalkerLayer, playerChar);
    view.container.visible = true;
    view.container.position.set(playerChar.x, playerChar.y);
    view.container.rotation = playerChar.angle;

    this.labels.updatePlayerCharacterLabel(playerChar);
  }

  private hidePlayerCharacter() {
    if (this.playerCharacterView) this.playerCharacterView.container.visible = false;
    this.labels.hidePlayerCharacterLabel();
  }

  private getPlayerCharacterTexture() {
    if (this.playerCharacterTexture) return this.playerCharacterTexture;
    const template = new Graphics();
    template.ellipse(0, 0, 9, 6).fill({ color: 0x000000, alpha: 0.4 });
    template.ellipse(0, 0, 8, 6).fill(0xf97316); // High-vis vest
    template.roundRect(-6, -4, 12, 2, 1).fill(0xfef08a); // Reflective stripes
    template.roundRect(-6, 2, 12, 2, 1).fill(0xfef08a);
    template.circle(3, 0, 5).fill(0xfed7ac); // Head
    template.arc(6, 0, 4, -Math.PI / 2, Math.PI / 2).fill(0x0284c7); // Cap visor
    this.playerCharacterTexture = this.generateSpriteTexture(template);
    template.destroy();
    return this.playerCharacterTexture;
  }

  private renderPedestrians(pedestrians: Pedestrian[], bounds: Bounds) {
    const active = new Set<string>();
    const activeSpeech = new Set<string>();
    for (const ped of pedestrians) {
      const view = this.getView(this.pedestrianViews, ped.id, this.pedestrianLayer, this.getPedestrianTexture(ped));
      view.container.visible = ped.state !== 'indoors' && isVisible(ped.x, ped.y, 50, 50, bounds);
      if (!view.container.visible) continue;
      active.add(ped.id);
      view.container.position.set(ped.x, ped.y);
      // Pedestrian textures face up in local coordinates, while simulation
      // angles point along +X. The missing quarter turn made walkers appear
      // to travel sideways.
      view.container.rotation = ped.angle + Math.PI / 2;
      if (view.sprite) view.sprite.texture = this.getPedestrianTexture(ped);
      if (ped.speechText) {
        activeSpeech.add(ped.id);
        this.labels.updateSpeechBubble(ped.id, ped.x, ped.y, ped.speechText);
      }
    }
    this.hideInactive(this.pedestrianViews, active);
    this.labels.releaseSpeechBubbles(activeSpeech);
  }





  /**
   * Night lighting via a light map. The map is cleared to the ambient sky
   * colour, every light adds onto it, and the result multiplies over the
   * world — so a headlight reveals the asphalt's real colour instead of
   * painting a yellow triangle over it. Source glows (lenses, lamp heads,
   * signals, neon) then go on top additively so the emitters read brighter
   * than the surfaces they light.
   */
  private renderLighting(
    cityMap: CityMap,
    npcVehicles: VehicleInstance[],
    playerVehicles: VehicleInstance[],
    remotePlayers: RemotePlayer[],
    props: DestructibleObject[],
    poi: PointOfInterest | null,
    bounds: Bounds,
    frameDelta: number
  ) {
    const target = this.isNightMode ? 1 : 0;
    if (this.nightAmount < 0) {
      // First frame: start in the saved mode instead of fading into it.
      this.nightAmount = target;
    } else if (this.nightAmount !== target) {
      const step = frameDelta / 1.6;
      this.nightAmount = this.nightAmount < target
        ? Math.min(target, this.nightAmount + step)
        : Math.max(target, this.nightAmount - step);
    }

    this.lightCursor = 0;
    this.glowCursor = 0;
    const lightMap = this.lightMap;
    const lightMapSprite = this.lightMapSprite;
    const night = this.nightAmount;
    if (night <= 0.001 || !lightMap || !lightMapSprite) {
      if (lightMapSprite) lightMapSprite.visible = false;
      this.glowLayer.visible = false;
      this.finishLightPools();
      return;
    }

    const strength = lightStrength(night);
    if (strength > 0) {
      const now = Date.now();
      this.addStreetLamps(props, strength, bounds);
      this.addTrafficSignals(cityMap.trafficLights, strength, bounds);
      this.addNeon(cityMap.buildings, strength, bounds);
      for (const vehicle of [...npcVehicles, ...playerVehicles]) {
        if (this.isUnderStructure(cityMap, vehicle)) continue;
        this.addVehicleLights(
          vehicle.id,
          vehicle.type,
          vehicle.x,
          vehicle.y,
          vehicle.angle,
          vehicle.headlights,
          vehicle.isBraking,
          vehicle.isReversing,
          vehicle.turnSignal,
          vehicle.isPlayer,
          strength,
          now,
          bounds
        );
      }
      for (const remote of remotePlayers) {
        if (!remote.inVehicle) continue;
        const grade = this.remoteGrade.get(remote.id);
        if (grade && this.isUnderStructure(cityMap, grade)) continue;
        this.addVehicleLights(
          `remote:${remote.id}`,
          remote.vehicleType,
          remote.x,
          remote.y,
          remote.angle,
          remote.headlights,
          false,
          false,
          remote.turnSignal,
          false,
          strength,
          now,
          bounds
        );
      }
      if (poi && isVisible(poi.x, poi.y, 260, 260, bounds)) {
        this.pushRadial(false, poi.x, poi.y, 120, 0xfde047, 0.5 * strength);
      }
    }
    this.finishLightPools();

    const scale = this.lightMapScale;
    this.lightRoot.scale.set(this.zoom * scale);
    this.lightRoot.position.set(this.world.position.x * scale, this.world.position.y * scale);
    this.app.renderer.render({
      container: this.lightRoot,
      target: lightMap,
      clear: true,
      clearColor: ambientColor(night),
    });
    lightMapSprite.visible = true;
    this.glowLayer.visible = strength > 0;
  }

  private addStreetLamps(props: DestructibleObject[], strength: number, bounds: Bounds) {
    for (const prop of props) {
      if (prop.type !== 'lamp_pole' || prop.isDestroyed || !isVisible(prop.x, prop.y, 360, 360, bounds)) continue;
      // Wide sodium pool plus a tighter hot spot right under the head.
      this.pushRadial(false, prop.x, prop.y, 165, SODIUM, 0.8 * strength);
      this.pushRadial(false, prop.x, prop.y, 55, 0xffe2b8, 0.3 * strength);
      this.pushRadial(true, prop.x, prop.y, 46, SODIUM, 0.14 * strength);
      this.pushRadial(true, prop.x, prop.y, 11, 0xffe9c4, 0.85 * strength);
    }
  }

  private addTrafficSignals(lights: TrafficLight[], strength: number, bounds: Bounds) {
    for (const light of lights) {
      if (!isVisible(light.x, light.y, 90, 90, bounds)) continue;
      const lampY = light.state === 'red' ? -9 : light.state === 'yellow' ? 0 : 9;
      const color = signalColor(light.state);
      this.pushRadial(false, light.x, light.y + lampY, 40, color, 0.45 * strength);
      this.pushRadial(true, light.x, light.y + lampY, 9, color, 0.9 * strength);
      const walk = light.pedestrianState === 'walk';
      this.pushRadial(true, light.x + 8.5, light.y, 6, walk ? 0x2bff88 : 0xff3b2f, 0.55 * strength);
    }
  }

  private addNeon(buildings: Building[], strength: number, bounds: Bounds) {
    for (const building of buildings) {
      if (!building.neonBorderColor) continue;
      if (!isVisible(building.x, building.y, building.width + 120, building.height + 120, bounds)) continue;
      const color = colorFromCss(building.neonBorderColor, 0x38bdf8);
      const halfW = building.width / 2;
      const halfH = building.height / 2;
      const edges: Array<[number, number, number, number]> = [
        [building.x, building.y - halfH, 0, building.width],
        [building.x, building.y + halfH, 0, building.width],
        [building.x - halfW, building.y, Math.PI / 2, building.height],
        [building.x + halfW, building.y, Math.PI / 2, building.height],
      ];
      for (const [x, y, rotation, length] of edges) {
        this.pushBar(false, x, y, rotation, length + 40, 80, color, 0.32 * strength);
        this.pushBar(true, x, y, rotation, length + 8, 12, color, 0.4 * strength);
      }
    }
  }

  private addVehicleLights(
    id: string,
    type: VehicleInstance['type'],
    x: number,
    y: number,
    angle: number,
    headlights: number,
    isBraking: boolean,
    isReversing: boolean,
    turnSignal: string,
    isPlayer: boolean,
    strength: number,
    now: number,
    bounds: Bounds
  ) {
    if (!isVisible(x, y, HIGH_BEAM_LENGTH * 2, HIGH_BEAM_LENGTH * 2, bounds)) return;
    const config = VEHICLE_CONFIGS[type] || VEHICLE_CONFIGS.sedan;
    const halfLength = config.length / 2;
    const lampY = config.width / 2 - 4.5;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const worldX = (lx: number, ly: number) => x + cos * lx - sin * ly;
    const worldY = (lx: number, ly: number) => y + sin * lx + cos * ly;

    if (headlights > 0) {
      const high = headlights === 2;
      const length = high ? HIGH_BEAM_LENGTH : LOW_BEAM_LENGTH;
      const scale = length / BEAM_TEXTURE_SIZE;
      const color = headlampColor(id, isPlayer);
      const shape: LightShape = high ? 'beam-high' : 'beam-low';
      for (const side of [-1, 1]) {
        const lx = halfLength - 1;
        const ly = side * lampY;
        this.pushLight(false, shape, worldX(lx, ly), worldY(lx, ly), angle, scale, scale, color, (high ? 0.85 : 0.8) * strength);
        this.pushRadial(true, worldX(lx, ly), worldY(lx, ly), 10, color, 0.9 * strength);
      }
      // Spill on the road right in front of the bumper.
      this.pushRadial(false, worldX(halfLength + 16, 0), worldY(halfLength + 16, 0), 46, color, 0.28 * strength);
    }

    const rearX = -halfLength + 1;
    const tailOn = headlights > 0;
    if (tailOn || isBraking) {
      const glowAlpha = isBraking ? 0.95 : 0.5;
      const poolRadius = isBraking ? 44 : 26;
      const poolAlpha = isBraking ? 0.5 : 0.2;
      for (const side of [-1, 1]) {
        const ly = side * lampY;
        this.pushRadial(false, worldX(rearX - 6, ly), worldY(rearX - 6, ly), poolRadius, TAIL_RED, poolAlpha * strength);
        this.pushRadial(true, worldX(rearX, ly), worldY(rearX, ly), isBraking ? 9 : 6, TAIL_RED, glowAlpha * strength);
      }
    }

    if (isReversing) {
      this.pushRadial(false, worldX(rearX - 24, 0), worldY(rearX - 24, 0), 52, 0xf4f7ff, 0.45 * strength);
      this.pushRadial(true, worldX(rearX, 0), worldY(rearX, 0), 7, 0xf4f7ff, 0.7 * strength);
    }

    if (turnSignal !== 'none' && Math.floor(now / 350) % 2 === 0) {
      const sides: number[] = [];
      if (turnSignal === 'left' || turnSignal === 'hazard') sides.push(-1);
      if (turnSignal === 'right' || turnSignal === 'hazard') sides.push(1);
      for (const side of sides) {
        for (const lx of [halfLength - 2, -halfLength + 2]) {
          const ly = side * (config.width / 2 - 2);
          this.pushRadial(false, worldX(lx, ly), worldY(lx, ly), 34, SIGNAL_AMBER, 0.42 * strength);
          this.pushRadial(true, worldX(lx, ly), worldY(lx, ly), 8, SIGNAL_AMBER, 0.85 * strength);
        }
      }
    }

    if (type === 'ambulance' || type === 'police') {
      const flash = Math.floor(now / 150) % 2 === 0;
      const color = flash ? 0xff2d2d : 0x2d6bff;
      this.pushRadial(false, x, y, 150, color, 0.42 * strength);
      this.pushRadial(true, x, y, 18, color, 0.7 * strength);
    }
  }

  private pushRadial(glow: boolean, x: number, y: number, radius: number, tint: number, alpha: number) {
    const scale = (radius * 2) / RADIAL_TEXTURE_SIZE;
    this.pushLight(glow, 'radial', x, y, 0, scale, scale, tint, alpha);
  }

  private pushBar(glow: boolean, x: number, y: number, rotation: number, length: number, thickness: number, tint: number, alpha: number) {
    this.pushLight(glow, 'bar', x, y, rotation, length / BAR_TEXTURE_WIDTH, thickness / BAR_TEXTURE_HEIGHT, tint, alpha);
  }

  /**
   * Immediate-mode light sprite from a per-layer pool. Lights are cheap,
   * short-lived and numerous, so they are re-issued every frame instead of
   * being tracked by id; every transform field is set on each use so no
   * state leaks between the lights a pooled sprite stands in for.
   */
  private pushLight(
    glow: boolean,
    shape: LightShape,
    x: number,
    y: number,
    rotation: number,
    scaleX: number,
    scaleY: number,
    tint: number,
    alpha: number
  ) {
    if (alpha <= 0.002) return;
    // The city palette is already dark in daylight, so a multiply-only light
    // map can never make a lit patch brighter than day. Each surface light
    // therefore also lays a faint additive copy on top — a cheap stand-in
    // for overexposure that lets lamp pools and beams read on dark asphalt.
    if (!glow) this.pushLight(true, shape, x, y, rotation, scaleX, scaleY, tint, alpha * PixiGameRenderer.SURFACE_BOOST);
    const pool = glow ? this.glowPool : this.lightPool;
    const index = glow ? this.glowCursor++ : this.lightCursor++;
    let sprite = pool[index];
    if (!sprite) {
      sprite = new Sprite();
      sprite.blendMode = 'add';
      (glow ? this.glowLayer : this.lightRoot).addChild(sprite);
      pool.push(sprite);
    }
    const texture = this.getLightShapeTexture(shape);
    if (sprite.texture !== texture) sprite.texture = texture;
    if (shape === 'beam-low' || shape === 'beam-high') sprite.anchor.set(0, 0.5);
    else sprite.anchor.set(0.5);
    sprite.visible = true;
    sprite.position.set(x, y);
    sprite.rotation = rotation;
    sprite.scale.set(scaleX, scaleY);
    sprite.tint = tint;
    sprite.alpha = Math.min(1, alpha);
  }

  private finishLightPools() {
    for (let i = this.lightCursor; i < this.lightPool.length; i += 1) this.lightPool[i].visible = false;
    for (let i = this.glowCursor; i < this.glowPool.length; i += 1) this.glowPool[i].visible = false;
  }

  private getLightShapeTexture(shape: LightShape) {
    const existing = this.lightShapeTextures.get(shape);
    if (existing) return existing;
    const texture = Texture.from(createLightCanvas(shape));
    this.lightShapeTextures.set(shape, texture);
    return texture;
  }

  private renderParticles(particles: Particle[], bounds: Bounds) {
    const active = new Set<string>();
    let rendered = 0;
    for (const particle of particles) {
      if (rendered >= this.effectLimit('particles')) break;
      if (!isVisible(particle.x, particle.y, particle.size * 2 + 8, particle.size * 2 + 8, bounds)) continue;
      const sprite = this.acquireEffectSprite(this.particleSprites, particle.id, this.particleLayer, this.getEffectTexture(particle.type === 'splinter' ? 'splinter' : 'particle'));
      active.add(particle.id);
      sprite.visible = true;
      sprite.position.set(particle.x, particle.y);
      sprite.rotation = particle.angle || 0;
      sprite.tint = colorNumber(particle.color);
      sprite.alpha = particle.alpha;
      const size = Math.max(1, particle.size);
      sprite.scale.set(particle.type === 'splinter' ? size / 12 : size / 8, particle.type === 'splinter' ? 1 : size / 8);
      rendered += 1;
    }
    this.releaseEffects(this.particleSprites, active);
  }

  private renderBeacon(poi: PointOfInterest | null, bounds: Bounds) {
    if (!poi || !isVisible(poi.x, poi.y, poi.width, poi.height, bounds)) {
      if (this.beaconRing) this.beaconRing.visible = false;
      if (this.beaconDot) this.beaconDot.visible = false;
      return;
    }
    if (!this.beaconRing) {
      this.beaconRing = new Sprite(this.getEffectTexture('beacon-ring'));
      this.beaconRing.anchor.set(0.5);
      this.beaconLayer.addChild(this.beaconRing);
      this.beaconDot = new Sprite(this.getEffectTexture('beacon-dot'));
      this.beaconDot.anchor.set(0.5);
      this.beaconLayer.addChild(this.beaconDot);
    }
    const pulse = 34 + Math.sin(performance.now() * 0.006) * 8;
    this.beaconRing.visible = true;
    this.beaconRing.position.set(poi.x, poi.y);
    this.beaconRing.scale.set(pulse / 40);
    this.beaconDot!.visible = true;
    this.beaconDot!.position.set(poi.x, poi.y);
  }





  /** Indicators are regenerated only when their state changes, then rendered as a Sprite. */
  /**
   * Sprite templates are rasterised once. Generating them at screen density
   * (instead of Pixi's default resolution of 1) keeps vehicles and props crisp
   * without changing their size in world units.
   */
  private generateSpriteTexture(template: Graphics) {
    return this.app.renderer.generateTexture({
      target: template,
      resolution: this.spriteResolution,
      antialias: true,
    });
  }

  private getVehicleIndicatorTexture(vehicle: VehicleInstance) {
    const blink = Math.floor(Date.now() / 350) % 2;
    const lightbarBlink = Math.floor(Date.now() / 150) % 2;
    const key = `${vehicle.type}:${vehicle.headlights}:${vehicle.isBraking}:${vehicle.turnSignal}:${vehicle.isCrashed ? 1 : 0}:${blink}:${lightbarBlink}`;
    const existing = this.indicatorTextures.get(key);
    if (existing) return existing;
    const template = new Graphics();
    drawVehicleIndicators(template, vehicle);
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.indicatorTextures.set(key, texture);
    return texture;
  }

  private getEffectTexture(kind: 'skid' | 'particle' | 'splinter' | 'beacon-ring' | 'beacon-dot') {
    const existing = this.effectTextures.get(kind);
    if (existing) return existing;
    const template = new Graphics();
    switch (kind) {
      case 'skid':
        template.rect(0, 0, 16, 2).fill(0x0f172a);
        break;
      case 'particle':
        template.circle(8, 8, 8).fill(0xffffff);
        break;
      case 'splinter':
        template.rect(0, 0, 12, 2).fill(0xffffff);
        break;
      case 'beacon-ring':
        template.circle(40, 40, 36).stroke({ color: 0xfde047, width: 4, alpha: 0.9 });
        break;
      case 'beacon-dot':
        template.circle(10, 10, 10).fill({ color: 0xfde047, alpha: 0.85 });
        break;
    }
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.effectTextures.set(kind, texture);
    return texture;
  }

  private acquireEffectSprite(map: Map<string, Sprite>, id: string, layer: Container, texture: Texture) {
    let sprite = map.get(id);
    if (!sprite) {
      sprite = this.effectPool.pop() || new Sprite(texture);
      sprite.texture = texture;
      sprite.anchor.set(0.5);
      layer.addChild(sprite);
      map.set(id, sprite);
    }
    return sprite;
  }

  private releaseEffects(map: Map<string, Sprite>, active: Set<string>) {
    for (const [id, sprite] of map) {
      if (active.has(id)) continue;
      map.delete(id);
      sprite.visible = false;
      sprite.removeFromParent();
      this.effectPool.push(sprite);
    }
  }

  private getVehicleTexture(vehicle: VehicleInstance) {
    const key = `${vehicle.type}:${vehicle.color}`;
    const existing = this.vehicleTextures.get(key);
    if (existing) return existing;
    const template = new Graphics();
    drawVehicle(template, { ...vehicle, headlights: 0, turnSignal: 'none', isBraking: false, isCrashed: false });
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.vehicleTextures.set(key, texture);
    return texture;
  }

  private getPedestrianTexture(pedestrian: Pedestrian) {
    const key = `${pedestrian.skinColor}:${pedestrian.shirtColor}:${pedestrian.pantsColor}:${pedestrian.isDriver ? 'driver' : 'walker'}`;
    const existing = this.pedestrianTextures.get(key);
    if (existing) return existing;
    const template = new Graphics();
    const pants = colorNumber(pedestrian.pantsColor);
    const shirt = colorNumber(pedestrian.shirtColor);
    template.ellipse(0, 1, 8, 6.5).fill({ color: 0x000000, alpha: 0.3 });
    template.roundRect(-4.2, -6, 3.2, 5.5, 1.6).fill(pants);
    template.roundRect(1, 2, 3.2, 5.5, 1.6).fill(pants);
    template.roundRect(-4.5, -3.5, 9, 8, 3.8).fill(shirt).stroke({ color: 0x0f172a, width: 1 });
    template.roundRect(-5.6, -1.5, 2.6, 4.6, 1.3).fill(shirt);
    template.roundRect(3, -1.5, 2.6, 4.6, 1.3).fill(shirt);
    template.circle(-4.3, 3.2, 1.2).fill(colorNumber(pedestrian.skinColor));
    template.circle(4.3, 3.2, 1.2).fill(colorNumber(pedestrian.skinColor));
    template.circle(1, -6, 4.2).fill(colorNumber(pedestrian.skinColor)).stroke({ color: 0x0f172a, width: 1 });
    template.ellipse(0.2, -6.4, 3.3, 2.6).fill({ color: 0x1f2937, alpha: 0.55 });
    if (pedestrian.isDriver) template.roundRect(-5, -10, 10, 2.4, 1.2).fill(0xfacc15);
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.pedestrianTextures.set(key, texture);
    return texture;
  }

  private getPropTexture(prop: DestructibleObject) {
    const key = `${prop.type}:${prop.width}:${prop.height}`;
    const existing = this.propTextures.get(key);
    if (existing) return existing;
    const template = new Graphics();
    drawProp(template, prop);
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.propTextures.set(key, texture);
    return texture;
  }

  private getTrafficLightTexture(light: TrafficLight) {
    const key = `${light.state}:${light.pedestrianState}`;
    const existing = this.trafficLightTextures.get(key);
    if (existing) return existing;
    const template = new Graphics();
    drawTrafficLight(template, light);
    const texture = this.generateSpriteTexture(template);
    template.destroy();
    this.trafficLightTextures.set(key, texture);
    return texture;
  }

  private getView(map: Map<string, EntityView>, id: string, layer: Container, texture?: Texture) {
    let view = map.get(id);
    if (!view) {
      view = createEntityView(layer, texture);
      map.set(id, view);
    }
    return view;
  }

  private hideInactive(map: Map<string, EntityView>, active: Set<string>) {
    for (const [id, view] of map) {
      if (!active.has(id)) view.container.visible = false;
    }
  }


  public destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearTiles();
    this.staticTexture?.destroy(true);
    this.gradeOverlayTextures.forEach((texture) => texture.destroy(true));
    this.gradeOverlayTextures = [];
    this.gradeOverlaySprites = [];
    if (this.initialized) this.disposeApplication();
    this.vehicleViews.clear();
    this.pedestrianViews.clear();
    this.remoteCharacterViews.clear();
    this.propViews.clear();
    this.trafficLightViews.clear();
    for (const texture of this.vehicleTextures.values()) texture.destroy(true);
    this.vehicleTextures.clear();
    for (const texture of this.propTextures.values()) texture.destroy(true);
    this.propTextures.clear();
    for (const texture of this.trafficLightTextures.values()) texture.destroy(true);
    this.trafficLightTextures.clear();
    for (const texture of this.indicatorTextures.values()) texture.destroy(true);
    this.indicatorTextures.clear();
    for (const texture of this.effectTextures.values()) texture.destroy(true);
    this.effectTextures.clear();
    this.skidSprites.clear();
    this.labels.destroy();
    this.particleSprites.clear();
    this.lightPool.length = 0;
    this.glowPool.length = 0;
    for (const texture of this.lightShapeTextures.values()) texture.destroy(true);
    this.lightShapeTextures.clear();
    this.lightMap?.destroy(true);
    this.lightMap = null;
    this.effectPool.length = 0;
    for (const texture of this.pedestrianTextures.values()) texture.destroy(true);
    this.pedestrianTextures.clear();
  }

  private disposeApplication() {
    if (this.appDestroyed) return;
    this.appDestroyed = true;
    this.app.destroy({ removeView: false }, { children: true, texture: false, textureSource: false });
  }
}

const canvasWidth = (canvas: HTMLCanvasElement) => canvas.clientWidth || canvas.width || window.innerWidth;
const canvasHeight = (canvas: HTMLCanvasElement) => canvas.clientHeight || canvas.height || window.innerHeight;

