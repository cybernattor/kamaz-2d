import React, { useState } from 'react';
import { VehicleCategory } from '../types';
import { VEHICLE_CONFIGS } from '../game/vehicleConfigs';
import { Check } from 'lucide-react';
import { MenuPage } from './MenuPage';
import { MenuTab } from './MenuTabBar';
import { PRIMARY_BTN, ROW, ROW_ACTIVE, ROW_IDLE, SECTION_TITLE } from './ui';

interface GarageModalProps {
  currentVehicleType: VehicleCategory;
  currentColor: string;
  economy: boolean;
  multiplayer: boolean;
  onSelectVehicle: (type: VehicleCategory, color: string) => void;
  onSelectTab: (tab: MenuTab) => void;
  onClose: () => void;
}

const COLOR_PALETTE = [
  { name: 'КАМАЗ Оранжевый', hex: '#f97316' },
  { name: 'КАМАЗ Синий', hex: '#0284c7' },
  { name: 'Изумрудный', hex: '#0d9488' },
  { name: 'Ярко-Красный', hex: '#e11d48' },
  { name: 'Городской Жёлтый', hex: '#eab308' },
  { name: 'Глубокий Пурпурный', hex: '#9333ea' },
  { name: 'Белый Перламутр', hex: '#ffffff' },
  { name: 'Тёмный Графит', hex: '#334155' },
  { name: 'ДПС Ночной', hex: '#0f172a' },
];

export const GarageModal: React.FC<GarageModalProps> = ({
  currentVehicleType,
  currentColor,
  economy,
  multiplayer,
  onSelectVehicle,
  onSelectTab,
  onClose,
}) => {
  const [selectedType, setSelectedType] = useState<VehicleCategory>(currentVehicleType);
  const [selectedColor, setSelectedColor] = useState<string>(currentColor);

  const selectedConfig = VEHICLE_CONFIGS[selectedType];
  const vehiclesList = Object.values(VEHICLE_CONFIGS);
  const specs: [string, string][] = [
    ['Макс. скорость', `${selectedConfig.maxSpeed} км/ч`],
    ['Ускорение', `${selectedConfig.acceleration.toFixed(1)} м/с²`],
    ['Прочность', `${selectedConfig.durability} HP`],
    ['Масса', `${(selectedConfig.mass / 1000).toFixed(1)} т`],
  ];

  return (
    <MenuPage
      id="page-garage"
      active="garage"
      title="Гараж"
      subtitle={`Выберите машину и цвет · доступно: ${vehiclesList.length}`}
      economy={economy}
      multiplayer={multiplayer}
      onSelectTab={onSelectTab}
      onClose={onClose}
      closeLabel="Закрыть гараж"
      hints={[['G', 'закрыть'], ['M', 'карта'], ['Esc', 'в игру']]}
    >
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-12">
        <ul className="space-y-1.5 sm:col-span-5">
          {vehiclesList.map((cfg) => {
            const isSelected = cfg.id === selectedType;
            return (
              <li key={cfg.id}>
                <button
                  id={`btn-select-vehicle-${cfg.id}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedType(cfg.id);
                    if (cfg.id === 'ambulance') setSelectedColor('#ffffff');
                    else if (cfg.id === 'police') setSelectedColor('#0f172a');
                    else if (cfg.id === 'kamaz_dump') setSelectedColor('#f97316');
                    else if (cfg.id === 'kamaz_flatbed') setSelectedColor('#0284c7');
                  }}
                  className={`${ROW} ${isSelected ? ROW_ACTIVE : ROW_IDLE} flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-cyan-400`}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold text-white">{cfg.nameRu}</span>
                    <span className="block truncate text-[11px] text-slate-400">{cfg.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">{cfg.maxSpeed} км/ч</span>
                </button>
              </li>
            );
          })}
        </ul>

        {/* Sticky only where it fits: a stuck panel taller than the screen hides its button. */}
        <section className="self-start sm:col-span-7 [@media(min-height:640px)]:sticky [@media(min-height:640px)]:top-0">
          <h3 className="font-display text-xl font-bold uppercase tracking-widest text-white">{selectedConfig.nameRu}</h3>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-300">{selectedConfig.description}</p>

          <dl className="mt-4 grid grid-cols-2 gap-x-6">
            {specs.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-2 border-b border-white/10 py-2">
                <dt className="text-xs text-slate-400">{label}</dt>
                <dd className="font-mono text-sm font-bold tabular-nums text-white">{value}</dd>
              </div>
            ))}
          </dl>

          <h4 className={`${SECTION_TITLE} mt-5`}>Цвет кузова</h4>
          <div className="mt-2 flex flex-wrap gap-2">
            {COLOR_PALETTE.map((col) => (
              <button
                key={col.hex}
                id={`btn-color-${col.hex.replace('#', '')}`}
                onClick={() => setSelectedColor(col.hex)}
                aria-label={col.name}
                aria-pressed={selectedColor === col.hex}
                className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  selectedColor === col.hex ? 'border-cyan-400 ring-2 ring-cyan-400' : 'border-white/20 hover:border-white/60'
                }`}
                style={{ backgroundColor: col.hex }}
                title={col.name}
              >
                {selectedColor === col.hex && (
                  <Check className={`h-4 w-4 ${col.hex === '#ffffff' ? 'text-slate-900' : 'text-white'}`} aria-hidden="true" />
                )}
              </button>
            ))}
          </div>

          <button
            id="btn-confirm-garage-vehicle"
            onClick={() => {
              onSelectVehicle(selectedType, selectedColor);
              onClose();
            }}
            className={`${PRIMARY_BTN} mt-6 w-full`}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            Выбрать и выехать
          </button>
        </section>
      </div>
    </MenuPage>
  );
};
