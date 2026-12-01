import { CityMap, WORLD_SIZE } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { Pedestrian } from '../src/types';

const DELTA = 1 / 30;
/** Seconds a walker may stay within STUCK_RADIUS of one spot while "walking". */
const STUCK_SECONDS = 8;
const STUCK_RADIUS = 20;

function fail(message: string): never {
  throw new Error(message);
}

function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/**
 * Pedestrians used to snap to the bounds of their sidewalk every tick, so they
 * flickered between two points, marched on the spot, teleported back after a
 * dodge, and parked drivers flew off the map. No walker may ever move further
 * in one tick than its speed allows (stepping out of a front door excepted),
 * and none may "walk" on the spot.
 */
function longRun(seed: number) {
  Math.random = seededRandom(seed);
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const peds = traffic.pedestrians;
  const anchors = new Map<Pedestrian, { x: number; y: number; tick: number }>();
  let largest = 0;

  for (let tick = 0; tick < 30 * 300; tick += 1) {
    map.updateTrafficLights(DELTA);
    traffic.updateTraffic(DELTA);
    const before = new Map(peds.map((ped) => [ped, { ...ped }]));
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    if (traffic.pedestrians !== peds) fail('The pedestrian array was replaced; traffic and rendering share it');
    largest = Math.max(largest, peds.length);

    for (const ped of peds) {
      const was = before.get(ped);
      const where = `seed ${seed}, t=${(tick * DELTA).toFixed(1)}s, ${ped.id} (${ped.x.toFixed(0)},${ped.y.toFixed(0)}) ${ped.state}`;
      if (ped.x < 0 || ped.y < 0 || ped.x > WORLD_SIZE || ped.y > WORLD_SIZE) fail(`Pedestrian left the world: ${where}`);
      if (was && was.state !== 'indoors' && was.state !== 'ragdoll') {
        const moved = Math.hypot(ped.x - was.x, ped.y - was.y);
        const allowed = Math.max(was.speed, ped.speed) * 60 * DELTA + 0.01;
        if (moved > allowed) fail(`Pedestrian moved ${moved.toFixed(1)} in one tick, allowed ${allowed.toFixed(1)}: ${where}`);
      }
      const anchor = anchors.get(ped);
      if (ped.state !== 'walking') anchors.delete(ped);
      else if (!anchor || Math.hypot(ped.x - anchor.x, ped.y - anchor.y) > STUCK_RADIUS) anchors.set(ped, { x: ped.x, y: ped.y, tick });
      else if ((tick - anchor.tick) * DELTA > STUCK_SECONDS) {
        fail(`Walking pedestrian has not left one spot for ${STUCK_SECONDS}s (target ${ped.targetX.toFixed(0)},${ped.targetY.toFixed(0)}): ${where}`);
      }
    }
  }
  // 35 residents, plus at most one driver left on foot per car.
  const limit = 35 + traffic.npcVehicles.length * 3;
  if (largest > limit) fail(`Pedestrians pile up: ${largest} at once (seed ${seed})`);
  console.log(`seed ${seed}: ${peds.length} pedestrians at the end, ${largest} at most`);
}

function lonePedestrian() {
  const traffic = new TrafficAI(new CityMap());
  const ped = traffic.pedestrians[0];
  if (!ped) fail('Fixture pedestrian was not created');
  traffic.pedestrians.splice(1);
  for (const npc of traffic.npcVehicles) npc.health = 0;
  return { traffic, ped };
}

/** Left off its line (after a dodge or a shove), a walker comes back on foot. */
function returnsToSidewalkOnFoot() {
  const { traffic, ped } = lonePedestrian();
  const line = 1320 - 142;
  Object.assign(ped, {
    walkRoadType: 'vertical', walkRoadCoord: 1320, walkSide: -142, walkDirection: 1,
    x: line - 70, y: 1750, targetX: line, targetY: 2100, state: 'walking', speed: 1.1,
    lifeStage: 'sidewalk', buildingId: undefined, crosswalk: undefined,
  });
  for (let tick = 0; tick < 30 * 6; tick += 1) {
    const { x, y } = ped;
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    if (Math.hypot(ped.x - x, ped.y - y) > ped.speed * 60 * DELTA + 0.01) {
      fail(`Walker teleported back to the sidewalk: (${x.toFixed(0)},${y.toFixed(0)}) -> (${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
    }
  }
  if (Math.abs(ped.x - line) > 6) fail(`Walker did not return to the sidewalk line: x=${ped.x.toFixed(1)}`);
}

/** A horn in the middle of a zebra makes the walker hurry over, not teleport or wander off it. */
function hornOnCrosswalk() {
  const { traffic, ped } = lonePedestrian();
  // Crossing the avenue at y=1450 along the zebra west of the x=1320 line.
  const zebraX = 1320 - 142;
  Object.assign(ped, {
    walkRoadType: 'vertical', walkRoadCoord: 1320, walkSide: -142, walkDirection: 1,
    x: zebraX, y: 1450, targetX: zebraX, targetY: 1592, state: 'walking', speed: 1.1,
    lifeStage: 'sidewalk', buildingId: undefined, panicCooldown: 0,
    crosswalk: {
      signalId: 'none', waypointIndex: 1,
      waypoints: [{ x: zebraX, y: 1308 }, { x: zebraX, y: 1592 }, { x: zebraX, y: 1592 }],
    },
  });
  traffic.updatePedestrians(DELTA, zebraX + 60, 1450, false);
  for (let tick = 0; tick < 30 * 5; tick += 1) {
    const { x, y, speed } = ped;
    traffic.updatePedestrians(DELTA, zebraX + 60, 1450, true);
    if (Math.hypot(ped.x - x, ped.y - y) > Math.max(speed, ped.speed) * 60 * DELTA + 0.01) fail('Honked walker teleported off the crosswalk');
    if (ped.y > 1360 && ped.y < 1540 && Math.abs(ped.x - zebraX) > 12) {
      fail(`Honked walker left the zebra in mid-road: (${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
    }
  }
  if (ped.y < 1560) fail(`Honked walker did not finish crossing: y=${ped.y.toFixed(0)}`);
}

function main() {
  returnsToSidewalkOnFoot();
  hornOnCrosswalk();
  longRun(1);
  longRun(7);
  console.log('FIXED: pedestrians only ever move at walking speed, and never walk on the spot.');
}

main();
