import React, { useEffect, useRef, useState, useCallback } from 'react';
import { addChatBubble, clearChatBubbles, setLocalChatPlayerId } from './game/chatBubbles';
import confetti from 'canvas-confetti';
import {
  ChatMessage,
  DestructibleObject,
  Mission,
  Pedestrian,
  PlayerCharacter,
  PointOfInterest,
  RemotePlayer,
  VehicleCategory,
  VehicleInstance,
} from './types';
import { CityMap } from './game/cityMap';
import { constrainGroundToGradeStructures, constrainVehicleToGradeStructure, constrainWalkerToGradeStructure, updateGradeLevel } from './game/gradeSeparation';
import { PhysicsEngine } from './game/physics';
import { TrafficAI } from './game/trafficAI';
import { MissionManager } from './game/missions';
import type { PixiGameRenderer } from './game/pixiRenderer';
import { MultiplayerClient } from './network/multiplayerClient';
import { sound } from './audio/soundEngine';
import { HUD } from './components/HUD';
import { MainMenu } from './components/MainMenu';
import { stepZoom, wheelZoomStep } from './game/cameraZoom';
import { GameMode, MODE_LABELS, MODE_RULES, START_REPUTATION, MAX_REPUTATION, debtInterest, isSimulationPaused, pedestrianHitPenalty } from './game/gameMode';
import { GarageModal } from './components/GarageModal';
import { MissionsModal } from './components/MissionsModal';
import { MultiplayerModal } from './components/MultiplayerModal';
import { useConnectionHint } from './network/useConnectionHint';
import { headingSteer } from './game/headingSteer';
import { lockLandscape, needsLandscape } from './game/orientation';
import { RotateDeviceOverlay } from './components/RotateDeviceOverlay';
import { ChatOverlay } from './components/ChatOverlay';
import { FullMapModal } from './components/FullMapModal';
import { PauseMenu } from './components/PauseMenu';
import type { MenuTab } from './components/MenuTabBar';
import type { FeedEvent } from './components/NetworkFeed';
import { VirtualControls } from './components/VirtualControls';
import { repairCost } from './game/repair';
import { findEnterableVehicle, findExitSpot } from './game/vehicleEntry';
import { DEPOT_START } from './game/spawn';
import { VEHICLE_CONFIGS } from './game/vehicleConfigs';
import { resolveKeyboardPedals } from './game/vehicleDynamics';
import { FixedStepAccumulator } from './game/fixedStep';
import { PoseInterpolator } from './game/renderInterpolation';
import { randomDriverName } from './game/nameGenerator';
import { loadUserPreferences, saveUserPreferences, UserPreferences } from './game/userPreferences';

// Distance (world units) at which a remote player's horn/siren fades to
// silence, and the volume it plays at right next to the local player. A
// siren carries further than a horn, matching how it reads in real traffic.
const REMOTE_HORN_MAX_DIST = 900;
const REMOTE_HORN_BASE_VOLUME = 0.28;
const REMOTE_SIREN_MAX_DIST = 1400;
const REMOTE_SIREN_BASE_VOLUME = 0.18;

// How long a chat/join/leave toast stays on screen before it auto-dismisses.
const FEED_EVENT_TTL_MS = 6000;
// Messages from other players are what the feed exists for, so they stay
// longer than join/leave notices.
const FEED_CHAT_TTL_MS = 12000;

/**
 * A ref argument is evaluated on every render even though React keeps only the
 * first value. Building the city that way cost ~195ms per render and, with the
 * HUD ticking five times a second, saturated the main thread. The factory here
 * runs exactly once.
 */
function useLazyRef<T>(create: () => T) {
  const ref = useRef<T | null>(null);
  if (ref.current === null) ref.current = create();
  return ref as React.MutableRefObject<T>;
}

/**
 * `md:hidden` on the virtual joystick gated on viewport width, not on
 * whether the device has touch input. Most tablets are wider than the 768px
 * breakpoint in landscape (and plenty in portrait too), so they lost the
 * on-screen controls entirely while the keyboard-shortcut legend kept
 * showing regardless - a touch-only device with no way to drive.
 */
function useIsTouchDevice() {
  const [isTouch, setIsTouch] = useState(
    () => typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)
  );

  useEffect(() => {
    const query = window.matchMedia('(pointer: coarse)');
    const update = () => setIsTouch(query.matches || navigator.maxTouchPoints > 0);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return isTouch;
}

/** Портрет это или нет: пересчитывается при повороте и смене размера окна. */
function useAskToRotate(isTouch: boolean) {
  const read = () => typeof window !== 'undefined'
    && needsLandscape({ touch: isTouch, width: window.innerWidth, height: window.innerHeight });
  const [ask, setAsk] = useState(read);

  useEffect(() => {
    const update = () => setAsk(read());
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTouch]);

  return ask;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const preferencesRef = useLazyRef<UserPreferences>(loadUserPreferences);

  // Core Engine instances in refs to prevent React state re-render bottlenecks during 60 FPS loop
  const cityMapRef = useLazyRef<CityMap>(() => new CityMap());
  const physicsRef = useLazyRef<PhysicsEngine>(() => new PhysicsEngine());
  const trafficRef = useLazyRef<TrafficAI>(() => new TrafficAI(cityMapRef.current));
  const missionsRef = useLazyRef<MissionManager>(() => new MissionManager());
  const rendererRef = useRef<PixiGameRenderer | null>(null);
  const multiplayerRef = useRef<MultiplayerClient | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Player State
  const playerVehicleRef = useRef<VehicleInstance>({
    id: 'player_kamaz_primary',
    type: preferencesRef.current.vehicleType && VEHICLE_CONFIGS[preferencesRef.current.vehicleType as VehicleCategory]
      ? preferencesRef.current.vehicleType as VehicleCategory
      : 'kamaz_dump',
    ...DEPOT_START,
    speed: 0,
    steeringAngle: 0,
    angularVelocity: 0,
    color: preferencesRef.current.vehicleColor || '#f97316',
    health: 100,
    maxHealth: 100,
    headlights: 1, // low beam by default
    turnSignal: 'none',
    isBraking: false,
    isReversing: false,
    isHonking: false,
    isSiren: false,
    isPlayer: true,
    smokeTimer: 0,
  });

  const playerCharRef = useRef<PlayerCharacter>({
    ...DEPOT_START,
    speed: 0,
    health: 100,
    maxHealth: 100,
    inVehicleId: 'player_kamaz_primary',
    isRunning: false,
    name: preferencesRef.current.playerName || 'Дальнобойщик',
    money: 25000,
    xp: 150,
    level: 1,
    reputation: START_REPUTATION,
    inventory: { repairKits: 3, fuelCans: 2 },
  });

  const [inVehicle, setInVehicle] = useState<boolean>(true);
  const isTouchDevice = useIsTouchDevice();
  const askToRotate = useAskToRotate(isTouchDevice);
  const inVehicleStateRef = useRef<boolean>(true);

  // Start screen: the game keeps simulating behind it (nice moving-city
  // backdrop, and it means nothing needs restructuring to pause/resume), but
  // keyboard/touch input stays gated until the player presses Play.
  const [gameStarted, setGameStarted] = useState(false);
  const gameStartedRef = useRef(false);
  // Chosen on the start screen and fixed for the session: reload to switch.
  const [gameMode, setGameMode] = useState<GameMode>('career');
  const gameModeRef = useRef<GameMode>('career');
  useEffect(() => {
    gameModeRef.current = gameMode;
  }, [gameMode]);
  useEffect(() => {
    gameStartedRef.current = gameStarted;
  }, [gameStarted]);

  // Input states
  const keysRef = useRef<{ [key: string]: boolean }>({});
  const airBrakeWasPressedRef = useRef(false);
  // Analog steering from the touch wheel: -1..1 while held, null when the
  // wheel isn't being touched (steering then falls back to the A/D keys).
  const steerAxisRef = useRef<number | null>(null);
  const moveAxisRef = useRef<{ x: number; y: number } | null>(null);
  // Стик «куда ехать» (экранные оси); пока он выведен из мёртвой зоны, руль считается по нему.
  const headingAxisRef = useRef<{ x: number; y: number } | null>(null);
  const [keyboardSteer, setKeyboardSteer] = useState(0);

  // UI Reactive States (for HUD & Modals)
  const [streetName, setStreetName] = useState<string>('Главная Автобаза КАМАЗ');
  const [fps, setFps] = useState<number>(60);
  const [showFps, setShowFps] = useState<boolean>(preferencesRef.current.showFps ?? true);
  const [, setHudTick] = useState(0);
  const [carCount, setCarCount] = useState<number>(45);
  const [pedCount, setPedCount] = useState<number>(40);
  const [isNight, setIsNight] = useState<boolean>(preferencesRef.current.isNight);
  const [isMuted, setIsMuted] = useState<boolean>(preferencesRef.current.muted);
  const [volume, setVolume] = useState<number>(preferencesRef.current.volume ?? 1);
  const [zoom, setZoom] = useState<number>(preferencesRef.current.zoom);
  // The render loop reads these through refs. Putting them in the effect's
  // dependency list would tear down the WebGL renderer - and re-upload the
  // whole city texture - every time the player zooms or picks a mission.
  const zoomRef = useRef(preferencesRef.current.zoom);
  // The GPU renderer is created asynchronously, after the first isNight
  // effect has already run; the loop re-applies this every frame so a saved
  // night preference is not lost on load.
  const isNightRef = useRef(preferencesRef.current.isNight);
  const targetPoiRef = useRef<PointOfInterest | null>(null);

  const [activeMission, setActiveMission] = useState<Mission | null>(null);
  const [targetPoi, setTargetPoi] = useState<PointOfInterest | null>(null);

  // Modals
  const [showControlSettings, setShowControlSettings] = useState(false);
  const [showGarage, setShowGarage] = useState<boolean>(false);
  const [showMissions, setShowMissions] = useState<boolean>(false);
  const [showMultiplayer, setShowMultiplayer] = useState<boolean>(false);
  const [showChat, setShowChat] = useState<boolean>(false);
  const [showFullMap, setShowFullMap] = useState<boolean>(false);
  const [showPauseMenu, setShowPauseMenu] = useState<boolean>(false);
  const modalOpenRef = useRef(false);
  // Career stops the world while a fullscreen menu (Esc, map) is open.
  const simulationPausedRef = useRef(false);
  const showFullMapRef = useRef(false);
  const showGarageRef = useRef(false);
  const showMissionsRef = useRef(false);

  // Multiplayer UI State
  const [mpStatus, setMpStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const connectionHint = useConnectionHint(mpStatus, gameStarted && MODE_RULES[gameMode].multiplayer);
  const [mpRoomId, setMpRoomId] = useState<string>(preferencesRef.current.roomId || 'default');
  const [playerName, setPlayerName] = useState<string>(() => preferencesRef.current.playerName || randomDriverName());
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [remotePlayers, setRemotePlayers] = useState<RemotePlayer[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [feedEvents, setFeedEvents] = useState<FeedEvent[]>([]);

  // Pushes a toast onto the on-screen radio feed and schedules its own
  // removal — callers don't need to track timers themselves.
  const pushFeedEvent = useCallback((entry: Omit<FeedEvent, 'id' | 'ttl'>) => {
    const id = `feed_${Date.now()}_${Math.random()}`;
    const ttl = entry.type === 'chat' ? FEED_CHAT_TTL_MS : FEED_EVENT_TTL_MS;
    setFeedEvents((prev) => [...prev.slice(-4), { ...entry, id, ttl }]);
    sound.playNotification(entry.incoming ? 'incoming' : entry.type);
    setTimeout(() => {
      setFeedEvents((prev) => prev.filter((ev) => ev.id !== id));
    }, ttl);
  }, []);

  // Career is offline and sandbox has no economy; say so instead of a dead key.
  const notifyModeLocked = useCallback((what: 'missions' | 'multiplayer') => {
    pushFeedEvent({
      type: 'notice',
      playerId: 'system',
      name: 'Система',
      text: what === 'missions'
        ? 'Задания доступны только в режиме «Карьера»'
        : 'Мультиплеер доступен только в режиме «Песочница»',
    });
  }, [pushFeedEvent]);

  // Messages from other players that arrived while the chat was closed.
  const [unreadChat, setUnreadChat] = useState(0);
  const myPlayerIdRef = useRef<string | null>(null);
  const chatOpenRef = useRef(false);
  useEffect(() => {
    myPlayerIdRef.current = myPlayerId;
    setLocalChatPlayerId(myPlayerId ?? '');
  }, [myPlayerId]);
  useEffect(() => {
    chatOpenRef.current = showChat || showMultiplayer;
    if (showChat || showMultiplayer) setUnreadChat(0);
  }, [showChat, showMultiplayer]);

  // Cosmetic settings stay on this device only. Multiplayer identity remains
  // server-assigned; the saved nickname is merely a preferred display name.
  useEffect(() => {
    sound.setMuted(isMuted);
    sound.setVolume(volume);
    saveUserPreferences({
      muted: isMuted,
      volume,
      zoom,
      isNight,
      showFps,
      playerName,
      roomId: mpRoomId,
      vehicleType: playerVehicleRef.current.type,
      vehicleColor: playerVehicleRef.current.color,
    });
  }, [isMuted, volume, zoom, isNight, showFps, playerName, mpRoomId]);

  // Back to the start screen. The multiplayer effect below depends on
  // gameStarted, so the sandbox room is left by its cleanup. Career money
  // stays in memory (it is not saved anywhere yet), so nothing is lost until
  // the tab is closed.
  const exitToMainMenu = useCallback(() => {
    setShowPauseMenu(false);
    setShowFullMap(false);
    setShowGarage(false);
    setShowMissions(false);
    setShowMultiplayer(false);
    setShowChat(false);
    setShowControlSettings(false);
    // The world keeps simulating behind the start screen: don't leave the
    // player's car rolling into traffic.
    playerVehicleRef.current.speed = 0;
    setGameStarted(false);
  }, []);

  // Initialize Multiplayer Client — deferred until Play is pressed, so
  // sitting on the start screen doesn't spawn the player into the room for
  // everyone else to see standing still.
  useEffect(() => {
    if (!gameStarted || !MODE_RULES[gameMode].multiplayer) return;

    const mp = new MultiplayerClient(playerName, {
      onInit: (yourId, players, destructibles, spawn, assignedName) => {
        setMyPlayerId(yourId);
        setRemotePlayers(players);
        if (assignedName) {
          setPlayerName(assignedName);
          playerCharRef.current.name = assignedName;
          mp.playerName = assignedName;
        }
        // The authoritative server assigns a free multiplayer spawn. Apply it
        // before the game loop sends its first position update, otherwise all
        // fresh clients overwrite their reserved pads with the local default.
        if (spawn) {
          playerVehicleRef.current.x = spawn.x;
          playerVehicleRef.current.y = spawn.y;
          playerVehicleRef.current.angle = spawn.angle;
          playerCharRef.current.x = spawn.x;
          playerCharRef.current.y = spawn.y;
          playerCharRef.current.angle = spawn.angle;
        }
        // Sync destructible objects
        if (destructibles) {
          cityMapRef.current.destructibles.forEach((obj) => {
            if (destructibles[obj.id]?.destroyed) {
              obj.isDestroyed = true;
            }
          });
        }
      },
      onAuthoritativeState: (state) => {
        // The server only sends our own state back when it has resolved a
        // multiplayer collision. Apply a meaningful correction, while
        // ignoring the normal sub-pixel rounding in 20 Hz snapshots.
        const vehicle = playerVehicleRef.current;
        const dx = (state.x ?? vehicle.x) - vehicle.x;
        const dy = (state.y ?? vehicle.y) - vehicle.y;
        if (Math.hypot(dx, dy) > 8 || state.condition !== undefined && state.condition !== vehicle.health) {
          vehicle.x = state.x ?? vehicle.x;
          vehicle.y = state.y ?? vehicle.y;
          vehicle.angle = state.angle ?? vehicle.angle;
          vehicle.speed = state.speed ?? vehicle.speed;
          vehicle.health = state.condition ?? vehicle.health;
        }
      },
      // Only membership changes reach React. Position updates used to call
      // setState ~22 times per second per remote player, re-rendering the whole
      // app; the render loop reads positions straight off the client instead.
      onPlayerJoined: (player) => {
        setRemotePlayers((prev) => [...prev.filter((p) => p.id !== player.id), player]);
        pushFeedEvent({ type: 'join', playerId: player.id, name: player.name });
      },
      onPlayerLeft: (playerId) => {
        setRemotePlayers((prev) => {
          const left = prev.find((p) => p.id === playerId);
          if (left) pushFeedEvent({ type: 'leave', playerId: left.id, name: left.name });
          return prev.filter((p) => p.id !== playerId);
        });
        sound.clearRemotePlayerSounds(playerId);
        clearChatBubbles(playerId);
      },
      onObjectDestroyed: (objectId) => {
        const obj = cityMapRef.current.destructibles.find((d) => d.id === objectId);
        if (obj && !obj.isDestroyed) {
          obj.isDestroyed = true;
          physicsRef.current.spawnExplosionParticles(obj.x, obj.y, obj.type);
        }
      },
      onObjectRespawned: (objectId) => {
        const obj = cityMapRef.current.destructibles.find((d) => d.id === objectId);
        if (obj) {
          obj.isDestroyed = false;
        }
      },
      onChatMessage: (msg) => {
        addChatBubble(msg.playerId, msg.text);
        setChatMessages((prev) => [...prev.slice(-40), msg]);
        const fromOthers = msg.playerId !== myPlayerIdRef.current;
        if (fromOthers && !chatOpenRef.current) setUnreadChat((count) => count + 1);
        pushFeedEvent({ type: 'chat', playerId: msg.playerId, name: msg.name, text: msg.text, incoming: fromOthers });
      },
      onStatusChange: (status) => {
        setMpStatus(status);
        if (status !== 'connected') sound.clearAllRemoteSounds();
      },
      onError: (_code, message) => {
        pushFeedEvent({ type: 'chat', playerId: 'system', name: 'Сервер', text: message || 'Не удалось подключиться к комнате' });
      },
      onNameAssigned: (name) => {
        setPlayerName(name);
        playerCharRef.current.name = name;
      },
    });

    multiplayerRef.current = mp;
    // Ask the server to spawn us where we actually start locally (the depot),
    // not a hardcoded fallback point — otherwise the very first frame snaps
    // the player from the depot onto wherever that fallback landed.
    mp.connect(mpRoomId, {
      x: playerVehicleRef.current.x,
      y: playerVehicleRef.current.y,
      angle: playerVehicleRef.current.angle,
      vehicleType: playerVehicleRef.current.type,
      vehicleColor: playerVehicleRef.current.color,
    });

    return () => {
      mp.disconnect();
    };
  }, [gameStarted, gameMode]);

  // Update InVehicle ref
  useEffect(() => {
    inVehicleStateRef.current = inVehicle;
  }, [inVehicle]);

  // Global game shortcuts stay registered while a dialog is on screen, so
  // mirror that state in a ref for the stable keyboard listener below.
  useEffect(() => {
    modalOpenRef.current = showGarage || showMissions || showMultiplayer || showFullMap || showChat || showPauseMenu;
    showFullMapRef.current = showFullMap;
    showGarageRef.current = showGarage;
    showMissionsRef.current = showMissions;
    simulationPausedRef.current = isSimulationPaused(
      gameMode, showPauseMenu || showFullMap || showGarage || showMissions || showMultiplayer);
  }, [showGarage, showMissions, showMultiplayer, showFullMap, showChat, showPauseMenu, gameMode]);

  // Handle Keyboard Input
  useEffect(() => {
    const clearActiveInputs = () => {
      keysRef.current = {};
      steerAxisRef.current = null;
      moveAxisRef.current = null;
      headingAxisRef.current = null;
      setKeyboardSteer(0);
      playerVehicleRef.current.isHonking = false;
      sound.stopHorn();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!gameStartedRef.current) return; // Start screen still up — ignore game input

      // Un-mute Audio on first interaction
      sound.init();

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return; // Don't capture inputs when typing in chat
      }

      if (modalOpenRef.current) {
        if (!e.repeat && e.code === 'Escape') {
          setShowGarage(false);
          setShowMissions(false);
          setShowMultiplayer(false);
          setShowFullMap(false);
          setShowChat(false);
          setShowPauseMenu(false);
        } else if (
          !e.repeat &&
          (e.code === 'KeyM' || e.code === 'KeyG' || (e.code === 'KeyJ' && !e.ctrlKey))
        ) {
          // Each modal's shortcut also closes it, mirroring Escape — but if a
          // *different* modal is open, the key switches straight to its own
          // modal instead of requiring a close-then-reopen. Multiplayer has no
          // shortcut of its own, so it always yields to one here.
          const wasOpen =
            e.code === 'KeyM' ? showFullMapRef.current
            : e.code === 'KeyG' ? showGarageRef.current
            : showMissionsRef.current;
          setShowFullMap(!wasOpen && e.code === 'KeyM');
          setShowGarage(!wasOpen && e.code === 'KeyG');
          setShowMissions(!wasOpen && e.code === 'KeyJ' && MODE_RULES[gameModeRef.current].economy);
          setShowMultiplayer(false);
          setShowPauseMenu(false);
        }
        return;
      }

      if (!e.repeat && e.code === 'Escape') {
        // Esc with nothing open brings up the pause menu. Held keys are
        // dropped so the car does not keep driving into it.
        keysRef.current = {};
        setShowPauseMenu(true);
        return;
      }

      if (!e.repeat && e.code === 'Enter') {
        // Or this same key press lands in the chat line it just opened,
        // submits it empty and closes it again. It also keeps a focused HUD
        // button from being "clicked" by it.
        e.preventDefault();
        if (MODE_RULES[gameModeRef.current].multiplayer) setShowChat(true);
        else notifyModeLocked('multiplayer');
        return;
      }

      keysRef.current[e.code] = true;
      if (!e.repeat && (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'KeyD' || e.code === 'ArrowRight')) {
        setKeyboardSteer(
          (keysRef.current['KeyD'] || keysRef.current['ArrowRight'] ? 1 : 0) -
          (keysRef.current['KeyA'] || keysRef.current['ArrowLeft'] ? 1 : 0)
        );
      }

      // Browsers repeat keydown while a key is held. Movement should keep its
      // pressed state, but actions such as getting out, opening a modal or
      // switching lights must run once per physical press. Otherwise holding
      // E can immediately put the player back in the vehicle.
      if (e.repeat) return;

      // Handle Key Toggles
      if (e.code === 'KeyE') {
        toggleEnterExitVehicle();
      } else if (e.code === 'KeyL') {
        cycleHeadlights();
      } else if (e.code === 'KeyQ') {
        toggleTurnSignal('left');
      } else if (e.code === 'KeyZ') {
        toggleTurnSignal('right');
      } else if (e.code === 'KeyX') {
        toggleTurnSignal('hazard');
      } else if (e.code === 'KeyR') {
        repairVehicle();
      } else if (e.code === 'KeyT') {
        toggleDayNight();
      } else if (e.code === 'KeyM') {
        setShowFullMap((prev) => !prev);
      } else if (e.code === 'KeyG') {
        setShowGarage((prev) => !prev);
      } else if (e.code === 'KeyJ' && !e.ctrlKey) {
        // If in police/ambulance toggle siren, otherwise open missions
        const v = playerVehicleRef.current;
        if (inVehicleStateRef.current && (v.type === 'ambulance' || v.type === 'police')) {
          v.isSiren = !v.isSiren;
          sound.setSiren(v.isSiren);
        } else if (MODE_RULES[gameModeRef.current].economy) {
          setShowMissions((prev) => !prev);
        } else {
          notifyModeLocked('missions');
        }
      } else if (e.code === 'KeyH') {
        playerVehicleRef.current.isHonking = true;
        sound.startHorn(playerVehicleRef.current.type.startsWith('kamaz'));
      } else if (e.code === 'Minus') {
        setZoom((prev) => stepZoom(prev, -1));
      } else if (e.code === 'Equal') {
        setZoom((prev) => stepZoom(prev, 1));
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!gameStartedRef.current) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      keysRef.current[e.code] = false;
      if (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'KeyD' || e.code === 'ArrowRight') {
        setKeyboardSteer(
          (keysRef.current['KeyD'] || keysRef.current['ArrowRight'] ? 1 : 0) -
          (keysRef.current['KeyA'] || keysRef.current['ArrowLeft'] ? 1 : 0)
        );
      }

      if (e.code === 'KeyH') {
        playerVehicleRef.current.isHonking = false;
        sound.stopHorn();
      }
    };

    const handleWindowBlur = () => clearActiveInputs();
    const handleVisibilityChange = () => {
      if (document.hidden) clearActiveInputs();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Enter / Exit Vehicle Logic
  const toggleEnterExitVehicle = useCallback(() => {
    const v = playerVehicleRef.current;
    const char = playerCharRef.current;

    if (inVehicleStateRef.current) {
      // Exit vehicle. With nowhere to stand (walled in on every side) the
      // driver stays in and is told why.
      const spot = findExitSpot(v, cityMapRef.current.buildings);
      if (!spot) {
        pushFeedEvent({
          type: 'notice',
          playerId: 'system',
          name: 'Дверь не открыть',
          text: 'Выйти некуда: дверь упирается в стену. Отъедьте немного и попробуйте снова.',
        });
        return;
      }
      sound.playDoor();
      char.x = spot.x;
      char.y = spot.y;
      char.angle = v.angle;
      // Stepping out on a bridge deck leaves the driver on the deck.
      char.gradeLevel = v.gradeLevel;
      char.gradeZone = v.gradeZone;
      char.inVehicleId = null;
      v.speed = 0;
      setInVehicle(false);
    } else {
      const target = findEnterableVehicle(char, v, trafficRef.current.npcVehicles);
      if (!target) return;
      sound.playDoor();
      if (target !== v) {
        // Commandeer NPC vehicle! The previous one stays where it was left.
        playerVehicleRef.current = trafficRef.current.takeVehicle(v, target);
      }
      char.inVehicleId = target.id;
      setInVehicle(true);
    }
  }, [pushFeedEvent]);

  // Turn signal toggler
  const toggleTurnSignal = useCallback((sig: 'left' | 'right' | 'hazard') => {
    sound.playBlinkerClick();
    const v = playerVehicleRef.current;
    if (v.turnSignal === sig) {
      v.turnSignal = 'none';
    } else {
      v.turnSignal = sig;
    }
  }, []);

  // Headlights cycler
  const cycleHeadlights = useCallback(() => {
    sound.playBlinkerClick();
    const v = playerVehicleRef.current;
    v.headlights = (v.headlights + 1) % 3; // 0 -> 1 (low) -> 2 (high) -> 0
  }, []);

  // Repair vehicle
  // Service: charged by damage, refused when the car is intact or the
  // wallet is too light (the HUD button shows the price and greys out).
  const repairVehicle = useCallback(() => {
    const vehicle = playerVehicleRef.current;
    const char = playerCharRef.current;
    const bill = repairCost(vehicle.health, vehicle.maxHealth);
    const free = !MODE_RULES[gameModeRef.current].economy;
    if (bill === 0 || (!free && char.money < bill)) return;
    if (!free) char.money -= bill;
    vehicle.health = vehicle.maxHealth;
    sound.playReward();
  }, []);

  // Day/Night toggle
  const toggleDayNight = useCallback(() => {
    setIsNight((prev) => {
      const next = !prev;
      isNightRef.current = next;
      return next;
    });
  }, []);

  // Mouse wheel over the game zooms the camera. The listener sits on the game
  // canvas, so scrolling a list or the full map never moves the camera.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let carry = 0;
    const onWheel = (e: WheelEvent) => {
      // Ctrl + wheel (and a touchpad pinch) stays the browser's own zoom.
      if (e.ctrlKey || modalOpenRef.current) return;
      const wheel = wheelZoomStep(carry, e.deltaY, e.deltaMode);
      carry = wheel.carry;
      if (wheel.step !== 0) setZoom((prev) => stepZoom(prev, wheel.step));
    };
    canvas.addEventListener('wheel', onWheel, { passive: true });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  // Main 60 FPS Game Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let pixiRenderer: PixiGameRenderer | null = null;

    // Pixi's WebGL clear color is opaque black; revealing the canvas before
    // it has actually painted a frame reads as a black flash on every load.
    // Stays hidden until the render loop below sees pixiStatus flip to
    // 'rendered', then it's shown once and left alone.
    canvas.style.visibility = 'hidden';

    const probeCanvas = document.createElement('canvas');
    const webglAvailable = Boolean(
      probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl')
    );
    if (!webglAvailable) {
      setWebglUnavailable(true);
    } else {
      void import('./game/pixiRenderer').then(({ PixiGameRenderer }) => {
        if (disposed) return;
        pixiRenderer = new PixiGameRenderer(canvas);
        rendererRef.current = pixiRenderer;
        void pixiRenderer.ready.catch(() => setWebglUnavailable(true));
      }).catch(() => setWebglUnavailable(true));
    }

    let animationFrameId: number;
    let lastTime = performance.now();
    let frameCount = 0;
    let lastFpsUpdate = performance.now();
    let lastHudUpdate = performance.now();
    let lastPerformanceReport = performance.now();
    const simulation = new FixedStepAccumulator();
    // Bots move at the simulation rate but are drawn at the display rate.
    const vehiclePoses = new PoseInterpolator<VehicleInstance>();
    const pedestrianPoses = new PoseInterpolator<Pedestrian>((ped) => ped.state === 'indoors');
    let lastStreetName = streetName;
    const handleVehicleCrash = (
      firstVehicle: VehicleInstance,
      secondVehicle: VehicleInstance | undefined,
      impactSpeed: number,
      x: number,
      y: number
    ) => {
      trafficRef.current.handleVehicleCrash(firstVehicle, secondVehicle, impactSpeed, x, y);
      physicsRef.current.emitSparks(x, y, 20);
      physicsRef.current.emitDamageSmoke({ ...firstVehicle, x, y }, true);
      if (secondVehicle && !secondVehicle.isPlayer) {
        physicsRef.current.emitDamageSmoke({ ...secondVehicle, x, y }, true);
      }
    };

    let wasPaused = false;
    const loop = (now: number) => {
      const delta = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // FPS calculation
      frameCount++;
      if (now - lastFpsUpdate > 500) {
        setFps(Math.round((frameCount * 1000) / (now - lastFpsUpdate)));
        frameCount = 0;
        lastFpsUpdate = now;
      }
      // The simulation lives in refs for 60 FPS performance, so refresh only
      // the HUD-facing React tree at a steady 10 FPS. This keeps the speed
      // readout responsive without rerendering the whole app every frame.
      if (now - lastHudUpdate > 200) {
        setHudTick((tick) => tick + 1);
        setCarCount(trafficRef.current.npcVehicles.length);
        setPedCount(trafficRef.current.pedestrians.length);
        lastHudUpdate = now;
      }

      // Career pauses under fullscreen menus: nothing moves until they close.
      if (simulationPausedRef.current) {
        if (!wasPaused) {
          sound.stopEngine();
          sound.updateSkid(false);
          wasPaused = true;
        }
        animationFrameId = requestAnimationFrame(loop);
        return;
      }
      wasPaused = false;

      // Player input remains responsive at display rate. Expensive NPC
      // simulation below runs at a bounded fixed 30Hz instead.
      const keys = keysRef.current;
      const v = playerVehicleRef.current;
      const char = playerCharRef.current;
      const isCar = inVehicleStateRef.current;

      if (isCar) {
        const pedals = resolveKeyboardPedals(
          v.speed,
          Boolean(keys['KeyW'] || keys['ArrowUp']),
          Boolean(keys['KeyS'] || keys['ArrowDown']),
          Boolean(keys['Space']),
        );
        physicsRef.current.updatePlayerVehicle(
          v,
          {
            ...pedals,
            steerLeft: Boolean(keys['KeyA'] || keys['ArrowLeft']),
            steerRight: Boolean(keys['KeyD'] || keys['ArrowRight']),
            handbrake: Boolean(keys['ShiftLeft'] || keys['ShiftRight']),
            steerAxis: headingAxisRef.current && (headingAxisRef.current.x !== 0 || headingAxisRef.current.y !== 0)
              ? headingSteer(
                Math.atan2(headingAxisRef.current.y, headingAxisRef.current.x),
                v.angle,
                pedals.reverse || v.speed < -0.6,
              )
              : steerAxisRef.current,
          },
          delta,
          cityMapRef.current.surfaceAt(v.x, v.y, v.gradeLevel)
        );

        // Bridge decks and tunnels: track which level the truck is on and
        // keep it between the railings while it is up there.
        const gradeLocation = updateGradeLevel(cityMapRef.current.gradeStructures, v);
        const vehicleConfig = VEHICLE_CONFIGS[v.type] || VEHICLE_CONFIGS.sedan;
        const railContact = constrainVehicleToGradeStructure(gradeLocation, v, vehicleConfig.width / 2, vehicleConfig.length / 2)
          ?? constrainGroundToGradeStructures(cityMapRef.current.gradeStructures, v, vehicleConfig.width / 2, vehicleConfig.length / 2);
        if (railContact && railContact.impactSpeed > 2.5) {
          physicsRef.current.emitSparks(railContact.x, railContact.y, Math.min(18, Math.round(railContact.impactSpeed * 2)));
          sound.playCrash(Math.min(1, railContact.impactSpeed / 10));
          v.health = Math.max(0, v.health - Math.round((railContact.impactSpeed - 2.5) * 1.5));
        }

        // Synchronize engine sound pitch
        const isThrottle = pedals.throttle;
        const isKamaz = v.type.startsWith('kamaz');
        const isBraking = pedals.brake;
        if (isKamaz && isBraking && !airBrakeWasPressedRef.current) sound.playAirBrake();
        airBrakeWasPressedRef.current = isBraking;
        sound.updateEngine(Math.round(v.speed * 3.6), isThrottle, isKamaz);
      } else {
        physicsRef.current.updatePlayerCharacter(
          char,
          {
            up: Boolean(keys['KeyW'] || keys['ArrowUp']),
            down: Boolean(keys['KeyS'] || keys['ArrowDown']),
            left: Boolean(keys['KeyA'] || keys['ArrowLeft']),
            right: Boolean(keys['KeyD'] || keys['ArrowRight']),
            sprint: Boolean(keys['ShiftLeft'] || keys['ShiftRight']),
            moveAxis: moveAxisRef.current,
          },
          delta,
          cityMapRef.current.buildings
        );
        constrainWalkerToGradeStructure(updateGradeLevel(cityMapRef.current.gradeStructures, char), char);
        const walkerBody = { x: char.x, y: char.y, gradeLevel: char.gradeLevel };
        constrainGroundToGradeStructures(cityMapRef.current.gradeStructures, walkerBody, 8, 8);
        char.x = walkerBody.x;
        char.y = walkerBody.y;
        airBrakeWasPressedRef.current = false;
        sound.stopEngine();
      }

      const playerPos = isCar ? { x: v.x, y: v.y } : { x: char.x, y: char.y };
      const simulationStarted = performance.now();
      const simulationSteps = simulation.consume(delta, (simulationStep) => {
        // 30Hz is sufficient for NPC steering and collision response while
        // avoiding a CPU spike whenever the display refresh is higher.
        vehiclePoses.capture(trafficRef.current.npcVehicles);
        pedestrianPoses.capture(trafficRef.current.pedestrians);
        cityMapRef.current.updateTrafficLights(simulationStep);
        // The player's car is passed even while parked and empty: traffic and
        // walkers must see it, or they drive and walk straight into it.
        trafficRef.current.updateTraffic(simulationStep, v);
        trafficRef.current.updatePedestrians(simulationStep, playerPos.x, playerPos.y, isCar && v.isHonking, v, isCar ? v.type : null);
        // NPCs never use the ramps, so this only confirms they stay on the
        // ground when they drive under a bridge or over a tunnel.
        for (const npc of trafficRef.current.npcVehicles) {
          updateGradeLevel(cityMapRef.current.gradeStructures, npc);
        }

      // 4. Resolve Collisions (Vehicles vs Props vs Pedestrians vs Buildings)
        // The player's own vehicle stays a solid obstacle (and a valid crash
        // target) even after they step out of it and it's parked, not
        // dropped from the simulation entirely.
        physicsRef.current.resolveAllCollisions(
        [v, ...trafficRef.current.npcVehicles],
        cityMapRef.current.destructibles,
        trafficRef.current.pedestrians,
        cityMapRef.current.buildings,
        (propId) => {
          multiplayerRef.current?.sendObjectDestroyed(propId);
        },
        simulationStep,
        (event, firstVehicle, secondVehicle) => {
          handleVehicleCrash(
            firstVehicle,
            secondVehicle,
            event.impactSpeed,
            event.x,
            event.y
          );
        },
        (_ped, hitBy, impactSpeed) => {
          // Only the player's own vehicle is billed, and only in career.
          if (!hitBy.isPlayer || !MODE_RULES[gameModeRef.current].pedestrianPenalty) return;
          const charState = playerCharRef.current;
          const penalty = pedestrianHitPenalty(impactSpeed);
          // Money may go negative: debt is the point of the penalty. The
          // floor keeps the HUD from showing an absurd number after a pile-up.
          charState.money = Math.max(-100000, charState.money - penalty.fine);
          charState.reputation = Math.max(0, Math.min(MAX_REPUTATION, charState.reputation - penalty.reputation));
          pushFeedEvent({
            type: 'notice',
            playerId: 'system',
            name: 'Штраф',
            text: `Сбит пешеход: штраф ${penalty.fine.toLocaleString('ru-RU')} ₽, репутация ${Math.round(charState.reputation)}/${MAX_REPUTATION}`,
          });
        }
        );

        // Nobody integrates an empty car, so a bump must not leave it with a
        // speed: it would keep it for good and lurch on the next entry.
        if (!inVehicleStateRef.current) v.speed = 0;

        // Damage effects belong to the vehicle, not to the driver. Running
        // this in the fixed simulation keeps smoke and fire active while the
        // player is on foot as well as while NPC wrecks wait roadside.
        for (const vehicle of [v, ...trafficRef.current.npcVehicles]) {
          physicsRef.current.updateVehicleDamageEffects(vehicle, simulationStep);
        }

      // 5. Update Particles
        physicsRef.current.updateParticles(simulationStep);

      // 6. Update Missions & Check Arrival
        const missionResult = missionsRef.current.update(simulationStep);
        if (missionResult.failed) {
          setActiveMission(null);
          setTargetPoi(null);
        }

        const arrivalResult = missionsRef.current.checkZoneArrival(
        playerPos.x,
        playerPos.y,
        cityMapRef.current.pois
        );

        if (arrivalResult.reachedPickup && arrivalResult.pickupPoi) {
        sound.playReward();
        const active = missionsRef.current.activeMission;
        if (active) {
          const destPoi = cityMapRef.current.pois.find((p) => p.id === active.targetPoiId);
          setTargetPoi(destPoi || null);
        }
        }

        if (arrivalResult.completedMission) {
        sound.playReward();
        confetti({ particleCount: 120, spread: 70, origin: { y: 0.6 } });
        const interest = debtInterest(char.money);
        char.money += arrivalResult.completedMission.rewardMoney - interest;
        if (interest > 0) {
          pushFeedEvent({
            type: 'notice',
            playerId: 'system',
            name: 'Долг',
            text: `Проценты по долгу: ${interest.toLocaleString('ru-RU')} ₽`,
          });
        }
        char.xp += arrivalResult.completedMission.rewardXp;
        // Level up check
        if (char.xp >= char.level * 500) {
          char.level += 1;
          char.money += 10000;
        }
        setActiveMission(null);
        setTargetPoi(null);
        }

      // Auto-repair at Workshop
        const workshopPoi = cityMapRef.current.pois.find((p) => p.type === 'workshop');
        if (workshopPoi && isCar && v.health < 100) {
        const dWorkshop = Math.hypot(workshopPoi.x - v.x, workshopPoi.y - v.y);
        if (dWorkshop < Math.max(workshopPoi.width, workshopPoi.height) * 0.5) {
          v.health = Math.min(100, v.health + simulationStep * 25);
          if (Math.random() < 0.2) {
            physicsRef.current.spawnSparks(v.x, v.y);
          }
        }
        }
      });
      const simulationMs = performance.now() - simulationStarted;

      // 7. Update HUD Info (Street Name)
      const currentStreet = cityMapRef.current.getStreetNameAt(playerPos.x, playerPos.y, (isCar ? v : char).gradeLevel);
      if (currentStreet !== lastStreetName) {
        lastStreetName = currentStreet;
        setStreetName(currentStreet);
      }

      // 8. Multiplayer Telemetry Broadcast
      if (multiplayerRef.current && multiplayerRef.current.status === 'connected') {
        multiplayerRef.current.sendUpdate({
          x: isCar ? v.x : char.x,
          y: isCar ? v.y : char.y,
          angle: isCar ? v.angle : char.angle,
          speed: isCar ? v.speed : char.speed,
          steering: v.steeringAngle,
          inVehicle: isCar,
          vehicleType: v.type,
          vehicleColor: v.color,
          condition: v.health,
          headlights: v.headlights,
          turnSignal: v.turnSignal,
          isHonking: v.isHonking,
          isSiren: v.isSiren,
        });
      }

      // Reveal the canvas only once Pixi has actually painted a frame,
      // instead of showing its black WebGL clear color while it loads.
      // visibility:hidden (unlike display:none) still reports real layout
      // dimensions, so sizing below is accurate even before this reveal.
      if (canvas.style.visibility === 'hidden' && canvas.dataset.pixiStatus === 'rendered') {
        canvas.style.visibility = '';
      }

      // 9. Render Scene
      // Interpolated: the network stream is 20Hz, the display is not.
      const interpolatedRemotePlayers = multiplayerRef.current?.getInterpolatedPlayers() || [];

      // Spatialized horn/siren for remote players: volume falls off with
      // distance from the local player so a honk on the other side of the map
      // isn't as loud as one right next to you.
      const listenerX = isCar ? v.x : char.x;
      const listenerY = isCar ? v.y : char.y;
      interpolatedRemotePlayers.forEach((p) => {
        const dist = Math.hypot(p.x - listenerX, p.y - listenerY);
        const isKamaz = p.vehicleType?.startsWith('kamaz') ?? false;

        const hornFalloff = Math.max(0, 1 - dist / REMOTE_HORN_MAX_DIST);
        const hornVolume = REMOTE_HORN_BASE_VOLUME * hornFalloff * hornFalloff;
        sound.updateRemoteHorn(p.id, p.isHonking && p.inVehicle, isKamaz, hornVolume);

        const sirenFalloff = Math.max(0, 1 - dist / REMOTE_SIREN_MAX_DIST);
        const sirenVolume = REMOTE_SIREN_BASE_VOLUME * sirenFalloff * sirenFalloff;
        sound.updateRemoteSiren(p.id, p.isSiren && p.inVehicle, sirenVolume);
      });

      if (rendererRef.current) {
        // How far the display is into the next simulation step. The player is
        // not interpolated: it already moves every frame.
        const alpha = simulation.pendingSeconds / simulation.stepSeconds;
        rendererRef.current.zoom = zoomRef.current;
        rendererRef.current.isNightMode = isNightRef.current;
        rendererRef.current.frameDelta = delta;
        rendererRef.current.render(
          canvas.clientWidth || window.innerWidth,
          canvas.clientHeight || window.innerHeight,
          cityMapRef.current,
          v,
          char,
          isCar,
          vehiclePoses.interpolate(trafficRef.current.npcVehicles, alpha),
          interpolatedRemotePlayers,
          pedestrianPoses.interpolate(trafficRef.current.pedestrians, alpha),
          cityMapRef.current.destructibles,
          physicsRef.current.particles,
          physicsRef.current.skidMarks,
          targetPoiRef.current
        );
      }

      if (import.meta.env.DEV && now - lastPerformanceReport > 2000) {
        const renderer = rendererRef.current;
        if (renderer && 'getPerformanceStats' in renderer) {
          console.debug('[KAMAZ performance]', {
            simulationMs: Number(simulationMs.toFixed(2)),
            simulationSteps,
            ...renderer.getPerformanceStats(),
          });
        }
        lastPerformanceReport = now;
      }

      animationFrameId = requestAnimationFrame(loop);
    };

    animationFrameId = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(animationFrameId);
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
  }, []);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    isNightRef.current = isNight;
  }, [isNight]);

  useEffect(() => {
    targetPoiRef.current = targetPoi;
  }, [targetPoi]);

  // Handle Window Resize for Canvas
  useEffect(() => {
    const handleResize = () => {
      if (canvasRef.current) {
        // The canvas's own CSS layout size (w-full h-full) already tracks
        // the window; Pixi reads that and sizes its WebGL surface itself
        // (with the correct device pixel ratio), so it doesn't need this
        // effect to also poke canvas.width/height directly.
        rendererRef.current?.resize(window.innerWidth, window.innerHeight);
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Handle Select Vehicle from Garage
  const handleSelectGarageVehicle = (type: VehicleCategory, color: string) => {
    sound.playDoor();
    const current = playerVehicleRef.current;
    playerVehicleRef.current = {
      ...current,
      type,
      color,
      health: 100,
      turnSignal: 'none',
      isSiren: false,
    };
    saveUserPreferences({
      muted: isMuted,
      volume,
      zoom,
      isNight,
      showFps,
      playerName,
      roomId: mpRoomId,
      vehicleType: type,
      vehicleColor: color,
    });
    setInVehicle(true);
  };

  // Handle Start Mission
  const handleStartMission = (missionId: string) => {
    missionsRef.current.startMission(missionId);
    const m = missionsRef.current.activeMission;
    setActiveMission(m);
    if (m) {
      const poiId = missionsRef.current.missionStage === 'pickup' ? m.sourcePoiId : m.targetPoiId;
      const poi = cityMapRef.current.pois.find((p) => p.id === poiId);
      setTargetPoi(poi || null);

      // Auto switch to required vehicle type if needed
      if (m.requiredVehicleType && playerVehicleRef.current.type !== m.requiredVehicleType) {
        playerVehicleRef.current.type = m.requiredVehicleType;
        playerVehicleRef.current.color = VEHICLE_CONFIGS[m.requiredVehicleType].defaultColor;
      }
    }
  };

  // Handle Cancel Mission
  const handleCancelMission = () => {
    if (missionsRef.current.activeMission) {
      missionsRef.current.activeMission.status = 'available';
      missionsRef.current.activeMission = null;
      setActiveMission(null);
      setTargetPoi(null);
    }
  };

  // Handle Touch/Virtual inputs (pedals, handbrake, horn — discrete)
  const handleVirtualInput = (
    action: 'throttle' | 'brake' | 'handbrake' | 'horn' | 'reverse',
    active: boolean
  ) => {
    sound.init();
    const map: Record<string, string> = {
      throttle: 'KeyW',
      brake: 'Space',
      handbrake: 'ShiftLeft',
      horn: 'KeyH',
      reverse: 'KeyS',
    };
    const code = map[action];
    if (code) {
      keysRef.current[code] = active;
      if (action === 'horn') {
        playerVehicleRef.current.isHonking = active;
        if (active) sound.startHorn(playerVehicleRef.current.type.startsWith('kamaz'));
        else sound.stopHorn();
      }
    }
  };

  // Handle Touch steering wheel (analog, -1..1, or null when let go)
  const handleVirtualMove = (value: { x: number; y: number } | null) => {
    moveAxisRef.current = value;
  };

  const handleVirtualHeading = (value: { x: number; y: number } | null) => {
    headingAxisRef.current = value;
  };

  // Tabs on the fullscreen menus (Esc menu, map) switch between pages.
  // Locked tabs are disabled in the tab bar itself; the guard is a backstop.
  const openMenuTab = (tab: MenuTab) => {
    if (tab === 'missions' && !MODE_RULES[gameMode].economy) return;
    if (tab === 'online' && !MODE_RULES[gameMode].multiplayer) return;
    setShowPauseMenu(tab === 'pause');
    setShowFullMap(tab === 'map');
    setShowMissions(tab === 'missions');
    setShowGarage(tab === 'garage');
    setShowMultiplayer(tab === 'online');
  };

  const handleVirtualSteer = (value: number | null) => {
    steerAxisRef.current = value;
  };

  // Re-read on every HUD tick: shows the enter button only next to a car.
  const canEnterVehicle = !inVehicle
    && findEnterableVehicle(playerCharRef.current, playerVehicleRef.current, trafficRef.current.npcVehicles) !== null;

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-slate-950 select-none">
      {/* GPU (Pixi/WebGL) Canvas — the sole renderer now that the Canvas 2D
          fallback engine has been retired. */}
      <canvas ref={canvasRef} className="absolute inset-0 block w-full h-full cursor-crosshair" />

      {webglUnavailable && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950 text-center p-6 z-[100]">
          <div className="max-w-sm space-y-2">
            <p className="text-slate-100 font-bold text-lg">WebGL недоступен</p>
            <p className="text-slate-400 text-sm">
              Игре нужен WebGL для отрисовки. Обновите браузер, включите аппаратное ускорение
              или попробуйте другое устройство.
            </p>
          </div>
        </div>
      )}

      {/* Start screen: game keeps simulating behind it, input stays gated
          (see handleKeyDown/handleKeyUp) until Play is pressed */}
      {!gameStarted && !webglUnavailable && (
          <MainMenu
          isTouchDevice={isTouchDevice}
          isMuted={isMuted}
          volume={volume}
          onToggleMute={() => setIsMuted((current) => !current)}
            onVolumeChange={setVolume}
            showFps={showFps}
            onToggleFps={() => setShowFps((current) => !current)}
            playerName={playerName}
            onPlayerNameChange={setPlayerName}
          gameMode={gameMode}
          onGameModeChange={setGameMode}
          onPlay={() => {
            sound.init();
            gameModeRef.current = gameMode;
            setGameStarted(true);
            // Телефону сразу пробуем закрепить горизонталь (жест «Играть» это разрешает).
            if (isTouchDevice) void lockLandscape(document, screen);
          }}
        />
      )}

      {isTouchDevice && askToRotate && gameStarted && <RotateDeviceOverlay />}

      {/* Primary Game HUD (Exact match to screenshots) */}
      <HUD
        streetName={streetName}
        fps={fps}
        showFps={showFps}
        carCount={carCount}
        pedCount={pedCount}
        isNight={isNight}
        onToggleDayNight={toggleDayNight}
        isMuted={isMuted}
        onToggleMute={() => {
          setIsMuted((current) => !current);
        }}
        zoom={zoom}
        onZoomIn={() => setZoom((prev) => stepZoom(prev, 1))}
        onZoomOut={() => setZoom((prev) => stepZoom(prev, -1))}
        playerVehicle={inVehicle ? playerVehicleRef.current : null}
        playerChar={playerCharRef.current}
        inVehicle={inVehicle}
        cityMap={cityMapRef.current}
        trafficCars={trafficRef.current.npcVehicles}
        remotePlayers={remotePlayers}
        activeMission={activeMission}
        targetPoi={targetPoi}
        onOpenMap={() => setShowFullMap(true)}
        onOpenPauseMenu={() => setShowPauseMenu(true)}
        onOpenGarage={() => setShowGarage(true)}
        economy={MODE_RULES[gameMode].economy}
        multiplayer={MODE_RULES[gameMode].multiplayer}
        onOpenMissions={() => (MODE_RULES[gameMode].economy ? setShowMissions(true) : notifyModeLocked('missions'))}
        onOpenMultiplayer={() => (MODE_RULES[gameMode].multiplayer ? setShowChat(true) : notifyModeLocked('multiplayer'))}
        onRepairVehicle={repairVehicle}
        onOpenControlSettings={() => setShowControlSettings(true)}
        onToggleHeadlights={cycleHeadlights}
        onToggleTurnSignal={toggleTurnSignal}
        onToggleEnterExitVehicle={toggleEnterExitVehicle}
        canEnterVehicle={canEnterVehicle}
        multiplayerStatus={mpStatus}
        connectionHint={connectionHint}
        onlineCount={remotePlayers.length}
        isTouchDevice={isTouchDevice}
        feedEvents={feedEvents}
        roomId={mpRoomId}
        unreadChat={unreadChat}
        chatSlot={showChat && !showMultiplayer ? (
          <ChatOverlay
            status={mpStatus}
            onlineCount={remotePlayers.length}
            chatMessages={chatMessages}
            remotePlayers={remotePlayers}
            playerName={playerName}
            onSendChat={(text) => multiplayerRef.current?.sendChat(text)}
            onClose={() => setShowChat(false)}
            onOpenNetworkSettings={() => { setShowChat(false); setShowMultiplayer(true); }}
          />
        ) : null}
      />

      {/* Steering wheel on every device; pedals remain touch-only. */}
      {gameStarted && (
        <VirtualControls
          onInput={handleVirtualInput}
          onSteerChange={handleVirtualSteer}
          onMoveChange={handleVirtualMove}
          onHeadingChange={handleVirtualHeading}
          keyboardSteer={keyboardSteer}
          showPedals={isTouchDevice}
          inVehicle={inVehicle}
          onToggleEnterExit={toggleEnterExitVehicle}
          canEnterVehicle={canEnterVehicle}
          settingsOpen={showControlSettings}
          onSettingsOpenChange={setShowControlSettings}
        />
      )}

      {/* Modals */}
      {showGarage && (
        <GarageModal
          currentVehicleType={playerVehicleRef.current.type}
          currentColor={playerVehicleRef.current.color}
          economy={MODE_RULES[gameMode].economy}
          multiplayer={MODE_RULES[gameMode].multiplayer}
          onSelectVehicle={handleSelectGarageVehicle}
          onSelectTab={openMenuTab}
          onClose={() => setShowGarage(false)}
        />
      )}

      {showMissions && MODE_RULES[gameMode].economy && (
        <MissionsModal
          missions={missionsRef.current.missions}
          activeMission={activeMission}
          playerMoney={playerCharRef.current.money}
          playerLevel={playerCharRef.current.level}
          onStartMission={handleStartMission}
          economy={MODE_RULES[gameMode].economy}
          multiplayer={MODE_RULES[gameMode].multiplayer}
          onCancelMission={handleCancelMission}
          onSelectTab={openMenuTab}
          onClose={() => setShowMissions(false)}
        />
      )}

      {showMultiplayer && (
        <MultiplayerModal
          status={mpStatus}
          playerName={playerName}
          myPlayerId={myPlayerId}
          currentRoomId={mpRoomId}
          economy={MODE_RULES[gameMode].economy}
          multiplayer={MODE_RULES[gameMode].multiplayer}
          onSelectTab={openMenuTab}
          onJoinRoom={(roomId) => {
            setMpRoomId(roomId);
            multiplayerRef.current?.connect(roomId);
          }}
          remotePlayers={remotePlayers}
          chatMessages={chatMessages}
          onSendChat={(text) => {
            multiplayerRef.current?.sendChat(text);
          }}
          onClose={() => setShowMultiplayer(false)}
        />
      )}


      {showFullMap && (
        <FullMapModal
          playerX={inVehicle ? playerVehicleRef.current.x : playerCharRef.current.x}
          playerY={inVehicle ? playerVehicleRef.current.y : playerCharRef.current.y}
          playerAngle={inVehicle ? playerVehicleRef.current.angle : playerCharRef.current.angle}
          // The map extrapolates the marker from speed; while the world is
          // paused (career) the player stands still, so it must not drift.
          playerSpeed={isSimulationPaused(gameMode, true) ? 0
            : inVehicle ? playerVehicleRef.current.speed : playerCharRef.current.speed}
          cityMap={cityMapRef.current}
          trafficCars={trafficRef.current.npcVehicles}
          remotePlayers={remotePlayers}
          targetPoi={targetPoi}
          economy={MODE_RULES[gameMode].economy}
          multiplayer={MODE_RULES[gameMode].multiplayer}
          onOpenTab={openMenuTab}
          onClose={() => setShowFullMap(false)}
        />
      )}

      {showPauseMenu && (
        <PauseMenu
          modeTitle={MODE_LABELS[gameMode].title}
          paused={MODE_RULES[gameMode].pauseInMenu}
          economy={MODE_RULES[gameMode].economy}
          multiplayer={MODE_RULES[gameMode].multiplayer}
          isMuted={isMuted}
          volume={volume}
          showFps={showFps}
          isNight={isNight}
          onToggleMute={() => setIsMuted((current) => !current)}
          onVolumeChange={setVolume}
          onToggleFps={() => setShowFps((current) => !current)}
          onToggleDayNight={toggleDayNight}
          onOpenControlSettings={() => { setShowPauseMenu(false); setShowControlSettings(true); }}
          onSelectTab={openMenuTab}
          onClose={() => setShowPauseMenu(false)}
          onExitToMenu={exitToMainMenu}
        />
      )}
    </div>
  );
}
