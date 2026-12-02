/**
 * Какие страницы вправе подключаться к WebSocket и читать /api с другого сайта.
 * `ALLOWED_ORIGINS` — список через запятую, например
 * `https://cybernattor.github.io` (только схема и хост, без пути).
 */
export function parseAllowedOrigins(value: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const part of (value ?? '').split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (url.protocol === 'http:' || url.protocol === 'https:') origins.add(url.origin);
    } catch {
      // Битая запись не должна открывать доступ всем.
    }
  }
  return origins;
}

/** Нет Origin (не браузер) и тот же хост разрешены; чужой сайт — только из списка. */
export function isOriginAllowed(
  origin: string | undefined,
  host: string | undefined,
  allowed: ReadonlySet<string>,
): boolean {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.host === host || allowed.has(url.origin);
  } catch {
    return false;
  }
}
