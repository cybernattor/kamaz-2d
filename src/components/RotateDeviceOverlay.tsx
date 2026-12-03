import React from 'react';
import { RotateCw } from 'lucide-react';

/** Закрывает игру на телефоне в портрете: управление рассчитано на горизонталь. */
export const RotateDeviceOverlay: React.FC = () => (
  <div
    id="rotate-device-overlay"
    role="alertdialog"
    aria-label="Поверните телефон"
    className="pointer-events-auto fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-slate-950 px-8 text-center"
  >
    <RotateCw className="h-14 w-14 animate-pulse text-cyan-300" aria-hidden="true" />
    <p className="font-display text-xl font-semibold text-white">Поверните телефон горизонтально</p>
    <p className="max-w-xs text-sm text-slate-400">
      Руль и педали рассчитаны на широкий экран. Если экран не поворачивается, выключите блокировку ориентации в шторке.
    </p>
  </div>
);
