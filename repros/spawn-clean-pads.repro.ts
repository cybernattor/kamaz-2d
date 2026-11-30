// Players appear on clean parking pads: not on a crate, not inside a house, not
// on a road, not inside each other, and the depot start has an open way out.
import { CityMap } from '../src/game/cityMap';
import { buildSpawnPads, DEPOT_START, isCleanPad, isClearOfBuildings, SPAWN_GAP, SPAWN_PAD_COUNT } from '../src/game/spawn';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

const map = new CityMap();
const pads = buildSpawnPads(map);

check(pads.length === SPAWN_PAD_COUNT, `expected ${SPAWN_PAD_COUNT} pads, got ${pads.length}`);
check(pads[0].x === DEPOT_START.x && pads[0].y === DEPOT_START.y, 'the first pad must be the depot start');
for (const [i, pad] of pads.entries()) {
  check(isCleanPad(map, pad.x, pad.y), `pad ${i} (${pad.x},${pad.y}) is blocked`);
  for (const other of pads.slice(i + 1)) {
    check(Math.hypot(pad.x - other.x, pad.y - other.y) >= SPAWN_GAP, `pads too close at (${pad.x},${pad.y})`);
  }
}
check(JSON.stringify(pads) === JSON.stringify(buildSpawnPads(new CityMap())), 'client and server must get the same pads');

// From every pad a car can reach a road without driving through a house.
const STEP = 20;
const reachesRoad = (from: { x: number; y: number }) => {
  const queue = [from];
  const seen = new Set([`${from.x},${from.y}`]);
  while (queue.length > 0 && seen.size < 20000) {
    const { x, y } = queue.shift()!;
    if (map.clearanceToRoads({ x, y, width: 0, height: 0 }) <= 0) return true;
    for (const [dx, dy] of [[STEP, 0], [-STEP, 0], [0, STEP], [0, -STEP]]) {
      const next = { x: x + dx, y: y + dy };
      const key = `${next.x},${next.y}`;
      if (!seen.has(key) && isClearOfBuildings(map, next.x, next.y)) { seen.add(key); queue.push(next); }
    }
  }
  return false;
};
for (const pad of pads) check(reachesRoad(pad), `pad (${pad.x},${pad.y}) has no way to a road`);

// Straight east from the start to the driveway: nothing in the lane.
const driveway = map.roads.find((road) => road.id === 'road-depot-access');
if (!driveway) failures.push('depot driveway is missing');
else {
  for (let x = DEPOT_START.x; x <= driveway.points[0].x; x += 20) {
    check(isClearOfBuildings(map, x, DEPOT_START.y), `exit lane runs into a house at x=${x}`);
    const prop = map.destructibles.find((o) => Math.abs(o.x - x) < 55 && Math.abs(o.y - DEPOT_START.y) < 25);
    check(!prop, `exit lane is blocked by ${prop?.id} at x=${x}`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`spawn-clean-pads: FAIL - ${failure}`);
  process.exit(1);
}
console.log(`spawn-clean-pads: OK - ${pads.length} clean pads, depot exit is open`);
