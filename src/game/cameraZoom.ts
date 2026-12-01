// Zoom of the in-game camera, shared by the HUD buttons, the -/= keys, the mouse
// wheel and the saved preferences. Kept free of DOM/React so it can be tested.

export const CAMERA_MIN_ZOOM = 0.6;
export const CAMERA_MAX_ZOOM = 1.5;
export const CAMERA_ZOOM_STEP = 0.1;
/** Wheel travel in pixels worth one zoom step; a mouse notch is about 100. */
const WHEEL_STEP_PIXELS = 60;

/** `zoom` moved by `steps` steps, within limits and without float residue. */
export function stepZoom(zoom: number, steps: number): number {
  const next = Math.round((zoom + steps * CAMERA_ZOOM_STEP) * 100) / 100;
  return Math.min(CAMERA_MAX_ZOOM, Math.max(CAMERA_MIN_ZOOM, next));
}

/**
 * Turns wheel events into zoom steps: one per mouse notch, while the stream of
 * tiny deltas from a touchpad adds up to one step at a time. `carry` is the
 * travel not yet spent; pass back the returned one with the next event.
 */
export function wheelZoomStep(carry: number, deltaY: number, deltaMode = 0): { step: -1 | 0 | 1; carry: number } {
  // Some browsers report lines or pages instead of pixels.
  const pixels = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? WHEEL_STEP_PIXELS : 1);
  if (pixels === 0) return { step: 0, carry };
  const total = Math.sign(carry) === Math.sign(pixels) ? carry + pixels : pixels;
  if (Math.abs(total) < WHEEL_STEP_PIXELS) return { step: 0, carry: total };
  // Rolling the wheel away (negative delta) zooms in.
  return { step: total < 0 ? 1 : -1, carry: 0 };
}
