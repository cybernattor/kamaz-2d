import { PHONE_PORTRAIT_MAX_WIDTH, lockLandscape, needsLandscape } from '../src/game/orientation';

function check(name: string, ok: boolean) {
  if (!ok) {
    console.error(`FAIL: ${name}`);
    process.exitCode = 1;
  }
}

async function main() {
  // Когда просим повернуть телефон.
  check('телефон в портрете: просим повернуть', needsLandscape({ touch: true, width: 390, height: 780 }));
  check('телефон в горизонтали: не просим', !needsLandscape({ touch: true, width: 844, height: 390 }));
  check('планшет в портрете играбелен: не просим', !needsLandscape({ touch: true, width: 820, height: 1180 }));
  check('граница ширины', needsLandscape({ touch: true, width: PHONE_PORTRAIT_MAX_WIDTH - 1, height: 900 })
    && !needsLandscape({ touch: true, width: PHONE_PORTRAIT_MAX_WIDTH, height: 900 }));
  check('компьютер с узким окном не трогаем', !needsLandscape({ touch: false, width: 400, height: 900 }));

  // Блокировка ориентации: полный экран, потом lock; любой отказ даёт false без исключения.
  const calls: string[] = [];
  const doc = { fullscreenElement: null, documentElement: { requestFullscreen: async () => { calls.push('fullscreen'); } } };
  const okScreen = { orientation: { lock: async (value: string) => { calls.push(`lock:${value}`); } } };
  check('Android: вернул true', (await lockLandscape(doc, okScreen)) === true);
  check('сначала полный экран, потом lock landscape', calls.join(',') === 'fullscreen,lock:landscape');

  const already = { fullscreenElement: {} as Element, documentElement: { requestFullscreen: async () => { calls.push('again'); } } };
  calls.length = 0;
  await lockLandscape(already, okScreen);
  check('уже в полном экране: повторно не входим', !calls.includes('again'));

  check('iPhone без lock: false, без ошибки', (await lockLandscape(doc, { orientation: {} })) === false);
  check('нет orientation: false', (await lockLandscape(doc, {})) === false);
  const denied = { orientation: { lock: async () => { throw new Error('NotSupportedError'); } } };
  check('браузер отказал: false, без исключения', (await lockLandscape(doc, denied)) === false);
  const noFullscreen = { fullscreenElement: null, documentElement: { requestFullscreen: async () => { throw new Error('denied'); } } };
  check('полный экран запрещён: false, без исключения', (await lockLandscape(noFullscreen, okScreen)) === false);

  if (!process.exitCode) console.log('FIXED: телефон в портрете получает просьбу повернуть, а блокировка горизонтали не роняет игру.');
}

main();
