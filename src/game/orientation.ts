/**
 * Телефон в портрете: поле, стик и педали не помещаются, поэтому игре нужна горизонталь.
 * Страница не может сама повернуть экран. Блокировку ориентации разрешают только Android
 * Chrome и только в полноэкранном режиме, iPhone её не умеет. Поэтому: пробуем заблокировать
 * (`lockLandscape`), а если не вышло — просим повернуть телефон (`needsLandscape`).
 */

/** Ширина, до которой портретный экран считается телефоном (планшет в портрете играбелен). */
export const PHONE_PORTRAIT_MAX_WIDTH = 600;

export function needsLandscape(view: { touch: boolean; width: number; height: number }): boolean {
  return view.touch && view.height > view.width && view.width < PHONE_PORTRAIT_MAX_WIDTH;
}

interface LockableDocument {
  fullscreenElement?: Element | null;
  documentElement: { requestFullscreen?: () => Promise<void> };
}

/** В lib.dom у ScreenOrientation нет `lock`, поэтому тип намеренно широкий. */
interface LockableScreen {
  orientation?: object;
}

/**
 * Пытается войти в полноэкранный режим и закрепить горизонталь. Вызывать из жеста
 * пользователя (нажатие «Играть»). Любой отказ браузера не ошибка: вернёт false, и
 * игрок увидит просьбу повернуть телефон.
 */
export async function lockLandscape(doc: LockableDocument, screen: LockableScreen): Promise<boolean> {
  try {
    if (!doc.fullscreenElement && doc.documentElement.requestFullscreen) {
      await doc.documentElement.requestFullscreen();
    }
    const orientation = screen.orientation as { lock?: (orientation: 'landscape') => Promise<void> } | undefined;
    if (!orientation?.lock) return false;
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}
