// Esc menu: with nothing open, Esc opens the pause menu; with any menu open,
// Esc closes it. Career stops the world while a fullscreen menu (Esc or map)
// is open; the shared sandbox room keeps running.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSimulationPaused, MODE_RULES } from '../src/game/gameMode';

const fail = (msg: string) => { console.error(`app-pause-menu: FAIL - ${msg}`); process.exit(1); };

if (!isSimulationPaused('career', true)) fail('career must pause while a fullscreen menu is open');
if (isSimulationPaused('career', false)) fail('career must run with no menu open');
if (isSimulationPaused('sandbox', true)) fail('sandbox (multiplayer) must never pause');
if (MODE_RULES.sandbox.multiplayer && MODE_RULES.sandbox.pauseInMenu) fail('a multiplayer mode cannot pause the shared world');

// A Windows checkout has CRLF endings; the patterns below expect LF.
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8')
  .split('\r\n').join('\n');
const modalGuard = source.indexOf('if (modalOpenRef.current) {');
const guardEnd = source.indexOf('return;\n      }', modalGuard);
const closesPause = source.indexOf('setShowPauseMenu(false);', modalGuard);
const opensPause = source.indexOf('setShowPauseMenu(true);', modalGuard);
const gameInput = source.indexOf('keysRef.current[e.code] = true;');

if (modalGuard < 0 || closesPause < 0 || closesPause > guardEnd) fail('Esc inside an open menu must close the pause menu too');
if (opensPause < 0 || opensPause < guardEnd || opensPause > gameInput) fail('Esc with no menu open must open the pause menu before game input');
if (!/modalOpenRef\.current = [^;]*showPauseMenu/.test(source)) fail('the pause menu must count as an open modal (blocks driving keys)');
if (!/if \(simulationPausedRef\.current\) \{[\s\S]{0,300}return;/.test(source)) fail('the game loop must skip the simulation while paused');

// The map extrapolates the player marker from speed; on pause it must get 0,
// or the marker runs ahead and snaps back on every HUD refresh.
if (!/playerSpeed=\{isSimulationPaused\(gameMode, true\) \? 0/.test(source)) fail('the map must get zero player speed while the world is paused');

console.log('app-pause-menu: OK - Esc toggles the menu, career pauses, sandbox keeps running');
