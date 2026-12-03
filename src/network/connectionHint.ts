/**
 * Подсказка игроку, пока нет связи с сервером. Бесплатный хостинг засыпает, и
 * подъём занимает около минуты: без объяснения «Подключение…» выглядит как поломка.
 */
export type ConnectionHint = 'none' | 'waking' | 'unreachable';

/** Короткие сбои и обычное подключение молча не комментируем. */
export const HINT_AFTER_MS = 5_000;
/** Дольше холодного старта хостинга: дальше это уже «не отвечает». */
export const UNREACHABLE_AFTER_MS = 75_000;

export function connectionHint(
  status: 'disconnected' | 'connecting' | 'connected',
  waitedMs: number,
): ConnectionHint {
  if (status === 'connected' || waitedMs < HINT_AFTER_MS) return 'none';
  return waitedMs < UNREACHABLE_AFTER_MS ? 'waking' : 'unreachable';
}

export const CONNECTION_HINT_TEXT: Record<Exclude<ConnectionHint, 'none'>, string> = {
  waking: 'Сервер просыпается: на бесплатном хостинге это занимает до минуты. Игра подключится сама.',
  unreachable: 'Сервер не отвечает. Попытки продолжаются, можно зайти позже.',
};
