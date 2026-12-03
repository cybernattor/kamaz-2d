import { useEffect, useState } from 'react';
import { ConnectionHint, connectionHint } from './connectionHint';

/**
 * Считает, сколько уже нет связи. `active` — идёт ли вообще онлайн-режим:
 * в Карьере статус всегда «disconnected», и подсказывать там нечего.
 */
export function useConnectionHint(
  status: 'disconnected' | 'connecting' | 'connected',
  active: boolean,
): ConnectionHint {
  const waiting = active && status !== 'connected';
  const [waitedMs, setWaitedMs] = useState(0);

  useEffect(() => {
    if (!waiting) {
      setWaitedMs(0);
      return;
    }
    const startedAt = Date.now();
    setWaitedMs(0);
    const timer = setInterval(() => setWaitedMs(Date.now() - startedAt), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  return waiting ? connectionHint(status, waitedMs) : 'none';
}
