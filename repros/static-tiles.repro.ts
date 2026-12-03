import {
  TILE_PAD, TILE_SCALES, TILE_SIZE, chooseTileScale, tileBudget, tileKey, tilesPerSide, tilesToEvict, visibleTiles,
} from '../src/game/staticTiles';

function check(name: string, ok: boolean, detail = '') {
  if (!ok) {
    console.error(`FAIL: ${name} ${detail}`);
    process.exitCode = 1;
  }
}

const WORLD = 3600;

// Сетка.
check('9 плиток по стороне', tilesPerSide(WORLD) === 9);
for (const scale of TILE_SCALES) {
  check(`масштаб ${scale}: плитка и запас целые в пикселях`,
    Number.isInteger(scale * TILE_SIZE) && Number.isInteger(scale * TILE_PAD));
}

// Какие плитки нужны.
const view = { left: 1300, top: 1300, right: 2100, bottom: 1700 };
const tiles = visibleTiles(view, 0, WORLD);
const keys = new Set(tiles.map((t) => tileKey(t.tx, t.ty)));
check('видимая область покрыта', [3, 4, 5].every((x) => [3, 4].every((y) => keys.has(tileKey(x, y)))));
check('лишнего без запаса нет', tiles.length === 6, `получили ${tiles.length}`);
const withMargin = visibleTiles(view, 400, WORLD);
check('запас добавляет соседей', withMargin.length > tiles.length);
check('центральная плитка первая', tileKey(withMargin[0].tx, withMargin[0].ty) === '4,3' || tileKey(withMargin[0].tx, withMargin[0].ty) === '4,4');
const corner = visibleTiles({ left: -500, top: -500, right: 100, bottom: 100 }, 400, WORLD);
check('вне мира плитки не просим', corner.every((t) => t.tx >= 0 && t.ty >= 0 && t.tx <= 8 && t.ty <= 8) && corner.length > 0);
const sorted = withMargin.map((t) => Math.hypot((t.tx + 0.5) * TILE_SIZE - 1700, (t.ty + 0.5) * TILE_SIZE - 1500));
check('порядок от центра к краю', sorted.every((d, i) => i === 0 || d >= sorted[i - 1] - 1e-9));

// Масштаб.
check('экран обычной плотности: плитки не нужны', chooseTileScale(1, 1, 1.138, 3) === null);
check('десктоп 1.5 на зуме 1: плитка 1.5', chooseTileScale(1.5, 1, 1.138, 3) === 1.5);
check('телефон 2 на зуме 1: плитка 2', chooseTileScale(2, 1, 1.138, 2.5) === 2);
check('зум 1.5 при плотности 2: нужно 3, но память даёт 2.5', chooseTileScale(2, 1.5, 1.138, 2.5) === 2.5);
check('потолок памяти ниже любого масштаба: null', chooseTileScale(3, 1.5, 1.138, 1.0) === null);
check('зум 0.6 при плотности 2: плотность 1.2, снимка хватает', chooseTileScale(2, 0.6, 1.138, 3) === null);
check('промежуточная плотность округляется вверх', chooseTileScale(2, 1.1, 1.138, 3) === 2.5);

// Память.
const bytes = 60 * 1024 * 1024;
check('чем крупнее масштаб, тем меньше плиток', tileBudget(bytes, 3) < tileBudget(bytes, 2));
check('бюджет считает RGBA с запасом', tileBudget(bytes, 2) === Math.floor(bytes / (Math.ceil((TILE_SIZE + TILE_PAD * 2) * 2) ** 2 * 4)));
check('нулевой бюджет: 0 плиток', tileBudget(0, 2) === 0);

// Выгрузка.
const loaded = ['a', 'b', 'c', 'd', 'e'];
check('влезаем в лимит: ничего не уходит', tilesToEvict(loaded, new Set(), 5).length === 0);
check('уходят самые старые', tilesToEvict(loaded, new Set(), 3).join() === 'a,b');
check('нужные сейчас не уходят', tilesToEvict(loaded, new Set(['a', 'b']), 3).join() === 'c,d');
check('если все нужны, выгружать нечего', tilesToEvict(loaded, new Set(loaded), 2).length === 0);

if (!process.exitCode) console.log('FIXED: плитки: какие нужны, в каком масштабе, сколько держать и что выгружать.');
