/**
 * Адреса мультиплеер-сервера. Если фронтенд раздаёт тот же сервер (Render, dev),
 * `VITE_BACKEND_URL` не задан и всё идёт на текущий хост. Если фронтенд лежит
 * отдельно (GitHub Pages), в сборку подставляется адрес сервера:
 * `https://sandbox-rp.onrender.com` (http/https/ws/wss, слэш на конце не важен).
 */
export interface PageLocation {
  protocol: string;
  host: string;
}

function backendBase(backend: string | undefined): URL | null {
  const raw = backend?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'ws:') url.protocol = 'http:';
    if (url.protocol === 'wss:') url.protocol = 'https:';
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function resolveWsUrl(backend: string | undefined, page: PageLocation): string {
  const base = backendBase(backend);
  if (base) return `${base.protocol === 'https:' ? 'wss:' : 'ws:'}//${base.host}/ws`;
  return `${page.protocol === 'https:' ? 'wss:' : 'ws:'}//${page.host || 'localhost:3000'}/ws`;
}

/** Абсолютный адрес API или null, если сервер тот же, что и у страницы. */
export function resolveRemoteApiUrl(backend: string | undefined, path: string): string | null {
  const base = backendBase(backend);
  return base ? `${base.origin}${path}` : null;
}
