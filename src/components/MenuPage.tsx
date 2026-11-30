import React from 'react';
import { MenuTab, MenuTabBar } from './MenuTabBar';

// Fullscreen shell shared by the menu pages (missions, garage, online): the
// same backdrop, top tabs, headline and key hints as the pause menu and map.

/** Key hints along the bottom edge: [key, what it does]. */
export const KeyHints: React.FC<{ hints: [string, string][] }> = ({ hints }) => (
  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 bg-gradient-to-t from-slate-950/95 to-transparent px-4 pb-3 pt-4 text-[11px] text-slate-400 pointer-coarse:hidden">
    {hints.map(([key, label]) => (
      <span key={key}><kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{key}</kbd> {label}</span>
    ))}
  </div>
);

interface MenuPageProps {
  id: string;
  active: MenuTab;
  title: string;
  subtitle: string;
  /** Right side of the headline: a balance, a connection state. */
  aside?: React.ReactNode;
  economy: boolean;
  multiplayer: boolean;
  onSelectTab: (tab: MenuTab) => void;
  onClose: () => void;
  closeLabel: string;
  hints: [string, string][];
  children: React.ReactNode;
}

export const MenuPage: React.FC<MenuPageProps> = ({
  id, active, title, subtitle, aside, economy, multiplayer, onSelectTab, onClose, closeLabel, hints, children,
}) => (
  <div
    id={id}
    role="dialog"
    aria-modal="true"
    aria-labelledby={`${id}-title`}
    className="fixed inset-0 z-50 bg-slate-950/85 text-slate-100 backdrop-blur-sm"
  >
    <MenuTabBar
      active={active}
      economy={economy}
      multiplayer={multiplayer}
      onSelect={onSelectTab}
      onClose={onClose}
      closeLabel={closeLabel}
    />

    <div className="absolute inset-x-0 bottom-10 top-16 overflow-y-auto px-4 pb-4 sm:px-16 sm:pt-4 pointer-coarse:bottom-0">
      <div className="mx-auto w-full max-w-5xl">
        <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id={`${id}-title`} className="font-display text-2xl font-bold uppercase tracking-widest text-white sm:text-3xl">{title}</h2>
            <p className="mt-1 text-xs text-slate-400">{subtitle}</p>
          </div>
          {aside}
        </header>
        {children}
      </div>
    </div>

    <KeyHints hints={hints} />
  </div>
);
