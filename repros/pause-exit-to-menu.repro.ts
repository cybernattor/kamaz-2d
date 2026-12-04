import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pause = readFileSync(join(root, 'src', 'components', 'PauseMenu.tsx'), 'utf8');
const app = readFileSync(join(root, 'src', 'App.tsx'), 'utf8');
const fail = (msg: string) => { console.error(`pause-exit-to-menu: FAIL - ${msg}`); process.exit(1); };

// В меню паузы есть выход на стартовый экран: раньше из игры можно было уйти
// только закрыв вкладку.
if (!/id="btn-pause-exit"[^>]*onClick=\{onExitToMenu\}/.test(pause)) fail('в меню паузы нет кнопки #btn-pause-exit');

const exit = app.indexOf('const exitToMainMenu');
if (exit < 0) fail('в App нет exitToMainMenu');
const body = app.slice(exit, app.indexOf('}, []);', exit));
if (!/setGameStarted\(false\)/.test(body)) fail('выход должен возвращать стартовый экран (gameStarted = false)');
if (!/setShowPauseMenu\(false\)/.test(body)) fail('выход должен закрывать меню паузы');
if (!/speed = 0/.test(body)) fail('машина игрока не должна катиться за стартовым экраном');
if (!/onExitToMenu=\{exitToMainMenu\}/.test(app)) fail('кнопка не подключена к exitToMainMenu');

// Комната Песочницы покидается тем, что эффект мультиплеера зависит от gameStarted
// и в очистке вызывает disconnect.
const mpEffect = app.slice(app.indexOf('new MultiplayerClient('), app.indexOf('// Update InVehicle ref'));
if (!/mp\.disconnect\(\)/.test(mpEffect) || !/\[gameStarted, gameMode\]/.test(mpEffect)) {
  fail('мультиплеер должен отключаться, когда gameStarted становится false');
}

console.log('pause-exit-to-menu: OK - из паузы можно выйти в главное меню, комната Песочницы покидается');
