// Three HUD faults, checked on the rendered markup: the mission card must not
// cover the vehicle on a landscape phone, the touch settings panel must not be
// scaled off the screen, and a mode without a room shows no online status.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HUD } from '../src/components/HUD';
import { VirtualControls } from '../src/components/VirtualControls';
import { CityMap } from '../src/game/cityMap';
import { GameMode, MODE_RULES } from '../src/game/gameMode';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };
const noop = () => {};

const mission = { id: 'm', titleRu: 'Рейс', rewardMoney: 15000, currentSeconds: 90 };

const renderHud = (mode: GameMode, isTouchDevice: boolean) => renderToStaticMarkup(
  React.createElement(HUD, {
    economy: MODE_RULES[mode].economy,
    multiplayer: MODE_RULES[mode].multiplayer,
    streetName: 'Улица', fps: 60, showFps: false, carCount: 0, pedCount: 0,
    isNight: false, onToggleDayNight: noop, isMuted: false, onToggleMute: noop,
    zoom: 1, onZoomIn: noop, onZoomOut: noop,
    playerVehicle: null,
    playerChar: { x: 0, y: 0, angle: 0, speed: 0, health: 100, money: 0, reputation: 50, name: 'Игрок' } as never,
    inVehicle: false, cityMap: new CityMap(), trafficCars: [], remotePlayers: [],
    activeMission: mission as never, targetPoi: null,
    onOpenMap: noop, onOpenPauseMenu: noop, onOpenGarage: noop, onOpenMissions: noop,
    onOpenMultiplayer: noop, onRepairVehicle: noop, onOpenControlSettings: noop,
    onToggleHeadlights: noop, onToggleTurnSignal: noop, onToggleEnterExitVehicle: noop,
    canEnterVehicle: false, multiplayerStatus: 'disconnected', onlineCount: 0,
    isTouchDevice, feedEvents: [], roomId: 'room', unreadChat: 0,
  }),
);

const openingTag = (html: string, id: string) => html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0] ?? '';

// 1. Online status follows the mode; the chat button stays but reads as locked.
for (const mode of Object.keys(MODE_RULES) as GameMode[]) {
  const html = renderHud(mode, false);
  const online = MODE_RULES[mode].multiplayer;
  check(html.includes('id="online-panel"') === online, `${mode}: online panel must ${online ? '' : 'not '}be shown`);
  for (const touch of [false, true]) {
    const button = openingTag(renderHud(mode, touch), 'btn-open-multiplayer');
    check(button.includes('opacity-50') === !online, `${mode}${touch ? ' touch' : ''}: chat button must ${online ? 'look normal' : 'be dimmed'}`);
  }
}

// 2. Landscape phones: the card ends left of the longest vehicle at full zoom.
const card = openingTag(renderHud('career', true), 'active-mission-hud-card');
const cap = card.match(/landscape:max-w-\[min\((\d+)rem,(\d+)vw\)\]/);
check(cap !== null, 'touch mission card needs a landscape width cap');
if (cap) {
  const MAX_ZOOM = 1.5;
  const HUD_PADDING = 8;
  const halfVehicle = (Math.max(...Object.values(VEHICLE_CONFIGS).map((c) => c.length)) / 2) * MAX_ZOOM;
  for (const width of [568, 667, 740, 844, 932]) {
    const right = HUD_PADDING + Math.min(Number(cap[1]) * 16, (Number(cap[2]) / 100) * width);
    check(right <= width / 2 - halfVehicle, `${width}px wide: mission card ends at ${right}, vehicle starts at ${width / 2 - halfVehicle}`);
  }
}
check(!openingTag(renderHud('career', false), 'active-mission-hud-card').includes('landscape:'), 'desktop mission card keeps its width');

// 3. The settings panel sits outside the scaled pedal column and can scroll.
const controls = renderToStaticMarkup(
  React.createElement(VirtualControls, {
    onInput: noop, onSteerChange: noop, onMoveChange: noop, keyboardSteer: 0,
    showPedals: true, inVehicle: true, onToggleEnterExit: noop, canEnterVehicle: false,
    settingsOpen: true, onSettingsOpenChange: noop,
  }),
);

/** The whole <div> element starting at `from`, found by counting nested divs. */
const divAt = (html: string, from: number) => {
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = from;
  let depth = 0;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return html.slice(from, tags.lastIndex);
  }
  return '';
};

const scaleAt = controls.indexOf('transform:scale(');
const column = scaleAt < 0 ? '' : divAt(controls, controls.lastIndexOf('<div', scaleAt));
check(column.includes('id="vbtn-gas"'), 'scaled pedal column not found');
const panel = openingTag(controls, 'vctrl-settings');
check(panel !== '', 'settings panel is not rendered');
check(!column.includes('id="vctrl-settings"'), 'settings panel must not be scaled with the pedals');
check(panel.includes('max-h-[calc(100%-1rem)]') && panel.includes('overflow-y-auto'), 'settings panel must fit a low screen');

if (failures.length > 0) {
  for (const failure of failures) console.error(`ui-hud-layout: FAIL - ${failure}`);
  process.exit(1);
}
console.log('ui-hud-layout: OK - vehicle stays visible, settings fit, online status follows the mode');
