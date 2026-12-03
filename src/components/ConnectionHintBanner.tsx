import React from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import { CONNECTION_HINT_TEXT, ConnectionHint } from '../network/connectionHint';
import { PANEL } from './ui';

/** Пояснение, пока сервер просыпается или не отвечает. */
export const ConnectionHintBanner: React.FC<{ hint: ConnectionHint }> = ({ hint }) => {
  if (hint === 'none') return null;
  const Icon = hint === 'waking' ? Loader2 : WifiOff;
  return (
    <div
      id="connection-hint"
      role="status"
      className={`pointer-events-none flex max-w-sm items-start gap-2 px-3 py-2 text-xs text-amber-200 ${PANEL}`}
    >
      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${hint === 'waking' ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span>{CONNECTION_HINT_TEXT[hint]}</span>
    </div>
  );
};
