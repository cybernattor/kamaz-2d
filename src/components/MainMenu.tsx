import React, { useEffect, useState } from 'react';
import { GameMode, MODE_LABELS } from '../game/gameMode';
import { Truck, Users, Gamepad2, Wrench, Briefcase, Moon, Volume2, VolumeX, Settings, RotateCw, Github, Scale, UserRound, Play } from 'lucide-react';

interface MainMenuProps {
  isTouchDevice: boolean;
  isMuted: boolean;
  volume: number;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  showFps: boolean;
  onToggleFps: () => void;
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  gameMode: GameMode;
  onGameModeChange: (mode: GameMode) => void;
  onPlay: () => void;
}

const TIPS_DESKTOP = [
  '[W] — газ, [S] — тормоз, а после остановки назад, [Space] — тормоз, [Shift] — ручник',
  'WASD — управление, [E] — сесть в машину или выйти из неё',
  'Карьера: берите задания [J] и зарабатывайте. Сбитый пешеход — штраф',
  'В гараже [G] можно сменить машину и её цвет',
  '[T] — переключить день/ночь, [L] — фары, [H] — гудок',
  'В скорой и полиции [J] включает сирену вместо заданий',
];

const TIPS_TOUCH = [
  'Круг слева — руль, педали справа — газ и тормоз',
  'Педаль тормоза после остановки, если её не отпускать, включает задний ход',
  'Кнопка с флажком — ручник и дрифт, рядом — сигнал',
  'Кнопка в HUD со значком машины — сесть или выйти из неё',
  'Берите задания через кнопку в HUD и зарабатывайте деньги',
  'В гараже можно сменить машину и её цвет',
];

/**
 * The whole touch control scheme (wheel bottom-left, pedals bottom-right)
 * is laid out for a wide, short viewport. Nothing elsewhere in the app
 * checks orientation, so a player who opens the game in portrait (a
 * phone's default) gets a cramped view with no warning until they're
 * already driving. Surface it here instead, before Play is even pressed.
 */
function useIsPortrait() {
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(orientation: portrait)').matches
  );

  useEffect(() => {
    const query = window.matchMedia('(orientation: portrait)');
    const update = () => setIsPortrait(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return isPortrait;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  isTouchDevice,
  isMuted,
  volume,
  onToggleMute,
  onVolumeChange,
  showFps,
  onToggleFps,
  playerName,
  onPlayerNameChange,
  gameMode,
  onGameModeChange,
  onPlay,
}) => {
  const isPortrait = useIsPortrait();
  const tips = isTouchDevice ? TIPS_TOUCH : TIPS_DESKTOP;
  const [tipIndex, setTipIndex] = useState(0);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setTipIndex((i) => (i + 1) % tips.length), 4000);
    return () => clearInterval(id);
  }, [tips.length]);

  return (
    <div
      id="main-menu-overlay"
      className="absolute inset-0 z-[150] flex items-center justify-center bg-slate-950/97 backdrop-blur-sm p-4 select-none"
    >
      <div className="w-full max-w-md flex flex-col items-center text-center gap-5 lg:max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(20rem,1.1fr)_minmax(0,1fr)] lg:items-center lg:gap-x-10 lg:gap-y-6">
        {/* Orientation nudge: the wheel/pedals layout needs a wide, short
            viewport. A firm suggestion beats letting the player discover a
            cramped control layout mid-drive. Not a hard gate — some tablets
            are perfectly playable in portrait. */}
        {isTouchDevice && isPortrait && (
          <div className="w-full flex items-center gap-2 text-xs text-amber-300 bg-amber-950/40 border border-amber-500/40 rounded-lg px-3 py-2 lg:col-span-3 lg:max-w-xl lg:justify-self-center">
            <RotateCw className="w-4 h-4 shrink-0 animate-pulse" />
            <span>Поверните телефон горизонтально — руль и педали рассчитаны на альбомную ориентацию</span>
          </div>
        )}

        {/* Title */}
        <div className="flex flex-col items-center gap-2 lg:col-start-2 lg:row-start-1">
          <div className="p-3 rounded-2xl bg-gradient-to-br from-orange-500 to-amber-600 shadow-2xl shadow-orange-950/50">
            <Truck className="w-10 h-10 text-white" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-100 tracking-tight">
            Sandbox <span className="text-cyan-400">RP</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Живой город, работа и свободная физика — прямо в браузере
          </p>
        </div>

        {/* Mode picker: career is offline (money lives on the client),
            sandbox is the multiplayer room. */}
        <div
          role="radiogroup"
          aria-label="Режим игры"
          className="w-full grid grid-cols-2 gap-2 lg:col-start-1 lg:row-start-1 lg:grid-cols-1"
        >
          {(['career', 'sandbox'] as const).map((mode) => {
            const selected = gameMode === mode;
            const Icon = mode === 'career' ? Briefcase : Gamepad2;
            return (
              <button
                key={mode}
                id={`btn-mode-${mode}`}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onGameModeChange(mode)}
                className={`flex flex-col items-center gap-1 rounded-xl border px-3 py-2 text-center transition touch-manipulation cursor-pointer ${
                  selected
                    ? 'border-emerald-400 bg-emerald-950/60 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                    : 'border-slate-700 bg-slate-900/60 hover:border-slate-500'
                }`}
              >
                <span className={`flex items-center gap-1.5 text-sm font-extrabold ${selected ? 'text-emerald-300' : 'text-slate-300'}`}>
                  <Icon className="h-4 w-4" /> {MODE_LABELS[mode].title}
                </span>
                <span className="text-[11px] text-slate-400">{MODE_LABELS[mode].blurb}</span>
              </button>
            );
          })}
        </div>

        {/* Feature badges */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-300 lg:col-start-1 lg:row-start-2 lg:content-start">
          <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900/80 border border-slate-700/80">
            <Briefcase className="w-3 h-3 text-amber-400" /> Задания
          </span>
          <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900/80 border border-slate-700/80">
            <Wrench className="w-3 h-3 text-cyan-400" /> Гараж
          </span>
          <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900/80 border border-slate-700/80">
            <Moon className="w-3 h-3 text-indigo-400" /> День/Ночь
          </span>
        </div>

        {/* Player identity is chosen before joining the multiplayer server. */}
        <div className="w-full max-w-xs space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-5 text-left lg:col-start-3 lg:row-start-1 lg:row-span-2 lg:max-w-none lg:justify-self-stretch">
          <label htmlFor="main-menu-player-name" className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <UserRound className="h-4 w-4 text-cyan-400" /> Имя игрока
          </label>
          <input
            id="main-menu-player-name"
            type="text"
            value={playerName}
            onChange={(event) => onPlayerNameChange(event.target.value)}
            maxLength={18}
            placeholder="Дальнобойщик..."
            autoComplete="nickname"
            className="w-full select-text rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-500"
          />
        </div>

        {/* Play button */}
        <button
          id="btn-play"
          type="button"
          onClick={(e) => {
            // Ignore script-dispatched clicks (el.click(), dispatchEvent);
            // real taps and browser automation (Playwright/Puppeteer) are
            // trusted and start the game on the first try.
            if (!e.nativeEvent.isTrusted) return;
            onPlay();
          }}
          className="w-full max-w-xs min-h-14 flex items-center justify-center gap-2 text-lg font-extrabold rounded-2xl shadow-2xl transition-all touch-manipulation cursor-pointer bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black active:scale-95 lg:col-start-2 lg:row-start-2 lg:justify-self-center"
        >
          <Play className="h-4 w-4 fill-current" aria-hidden="true" /> Играть
        </button>

        {/* Rotating tip */}
        <div
          key={tipIndex}
          className="animate-[fadeIn_0.3s_ease-out] flex items-center gap-2 text-xs text-slate-300 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2 min-h-10 max-w-sm lg:col-start-2 lg:row-start-3 lg:justify-self-center"
        >
          <Volume2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>{tips[tipIndex]}</span>
        </div>

        <p className="text-[10px] text-slate-600 lg:col-start-2 lg:row-start-4">
          Работает прямо в браузере — ничего скачивать не нужно
        </p>

        {/* Source & license */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400 lg:col-span-3 lg:row-start-5">
          <a
            href="https://github.com/cybernattor/sandbox-rp"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/80 border border-slate-700/80 transition hover:border-cyan-500 hover:text-cyan-300"
          >
            <Github className="w-3.5 h-3.5" /> Исходный код на GitHub
          </a>
          <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/80 border border-slate-700/80">
            <Scale className="w-3.5 h-3.5 text-amber-400" /> Лицензия GPL-3.0
          </span>
        </div>
      </div>

      <div className="fixed bottom-4 right-4 z-10 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2 pb-[env(safe-area-inset-bottom)] sm:bottom-6 sm:right-6 sm:pb-0">
        {showSettings && (
          <section className="w-64 max-w-full max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900/95 p-4 text-left shadow-2xl shadow-black/40">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-200">
                {isMuted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-cyan-400" />}
                Звук
              </h2>
              <button
                type="button"
                onClick={onToggleMute}
                className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:border-cyan-500 hover:text-cyan-300"
                aria-pressed={isMuted}
              >
                {isMuted ? 'Включить' : 'Выключить'}
              </button>
            </div>
            <label className="block text-xs text-slate-400" htmlFor="main-menu-volume">
              Громкость: <span className="font-mono text-slate-200">{Math.round(volume * 100)}%</span>
            </label>
            <input
              id="main-menu-volume"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={volume}
              onChange={(event) => onVolumeChange(Number(event.target.value))}
              className="mt-2 w-full accent-cyan-400"
            />
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
              <span className="text-xs text-slate-300">Показывать FPS</span>
              <button
                type="button"
                onClick={onToggleFps}
                aria-pressed={showFps}
              className={`rounded-lg border px-2 py-1 text-xs transition ${showFps ? 'border-emerald-500/60 text-emerald-300' : 'border-slate-700 text-slate-500'}`}
              >
                {showFps ? 'Вкл' : 'Выкл'}
              </button>
            </div>
          </section>
        )}
        <button
          type="button"
          onClick={() => setShowSettings((current) => !current)}
          aria-expanded={showSettings}
          className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-2 text-sm font-bold text-slate-300 shadow-lg transition hover:border-cyan-500 hover:text-cyan-300"
        >
          <Settings className="h-4 w-4" />
          Настройки
        </button>
      </div>
    </div>
  );
};
