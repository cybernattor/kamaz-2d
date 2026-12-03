import React, { useState } from 'react';
import { Mission, PlayerCharacter, PointOfInterest, RemotePlayer, VehicleInstance } from '../types';
import { VEHICLE_CONFIGS } from '../game/vehicleConfigs';
import {
  Volume2,
  VolumeX,
  Sun,
  Moon,
  ZoomIn,
  ZoomOut,
  Wrench,
  Users,
  MessageSquare,
  Car,
  Briefcase,
  ChevronDown,
  ChevronUp,
  CarFront,
  PersonStanding,
  TriangleAlert,
  Menu,
  Pause,
  X,
  SlidersHorizontal,
  ArrowLeft,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { Minimap } from './Minimap';
import { NetworkFeed, FeedEvent } from './NetworkFeed';
import { OnlinePanel } from './OnlinePanel';
import { ConnectionHintBanner } from './ConnectionHintBanner';
import type { ConnectionHint } from '../network/connectionHint';
import { CityMap } from '../game/cityMap';
import { formatRubles, repairCost } from '../game/repair';
import { CHIP_BTN, CHIP_IDLE, PANEL, TOOL_BTN, TOOL_GROUP, TOOL_KEY, TOOL_LABEL } from './ui';

interface HUDProps {
  /** Career: money and reputation matter. Sandbox: repairs are free, no wallet. */
  economy?: boolean;
  /** Whether the mode has a shared room: without one there is no online status to show. */
  multiplayer: boolean;
  streetName: string;
  fps: number;
  showFps: boolean;
  carCount: number;
  pedCount: number;
  isNight: boolean;
  onToggleDayNight: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  playerVehicle: VehicleInstance | null;
  playerChar: PlayerCharacter;
  inVehicle: boolean;
  cityMap: CityMap;
  trafficCars: VehicleInstance[];
  remotePlayers: RemotePlayer[];
  activeMission: Mission | null;
  targetPoi: PointOfInterest | null;
  onOpenMap: () => void;
  onOpenPauseMenu: () => void;
  onOpenGarage: () => void;
  onOpenMissions: () => void;
  onOpenMultiplayer: () => void;
  onRepairVehicle: () => void;
  onOpenControlSettings: () => void;
  onToggleHeadlights: () => void;
  onToggleTurnSignal: (signal: 'left' | 'right' | 'hazard') => void;
  onToggleEnterExitVehicle: () => void;
  /** On foot with a car in reach: otherwise the enter button is hidden. */
  canEnterVehicle: boolean;
  multiplayerStatus: 'disconnected' | 'connecting' | 'connected';
  /** Пояснение, если сервер долго не отвечает (просыпается или недоступен). */
  connectionHint: ConnectionHint;
  onlineCount: number;
  isTouchDevice: boolean;
  feedEvents: FeedEvent[];
  roomId: string;
  unreadChat: number;
  /** Open chat line; rendered in place of the feed so it sits exactly where chat lines appear. */
  chatSlot?: React.ReactNode;
}

const TOP_BTN =
  'flex h-11 w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-semibold leading-none cursor-pointer select-none';

const QUICK_BTN =
  'flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-semibold leading-none shadow-lg cursor-pointer select-none';

/** Touch buttons float straight over the game, so they carry the panel surface. */
const TOUCH_IDLE = 'border-white/10 bg-slate-950/85 text-slate-200';
const TOUCH_MENU_BTN = `${TOOL_BTN} min-h-11 bg-white/5`;

/**
 * The camera keeps the player in the middle of the screen. On a landscape phone
 * the mission card reaches that height, so it has to end left of the vehicle.
 */
const TOUCH_MISSION_WIDTH = 'max-w-sm landscape:max-w-[min(15rem,34vw)]';

const SIGNAL_ON = 'border-amber-400 bg-amber-400 text-slate-950 animate-pulse';

/** Keyboard reference shown by the controls legend. */
const CONTROL_HELP: [string, string][] = [
  ['W / ↑', 'Газ'],
  ['A / D', 'Руль'],
  ['S', 'Задний ход'],
  ['Space / ↓', 'Тормоз'],
  ['Shift', 'Ручник, дрифт'],
  ['E', 'Сесть или выйти'],
  ['Q / Z', 'Поворотники'],
  ['X', 'Аварийка'],
  ['H', 'Гудок'],
  ['L', 'Фары'],
  ['J', 'Сирена (скорая, ДПС)'],
  ['R', 'Починить машину'],
  ['T', 'День или ночь'],
  ['Колесо, - / =', 'Масштаб'],
];

/**
 * Dashboard tell-tale for the headlamps, as on a real instrument cluster:
 * low beam is a green lamp with rays angled down, high beam a blue lamp with
 * straight rays. Reads at a glance without the text label on small screens.
 */
const BeamIcon: React.FC<{ mode: number; className?: string }> = ({ mode, className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    <path d="M13 5c4.2 0 7 3.1 7 7s-2.8 7-7 7z" fill={mode > 0 ? 'currentColor' : 'none'} fillOpacity={0.25} />
    {mode === 2 ? (
      <path d="M9.5 7.5H3.5M9.5 12H3.5M9.5 16.5H3.5" />
    ) : (
      <path d="M9.5 7.5L3.5 9.5M9.5 12L3.5 14M9.5 16.5L3.5 18.5" />
    )}
  </svg>
);

const headlightLabel = (mode: number | undefined) =>
  mode === 2 ? 'Дальний свет' : mode === 1 ? 'Ближний свет' : 'Фары выключены';

const headlightTone = (mode: number | undefined) =>
  mode === 2
    ? 'bg-blue-950 text-blue-300 border-blue-500 shadow-[0_0_12px_-2px_rgba(59,130,246,0.6)]'
    : mode === 1
    ? 'bg-emerald-950 text-emerald-300 border-emerald-500 shadow-[0_0_12px_-2px_rgba(16,185,129,0.5)]'
    : null;

export const HUD: React.FC<HUDProps> = ({
  streetName,
  fps,
  showFps,
  carCount,
  pedCount,
  isNight,
  onToggleDayNight,
  isMuted,
  onToggleMute,
  zoom,
  onZoomIn,
  onZoomOut,
  playerVehicle,
  playerChar,
  inVehicle,
  cityMap,
  trafficCars,
  remotePlayers,
  activeMission,
  targetPoi,
  onOpenMap,
  onOpenPauseMenu,
  economy = true,
  multiplayer,
  onOpenGarage,
  onOpenMissions,
  onOpenMultiplayer,
  onRepairVehicle,
  onOpenControlSettings,
  onToggleHeadlights,
  onToggleTurnSignal,
  onToggleEnterExitVehicle,
  canEnterVehicle,
  multiplayerStatus,
  connectionHint,
  onlineCount,
  isTouchDevice,
  feedEvents,
  roomId,
  unreadChat,
  chatSlot,
}) => {
  // Speedometer calculation
  const speedKmH = playerVehicle ? Math.round(Math.abs(playerVehicle.speed) * 3.6) : Math.round(playerChar.speed * 3.6);
  const gear = !playerVehicle
    ? 'FOOT'
    : playerVehicle.speed < -0.2
    ? 'R'
    : Math.abs(playerVehicle.speed) < 0.2
    ? 'P'
    : 'D';

  const vehicleConfig = playerVehicle ? VEHICLE_CONFIGS[playerVehicle.type] : null;
  const condition = playerVehicle ? Math.round(playerVehicle.health) : Math.round(playerChar.health);

  // Distance to Mission Target
  let distToTarget = 0;
  if (targetPoi) {
    const px = inVehicle && playerVehicle ? playerVehicle.x : playerChar.x;
    const py = inVehicle && playerVehicle ? playerVehicle.y : playerChar.y;
    distToTarget = Math.round(Math.hypot(targetPoi.x - px, targetPoi.y - py));
  }

  const secondsLeft = activeMission?.currentSeconds;
  const missionTimer = secondsLeft !== undefined && (
    <span className="flex items-center gap-1 font-mono text-[11px] tabular-nums text-amber-300">
      <Clock className="h-3 w-3" aria-hidden="true" />
      {Math.floor(secondsLeft / 60)}:{String(Math.floor(secondsLeft % 60)).padStart(2, '0')}
    </span>
  );

  // Controls legend starts collapsed to a one-line strip — the full key
  // reference is a click away instead of permanently eating a fifth of the
  // screen's height.
  const [showControlsHelp, setShowControlsHelp] = useState(false);

  // On touch, every instrument/action that used to live in a tall bottom
  // "instrument pod" has moved into the compact quickbar right under the
  // top bar (see hud-touch-quickbar below) - the bottom band renders
  // nothing at all for touch now, so the on-screen wheel/pedals (a
  // separately-positioned fixed layer) never compete with HUD chrome for
  // the same strip of screen. Only a small gap is kept so toast messages
  // don't visually kiss the pedals.
  const [showMenu, setShowMenu] = useState(false);

  // Service station pricing: the repair button shows the bill for the
  // current damage and greys out when the car is intact or you can't pay.
  const repairBill = playerVehicle ? repairCost(playerVehicle.health, playerVehicle.maxHealth) : 0;
  const needsRepair = repairBill > 0;
  const repairPrice = economy ? repairBill : 0;
  const repairDisabled = !needsRepair || (economy && playerChar.money < repairBill);
  const repairTitle = !needsRepair
    ? 'Машина цела'
    : !economy
      ? 'Ремонт бесплатно'
      : playerChar.money < repairBill
        ? `Не хватает денег: ${formatRubles(repairBill)}`
        : `Ремонт: ${formatRubles(repairBill)}`;

  return (
    <div
      id="game-hud-root"
      className="absolute inset-0 pointer-events-none flex flex-col justify-between gap-1.5 select-none overflow-hidden font-sans"
      style={{
        paddingTop: `max(env(safe-area-inset-top), ${isTouchDevice ? '0.5rem' : '0.625rem'})`,
        paddingRight: `max(env(safe-area-inset-right), ${isTouchDevice ? '0.5rem' : '0.625rem'})`,
        paddingBottom: `max(env(safe-area-inset-bottom), ${isTouchDevice ? '1rem' : '0.625rem'})`,
        paddingLeft: `max(env(safe-area-inset-left), ${isTouchDevice ? '0.5rem' : '0.625rem'})`,
      }}
    >
      {/* 1. TOP STATUS BAR — a single compact row; the minimap reserves space on the right */}
      <div id="hud-top-bar" className="relative w-full">
        {isTouchDevice ? (
          <div className="flex flex-wrap items-center gap-1.5 pr-[134px]">
            {/* Скорость и быстрые кнопки стоят в одном ряду с навигацией (от ~835 px). Уже
                они уходят вниз вместе, одной второй строкой, а не рассыпаются по двум. */}
            <div className={`pointer-events-auto flex w-fit items-center ${PANEL}`}>
                          <div className="flex items-center gap-1 px-1 py-1 shrink-0">
                <button
                  id="btn-open-garage"
                  onClick={() => { setShowMenu(false); onOpenGarage(); }}
                  className={`${TOP_BTN} ${TOUCH_IDLE}`}
                  aria-label="Открыть гараж"
                >
                  <Car className="h-4 w-4" aria-hidden="true" />
                  <span>Гараж</span>
                </button>
                <button
                  id="btn-open-missions"
                  onClick={() => { setShowMenu(false); onOpenMissions(); }}
                  className={`${TOP_BTN} ${TOUCH_IDLE}`}
                  aria-label="Открыть задания"
                >
                  <Briefcase className="h-4 w-4" aria-hidden="true" />
                  <span>Задания</span>
                </button>
                <button
                  id="btn-open-multiplayer"
                  onClick={() => { setShowMenu(false); onOpenMultiplayer(); }}
                  className={`${TOP_BTN} ${TOUCH_IDLE} relative ${multiplayer ? '' : 'opacity-50'}`}
                  aria-label="Открыть чат"
                >
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  <span>Чат{multiplayerStatus === 'connected' ? ` ${onlineCount + 1}` : ''}</span>
                  {unreadChat > 0 && (
                    <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-4 text-white animate-pulse">
                      {unreadChat > 9 ? '9+' : unreadChat}
                    </span>
                  )}
                </button>
                <button
                  id="btn-touch-menu"
                  onClick={() => setShowMenu((v) => !v)}
                  className={`${TOP_BTN} ${TOUCH_IDLE}`}
                  aria-label={showMenu ? 'Закрыть меню' : 'Открыть меню'}
                  aria-expanded={showMenu}
                >
                  {showMenu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                  <span>Меню</span>
                </button>
              </div>
            </div>
            <div id="hud-touch-readout" className="flex flex-wrap items-center gap-1.5">
              <div className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap px-2.5 py-1 font-mono tabular-nums ${PANEL}`}>
                <span className="text-base font-bold text-white">{speedKmH}</span>
                <span className="text-[10px] text-slate-500">км/ч</span>
                <span className="h-3 w-px bg-slate-700 mx-0.5" />
                <span className="text-xs font-bold text-slate-200">{gear}</span>
                <span className="h-3 w-px bg-slate-700 mx-0.5" />
                <span className={`text-xs font-bold ${condition > 60 ? 'text-emerald-400' : condition > 30 ? 'text-amber-400' : 'text-rose-500'}`}>
                  {condition}%
                </span>
                <span className="h-3 w-px bg-slate-700 mx-0.5" />
                {economy && <span className="text-[11px] font-bold text-emerald-300">{formatRubles(playerChar.money)}</span>}
                {economy && <span className="text-[11px] font-bold text-slate-200" title="Репутация">★{Math.round(playerChar.reputation)}</span>}
                {showFps && <span className="text-[10px] text-slate-500">{fps}</span>}
              </div>

              {inVehicle && (
                <div id="hud-touch-vehicle-actions" className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1">
                  <button
                    id="btn-turn-left"
                    onClick={() => onToggleTurnSignal('left')}
                    className={`${QUICK_BTN} ${
                      playerVehicle?.turnSignal === 'left'
                        ? SIGNAL_ON
                        : TOUCH_IDLE
                    }`}
                    aria-label="Левый поворотник"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    <span>Лево</span>
                  </button>
                  <button
                    id="btn-turn-right"
                    onClick={() => onToggleTurnSignal('right')}
                    className={`${QUICK_BTN} ${
                      playerVehicle?.turnSignal === 'right'
                        ? SIGNAL_ON
                        : TOUCH_IDLE
                    }`}
                    aria-label="Правый поворотник"
                  >
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    <span>Право</span>
                  </button>
                  <button
                    id="btn-hazard-lights"
                    onClick={() => onToggleTurnSignal('hazard')}
                    className={`${QUICK_BTN} ${
                      playerVehicle?.turnSignal === 'hazard'
                        ? 'hazard-active bg-red-950 text-red-100 border-red-400'
                        : TOUCH_IDLE
                    }`}
                    aria-label="Аварийка"
                  >
                    <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                    <span>Авария</span>
                  </button>
                  <button
                    id="btn-toggle-headlights"
                    onClick={onToggleHeadlights}
                    className={`${QUICK_BTN} ${
                      headlightTone(playerVehicle?.headlights) ?? TOUCH_IDLE
                    }`}
                    aria-label={`Фары: ${headlightLabel(playerVehicle?.headlights)}`}
                  >
                    <BeamIcon mode={playerVehicle?.headlights ?? 0} className="h-4 w-4" />
                    <span>{playerVehicle?.headlights === 2 ? 'Дальний' : playerVehicle?.headlights === 1 ? 'Ближний' : 'Фары'}</span>
                  </button>
                  <button
                    id="btn-repair-car"
                    onClick={onRepairVehicle}
                    disabled={repairDisabled}
                    className={`${QUICK_BTN} ${TOUCH_IDLE} disabled:opacity-40`}
                    aria-label={`Ремонт авто. ${repairTitle}`}
                  >
                    <Wrench className="h-4 w-4" aria-hidden="true" />
                    <span>{repairPrice > 0 ? formatRubles(repairPrice) : 'Ремонт'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
        <div className="flex items-start justify-between gap-2 pr-[126px]">
          <div className="flex min-w-0 items-start gap-2">
          {/* Where you are. The counters are diagnostics, so they follow the FPS setting. */}
          <div className={`${TOOL_GROUP} min-w-0 flex-col !items-start justify-center px-3`}>
            <span id="hud-street-name" title={streetName} className="max-w-full truncate font-display text-sm font-semibold leading-tight text-white">
              {streetName}
            </span>
            {showFps && (
              <span id="hud-debug-stats" className="flex max-w-full items-center gap-2.5 overflow-hidden whitespace-nowrap font-mono text-[10px] leading-tight tabular-nums text-slate-400">
                <span>{fps} FPS</span>
                <span className="inline-flex items-center gap-1" title="Машин в городе" aria-label={`${carCount} машин`}>
                  <CarFront className="h-3 w-3" aria-hidden="true" /> {carCount}
                </span>
                <span className="inline-flex items-center gap-1" title="Пешеходов в городе" aria-label={`${pedCount} пешеходов`}>
                  <PersonStanding className="h-3 w-3" aria-hidden="true" /> {pedCount}
                </span>
              </span>
            )}
          </div>
          {/* Деньги и репутация только в Карьере; в Песочнице кошелька нет. */}
          {economy && (
            <div id="hud-wallet" className={`${TOOL_GROUP} shrink-0 gap-3 px-3 font-mono text-sm font-bold tabular-nums`} title="Баланс и репутация">
              <span className="text-emerald-300">{formatRubles(playerChar.money)}</span>
              <span className="text-amber-300">★{Math.round(playerChar.reputation)}</span>
            </div>
          )}
          </div>

          <div className="flex shrink-0 items-start gap-2">
            <nav aria-label="Разделы игры" className={TOOL_GROUP}>
              <button id="btn-open-garage" onClick={onOpenGarage} className={TOOL_BTN} title="Гараж [G]" aria-label="Открыть гараж">
                <Car className="h-4 w-4" aria-hidden="true" />
                <span className={TOOL_LABEL}>Гараж</span>
                <kbd className={TOOL_KEY}>G</kbd>
              </button>
              {/* Dimmed, not hidden, where the mode has no missions: a click explains why. */}
              <button
                id="btn-open-missions"
                onClick={onOpenMissions}
                className={`${TOOL_BTN} ${economy ? '' : 'opacity-50'}`}
                title={economy ? 'Задания [J]' : 'Задания есть только в «Карьере»'}
                aria-label="Открыть задания"
              >
                <Briefcase className="h-4 w-4" aria-hidden="true" />
                <span className={TOOL_LABEL}>Задания</span>
                <kbd className={TOOL_KEY}>J</kbd>
              </button>
              <button
                id="btn-open-multiplayer"
                onClick={onOpenMultiplayer}
                className={`${TOOL_BTN} ${multiplayer ? '' : 'opacity-50'}`}
                title={!multiplayer ? 'Чат есть только в «Песочнице»' : multiplayerStatus === 'connected' ? `Чат — онлайн (${onlineCount + 1}) [Enter]` : 'Открыть чат [Enter]'}
                aria-label="Открыть чат"
              >
                <span className="relative">
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                  {multiplayerStatus === 'connected' && (
                    <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-slate-950 bg-emerald-400" aria-hidden="true" />
                  )}
                </span>
                <span className={TOOL_LABEL}>Чат</span>
                {unreadChat > 0 ? (
                  <span className="min-w-4 rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-4 text-white">
                    {unreadChat > 9 ? '9+' : unreadChat}
                  </span>
                ) : (
                  <kbd className={TOOL_KEY}>Enter</kbd>
                )}
              </button>
            </nav>

            <div role="group" aria-label="Настройки" className={TOOL_GROUP}>
              <button
                id="btn-toggle-day-night"
                onClick={onToggleDayNight}
                className={TOOL_BTN}
                title={isNight ? 'Ночь — переключить [T]' : 'День — переключить [T]'}
                aria-label="Переключить день или ночь"
              >
                {isNight ? <Moon className="h-4 w-4" aria-hidden="true" /> : <Sun className="h-4 w-4" aria-hidden="true" />}
              </button>
              <button
                id="btn-toggle-audio"
                onClick={onToggleMute}
                className={TOOL_BTN}
                title={isMuted ? 'Звук выключен — включить' : 'Звук включён — выключить'}
                aria-label="Переключить звук"
              >
                {isMuted ? <VolumeX className="h-4 w-4 text-rose-400" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
              </button>
              <span className="mx-1 h-4 w-px bg-white/10" aria-hidden="true" />
              <button id="btn-zoom-out" onClick={onZoomOut} className={TOOL_BTN} title="Уменьшить [-]" aria-label="Отдалить камеру">
                <ZoomOut className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="w-9 text-center font-mono text-[11px] tabular-nums text-slate-400">{Math.round(zoom * 100)}%</span>
              <button id="btn-zoom-in" onClick={onZoomIn} className={TOOL_BTN} title="Увеличить [+]" aria-label="Приблизить камеру">
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="mx-1 h-4 w-px bg-white/10" aria-hidden="true" />
              <button id="btn-open-pause-menu" onClick={onOpenPauseMenu} className={TOOL_BTN} title="Меню [Esc]" aria-label="Открыть меню игры">
                <Menu className="h-4 w-4" aria-hidden="true" />
                <kbd className={TOOL_KEY}>Esc</kbd>
              </button>
            </div>
          </div>
        </div>
        )}

        {/* Top Right: Minimap Radar */}
        <div className="pointer-events-auto absolute top-0 right-0">
          <Minimap
            playerX={inVehicle && playerVehicle ? playerVehicle.x : playerChar.x}
            playerY={inVehicle && playerVehicle ? playerVehicle.y : playerChar.y}
            playerAngle={inVehicle && playerVehicle ? playerVehicle.angle : playerChar.angle}
            playerSpeed={inVehicle && playerVehicle ? playerVehicle.speed : playerChar.speed}
            cityMap={cityMap}
            trafficCars={trafficCars}
            remotePlayers={remotePlayers}
            targetPoi={targetPoi}
            onOpenFullMap={onOpenMap}
          />
        </div>

        {isTouchDevice && showMenu && (
          <div
            id="hud-touch-menu"
            className={`pointer-events-auto absolute left-0 top-full z-30 mt-1 flex max-w-[calc(100%-134px)] flex-wrap items-center gap-1.5 p-1.5 ${PANEL}`}
          >
            <button
              id="btn-open-pause-menu"
              onClick={() => { setShowMenu(false); onOpenPauseMenu(); }}
              className={TOUCH_MENU_BTN}
              aria-label="Открыть меню игры"
            >
              <Pause className="w-4 h-4" />
              <span className="text-[10px] font-bold">Пауза</span>
            </button>
            <button
              id="btn-control-settings"
              onClick={() => { setShowMenu(false); onOpenControlSettings(); }}
              className={TOUCH_MENU_BTN}
              aria-label="Настройки управления"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className="text-[10px] font-bold">Управление</span>
            </button>
            <button
              id="btn-toggle-day-night"
              onClick={onToggleDayNight}
              className={`${TOUCH_MENU_BTN} min-w-11`}
              title={isNight ? 'Ночь — переключить [T]' : 'День — переключить [T]'}
              aria-label="Переключить день или ночь"
            >
              {isNight ? <Moon className="w-3.5 h-3.5 text-indigo-400" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
            </button>

            <button
              id="btn-toggle-audio"
              onClick={onToggleMute}
              className={`${TOUCH_MENU_BTN} min-w-11`}
              title={isMuted ? 'Звук выключен — включить' : 'Звук включён — выключить'}
              aria-label="Переключить звук"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            </button>

            <div className="flex items-center rounded-lg bg-white/5">
              <button
                id="btn-zoom-out"
                onClick={onZoomOut}
                className={`${TOOL_BTN} min-h-11 min-w-11`}
                title="Уменьшить [-]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="hidden sm:inline text-[10px] font-mono text-slate-400 px-0.5">{Math.round(zoom * 100)}%</span>
              <button
                id="btn-zoom-in"
                onClick={onZoomIn}
                className={`${TOOL_BTN} min-h-11 min-w-11`}
                title="Увеличить [+]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

          </div>
        )}
      </div>

      {/* 2. MIDDLE AREA (Active Mission HUD Overlay) */}
      {activeMission && (
        <div className={`flex w-full ${isTouchDevice ? 'pr-[134px]' : ''}`}>
          <div
            id="active-mission-hud-card"
            className={`pointer-events-auto w-full border-l-2 !border-l-cyan-400 px-3 py-2 ${isTouchDevice ? TOUCH_MISSION_WIDTH : 'sm:max-w-sm'} ${PANEL}`}
          >
            {/* Touch drops the caption row: every line of height pushes the card into the controls. */}
            {!isTouchDevice && (
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-[11px] font-semibold uppercase tracking-widest text-slate-400">Задание</span>
                {missionTimer}
              </div>
            )}

            <h4 className={`text-sm font-bold leading-tight text-white ${isTouchDevice ? 'line-clamp-2' : 'truncate'}`}>{activeMission.titleRu}</h4>

            <div className="flex items-center justify-between gap-2 pt-0.5 font-mono text-xs tabular-nums">
              <span className="font-bold text-emerald-400">
                +{activeMission.rewardMoney.toLocaleString()} ₽
              </span>
              {isTouchDevice && missionTimer}
              {targetPoi && <span className="text-slate-300">{distToTarget} м</span>}
            </div>
          </div>
        </div>
      )}

      {/* Radio feed: chat lines + join/leave, directly above the controls
          legend so it never overlaps it or the minimap regardless of screen size */}
      <div className={`pointer-events-none mt-auto mb-1 w-full flex flex-col gap-1.5 ${isTouchDevice ? 'pb-28' : ''}`}>
        {multiplayer && <ConnectionHintBanner hint={connectionHint} />}
        {chatSlot ?? <NetworkFeed events={feedEvents} />}
        {/* Touch layouts keep the bottom strip free for the wheel/pedals;
            they use the top-bar chat button instead. */}
        {multiplayer && !isTouchDevice && (
          <OnlinePanel
            status={multiplayerStatus}
            roomId={roomId}
            remotePlayers={remotePlayers}
            isTouchDevice={isTouchDevice}
            unreadChat={unreadChat}
            onOpenChat={onOpenMultiplayer}
          />
        )}
      </div>

      {/* 3. BOTTOM ROW: Controls Legend (Left) + Driving Instrument Pod (Right)
          Desktop only - on touch this whole block (and the tall instrument
          pod that used to collide with the wheel/pedals) is replaced by the
          compact hud-touch-quickbar above, keeping the bottom strip clear
          for the on-screen driving controls. */}
      {!isTouchDevice && (
      <div
        id="hud-bottom-row"
        className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-2 w-full pointer-events-auto"
      >
        {/* Bottom-Left Controls Helper — collapsed to one line by default;
            the full key reference is a click away instead of a permanent
            block of space. */}
        <div
          id="hud-controls-legend"
          className={`ml-28 w-[calc(100%-7rem)] text-[11px] text-slate-300 sm:ml-32 sm:w-full sm:max-w-md ${PANEL}`}
        >
          <button
            id="btn-toggle-controls-legend"
            onClick={() => setShowControlsHelp((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 focus-visible:outline-2 focus-visible:outline-cyan-400"
            aria-expanded={showControlsHelp}
          >
            <span className="flex min-w-0 items-center gap-2 truncate text-left">
              <span className="shrink-0 font-display text-xs font-semibold uppercase tracking-widest text-white">Управление</span>
              {!showControlsHelp && (
                <span className="truncate text-slate-400">
                  <kbd className={TOOL_KEY}>W</kbd> газ <kbd className={TOOL_KEY}>S</kbd> назад <kbd className={TOOL_KEY}>Space</kbd> тормоз
                </span>
              )}
            </span>
            {showControlsHelp ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <ChevronUp className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
          </button>

          {showControlsHelp && (
            <dl className="grid max-h-40 grid-cols-2 gap-x-3 gap-y-1.5 overflow-y-auto border-t border-white/10 px-3 py-2.5 sm:max-h-none">
              {CONTROL_HELP.map(([key, label]) => (
                <div key={key} className="flex items-center gap-2">
                  <dt><kbd className={TOOL_KEY}>{key}</kbd></dt>
                  <dd className="truncate">{label}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {/* Bottom-Right Driving Actions + Instrument Pod */}
        <div className="flex flex-col items-stretch gap-1.5 w-full sm:w-80 max-w-full">
          {(inVehicle || canEnterVehicle) && (
            <div className={`${TOOL_GROUP} self-end`}>
              <button id="btn-enter-exit-vehicle" onClick={onToggleEnterExitVehicle} className={TOOL_BTN}>
                <Car className="h-4 w-4" aria-hidden="true" />
                <span className="text-xs font-semibold">{inVehicle ? 'Выйти' : 'Сесть'}</span>
                <kbd className={TOOL_KEY}>E</kbd>
              </button>
            </div>
          )}

          <div id="hud-instrument-pod" className={`w-full space-y-2 p-2.5 ${PANEL}`}>
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
              <div className="flex items-baseline gap-1">
                <span className="font-mono text-3xl font-bold tabular-nums text-white">{speedKmH}</span>
                <span className="whitespace-nowrap text-[11px] text-slate-400">км/ч</span>
              </div>
              <div className="min-w-0 text-right">
                <div className="truncate font-display text-sm font-semibold text-white">
                  {vehicleConfig ? vehicleConfig.nameRu : playerChar.name}
                </div>
                <div className="text-[11px] text-slate-400">
                  Передача <span className="font-mono font-bold text-white">{gear}</span>
                </div>
              </div>
            </div>

            {/* Condition */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Состояние</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    condition > 60 ? 'text-emerald-400' : condition > 30 ? 'text-amber-400' : 'text-rose-500 animate-pulse'
                  }`}
                >
                  {condition}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    condition > 60 ? 'bg-emerald-400' : condition > 30 ? 'bg-amber-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.max(0, condition)}%` }}
                />
              </div>
            </div>

            <button
              id="btn-repair-car"
              onClick={onRepairVehicle}
              disabled={repairDisabled}
              title={economy ? `${repairTitle} · баланс ${formatRubles(playerChar.money)}` : repairTitle}
              className={`${CHIP_BTN} ${CHIP_IDLE} w-full px-3 py-1.5`}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ремонт</span>
              <kbd className={TOOL_KEY}>R</kbd>
              <span className="text-emerald-300">{needsRepair ? (economy ? formatRubles(repairPrice) : 'бесплатно') : 'цела'}</span>
            </button>

            {/* Turn signals, headlights, hazard */}
            <div className="flex items-stretch gap-1.5">
              <button
                id="btn-turn-left"
                onClick={() => onToggleTurnSignal('left')}
                className={`${CHIP_BTN} min-h-10 flex-1 ${playerVehicle?.turnSignal === 'left' ? SIGNAL_ON : CHIP_IDLE}`}
                title="Левый поворотник [Q]"
                aria-label="Левый поворотник"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <kbd className={TOOL_KEY}>Q</kbd>
              </button>

              <button
                id="btn-toggle-headlights"
                onClick={onToggleHeadlights}
                className={`${CHIP_BTN} min-h-10 flex-[2] ${headlightTone(playerVehicle?.headlights) ?? CHIP_IDLE}`}
                title={`${headlightLabel(playerVehicle?.headlights)} — переключить [L]`}
                aria-label={`Фары: ${headlightLabel(playerVehicle?.headlights)}`}
              >
                <BeamIcon mode={playerVehicle?.headlights ?? 0} className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {playerVehicle?.headlights === 2 ? 'Дальний' : playerVehicle?.headlights === 1 ? 'Ближний' : 'Фары'}
                </span>
                <kbd className={TOOL_KEY}>L</kbd>
              </button>

              <button
                id="btn-turn-right"
                onClick={() => onToggleTurnSignal('right')}
                className={`${CHIP_BTN} min-h-10 flex-1 ${playerVehicle?.turnSignal === 'right' ? SIGNAL_ON : CHIP_IDLE}`}
                title="Правый поворотник [Z]"
                aria-label="Правый поворотник"
              >
                <kbd className={TOOL_KEY}>Z</kbd>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                id="btn-hazard-lights"
                onClick={() => onToggleTurnSignal('hazard')}
                className={`${CHIP_BTN} min-h-10 px-2 ${
                  playerVehicle?.turnSignal === 'hazard' ? 'hazard-active border-red-400 bg-red-950 text-red-100' : CHIP_IDLE
                }`}
                title="Аварийка [X]"
                aria-label="Аварийка"
              >
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <kbd className={TOOL_KEY}>X</kbd>
              </button>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
