import React, { useEffect, useRef, useState } from 'react';
import { PointOfInterest, RemotePlayer, VehicleInstance } from '../types';
import { CityMap, WORLD_SIZE } from '../game/cityMap';
import { StaticSceneBaker } from '../game/staticScene';
import {
  MapView, Viewport, clampView, mapScale, panBy, screenToWorld, worldToScreen, zoomAt,
} from '../game/mapView';
import { X, Map as MapIcon, Briefcase, Car, Users, Crosshair, Plus, Minus, Maximize2, List } from 'lucide-react';

// The fullscreen map is the "pause menu" page: the map covers the whole
// screen, menu tabs run along the top, key hints along the bottom.

/** Opening zoom: close enough to read the streets around the player. */
const OPEN_ZOOM = 2;
/** Pointer travel (px) after which a press counts as a drag, not a click. */
const DRAG_THRESHOLD = 5;

interface FullMapCanvasProps {
  playerX: number;
  playerY: number;
  playerAngle: number;
  playerSpeed: number;
  cityMap: CityMap;
  trafficCars: VehicleInstance[];
  remotePlayers: RemotePlayer[];
  targetPoi: PointOfInterest | null;
  selectedPoi: PointOfInterest | null;
  viewRef: React.MutableRefObject<MapView>;
  onViewChange: (view: MapView) => void;
  onSelectPoi: (poi: PointOfInterest | null) => void;
}

const FullMapCanvas: React.FC<FullMapCanvasProps> = ({
  playerX,
  playerY,
  playerAngle,
  playerSpeed,
  cityMap,
  trafficCars,
  remotePlayers,
  targetPoi,
  selectedPoi,
  viewRef,
  onViewChange,
  onSelectPoi,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef({ x: playerX, y: playerY, angle: playerAngle, speed: playerSpeed, updatedAt: performance.now() });
  const cityMapRef = useRef(cityMap);
  const trafficCarsRef = useRef(trafficCars);
  const remotePlayersRef = useRef(remotePlayers);
  const targetPoiRef = useRef(targetPoi);
  const selectedPoiRef = useRef(selectedPoi);
  const viewportRef = useRef<Viewport>({ width: 1, height: 1 });
  const onViewChangeRef = useRef(onViewChange);
  const onSelectPoiRef = useRef(onSelectPoi);

  // Props are refreshed by React at HUD cadence, but the simulation mutates
  // vehicle objects every frame. The canvas loop reads those live objects and
  // keeps the map independent from HUD state updates.
  playerRef.current = { x: playerX, y: playerY, angle: playerAngle, speed: playerSpeed, updatedAt: performance.now() };
  cityMapRef.current = cityMap;
  trafficCarsRef.current = trafficCars;
  remotePlayersRef.current = remotePlayers;
  targetPoiRef.current = targetPoi;
  selectedPoiRef.current = selectedPoi;
  onViewChangeRef.current = onViewChange;
  onSelectPoiRef.current = onSelectPoi;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId = 0;
    let lastDrawAt = 0;
    const staticRenderer = new StaticSceneBaker();
    let staticMap: CityMap | null = null;
    let staticScene: HTMLCanvasElement | null = null;

    const resize = () => {
      const width = Math.max(1, canvas.clientWidth);
      const height = Math.max(1, canvas.clientHeight);
      viewportRef.current = { width, height };
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      lastDrawAt = 0;
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();

    const draw = (now: number) => {
      animationFrameId = requestAnimationFrame(draw);
      if (now - lastDrawAt < 33) return;
      lastDrawAt = now;

      const viewport = viewportRef.current;
      const view = viewRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, viewport.width, viewport.height);

      const map = cityMapRef.current;
      const scale = mapScale(view, viewport, WORLD_SIZE);
      const toScreen = (wx: number, wy: number) => worldToScreen(view, viewport, WORLD_SIZE, wx, wy);

      if (map !== staticMap) {
        staticScene = staticRenderer.getStaticScene(map, true);
        staticMap = map;
      }
      if (staticScene) {
        const origin = toScreen(0, 0);
        ctx.drawImage(staticScene, 0, 0, WORLD_SIZE, WORLD_SIZE, origin.x, origin.y, WORLD_SIZE * scale, WORLD_SIZE * scale);
      }

      ctx.textAlign = 'left';
      ctx.font = 'bold 13px "JetBrains Mono", sans-serif';
      for (const district of map.districts) {
        const p = toScreen(district.x - district.width / 2, district.y - district.height / 2);
        ctx.fillStyle = `${district.accent}cc`;
        ctx.fillText(district.name, p.x + 12, p.y + 22);
      }

      // POI emphasis is dynamic because the selected mission can change.
      for (const poi of map.pois) {
        const p = toScreen(poi.x - poi.width / 2, poi.y - poi.height / 2);
        const width = poi.width * scale;
        const height = poi.height * scale;
        const highlighted = targetPoiRef.current?.id === poi.id || selectedPoiRef.current?.id === poi.id;
        ctx.fillStyle = highlighted ? 'rgba(234, 179, 8, 0.55)' : 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = highlighted ? '#facc15' : poi.color;
        ctx.lineWidth = 2;
        ctx.fillRect(p.x, p.y, width, height);
        ctx.strokeRect(p.x, p.y, width, height);
        if (highlighted || view.zoom >= 3) {
          ctx.fillStyle = highlighted ? '#fef08a' : '#cbd5e1';
          ctx.font = 'bold 12px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(poi.nameRu, p.x + width / 2, p.y - 8);
        }
      }

      // Live traffic positions prevent the old two-times-per-second React
      // marker jumps. Dead or destroyed vehicles stay hidden.
      const carRadius = Math.max(2.5, Math.min(5, scale * 6));
      for (const car of trafficCarsRef.current) {
        if (car.health <= 0) continue;
        const p = toScreen(car.x, car.y);
        if (p.x < -10 || p.x > viewport.width + 10 || p.y < -10 || p.y > viewport.height + 10) continue;
        ctx.fillStyle = car.isBraking ? '#fb7185' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(p.x, p.y, carRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Other online players get their own marker + name tag so a squadmate
      // is easy to spot next to NPC traffic and the mission target.
      for (const rp of remotePlayersRef.current) {
        const p = toScreen(rp.x, rp.y);
        if (p.x < -20 || p.x > viewport.width + 20 || p.y < -20 || p.y > viewport.height + 20) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(rp.angle + Math.PI / 2);
        ctx.fillStyle = '#e879f9';
        ctx.shadowColor = '#e879f9';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo(0, -9);
        ctx.lineTo(6, 6);
        ctx.lineTo(0, 3);
        ctx.lineTo(-6, 6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = '#f5d0fe';
        ctx.font = 'bold 10px "JetBrains Mono", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(rp.name, p.x, p.y - 14);
      }

      // Extrapolate the player between HUD snapshots using its current
      // velocity, then ease the visible marker to the estimate.
      const player = playerRef.current;
      const age = Math.min((now - player.updatedAt) / 1000, 0.65);
      const estimated = toScreen(
        player.x + Math.cos(player.angle) * player.speed * 60 * age,
        player.y + Math.sin(player.angle) * player.speed * 60 * age,
      );
      ctx.save();
      ctx.translate(estimated.x, estimated.y);
      ctx.rotate(player.angle + Math.PI / 2);
      ctx.fillStyle = '#22d3ee';
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(8, 8);
      ctx.lineTo(0, 4);
      ctx.lineTo(-8, 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    // Drag to pan, wheel to zoom at the cursor, click to pick an object.
    let drag: { id: number; startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null = null;
    const local = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const commit = (view: MapView) => {
      viewRef.current = view;
      lastDrawAt = 0;
      onViewChangeRef.current(view);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (drag) return;
      const p = local(e);
      drag = { id: e.pointerId, startX: p.x, startY: p.y, lastX: p.x, lastY: p.y, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const p = local(e);
      if (!drag.moved && Math.hypot(p.x - drag.startX, p.y - drag.startY) < DRAG_THRESHOLD) return;
      drag.moved = true;
      commit(panBy(viewRef.current, viewportRef.current, WORLD_SIZE, p.x - drag.lastX, p.y - drag.lastY));
      drag.lastX = p.x;
      drag.lastY = p.y;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const wasClick = !drag.moved;
      drag = null;
      if (!wasClick) return;
      const p = local(e);
      const world = screenToWorld(viewRef.current, viewportRef.current, WORLD_SIZE, p.x, p.y);
      const hit = cityMapRef.current.pois.find((poi) =>
        Math.abs(world.x - poi.x) <= poi.width / 2 && Math.abs(world.y - poi.y) <= poi.height / 2);
      onSelectPoiRef.current(hit ?? null);
    };
    const onPointerCancel = () => { drag = null; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      commit(zoomAt(viewRef.current, viewportRef.current, WORLD_SIZE, Math.exp(-e.deltaY * 0.0015), p.x, p.y));
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    animationFrameId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(animationFrameId);
      resizeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [viewRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Полная карта города"
      className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"
    />
  );
};

export type PauseMenuTab = 'map' | 'missions' | 'garage' | 'online';

interface FullMapModalProps {
  playerX: number;
  playerY: number;
  playerAngle: number;
  playerSpeed: number;
  cityMap: CityMap;
  trafficCars: VehicleInstance[];
  remotePlayers: RemotePlayer[];
  targetPoi: PointOfInterest | null;
  /** Mode flags from MODE_RULES: locked tabs stay visible but dimmed. */
  economy: boolean;
  multiplayer: boolean;
  onOpenTab: (tab: Exclude<PauseMenuTab, 'map'>) => void;
  onClose: () => void;
}

export const FullMapModal: React.FC<FullMapModalProps> = ({
  playerX,
  playerY,
  playerAngle,
  playerSpeed,
  cityMap,
  trafficCars,
  remotePlayers,
  targetPoi,
  economy,
  multiplayer,
  onOpenTab,
  onClose,
}) => {
  const [selectedPoi, setSelectedPoi] = useState<PointOfInterest | null>(null);
  const [showList, setShowList] = useState(false);
  const viewRef = useRef<MapView>(clampView({ centerX: playerX, centerY: playerY, zoom: OPEN_ZOOM }, WORLD_SIZE));
  const [zoomLabel, setZoomLabel] = useState(OPEN_ZOOM);

  const setView = (view: MapView) => {
    viewRef.current = clampView(view, WORLD_SIZE);
    setZoomLabel(viewRef.current.zoom);
  };
  const zoomBy = (factor: number) => setView({ ...viewRef.current, zoom: viewRef.current.zoom * factor });
  const focus = (x: number, y: number, minZoom: number) =>
    setView({ centerX: x, centerY: y, zoom: Math.max(viewRef.current.zoom, minZoom) });
  const selectPoi = (poi: PointOfInterest | null) => {
    setSelectedPoi(poi);
    if (poi) focus(poi.x, poi.y, 2.5);
  };

  const tabs: { id: PauseMenuTab; label: string; icon: React.ReactNode; locked: boolean; hint: string }[] = [
    { id: 'map', label: 'Карта', icon: <MapIcon className="h-4 w-4" />, locked: false, hint: 'M' },
    { id: 'missions', label: 'Задания', icon: <Briefcase className="h-4 w-4" />, locked: !economy, hint: 'J' },
    { id: 'garage', label: 'Гараж', icon: <Car className="h-4 w-4" />, locked: false, hint: 'G' },
    { id: 'online', label: 'Онлайн', icon: <Users className="h-4 w-4" />, locked: !multiplayer, hint: '' },
  ];

  return (
    <div
      id="modal-fullmap-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-fullmap-title"
      className="fixed inset-0 z-50 bg-slate-950 text-slate-100 select-none"
    >
      <h3 id="modal-fullmap-title" className="sr-only">Карта города</h3>

      <FullMapCanvas
        playerX={playerX}
        playerY={playerY}
        playerAngle={playerAngle}
        playerSpeed={playerSpeed}
        cityMap={cityMap}
        trafficCars={trafficCars}
        remotePlayers={remotePlayers}
        targetPoi={targetPoi}
        selectedPoi={selectedPoi}
        viewRef={viewRef}
        onViewChange={(view) => setZoomLabel(view.zoom)}
        onSelectPoi={selectPoi}
      />

      {/* Top bar: menu tabs over a fade so they stay readable on any part of the map. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-slate-950/95 via-slate-950/70 to-transparent pb-10">
        <div className="pointer-events-auto flex items-center gap-2 px-3 pt-3 sm:px-6 sm:pt-4">
          <nav aria-label="Меню" className="flex min-w-0 flex-1 gap-1 overflow-x-auto sm:justify-center">
            {tabs.map((tab) => {
              const active = tab.id === 'map';
              return (
                <button
                  key={tab.id}
                  id={`btn-pause-tab-${tab.id}`}
                  aria-current={active ? 'page' : undefined}
                  disabled={tab.locked}
                  title={tab.locked
                    ? (tab.id === 'missions' ? 'Задания есть только в «Карьере»' : 'Онлайн есть только в «Песочнице»')
                    : tab.hint ? `Клавиша ${tab.hint}` : undefined}
                  onClick={() => { if (!active) onOpenTab(tab.id as Exclude<PauseMenuTab, 'map'>); }}
                  className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-xs font-bold uppercase tracking-widest transition-colors sm:px-5 sm:text-sm ${
                    active
                      ? 'border-cyan-400 text-white'
                      : tab.locked
                        ? 'cursor-not-allowed border-transparent text-slate-600'
                        : 'border-transparent text-slate-400 hover:border-slate-500 hover:text-slate-100'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
          <button
            id="btn-close-fullmap"
            onClick={onClose}
            aria-label="Закрыть карту"
            className="shrink-0 rounded-lg p-2 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Map controls, right edge. */}
      <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-slate-700 bg-slate-950/85 shadow-lg sm:right-6">
        <button aria-label="Увеличить карту" onClick={() => zoomBy(1.5)} className="flex h-10 w-10 items-center justify-center hover:bg-slate-800"><Plus className="h-4 w-4" /></button>
        <button aria-label="Уменьшить карту" onClick={() => zoomBy(1 / 1.5)} className="flex h-10 w-10 items-center justify-center border-t border-slate-700 hover:bg-slate-800"><Minus className="h-4 w-4" /></button>
        <button aria-label="Показать меня" onClick={() => focus(playerX, playerY, OPEN_ZOOM)} className="flex h-10 w-10 items-center justify-center border-t border-slate-700 text-cyan-300 hover:bg-slate-800"><Crosshair className="h-4 w-4" /></button>
        <button aria-label="Показать весь город" onClick={() => { setView({ centerX: WORLD_SIZE / 2, centerY: WORLD_SIZE / 2, zoom: 1 }); setSelectedPoi(null); }} className="flex h-10 w-10 items-center justify-center border-t border-slate-700 hover:bg-slate-800"><Maximize2 className="h-4 w-4" /></button>
        <button aria-label="Список объектов" aria-pressed={showList} onClick={() => setShowList((v) => !v)} className={`flex h-10 w-10 items-center justify-center border-t border-slate-700 hover:bg-slate-800 ${showList ? 'text-amber-300' : ''}`}><List className="h-4 w-4" /></button>
      </div>

      {/* Objects list + legend, left edge; hidden by default so the map stays fullscreen. */}
      {showList && (
        <aside className="absolute bottom-14 left-3 top-20 flex w-[min(18rem,calc(100vw-5.5rem))] flex-col gap-2 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/90 p-3 font-mono text-xs shadow-2xl sm:left-6">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Объекты города ({cityMap.pois.length})</div>
          {cityMap.pois.map((poi) => (
            <button
              key={poi.id}
              onClick={() => selectPoi(poi)}
              aria-pressed={selectedPoi?.id === poi.id}
              className={`block w-full space-y-1 rounded-lg border p-2 text-left ${selectedPoi?.id === poi.id ? 'border-amber-500 bg-amber-950/50' : 'border-slate-800 bg-slate-900/80 hover:border-slate-600'}`}
            >
              <div className="flex items-center gap-1.5 font-bold text-slate-200">
                <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: poi.color }} />
                <span>{poi.nameRu}</span>
              </div>
              <p className="font-sans text-[11px] leading-tight text-slate-400">{poi.description}</p>
            </button>
          ))}
          <div className="space-y-1.5 rounded-lg border border-slate-800 p-2 text-[11px] text-slate-300">
            <div className="font-bold uppercase tracking-wide text-slate-400">Обозначения</div>
            <div><span className="text-cyan-400">▲</span> Вы</div>
            <div><span className="text-amber-400">●</span> Трафик</div>
            <div><span className="text-fuchsia-400">▲</span> Игроки онлайн</div>
            <div><span className="text-yellow-300">■</span> Цель задания / выбранный объект</div>
          </div>
        </aside>
      )}

      {/* Selected object card. */}
      {selectedPoi && (
        <div className="absolute bottom-14 left-1/2 w-[min(24rem,calc(100vw-1.5rem))] -translate-x-1/2 rounded-xl border border-amber-500/60 bg-slate-950/90 p-3 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-bold text-amber-200">{selectedPoi.nameRu}</div>
              <p className="mt-1 text-xs text-slate-400">{selectedPoi.description}</p>
            </div>
            <button aria-label="Снять выбор" onClick={() => setSelectedPoi(null)} className="rounded p-1 text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {/* Bottom key hints. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 bg-gradient-to-t from-slate-950/95 to-transparent px-4 pb-3 pt-8 text-[11px] text-slate-400">
        <span><kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Колесо</kbd> масштаб ×{zoomLabel.toFixed(1)}</span>
        <span><kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Тянуть</kbd> сдвиг</span>
        <span><kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Клик</kbd> объект</span>
        <span><kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">M</kbd> / <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">Esc</kbd> закрыть</span>
      </div>
    </div>
  );
};
