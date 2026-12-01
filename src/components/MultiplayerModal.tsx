import React, { useState } from 'react';
import { ChatMessage, RemotePlayer } from '../types';
import { Send } from 'lucide-react';
import { nameColorForId } from '../game/nameGenerator';
import { VEHICLE_CONFIGS } from '../game/vehicleConfigs';
import { MenuPage } from './MenuPage';
import { MenuTab } from './MenuTabBar';
import { CHIP_BTN, CHIP_IDLE, FIELD, PRIMARY_BTN, ROW, ROW_ACTIVE, ROW_IDLE, SECTION_TITLE } from './ui';

interface MultiplayerModalProps {
  status: 'disconnected' | 'connecting' | 'connected';
  playerName: string;
  myPlayerId: string | null;
  currentRoomId: string;
  economy: boolean;
  multiplayer: boolean;
  onJoinRoom: (roomId: string) => void;
  remotePlayers: RemotePlayer[];
  chatMessages: ChatMessage[];
  onSendChat: (text: string) => void;
  onSelectTab: (tab: MenuTab) => void;
  onClose: () => void;
}

const QUICK_PHRASES = [
  'Погнали на стройку!',
  'Посигналь!',
  'Красивый КАМАЗ!',
  'Нужна помощь с грузом!',
  'Уступи дорогу!',
  'Еду в автосервис!',
];

const STATUS = {
  connected: { label: 'Онлайн', dot: 'bg-emerald-400' },
  connecting: { label: 'Подключение…', dot: 'bg-amber-400' },
  disconnected: { label: 'Нет связи', dot: 'bg-rose-400' },
};

export const MultiplayerModal: React.FC<MultiplayerModalProps> = ({
  status,
  playerName,
  myPlayerId,
  currentRoomId,
  economy,
  multiplayer,
  onJoinRoom,
  remotePlayers,
  chatMessages,
  onSendChat,
  onSelectTab,
  onClose,
}) => {
  const [roomInput, setRoomInput] = useState(currentRoomId);
  const [chatInput, setChatInput] = useState('');

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chatInput.trim()) return;
    onSendChat(chatInput.trim());
    setChatInput('');
  };

  return (
    <MenuPage
      id="page-online"
      active="online"
      title="Онлайн"
      subtitle="Общая комната: игроки рядом и чат"
      aside={
        <div className="flex items-center gap-2 text-xs text-slate-300" role="status">
          <span className={`h-2 w-2 rounded-full ${STATUS[status].dot}`} aria-hidden="true" />
          {STATUS[status].label}
        </div>
      }
      economy={economy}
      multiplayer={multiplayer}
      onSelectTab={onSelectTab}
      onClose={onClose}
      closeLabel="Закрыть онлайн"
      hints={[['Enter', 'отправить'], ['Esc', 'в игру']]}
    >
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-12">
        <div className="space-y-5 sm:col-span-5">
          <section>
            <label htmlFor="input-room-id" className={SECTION_TITLE}>Комната</label>
            <div className="mt-2 flex gap-2">
              <input
                id="input-room-id"
                type="text"
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
                className={`${FIELD} font-mono`}
                placeholder="default"
              />
              <button id="btn-join-room" onClick={() => onJoinRoom(roomInput)} className={PRIMARY_BTN}>
                Войти
              </button>
            </div>
          </section>

          <section>
            <h3 className={SECTION_TITLE}>Игроки · {remotePlayers.length + 1}</h3>
            <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
              <li className={`${ROW} ${ROW_ACTIVE} flex items-center justify-between gap-2 px-3 py-2`}>
                <span className="truncate font-bold" style={{ color: nameColorForId(myPlayerId) }}>{playerName}</span>
                <span className="shrink-0 text-slate-400">это вы</span>
              </li>
              {remotePlayers.map((rp) => (
                <li key={rp.id} className={`${ROW} ${ROW_IDLE} flex items-center justify-between gap-2 px-3 py-2`}>
                  <span className="truncate font-bold" style={{ color: nameColorForId(rp.id) }}>{rp.name}</span>
                  <span className="shrink-0 text-slate-400">{VEHICLE_CONFIGS[rp.vehicleType]?.nameRu ?? rp.vehicleType}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="flex h-[min(26rem,55vh)] min-h-56 flex-col sm:col-span-7">
          <h3 className={SECTION_TITLE}>Чат комнаты</h3>
          <div className="mt-2 flex-1 space-y-1 overflow-y-auto border-y border-white/10 py-2 text-xs">
            {chatMessages.length === 0 ? (
              <p className="pt-8 text-center text-slate-500">Сообщений пока нет. Напишите первым или выберите фразу ниже.</p>
            ) : (
              chatMessages.map((msg) => (
                <p key={msg.id} className="px-1">
                  <span className="mr-1.5 font-bold" style={{ color: nameColorForId(msg.playerId) }}>{msg.name}:</span>
                  <span className="text-slate-200">{msg.text}</span>
                </p>
              ))
            )}
          </div>

          <div className="my-2 flex flex-wrap gap-1.5">
            {QUICK_PHRASES.map((phrase) => (
              <button key={phrase} onClick={() => onSendChat(phrase)} className={`${CHIP_BTN} ${CHIP_IDLE} px-2 py-1 !text-[11px] !font-medium`}>
                {phrase}
              </button>
            ))}
          </div>

          <form onSubmit={handleSend} className="flex gap-2">
            <input
              id="input-chat-message"
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Сообщение…"
              aria-label="Сообщение в чат"
              className={FIELD}
            />
            <button id="btn-send-chat" type="submit" aria-label="Отправить" className={PRIMARY_BTN}>
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        </section>
      </div>
    </MenuPage>
  );
};
