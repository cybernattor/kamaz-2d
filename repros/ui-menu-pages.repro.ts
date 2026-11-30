// Missions, garage and online are pages of the same fullscreen menu as the map
// and the pause menu (shared tabs, career pauses under them), and the HUD uses
// the shared surface styles instead of its own.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8').split('\r\n').join('\n');

for (const [file, tab] of [['MissionsModal', 'missions'], ['GarageModal', 'garage'], ['MultiplayerModal', 'online']]) {
  const source = read('components', `${file}.tsx`);
  check(source.includes('<MenuPage') && source.includes(`active="${tab}"`), `${file} must be a menu page on the "${tab}" tab`);
  check(source.includes('onSelectTab={onSelectTab}'), `${file} must let the player switch tabs`);
}
check(read('components', 'MenuPage.tsx').includes('<MenuTabBar'), 'menu pages need the shared tab bar');

const app = read('App.tsx');
const pause = app.slice(app.indexOf('simulationPausedRef.current = isSimulationPaused('), app.indexOf('// Handle Keyboard Input'));
for (const flag of ['showPauseMenu', 'showFullMap', 'showGarage', 'showMissions', 'showMultiplayer']) {
  check(pause.includes(flag), `career must pause while ${flag} is open`);
}

for (const file of ['HUD.tsx', 'OnlinePanel.tsx', 'Minimap.tsx']) {
  const source = read('components', file);
  check(source.includes("from './ui'") && source.includes('PANEL'), `${file} must use the shared panel style`);
  check(!/border-2 border-slate-700|bg-gradient-to-r/.test(source), `${file} still has the old frame or gradient style`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`ui-menu-pages: FAIL - ${failure}`);
  process.exit(1);
}
console.log('ui-menu-pages: OK - one menu shell for the pages, one surface style for the HUD');
