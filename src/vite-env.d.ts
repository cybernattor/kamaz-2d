/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Адрес мультиплеер-сервера, если фронтенд раздаётся отдельно. */
  readonly VITE_BACKEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
