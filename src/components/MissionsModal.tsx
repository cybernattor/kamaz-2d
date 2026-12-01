import React from 'react';
import { Mission } from '../types';
import { CheckCircle2, ChevronRight, Clock, Truck } from 'lucide-react';
import { MenuPage } from './MenuPage';
import { MenuTab } from './MenuTabBar';
import { CHIP_BTN, PRIMARY_BTN, ROW, ROW_ACTIVE, ROW_IDLE } from './ui';

interface MissionsModalProps {
  missions: Mission[];
  activeMission: Mission | null;
  playerMoney: number;
  playerLevel: number;
  economy: boolean;
  multiplayer: boolean;
  onStartMission: (missionId: string) => void;
  onCancelMission: () => void;
  onSelectTab: (tab: MenuTab) => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<Mission['category'], string> = {
  delivery: 'Доставка',
  emergency: 'Спецвызов',
  construction: 'Стройка',
  fragile: 'Хрупкий груз',
  taxi: 'Такси',
  patrol: 'Патруль',
  demolition: 'Снос',
};

export const MissionsModal: React.FC<MissionsModalProps> = ({
  missions,
  activeMission,
  playerMoney,
  playerLevel,
  economy,
  multiplayer,
  onStartMission,
  onCancelMission,
  onSelectTab,
  onClose,
}) => (
  <MenuPage
    id="page-missions"
    active="missions"
    title="Задания"
    subtitle="Перевозка грузов, спецвызовы и задания в открытом мире"
    aside={
      <dl className="flex gap-6 text-right font-mono tabular-nums">
        <div>
          <dt className="text-[11px] text-slate-400">Уровень</dt>
          <dd className="text-sm font-bold text-white">{playerLevel}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-400">Баланс</dt>
          <dd className="text-sm font-bold text-emerald-400">{playerMoney.toLocaleString()} ₽</dd>
        </div>
      </dl>
    }
    economy={economy}
    multiplayer={multiplayer}
    onSelectTab={onSelectTab}
    onClose={onClose}
    closeLabel="Закрыть задания"
    hints={[['J', 'закрыть'], ['M', 'карта'], ['G', 'гараж'], ['Esc', 'в игру']]}
  >
    {missions.length === 0 && <p className="py-10 text-sm text-slate-400">Новых рейсов пока нет.</p>}
    <ul className="space-y-1.5">
      {missions.map((mis) => {
        const isActive = activeMission?.id === mis.id;
        const isCompleted = mis.status === 'completed';

        return (
          <li
            key={mis.id}
            id={`mission-card-${mis.id}`}
            className={`${ROW} ${isActive ? ROW_ACTIVE : ROW_IDLE} ${isCompleted ? 'opacity-60' : ''} flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] uppercase tracking-widest text-slate-400">
                <span>{CATEGORY_LABELS[mis.category]}</span>
                {isActive && <span className="font-bold text-cyan-300">Выполняется</span>}
                {isCompleted && (
                  <span className="flex items-center gap-1 text-emerald-300"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Выполнено</span>
                )}
              </div>
              <h3 className="mt-1 text-base font-bold text-white">{mis.titleRu}</h3>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-300">{mis.descriptionRu}</p>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-400">
                {mis.cargoName && (
                  <span className="flex items-center gap-1.5"><Truck className="h-3.5 w-3.5" aria-hidden="true" />{mis.cargoName}</span>
                )}
                {mis.timeLimitSeconds && (
                  <span className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{mis.timeLimitSeconds} сек</span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 md:w-60 md:justify-end">
              <div className="text-right font-mono tabular-nums">
                <div className="text-base font-bold text-emerald-400">+{mis.rewardMoney.toLocaleString()} ₽</div>
                <div className="text-[11px] text-slate-400">+{mis.rewardXp} XP</div>
              </div>

              {isActive ? (
                <button
                  id={`btn-cancel-mission-${mis.id}`}
                  onClick={onCancelMission}
                  className={`${CHIP_BTN} border-rose-500/40 px-3 py-2.5 text-rose-300 hover:bg-rose-500/15`}
                >
                  Отменить
                </button>
              ) : (
                <button
                  id={`btn-start-mission-${mis.id}`}
                  disabled={isCompleted}
                  onClick={() => {
                    onStartMission(mis.id);
                    onClose();
                  }}
                  className={PRIMARY_BTN}
                >
                  Принять
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  </MenuPage>
);
