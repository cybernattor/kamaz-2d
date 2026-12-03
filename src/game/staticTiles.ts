/**
 * Резкая карта: запечённый снимок города рисуется не плотнее ~1,14 пикселя на единицу мира
 * (потолок текстуры), а экран телефона даёт 2-3. Поверх этого снимка подгружаются плитки,
 * запечённые в масштабе экрана. Пока плитка не готова, видна обычная мыльная картинка.
 * Здесь только чистая логика: какие плитки нужны, в каком масштабе и что выгрузить.
 */

/** Сторона плитки в единицах мира: 3600 / 400 = 9 плиток по стороне. */
export const TILE_SIZE = 400;
/** Запас вокруг плитки: соседние плитки перекрываются, и между ними нет шва. */
export const TILE_PAD = 4;
/**
 * Допустимые масштабы плиток (пикселей на единицу мира). Для каждого `scale * TILE_SIZE` и
 * `scale * TILE_PAD` целые: плитка ложится на пиксельную сетку без полупикселя.
 */
export const TILE_SCALES = [1.5, 2, 2.5, 3] as const;

export interface TileCoord {
  tx: number;
  ty: number;
}

export interface WorldRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const tileKey = (tx: number, ty: number) => `${tx},${ty}`;

export function tilesPerSide(worldSize: number, tileSize = TILE_SIZE) {
  return Math.ceil(worldSize / tileSize);
}

/**
 * Плитки, пересекающие `view` с запасом `margin` (единиц мира), ближайшие к центру первыми:
 * сначала запекается то, что игрок видит сейчас.
 */
export function visibleTiles(view: WorldRect, margin: number, worldSize: number, tileSize = TILE_SIZE): TileCoord[] {
  const last = tilesPerSide(worldSize, tileSize) - 1;
  const clamp = (value: number) => Math.max(0, Math.min(last, value));
  const x0 = clamp(Math.floor((view.left - margin) / tileSize));
  const x1 = clamp(Math.floor((view.right + margin) / tileSize));
  const y0 = clamp(Math.floor((view.top - margin) / tileSize));
  const y1 = clamp(Math.floor((view.bottom + margin) / tileSize));
  const cx = (view.left + view.right) / 2;
  const cy = (view.top + view.bottom) / 2;
  const tiles: Array<TileCoord & { distance: number }> = [];
  for (let ty = y0; ty <= y1; ty += 1) {
    for (let tx = x0; tx <= x1; tx += 1) {
      const distance = Math.hypot((tx + 0.5) * tileSize - cx, (ty + 0.5) * tileSize - cy);
      tiles.push({ tx, ty, distance });
    }
  }
  return tiles.sort((a, b) => a.distance - b.distance).map(({ tx, ty }) => ({ tx, ty }));
}

/**
 * Масштаб плиток для текущей плотности экрана и зума, либо null, если хватает обычного снимка.
 * Берётся ближайший допустимый масштаб не ниже нужного, но не выше `maxScale` (память).
 */
export function chooseTileScale(
  pixelRatio: number,
  zoom: number,
  baseScale: number,
  maxScale: number,
): number | null {
  const wanted = pixelRatio * zoom;
  // Снимок уже даёт почти нужную плотность: плитки только съели бы память.
  if (wanted <= baseScale * 1.15) return null;
  const allowed = TILE_SCALES.filter((scale) => scale <= maxScale);
  if (allowed.length === 0) return null;
  const fit = allowed.find((scale) => scale >= wanted) ?? allowed[allowed.length - 1];
  return fit > baseScale * 1.15 ? fit : null;
}

/** Сколько плиток в масштабе `scale` помещается в бюджет памяти (RGBA, 4 байта на пиксель). */
export function tileBudget(budgetBytes: number, scale: number, tileSize = TILE_SIZE, pad = TILE_PAD) {
  const side = Math.ceil((tileSize + pad * 2) * scale);
  return Math.max(0, Math.floor(budgetBytes / (side * side * 4)));
}

/** Кто из загруженных плиток уходит: дальние от `keep`, пока не уложимся в `limit`. */
export function tilesToEvict(loaded: string[], keep: ReadonlySet<string>, limit: number): string[] {
  const overflow = loaded.length - Math.max(0, limit);
  if (overflow <= 0) return [];
  // Нужные сейчас не выгружаем; из остальных уходят самые старые в порядке загрузки.
  return loaded.filter((key) => !keep.has(key)).slice(0, overflow);
}
