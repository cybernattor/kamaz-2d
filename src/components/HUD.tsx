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
  Compass,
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
} from 'lucide-react';
import { Minimap } from './Minimap';
import { NetworkFeed, FeedEvent } from './NetworkFeed';
import { OnlinePanel } from './OnlinePanel';
import { CityMap } from '../game/cityMap';
import { formatRubles, repairCost } from '../game/repair';

interface HUDProps {
  /** Career: money and reputation matter. Sandbox: repairs are free, no wallet. */
  economy?: boolean;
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
  onlineCount: number;
  isTouchDevice: boolean;
  feedEvents: FeedEvent[];
  roomId: string;
  unreadChat: number;
  /** Open chat line; rendered in place of the feed so it sits exactly where chat lines appear. */
  chatSlot?: React.ReactNode;
}

const TOP_BTN =
  'flex h-12 w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-bold leading-none cursor-pointer select-none';

const QUICK_BTN =
  'flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] font-bold leading-none shadow-lg cursor-pointer select-none';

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
      <div id="hud-top-bar" className="relative w-full pointer-events-auto">
        {isTouchDevice ? (
          <div className="flex items-center gap-0 pr-[126px] bg-slate-950/90 border border-slate-700/80 rounded-xl shadow-lg overflow-hidden">
                        <div className="flex items-center gap-1 px-1 py-1 shrink-0">
              <button
                id="btn-open-garage"
                onClick={() => { setShowMenu(false); onOpenGarage(); }}
                className={`${TOP_BTN} bg-gradient-to-b from-orange-600 to-amber-700 border-amber-400/60 text-white`}
                aria-label="Открыть гараж"
              >
                <Car className="h-4 w-4" aria-hidden="true" />
                <span>Гараж</span>
              </button>
              <button
                id="btn-open-missions"
                onClick={() => { setShowMenu(false); onOpenMissions(); }}
                className={`${TOP_BTN} bg-gradient-to-b from-blue-600 to-indigo-700 border-indigo-400/60 text-white`}
                aria-label="Открыть задания"
              >
                <Briefcase className="h-4 w-4" aria-hidden="true" />
                <span>Задания</span>
              </button>
              <button
                id="btn-open-multiplayer"
                onClick={() => { setShowMenu(false); onOpenMultiplayer(); }}
                className={`${TOP_BTN} relative ${
                  multiplayerStatus === 'connected'
                    ? 'bg-emerald-950/70 border-emerald-500 text-emerald-300'
                    : 'bg-slate-800/80 border-slate-600 text-slate-200'
                }`}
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
                className={`${TOP_BTN} bg-slate-800/80 border-slate-600 text-slate-200`}
                aria-label={showMenu ? 'Закрыть меню' : 'Открыть меню'}
                aria-expanded={showMenu}
              >
                {showMenu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
                <span>Меню</span>
              </button>
            </div>
          </div>
        ) : (
        <div className="flex flex-wrap items-center gap-0 pr-[126px] bg-slate-950/90 border border-slate-700/80 rounded-xl shadow-lg overflow-hidden">
          {/* Street Name + FPS + Stats */}
          <div className="min-w-0 flex-1 flex items-center gap-1.5 px-2.5 py-1.5">
            <div className="min-w-0 flex items-center gap-1.5 text-cyan-400 font-bold text-xs tracking-wide">
              <Compass className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
              <span className="font-mono truncate">{streetName}</span>
            </div>

            <div className="hidden sm:block h-4 w-px bg-slate-700 mx-0.5" />

            {showFps && <div className="flex items-center gap-1 text-xs text-emerald-400 font-mono shrink-0">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
              <span>{fps}</span>
            </div>}

            <div className="hidden sm:block h-4 w-px bg-slate-700 mx-0.5" />

            <div className="hidden sm:block text-xs text-slate-400 font-mono whitespace-nowrap shrink-0">
              <span className="inline-flex items-center gap-1" aria-label={`${carCount} машин`}>
                <CarFront className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" /> {carCount}
              </span>
              <span className="mx-1 inline-flex items-center gap-1" aria-label={`${pedCount} пешеходов`}>
                <PersonStanding className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" /> {pedCount}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 border-l border-slate-700/70 px-1 py-1 shrink-0">
            <button
              id="btn-toggle-day-night"
              onClick={onToggleDayNight}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-8'} flex items-center justify-center rounded-md bg-slate-800/80 hover:bg-slate-700 transition-colors cursor-pointer`}
              title={isNight ? 'Ночь — переключить [T]' : 'День — переключить [T]'}
              aria-label="Переключить день или ночь"
            >
              {isNight ? <Moon className="w-3.5 h-3.5 text-indigo-400" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
            </button>

            <button
              id="btn-toggle-audio"
              onClick={onToggleMute}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-8'} flex items-center justify-center rounded-md bg-slate-800/80 hover:bg-slate-700 transition-colors cursor-pointer`}
              title={isMuted ? 'Звук выключен — включить' : 'Звук включён — выключить'}
              aria-label="Переключить звук"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            </button>

            <div className="flex items-center bg-slate-800/80 rounded-md">
              <button
                id="btn-zoom-out"
                onClick={onZoomOut}
                className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-7'} flex items-center justify-center text-slate-300 hover:text-cyan-400 cursor-pointer`}
                title="Уменьшить [-]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="hidden sm:inline text-[10px] font-mono text-slate-400 px-0.5">{Math.round(zoom * 100)}%</span>
              <button
                id="btn-zoom-in"
                onClick={onZoomIn}
                className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-7'} flex items-center justify-center text-slate-300 hover:text-cyan-400 cursor-pointer`}
                title="Увеличить [+]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              id="btn-open-garage"
              onClick={() => { setShowMenu(false); onOpenGarage(); }}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8'} flex items-center justify-center gap-1 px-2 rounded-md bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white shadow cursor-pointer transition-all`}
              title="Гараж [G]"
              aria-label="Открыть гараж"
            >
              <Car className="w-3.5 h-3.5" />
              <span className="text-[10px] font-bold font-mono">G</span>
            </button>

            <button
              id="btn-open-missions"
              onClick={() => { setShowMenu(false); onOpenMissions(); }}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8'} flex items-center justify-center gap-1 px-2 rounded-md bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow cursor-pointer transition-all`}
              title="Задания [J]"
              aria-label="Открыть задания"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span className="text-[10px] font-bold font-mono">J</span>
            </button>

            <button
              id="btn-open-multiplayer"
              onClick={() => { setShowMenu(false); onOpenMultiplayer(); }}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8'} flex items-center justify-center gap-1 px-2 rounded-md border transition-colors cursor-pointer ${
                multiplayerStatus === 'connected'
                  ? 'bg-emerald-950/60 border-emerald-500 text-emerald-300 hover:bg-emerald-900/60'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
              title={multiplayerStatus === 'connected' ? `Чат — онлайн (${onlineCount + 1}) [Enter]` : 'Открыть чат [Enter]'}
              aria-label="Открыть чат"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="text-[10px] font-bold">Чат</span>
              {unreadChat > 0 && (
                <span className="min-w-4 rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-4 text-white animate-pulse">
                  {unreadChat > 9 ? '9+' : unreadChat}
                </span>
              )}
              <span className="text-[10px] font-bold font-mono">
                {multiplayerStatus === 'connected' ? onlineCount + 1 : '—'}
              </span>
            </button>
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
            className="absolute left-0 top-full z-30 mt-1 flex max-w-[calc(100%-134px)] flex-wrap items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/95 p-1.5 shadow-xl"
          >
            <button
              id="btn-open-pause-menu"
              onClick={() => { setShowMenu(false); onOpenPauseMenu(); }}
              className="min-h-11 flex items-center justify-center gap-1.5 rounded-md bg-slate-800/80 px-2.5 text-slate-200 cursor-pointer"
              aria-label="Открыть меню игры"
            >
              <Pause className="w-4 h-4" />
              <span className="text-[10px] font-bold">Пауза</span>
            </button>
            <button
              id="btn-control-settings"
              onClick={() => { setShowMenu(false); onOpenControlSettings(); }}
              className="min-h-11 flex items-center justify-center gap-1.5 rounded-md bg-slate-800/80 px-2.5 text-slate-200 cursor-pointer"
              aria-label="Настройки управления"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className="text-[10px] font-bold">Управление</span>
            </button>
            <button
              id="btn-toggle-day-night"
              onClick={onToggleDayNight}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-8'} flex items-center justify-center rounded-md bg-slate-800/80 hover:bg-slate-700 transition-colors cursor-pointer`}
              title={isNight ? 'Ночь — переключить [T]' : 'День — переключить [T]'}
              aria-label="Переключить день или ночь"
            >
              {isNight ? <Moon className="w-3.5 h-3.5 text-indigo-400" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
            </button>

            <button
              id="btn-toggle-audio"
              onClick={onToggleMute}
              className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-8'} flex items-center justify-center rounded-md bg-slate-800/80 hover:bg-slate-700 transition-colors cursor-pointer`}
              title={isMuted ? 'Звук выключен — включить' : 'Звук включён — выключить'}
              aria-label="Переключить звук"
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5 text-emerald-400" />}
            </button>

            <div className="flex items-center bg-slate-800/80 rounded-md">
              <button
                id="btn-zoom-out"
                onClick={onZoomOut}
                className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-7'} flex items-center justify-center text-slate-300 hover:text-cyan-400 cursor-pointer`}
                title="Уменьшить [-]"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="hidden sm:inline text-[10px] font-mono text-slate-400 px-0.5">{Math.round(zoom * 100)}%</span>
              <button
                id="btn-zoom-in"
                onClick={onZoomIn}
                className={`${isTouchDevice ? 'min-h-11 min-w-11' : 'min-h-8 min-w-7'} flex items-center justify-center text-slate-300 hover:text-cyan-400 cursor-pointer`}
                title="Увеличить [+]"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

          </div>
        )}
      </div>

      {/* Touch: speed/gear/condition chip plus the vehicle quick actions
          (lights, turn signals, hazard, repair). They stay on screen with
          a label under each icon: hiding them in the menu meant nobody
          found them. The row wraps under the chip on narrow screens. */}
      {isTouchDevice && (
        <div id="hud-touch-readout" className="pointer-events-none flex flex-wrap items-center gap-1.5 pr-[134px]">
          <div className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap bg-slate-950/90 border border-slate-700/80 rounded-lg px-2.5 py-1 shadow-lg font-mono">
            <span className="text-base font-extrabold text-cyan-400">{speedKmH}</span>
            <span className="text-[10px] text-slate-500">км/ч</span>
            <span className="h-3 w-px bg-slate-700 mx-0.5" />
            <span className="text-xs font-bold text-amber-400">{gear}</span>
            <span className="h-3 w-px bg-slate-700 mx-0.5" />
            <span className={`text-xs font-bold ${condition > 60 ? 'text-emerald-400' : condition > 30 ? 'text-amber-400' : 'text-rose-500'}`}>
              {condition}%
            </span>
            <span className="h-3 w-px bg-slate-700 mx-0.5" />
            {economy && <span className="text-[11px] font-bold text-emerald-300">{formatRubles(playerChar.money)}</span>}
            {economy && <span className="text-[11px] font-bold text-sky-300" title="Репутация">★{Math.round(playerChar.reputation)}</span>}
            {showFps && <span className="text-[10px] text-slate-500">{fps}</span>}
          </div>

          {inVehicle && (
            <div id="hud-touch-vehicle-actions" className="pointer-events-auto flex max-w-full flex-wrap items-center gap-1">
              <button
                id="btn-turn-left"
                onClick={() => onToggleTurnSignal('left')}
                className={`${QUICK_BTN} ${
                  playerVehicle?.turnSignal === 'left'
                    ? 'bg-amber-500 text-black border-amber-400 animate-pulse'
                    : 'bg-slate-900/85 text-slate-200 border-slate-600'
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
                    ? 'bg-amber-500 text-black border-amber-400 animate-pulse'
                    : 'bg-slate-900/85 text-slate-200 border-slate-600'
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
                    : 'bg-slate-900/85 text-slate-200 border-slate-600'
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
                  headlightTone(playerVehicle?.headlights) ?? 'bg-slate-900/85 text-slate-200 border-slate-600'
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
                className={`${QUICK_BTN} bg-slate-900/85 text-cyan-300 border-cyan-500/40 disabled:opacity-40`}
                aria-label={`Ремонт авто. ${repairTitle}`}
              >
                <Wrench className="h-4 w-4" aria-hidden="true" />
                <span>{repairPrice > 0 ? formatRubles(repairPrice) : 'Ремонт'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2. MIDDLE AREA (Active Mission HUD Overlay) */}
      {activeMission && (
        <div className={`flex w-full ${isTouchDevice ? 'pr-[134px]' : ''}`}>
          <div
            id="active-mission-hud-card"
            className="pointer-events-auto bg-slate-950/95 border-2 border-amber-500/80 rounded-xl p-2 shadow-2xl w-full sm:max-w-sm"
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5 text-amber-400 font-bold text-[11px]">
                <Briefcase className="w-3.5 h-3.5 text-amber-400" />
                <span>ТЕКУЩЕЕ ЗАДАНИЕ</span>
              </div>
              {activeMission.currentSeconds !== undefined && (
                <div className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  ⏱ {Math.floor(activeMission.currentSeconds / 60)}:
                  {String(Math.floor(activeMission.currentSeconds % 60)).padStart(2, '0')}
                </div>
              )}
            </div>

            <h4 className="text-xs font-bold text-slate-100 mb-0.5 truncate">{activeMission.titleRu}</h4>

            <div className="flex items-center justify-between pt-1 text-xs">
              <span className="text-emerald-400 font-mono font-bold">
                +{activeMission.rewardMoney.toLocaleString()} ₽
              </span>
              {targetPoi && (
                <span className="text-cyan-300 font-mono">
                  {distToTarget} м
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Radio feed: chat lines + join/leave, directly above the controls
          legend so it never overlaps it or the minimap regardless of screen size */}
      <div className={`pointer-events-none mt-auto mb-1 w-full flex flex-col gap-1.5 ${isTouchDevice ? 'pb-28' : ''}`}>
        {chatSlot ?? <NetworkFeed events={feedEvents} />}
        {/* Touch layouts keep the bottom strip free for the wheel/pedals;
            they use the top-bar chat button instead. */}
        {!isTouchDevice && (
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
          className="ml-28 w-[calc(100%-7rem)] bg-slate-950/95 border border-slate-800/80 rounded-xl shadow-xl sm:ml-32 sm:w-full sm:max-w-md text-[11px] font-mono text-slate-300"
        >
          <button
            id="btn-toggle-controls-legend"
            onClick={() => setShowControlsHelp((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 cursor-pointer"
            aria-expanded={showControlsHelp}
          >
            <span className="flex items-center gap-1.5 min-w-0 text-left truncate">
              <span className="text-xs font-bold text-cyan-400 tracking-wider uppercase shrink-0">Управление</span>
              {!showControlsHelp && (
                <span className="text-slate-400 truncate">
                  {isTouchDevice ? (
                    <>Джойстик — руль/газ · <span className="text-amber-400 font-bold">[E]</span> сесть/выйти</>
                  ) : (
                    <><span className="text-amber-400 font-bold">[W]</span> газ · <span className="text-amber-400 font-bold">[S]</span> тормоз/назад · <span className="text-amber-400 font-bold">[Space]</span> тормоз · <span className="text-amber-400 font-bold">[Shift]</span> ручник</>
                  )}
                </span>
              )}
            </span>
            {showControlsHelp ? <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" /> : <ChevronUp className="w-3.5 h-3.5 shrink-0 text-slate-400" />}
          </button>

          {showControlsHelp && (
            <div className="px-2.5 pb-2.5 max-h-40 sm:max-h-none overflow-y-auto sm:overflow-visible space-y-1 border-t border-slate-800 pt-2">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                  <div>
                    <span className="text-amber-400 font-bold">[W/↑]</span> Газ, <span className="text-amber-400 font-bold">[A/D]</span> Руль
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[S]</span> Задний ход
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[E]</span> Сесть / Выйти
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[Q / Z]</span> Поворотники
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[X]</span> Аварийка
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[SPACE/↓]</span> Тормоз
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[SHIFT]</span> Ручник / Дрифт
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[H]</span> Гудок / Сигнал
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[L]</span> Фары (Ближний/Дальний)
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[J]</span> Сирена (Скорая/ДПС)
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[R]</span> Починить машину
                  </div>
                  <div>
                    <span className="text-amber-400 font-bold">[T]</span> День / Ночь
                  </div>
                </div>
            </div>
          )}
        </div>

        {/* Bottom-Right Driving Actions + Instrument Pod */}
        <div className="flex flex-col items-stretch gap-1.5 w-full sm:w-80 max-w-full">
          {(inVehicle || canEnterVehicle) && (
            <button
              id="btn-enter-exit-vehicle"
              onClick={onToggleEnterExitVehicle}
              className="self-end min-h-8 flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-black font-bold px-2.5 py-1 rounded-lg shadow-xl transition-transform active:scale-95 cursor-pointer"
            >
              <Car className="w-3.5 h-3.5" />
              <span className="font-mono text-[11px]">{inVehicle ? '[E] Выйти' : '[E] Сесть'}</span>
            </button>
          )}

          <div
            id="hud-instrument-pod"
            className="bg-slate-950/95 border-2 border-slate-700/80 rounded-xl sm:rounded-2xl p-2 sm:p-2.5 shadow-2xl w-full space-y-1.5 sm:space-y-2"
          >
          {/* Top Row: Speedometer + Gear + Vehicle Name */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
            <div className="flex items-baseline gap-1">
              <span className="text-2xl sm:text-3xl font-extrabold font-mono text-cyan-400 tracking-tight drop-shadow-[0_0_10px_#22d3ee]">
                {speedKmH}
              </span>
              <span className="text-xs font-mono text-slate-400 font-bold whitespace-nowrap">КМ/Ч</span>
            </div>

            <div className="text-right">
              <div className="max-w-40 text-xs sm:text-sm font-bold text-slate-100 truncate">
                {vehicleConfig ? vehicleConfig.nameRu : playerChar.name}
              </div>
              <div className="text-[11px] sm:text-xs font-mono text-amber-400">
                <span className="hidden sm:inline">Передача: </span><span className="font-bold text-cyan-300">{gear}</span>
              </div>
            </div>
          </div>

          {/* Condition / Durability Health Bar */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-slate-400 flex items-center gap-1">
                <Wrench className="w-3.5 h-3.5 text-emerald-400" />
                <span className="sm:hidden">Состояние</span><span className="hidden sm:inline">Состояние (Condition):</span>
              </span>
              <span
                className={`font-bold ${
                  condition > 60
                    ? 'text-emerald-400'
                    : condition > 30
                    ? 'text-amber-400'
                    : 'text-rose-500 animate-pulse'
                }`}
              >
                {condition}%
              </span>
            </div>

            {/* Health Track */}
            <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden p-0.5 border border-slate-700">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  condition > 60
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                    : condition > 30
                    ? 'bg-gradient-to-r from-amber-500 to-orange-400'
                    : 'bg-gradient-to-r from-rose-600 to-red-500'
                }`}
                style={{ width: `${Math.max(0, condition)}%` }}
              />
            </div>
          </div>

          {/* Quick Repair Button */}
          <button
            id="btn-repair-car"
            onClick={onRepairVehicle}
            disabled={repairDisabled}
            title={economy ? `${repairTitle} · баланс ${formatRubles(playerChar.money)}` : repairTitle}
            className="w-full flex items-center justify-center gap-1.5 text-xs font-mono font-bold py-1 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Wrench className="w-3.5 h-3.5" />
            <span className="sm:hidden">Ремонт [R]</span><span className="hidden sm:inline">Ремонт авто [R]</span>
            <span className="text-emerald-300">{needsRepair ? (economy ? formatRubles(repairPrice) : 'бесплатно') : 'цела'}</span>
          </button>

          {/* Headlights & Turn Signal Controls Bar (Screenshot Match) */}
          <div className="flex items-center justify-between gap-1 pt-0.5 sm:gap-1.5 sm:pt-1">
            {/* Turn Signal Left */}
            <button
              id="btn-turn-left"
              onClick={() => onToggleTurnSignal('left')}
              className={`flex-1 min-h-10 py-1 px-1.5 rounded text-xs font-mono font-bold border transition-colors cursor-pointer text-center ${
                playerVehicle?.turnSignal === 'left'
                  ? 'bg-amber-500 text-black border-amber-400 animate-pulse'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
              }`}
            >
              ← Q
            </button>

            {/* Headlights Mode Toggle */}
            <button
              id="btn-toggle-headlights"
              onClick={onToggleHeadlights}
              className={`flex-[2] min-h-10 py-1 px-1 sm:px-2 rounded text-xs font-mono font-bold border transition-[color,background-color,border-color,box-shadow,transform] duration-200 active:scale-[0.97] cursor-pointer flex items-center justify-center gap-1 ${
                headlightTone(playerVehicle?.headlights) ?? 'bg-slate-900 text-slate-400 border-slate-700 hover:bg-slate-800'
              }`}
              title={`${headlightLabel(playerVehicle?.headlights)} — переключить [L]`}
              aria-label={`Фары: ${headlightLabel(playerVehicle?.headlights)}`}
            >
              <BeamIcon mode={playerVehicle?.headlights ?? 0} className="w-4 h-4" />
              <span className="hidden sm:inline">
                {playerVehicle?.headlights === 2
                  ? 'Дальний (L)'
                  : playerVehicle?.headlights === 1
                  ? 'Ближний (L)'
                  : 'Фары выкл (L)'}
              </span>
              <span className="sm:hidden">L</span>
            </button>

            {/* Turn Signal Right */}
            <button
              id="btn-turn-right"
              onClick={() => onToggleTurnSignal('right')}
              className={`flex-1 min-h-10 py-1 px-1.5 rounded text-xs font-mono font-bold border transition-colors cursor-pointer text-center ${
                playerVehicle?.turnSignal === 'right'
                  ? 'bg-amber-500 text-black border-amber-400 animate-pulse'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
              }`}
            >
              Z →
            </button>

            {/* Hazard Lights (X) */}
            <button
              id="btn-hazard-lights"
              onClick={() => onToggleTurnSignal('hazard')}
              className={`min-h-10 py-1 px-2 rounded text-xs font-mono font-bold border transition-colors cursor-pointer ${
                playerVehicle?.turnSignal === 'hazard'
                ? 'hazard-active bg-red-950 text-red-100 border-red-400'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
              }`}
              title="Hazard Lights [X]"
            >
              <span className="inline-flex items-center gap-1">
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" /> X
              </span>
            </button>
          </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
