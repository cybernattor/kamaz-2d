import { CityMap, MapRect, WORLD_SIZE } from './cityMap';

// Where players appear. The client and the server build the same CityMap, so
// both get the same list of parking pads.

/** The depot yard, facing east toward the driveway. */
export const DEPOT_START = { x: 1000, y: 1000, angle: 0 };
export const SPAWN_GAP = 150;
/** Enough for a full multiplayer room. */
export const SPAWN_PAD_COUNT = 24;

// Footprint of the longest vehicle parked at angle 0, with room around it.
const PAD = { width: 104, height: 44 };
const ROAD_CLEARANCE = 20;
const SEARCH_STEP = 25;
const SEARCH_RADIUS = 1200;

const overlaps = (a: MapRect, b: MapRect) =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;

/** A car put here touches no house. */
export const isClearOfBuildings = (map: CityMap, x: number, y: number) => {
  const footprint = { x, y, ...PAD };
  return !map.buildings.some((building) => overlaps(footprint, building));
};

/** A parking pad: on open ground, off the road, away from houses and props. */
export const isCleanPad = (map: CityMap, x: number, y: number) => {
  const footprint = { x, y, ...PAD };
  return x > 150 && y > 150 && x < WORLD_SIZE - 150 && y < WORLD_SIZE - 150
    && isClearOfBuildings(map, x, y)
    && !map.destructibles.some((prop) => overlaps(footprint, prop))
    && map.clearanceToRoads(footprint) >= ROAD_CLEARANCE;
};

/** The depot start first, then the nearest clean pads that keep their distance. */
export const buildSpawnPads = (map: CityMap) => {
  const candidates: { x: number; y: number; distance: number }[] = [];
  for (let dx = -SEARCH_RADIUS; dx <= SEARCH_RADIUS; dx += SEARCH_STEP) {
    for (let dy = -SEARCH_RADIUS; dy <= SEARCH_RADIUS; dy += SEARCH_STEP) {
      candidates.push({ x: DEPOT_START.x + dx, y: DEPOT_START.y + dy, distance: Math.hypot(dx, dy) });
    }
  }
  candidates.sort((a, b) => a.distance - b.distance || a.x - b.x || a.y - b.y);

  const pads = [{ x: DEPOT_START.x, y: DEPOT_START.y }];
  for (const { x, y } of candidates) {
    if (pads.length >= SPAWN_PAD_COUNT) break;
    if (pads.some((pad) => Math.hypot(pad.x - x, pad.y - y) < SPAWN_GAP)) continue;
    if (isCleanPad(map, x, y)) pads.push({ x, y });
  }
  return pads;
};
