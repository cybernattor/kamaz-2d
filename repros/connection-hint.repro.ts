import { CONNECTION_HINT_TEXT, HINT_AFTER_MS, UNREACHABLE_AFTER_MS, connectionHint } from '../src/network/connectionHint';

function check(name: string, actual: unknown, expected: unknown) {
  if (actual !== expected) {
    console.error(`${name}: ожидали ${JSON.stringify(expected)}, получили ${JSON.stringify(actual)}`);
    process.exitCode = 1;
  }
}

check('подключились быстро: молчим', connectionHint('connecting', 1_000), 'none');
check('граница: молчим ровно до порога', connectionHint('connecting', HINT_AFTER_MS - 1), 'none');
check('сервер просыпается', connectionHint('connecting', HINT_AFTER_MS), 'waking');
check('между попытками тоже просыпается', connectionHint('disconnected', 30_000), 'waking');
check('граница недоступности', connectionHint('disconnected', UNREACHABLE_AFTER_MS - 1), 'waking');
check('сервер не отвечает', connectionHint('connecting', UNREACHABLE_AFTER_MS), 'unreachable');
check('онлайн: подсказки нет, даже если ждали долго', connectionHint('connected', 999_999), 'none');
check('текст для просыпания есть', CONNECTION_HINT_TEXT.waking.length > 0, true);
check('текст для недоступности есть', CONNECTION_HINT_TEXT.unreachable.length > 0, true);

if (!process.exitCode) console.log('FIXED: долгое «Подключение…» объясняется: сервер просыпается, затем не отвечает.');
