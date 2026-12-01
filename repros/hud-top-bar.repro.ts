// Desktop top bar: named buttons with their keys, a clickable way into the
// pause menu, city counters only with the FPS setting, and gaps that let clicks
// through to the game.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (msg: string) => { console.error(`hud-top-bar: FAIL - ${msg}`); process.exit(1); };

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'HUD.tsx'), 'utf8')
  .split('\r\n').join('\n');
const start = source.indexOf('<nav aria-label="Разделы игры"');
const end = source.indexOf('{/* Top Right: Minimap Radar */}');
if (start < 0 || end < start) fail('desktop top bar not found');
const toolbar = source.slice(start, end);

for (const [id, label, key] of [['btn-open-garage', 'Гараж', 'G'], ['btn-open-missions', 'Задания', 'J'], ['btn-open-multiplayer', 'Чат', 'Enter']]) {
  if (!toolbar.includes(`id="${id}"`)) fail(`${id} is missing`);
  if (!toolbar.includes(`<span className={TOOL_LABEL}>${label}</span>`)) fail(`${id} has no readable label`);
  if (!toolbar.includes(`<kbd className={TOOL_KEY}>${key}</kbd>`)) fail(`${id} does not show its key`);
}
if (!/id="btn-open-pause-menu" onClick=\{onOpenPauseMenu\}/.test(toolbar)) fail('desktop needs a button for the pause menu');
if (toolbar.includes('bg-gradient')) fail('the top bar uses one surface style, no gradients');
if (!/\{showFps && \(\s*<span id="hud-debug-stats"/.test(source)) fail('city counters must follow the FPS setting');
if (!source.includes('<div id="hud-top-bar" className="relative w-full">')) fail('the empty parts of the top bar must not block the game');

console.log('hud-top-bar: OK - labelled buttons, pause menu entry, counters behind the FPS setting');
