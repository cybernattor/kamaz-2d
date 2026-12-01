import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';
import { Pedestrian, VehicleInstance } from '../src/types';

const DELTA = 1 / 30;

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

function vehicle(id: string, x: number, y: number, extra: Partial<VehicleInstance> = {}): VehicleInstance {
  return {
    id, type: 'sedan', x, y, angle: Math.PI / 2, speed: 0, steeringAngle: 0, angularVelocity: 0,
    color: '#fff', health: 100, maxHealth: 100, headlights: 0, turnSignal: 'none', isBraking: false,
    isReversing: false, isHonking: false, isSiren: false, isPlayer: false, smokeTimer: 0, ...extra,
  };
}

function lonePedestrian() {
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const ped = traffic.pedestrians[0];
  if (!ped) fail('Fixture pedestrian was not created');
  traffic.pedestrians.splice(1);
  traffic.npcVehicles.length = 0;
  return { map, traffic, ped };
}

/** Distance outside the body physics treats as solid (negative = inside). */
function gapToBody(ped: Pedestrian, car: VehicleInstance) {
  const config = VEHICLE_CONFIGS[car.type];
  const dx = ped.x - car.x;
  const dy = ped.y - car.y;
  const forward = Math.abs(dx * Math.cos(car.angle) + dy * Math.sin(car.angle));
  const lateral = Math.abs(-dx * Math.sin(car.angle) + dy * Math.cos(car.angle));
  return Math.max(forward - config.length / 2 - 5, lateral - config.width / 2 - 5);
}

/** Physics must see walkers where they are now, not where they first appeared. */
function physicsFollowsWalkers() {
  const physics = new PhysicsEngine();
  const car = vehicle('runner', 2000, 2000, { angle: 0, speed: 8 });
  const { ped } = lonePedestrian();
  Object.assign(ped, { x: 100, y: 100, state: 'walking' });
  const peds = [ped];
  physics.resolveAllCollisions([car], [], peds, [], undefined, DELTA);
  Object.assign(ped, { x: car.x + 10, y: car.y });
  physics.resolveAllCollisions([car], [], peds, [], undefined, DELTA);
  if (String(ped.state) !== 'ragdoll') fail('A pedestrian who walked away from where it appeared passes through cars');

  car.speed = 8;
  const late: Pedestrian = { ...ped, id: 'late', x: car.x + 10, y: car.y, state: 'walking', vehicleHitCooldown: 0 };
  peds.push(late);
  physics.resolveAllCollisions([car], [], peds, [], undefined, DELTA);
  if (String(late.state) !== 'ragdoll') fail('A pedestrian added later passes through cars');

  let hits = 0;
  car.speed = 8;
  Object.assign(late, { x: car.x + 10, y: car.y, vehicleHitCooldown: 0 });
  physics.resolveAllCollisions([car], [], peds, [], undefined, DELTA, undefined, () => { hits += 1; });
  if (hits !== 0) fail('A person already knocked down was run over (and billed) again');

  car.speed = 8;
  Object.assign(late, { x: car.x + 10, y: car.y, state: 'indoors', vehicleHitCooldown: 0 });
  peds.splice(0, 1);
  physics.resolveAllCollisions([car], [], peds, [], undefined, DELTA, undefined, () => { hits += 1; });
  if (String(late.state) !== 'indoors' || hits !== 0) fail('A car hit a person who is inside a building');
}

/**
 * A walker meets a car left standing on the pavement. `known` is an NPC car the
 * pedestrians can see; otherwise it is the player's parked car, which only the
 * physics knows about. Either way: no bouncing against the bumper.
 */
function carOnPavement(known: boolean, type: VehicleInstance['type'], offset: number) {
  const { traffic, ped } = lonePedestrian();
  const physics = new PhysicsEngine();
  const line = 1320 - 142;
  const car = vehicle('parked', line + offset, 1900, { type, isPlayer: !known });
  if (known) traffic.npcVehicles.push(car);
  Object.assign(ped, {
    walkRoadType: 'vertical', walkRoadCoord: 1320, walkSide: -142, walkDirection: 1,
    x: line, y: 1750, targetX: line, targetY: 2100, state: 'walking', speed: 1.1,
    lifeStage: 'sidewalk', buildingId: undefined, crosswalk: undefined,
  });
  Math.random = () => 0.99;
  let pushes = 0;
  let anchor = { x: ped.x, y: ped.y, tick: 0 };
  let furthest = ped.y;
  for (let tick = 0; tick < 30 * 40; tick += 1) {
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    const { x, y } = ped;
    physics.resolveAllCollisions([car], [], traffic.pedestrians, [], undefined, DELTA);
    if (Math.hypot(ped.x - x, ped.y - y) > 0.01) pushes += 1;
    furthest = Math.max(furthest, ped.y);
    if (Math.hypot(ped.x - anchor.x, ped.y - anchor.y) > 20) anchor = { x: ped.x, y: ped.y, tick };
    else if ((tick - anchor.tick) * DELTA > 8) fail(`Walker is stuck at a parked ${type} (${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
  }
  const label = `${known ? 'a parked NPC' : "the player's parked"} ${type} offset ${offset}`;
  if (pushes > (known ? 0 : 2)) fail(`Walker bumped into ${label} ${pushes} times`);
  if (furthest < 1960) fail(`Walker never got past ${label}: reached y=${furthest.toFixed(0)}`);
}

/** The crash handler sends drivers to the point of impact, which is inside the bodywork. */
function wreckDrivers(types: [VehicleInstance['type'], VehicleInstance['type']], angle: number) {
  const { traffic } = lonePedestrian();
  const physics = new PhysicsEngine();
  traffic.pedestrians.length = 0;
  const first = vehicle('npc_car_90', 2000, 2000, { type: types[0], angle: 0 });
  const reach = VEHICLE_CONFIGS[types[0]].length * 0.38 + VEHICLE_CONFIGS[types[1]].length * 0.38;
  const second = vehicle('npc_car_91', 2000 + reach, 2000, { type: types[1], angle });
  traffic.npcVehicles.push(first, second);
  traffic.handleVehicleCrash(first, second, 9, (first.x + second.x) / 2, 2000);
  const drivers = [...traffic.pedestrians];
  if (drivers.length !== 2) fail('Crash did not release two drivers');
  let latePushes = 0;
  let lateWalk = 0;
  for (let tick = 0; tick < 30 * 10; tick += 1) {
    const start = drivers.map((ped) => ({ x: ped.x, y: ped.y }));
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    const walked = drivers.map((ped) => ({ x: ped.x, y: ped.y }));
    physics.resolveAllCollisions([first, second], [], traffic.pedestrians, [], undefined, DELTA);
    if (tick < 30 * 6) continue;
    drivers.forEach((ped, i) => {
      if (Math.hypot(ped.x - walked[i].x, ped.y - walked[i].y) > 0.01) latePushes += 1;
      if (Math.hypot(ped.x - start[i].x, ped.y - start[i].y) > 0.01) lateWalk += 1;
    });
  }
  if (latePushes || lateWalk) fail(`Wreck drivers (${types.join('/')}) keep jittering: ${latePushes} pushes, ${lateWalk} moving ticks`);
  for (const ped of drivers) {
    for (const car of [first, second]) {
      if (gapToBody(ped, car) < 0) fail(`${ped.id} ended up inside ${car.id}`);
    }
  }
}

/** The whole street for three minutes, with the player's car left on a pavement. */
function longRun(seed: number) {
  Math.random = seededRandom(seed);
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const physics = new PhysicsEngine();
  const player = vehicle('player', 520 + 142, 1100, { isPlayer: true });
  const recent = new Map<Pedestrian, number[]>();
  let pushes = 0;
  for (let tick = 0; tick < 30 * 180; tick += 1) {
    map.updateTrafficLights(DELTA);
    traffic.updateTraffic(DELTA);
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    const walked = new Map(traffic.pedestrians.map((ped) => [ped, { x: ped.x, y: ped.y }]));
    const vehicles = [player, ...traffic.npcVehicles];
    physics.resolveAllCollisions(vehicles, map.destructibles, traffic.pedestrians, map.buildings, undefined, DELTA,
      (event, a, b) => traffic.handleVehicleCrash(a, b, event.impactSpeed, event.x, event.y));
    for (const [ped, at] of walked) {
      if (ped.state === 'ragdoll' || Math.hypot(ped.x - at.x, ped.y - at.y) <= 0.01) continue;
      if (!vehicles.some((car) => Math.abs(car.speed) <= 0.15 && Math.hypot(car.x - ped.x, car.y - ped.y) < 80)) continue;
      pushes += 1;
      const list = [...(recent.get(ped) ?? []).filter((n) => tick - n < 60), tick];
      recent.set(ped, list);
      if (list.length >= 8) {
        fail(`${ped.id} is jittering against a standing car: seed ${seed}, t=${(tick * DELTA).toFixed(1)}s (${ped.x.toFixed(0)},${ped.y.toFixed(0)}) ${ped.state}`);
      }
    }
  }
  console.log(`seed ${seed}: ${pushes} shoves by standing cars in 3 minutes`);
}

function main() {
  Math.random = seededRandom(5);
  physicsFollowsWalkers();
  for (const known of [true, false]) {
    for (const type of ['sedan', 'bus'] as const) {
      for (const offset of [-14, 0, 14]) carOnPavement(known, type, offset);
    }
  }
  wreckDrivers(['sedan', 'sedan'], Math.PI);
  wreckDrivers(['bus', 'kamaz_dump'], Math.PI);
  wreckDrivers(['kamaz_flatbed', 'hatchback'], Math.PI / 2);
  longRun(1);
  longRun(7);
  console.log('FIXED: walkers collide with cars where they really are, and nobody jitters against one.');
}

main();
