import React, { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { ChatMessage, RemotePlayer } from '../types';
import { nameColorForId } from '../game/nameGenerator';
import { CHAT_MAX_LENGTH, submitChatLine } from '../game/chatInput';

interface ChatOverlayProps {
  status: 'disconnected' | 'connecting' | 'connected';
  onlineCount: number;
  chatMessages: ChatMessage[];
  remotePlayers: RemotePlayer[];
  playerName: string;
  onSendChat: (text: string) => void;
  onClose: () => void;
  onOpenNetworkSettings: () => void;
}

/** How many past lines the open chat shows above the input. */
const HISTORY_LINES = 10;

/**
 * Open chat, Minecraft-style: no window, just the recent history as plain
 * lines over the game and an input strip under them, in the same corner where
 * the closed chat's lines appear (HUD renders it in the feed slot). Enter
 * sends and closes; Esc closes.
 */
export const ChatOverlay: React.FC<ChatOverlayProps> = ({
  status, onlineCount, chatMessages, playerName, onSendChat, onClose, onOpenNetworkSettings,
}) => {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    historyRef.current?.scrollTo({ top: historyRef.current.scrollHeight });
  }, [chatMessages.length]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    submitChatLine(value, onSendChat, onClose);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const lines = chatMessages.slice(-HISTORY_LINES);

  return (
    <div id="chat-overlay" className="pointer-events-auto flex w-full flex-col font-mono text-[13px] leading-snug sm:max-w-md">
      <div ref={historyRef} className="max-h-60 overflow-y-auto">
        {lines.length === 0 ? (
          <div className="chat-line bg-black/40 px-1.5 py-0.5 text-slate-400">
            {status === 'connected' ? `В эфире ${onlineCount + 1}. Напишите первым.` : 'Нет связи с сервером.'}
          </div>
        ) : lines.map((message) => (
          <div key={message.id} className="chat-line break-words bg-black/40 px-1.5 py-0.5 text-white">
            <span style={{ color: nameColorForId(message.playerId) }}>&lt;{message.name}&gt;</span> {message.text}
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="mt-1 flex items-center bg-black/55">
        <input
          ref={inputRef}
          id="chat-overlay-input"
          value={value}
          maxLength={CHAT_MAX_LENGTH}
          autoComplete="off"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Сообщение в чат"
          placeholder={`${playerName}: Enter — отправить, Esc — закрыть`}
          className="chat-line min-w-0 flex-1 bg-transparent px-1.5 py-1 text-white caret-white outline-none placeholder:text-white/35"
        />
        <button
          type="button"
          onClick={onOpenNetworkSettings}
          className="px-1.5 text-white/40 hover:text-white"
          aria-label="Настройки рации"
          title="Комнаты и игроки"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
};
