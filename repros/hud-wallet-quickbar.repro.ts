import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'components', 'HUD.tsx'), 'utf8');
const fail = (msg: string) => { console.error(`hud-wallet-quickbar: FAIL - ${msg}`); process.exit(1); };

const topBar = source.indexOf('id="hud-top-bar"');
const middle = source.indexOf('2. MIDDLE AREA');
const readout = source.indexOf('id="hud-touch-readout"');
if (topBar < 0 || middle < 0) fail('не нашли верхнюю панель или маркер средней части HUD');

// На сенсорных экранах скорость и быстрые кнопки живут внутри верхней панели, в одном ряду
// с навигацией; отдельной строкой под ней они раньше занимали место, хотя справа было пусто.
if (readout < 0 || !(topBar < readout && readout < middle)) {
  fail('блок скорости и быстрых кнопок должен быть внутри верхней панели, а не отдельной строкой под ней');
}

// На компьютере баланс виден в верхней панели, и только там, где есть экономика (Карьера).
const wallet = source.indexOf('id="hud-wallet"');
if (wallet < 0 || !(topBar < wallet && wallet < middle)) fail('на десктопе нет плашки баланса в верхней панели');
const before = source.slice(Math.max(0, wallet - 400), wallet);
if (!/economy && \(/.test(before)) fail('плашка баланса должна показываться только при economy (Карьера)');
const walletBlock = source.slice(wallet, wallet + 400);
if (!/formatRubles\(playerChar\.money\)/.test(walletBlock) || !/reputation/.test(walletBlock)) {
  fail('в плашке должны быть деньги и репутация');
}

console.log('hud-wallet-quickbar: OK - баланс на десктопе в Карьере, быстрые кнопки в одном ряду с навигацией');
