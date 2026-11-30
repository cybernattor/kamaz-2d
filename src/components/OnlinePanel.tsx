import React from 'react';
import { MessageSquare, Radio, Users } from 'lucide-react';
import { RemotePlayer } from '../types';
import { nameColorForId } from '../game/nameGenerator';
import { CHIP_BTN, CHIP_IDLE, PANEL, TOOL_KEY } from './ui';

interface OnlinePanelProps {
  status: 'disconnected' | 'connecting' | 'connected';
  roomId: string;
  remotePlayers: RemotePlayer[];
  isTouchDevice: boolean;
  unreadChat: number;
  onOpenChat: () => void;
}

const MAX_LISTED = 6;

/**
 * Always-visible multiplayer status: who is in the room right now and where
 * the chat is. Chat lines used to show up only as short-lived toasts, so
 * nothing on screen told a new player the game is a shared live world.
 */
export const OnlinePanel: React.FC<OnlinePanelProps> = ({
  status, roomId, remotePlayers, isTouchDevice, unreadChat, onOpenChat,
}) => {
  const connected = status === 'connected';
  const total = remotePlayers.length + 1;
  const listed = remotePlayers.slice(0, MAX_LISTED);

  return (
    <div
      id="online-panel"
      className={`pointer-events-auto flex w-44 max-w-[calc(100vw-1.5rem)] flex-col gap-1.5 p-2 text-[11px] ${PANEL}`}
    >
      <div className="flex items-center gap-1.5">
        <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? 'bg-emerald-400' : status === 'connecting' ? 'bg-amber-400' : 'bg-slate-600'}`} aria-hidden="true" />
        <span className="font-semibold text-slate-200">
          {connected ? 'Онлайн' : status === 'connecting' ? 'Подключение…' : 'Нет связи'}
        </span>
        <button
          id="btn-online-panel-chat"
          onClick={onOpenChat}
          className={`${CHIP_BTN} ${CHIP_IDLE} ml-auto shrink-0 !text-[11px] px-1.5 py-1`}
          aria-label="Открыть чат"
        >
          <MessageSquare className="w-3 h-3" />
          <span>Чат</span>
          {unreadChat > 0 && (
            <span className="min-w-4 rounded-full bg-rose-500 px-1 text-center text-[10px] font-bold leading-4 text-white">
              {unreadChat > 9 ? '9+' : unreadChat}
            </span>
          )}
          {!isTouchDevice && <kbd className={TOOL_KEY}>↵</kbd>}
        </button>
      </div>

      {connected && (
        <div className="flex flex-col gap-1 border-t border-white/10 pt-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-slate-300">
            <Users className="h-3 w-3 shrink-0 text-slate-500" />
            <span>{total} в комнате</span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-slate-400" title={`Комната ${roomId}`}>
            <Radio className="h-3 w-3 shrink-0 text-slate-500" />
            <span className="truncate">{roomId}</span>
          </div>
          {listed.map((p) => (
            <span key={p.id} className="truncate pl-[18px] font-bold" style={{ color: nameColorForId(p.id) }}>{p.name}</span>
          ))}
          {remotePlayers.length > MAX_LISTED && <span className="pl-[18px] text-slate-500">+{remotePlayers.length - MAX_LISTED}</span>}
        </div>
      )}
    </div>
  );
};
