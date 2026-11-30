// Fullscreen map camera: wheel zoom keeps the point under the cursor in place,
// drag moves the map with the pointer, and the view cannot leave the city.
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM, clampView, panBy, screenToWorld, worldToScreen, zoomAt } from '../src/game/mapView';

const WORLD = 3600;
const viewport = { width: 1600, height: 900 };
const fail = (msg: string) => { console.error(`map-fullscreen-view: FAIL - ${msg}`); process.exit(1); };
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

// 1. Zoom 1 fits the whole city into the shorter side of a wide screen.
const fit = { centerX: WORLD / 2, centerY: WORLD / 2, zoom: 1 };
const topLeft = worldToScreen(fit, viewport, WORLD, 0, 0);
const bottomRight = worldToScreen(fit, viewport, WORLD, WORLD, WORLD);
if (!near(topLeft.y, 0) || !near(bottomRight.y, viewport.height)) fail('zoom 1 must fit the city vertically');
if (!(topLeft.x > 0 && bottomRight.x < viewport.width)) fail('zoom 1 must keep the city inside a wide screen');

// 2. screen <-> world round-trips.
const v = { centerX: 1000, centerY: 2500, zoom: 2.7 };
const s = worldToScreen(v, viewport, WORLD, 1234, 567);
const w = screenToWorld(v, viewport, WORLD, s.x, s.y);
if (!near(w.x, 1234) || !near(w.y, 567)) fail('screenToWorld must invert worldToScreen');

// 3. Wheel zoom anchors at the cursor.
const cursor = { x: 300, y: 200 };
const before = screenToWorld(v, viewport, WORLD, cursor.x, cursor.y);
const zoomed = zoomAt(v, viewport, WORLD, 1.5, cursor.x, cursor.y);
const after = screenToWorld(zoomed, viewport, WORLD, cursor.x, cursor.y);
if (!near(zoomed.zoom, 2.7 * 1.5)) fail('zoomAt must multiply zoom');
if (!near(before.x, after.x, 1e-3) || !near(before.y, after.y, 1e-3)) fail('point under the cursor must stay put while zooming');

// 4. Zoom limits.
if (zoomAt(v, viewport, WORLD, 100, 800, 450).zoom !== MAP_MAX_ZOOM) fail('zoom must stop at MAP_MAX_ZOOM');
if (zoomAt(v, viewport, WORLD, 0.001, 800, 450).zoom !== MAP_MIN_ZOOM) fail('zoom must stop at MAP_MIN_ZOOM');

// 5. Drag moves the map together with the pointer.
const grabbed = screenToWorld(v, viewport, WORLD, 500, 500);
const panned = panBy(v, viewport, WORLD, 40, -25);
const underPointer = screenToWorld(panned, viewport, WORLD, 540, 475);
if (!near(grabbed.x, underPointer.x) || !near(grabbed.y, underPointer.y)) fail('dragged point must follow the pointer');

// 6. The center cannot be dragged out of the city.
const flung = panBy(v, viewport, WORLD, -1e6, 1e6);
if (flung.centerX !== WORLD || flung.centerY !== 0) fail('pan must clamp the center to the city bounds');
const clamped = clampView({ centerX: -5, centerY: WORLD + 5, zoom: 0.2 }, WORLD);
if (clamped.centerX !== 0 || clamped.centerY !== WORLD || clamped.zoom !== MAP_MIN_ZOOM) fail('clampView must clamp center and zoom');

console.log('map-fullscreen-view: OK - cursor-anchored zoom, drag pan and city bounds hold');
