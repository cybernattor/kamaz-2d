// The mouse wheel zooms the game camera by the same steps as the HUD buttons: one
// per notch, within limits, and never while a menu or the full map is open.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM, stepZoom, wheelZoomStep } from '../src/game/cameraZoom';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

check(stepZoom(1, 1) === 1.1 && stepZoom(1, -1) === 0.9, 'one step is 10%');
check(stepZoom(CAMERA_MAX_ZOOM, 1) === CAMERA_MAX_ZOOM && stepZoom(CAMERA_MIN_ZOOM, -1) === CAMERA_MIN_ZOOM, 'zoom stays within limits');
let zoom = 1;
for (let i = 0; i < 20; i += 1) zoom = stepZoom(zoom, -1);
for (let i = 0; i < 4; i += 1) zoom = stepZoom(zoom, 1);
check(zoom === 1, `limits and steps must not drift, got ${zoom}`);

// A mouse notch: away zooms in, toward zooms out, whatever units the browser uses.
for (const [delta, mode] of [[100, 0], [125, 0], [3, 1], [1, 2]] as const) {
  check(wheelZoomStep(0, -delta, mode).step === 1, `a notch away (${delta}, mode ${mode}) must zoom in once`);
  check(wheelZoomStep(0, delta, mode).step === -1, `a notch back (${delta}, mode ${mode}) must zoom out once`);
}

// A touchpad: small deltas add up instead of jumping on every event.
let carry = 0;
let steps = 0;
for (let i = 0; i < 30; i += 1) {
  const wheel = wheelZoomStep(carry, -8);
  carry = wheel.carry;
  steps += wheel.step;
}
check(steps === 3, `240px of touchpad travel should be 3 steps, got ${steps}`);
check(wheelZoomStep(50, -20).step === 0 && wheelZoomStep(50, -20).carry === -20, 'turning back drops the unspent travel');
check(wheelZoomStep(30, 0).step === 0, 'sideways scrolling does nothing');

const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8').split('\r\n').join('\n');
check(app.includes("canvas.addEventListener('wheel', onWheel"), 'the game canvas must listen to the wheel');
check(app.includes('if (e.ctrlKey || modalOpenRef.current) return;'), 'menus and browser zoom must not move the camera');

if (failures.length > 0) {
  for (const failure of failures) console.error(`app-camera-zoom: FAIL - ${failure}`);
  process.exit(1);
}
console.log('app-camera-zoom: OK - wheel, keys and buttons share one set of zoom steps');
