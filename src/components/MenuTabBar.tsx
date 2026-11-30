import React from 'react';
import { Briefcase, Car, Map as MapIcon, Pause, Users, X } from 'lucide-react';

// One top bar for every fullscreen menu page (Esc menu, map), so switching
// between them looks like changing a tab, not opening another window.

export type MenuTab = 'pause' | 'map' | 'missions' | 'garage' | 'online';

interface MenuTabBarProps {
  active: MenuTab;
  /** Mode flags from MODE_RULES: locked tabs stay visible but dimmed. */
  economy: boolean;
  multiplayer: boolean;
  onSelect: (tab: MenuTab) => void;
  onClose: () => void;
  closeLabel: string;
}

const TABS: { id: MenuTab; label: string; icon: React.ReactNode; hint: string }[] = [
  { id: 'pause', label: 'Меню', icon: <Pause className="h-4 w-4" />, hint: 'Esc' },
  { id: 'map', label: 'Карта', icon: <MapIcon className="h-4 w-4" />, hint: 'M' },
  { id: 'missions', label: 'Задания', icon: <Briefcase className="h-4 w-4" />, hint: 'J' },
  { id: 'garage', label: 'Гараж', icon: <Car className="h-4 w-4" />, hint: 'G' },
  { id: 'online', label: 'Онлайн', icon: <Users className="h-4 w-4" />, hint: '' },
];

export const MenuTabBar: React.FC<MenuTabBarProps> = ({ active, economy, multiplayer, onSelect, onClose, closeLabel }) => (
  <div className="pointer-events-none absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-slate-950/95 via-slate-950/70 to-transparent pb-10">
    <div className="pointer-events-auto flex items-center gap-2 px-3 pt-3 sm:px-6 sm:pt-4">
      <nav aria-label="Меню игры" className="flex min-w-0 flex-1 gap-1 overflow-x-auto sm:justify-center">
        {TABS.map((tab) => {
          const isActive = tab.id === active;
          const locked = (tab.id === 'missions' && !economy) || (tab.id === 'online' && !multiplayer);
          return (
            <button
              key={tab.id}
              id={`btn-menu-tab-${tab.id}`}
              aria-current={isActive ? 'page' : undefined}
              disabled={locked}
              title={locked
                ? (tab.id === 'missions' ? 'Задания есть только в «Карьере»' : 'Онлайн есть только в «Песочнице»')
                : tab.hint ? `Клавиша ${tab.hint}` : undefined}
              onClick={() => { if (!isActive) onSelect(tab.id); }}
              className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-xs font-bold uppercase tracking-widest transition-colors sm:px-5 sm:text-sm ${
                isActive
                  ? 'border-cyan-400 text-white'
                  : locked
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
        id="btn-menu-close"
        onClick={onClose}
        aria-label={closeLabel}
        className="shrink-0 rounded-lg p-2 text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  </div>
);
