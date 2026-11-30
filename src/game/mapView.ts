// Camera math for the fullscreen map. Kept free of DOM/React so the zoom and
// pan rules can be checked by a deterministic repro.

export interface MapView {
  /** World point shown in the middle of the viewport. */
  centerX: number;
  centerY: number;
  /** 1 = the whole city fits the shorter side of the viewport. */
  zoom: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export const MAP_MIN_ZOOM = 1;
export const MAP_MAX_ZOOM = 6;

/** Screen pixels per world unit. */
export function mapScale(view: MapView, viewport: Viewport, worldSize: number): number {
  return (Math.min(viewport.width, viewport.height) / worldSize) * view.zoom;
}

export function worldToScreen(
  view: MapView, viewport: Viewport, worldSize: number, wx: number, wy: number,
): { x: number; y: number } {
  const s = mapScale(view, viewport, worldSize);
  return { x: (wx - view.centerX) * s + viewport.width / 2, y: (wy - view.centerY) * s + viewport.height / 2 };
}

export function screenToWorld(
  view: MapView, viewport: Viewport, worldSize: number, sx: number, sy: number,
): { x: number; y: number } {
  const s = mapScale(view, viewport, worldSize);
  return { x: (sx - viewport.width / 2) / s + view.centerX, y: (sy - viewport.height / 2) / s + view.centerY };
}

/** The center never leaves the city, so the map cannot be dragged into the void. */
export function clampView(view: MapView, worldSize: number): MapView {
  const zoom = Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, view.zoom));
  return {
    zoom,
    centerX: Math.min(worldSize, Math.max(0, view.centerX)),
    centerY: Math.min(worldSize, Math.max(0, view.centerY)),
  };
}

/** Zoom keeping the world point under (sx, sy) fixed on screen — wheel zoom at the cursor. */
export function zoomAt(
  view: MapView, viewport: Viewport, worldSize: number, factor: number, sx: number, sy: number,
): MapView {
  const anchor = screenToWorld(view, viewport, worldSize, sx, sy);
  const zoom = Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, view.zoom * factor));
  const s = (Math.min(viewport.width, viewport.height) / worldSize) * zoom;
  return clampView({
    zoom,
    centerX: anchor.x - (sx - viewport.width / 2) / s,
    centerY: anchor.y - (sy - viewport.height / 2) / s,
  }, worldSize);
}

/** Shift the view by a screen-space drag delta. */
export function panBy(view: MapView, viewport: Viewport, worldSize: number, dx: number, dy: number): MapView {
  const s = mapScale(view, viewport, worldSize);
  return clampView({ ...view, centerX: view.centerX - dx / s, centerY: view.centerY - dy / s }, worldSize);
}
