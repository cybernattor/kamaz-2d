import { CityMap, WORLD_SIZE } from '../src/game/cityMap';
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

interface Internals {
  aiData: Map<string, { activity: string }>;
  beginParking: (vehicle: VehicleInstance, state: { activity: string }) => void;
}

/** One live car that has just parked; everything else is out of the picture. */
function parkedFixture(carIndex: number, type?: VehicleInstance['type']) {
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const physics = new PhysicsEngine();
  const car = traffic.npcVehicles[carIndex];
  if (!car) fail('Parking fixture was not created');
  if (type) car.type = type;
  // Wrecks are still solid: take the others off the map altogether.
  for (const other of traffic.npcVehicles) {
    if (other === car) continue;
    other.health = 0;
    other.x = other.y = -10000;
  }
  traffic.pedestrians.length = 0;
  const internals = traffic as unknown as Internals;
  const ai = internals.aiData.get(car.id);
  if (!ai) fail('Parking AI state was not created');
  internals.beginParking(car, ai);
  const trip = [...traffic.pedestrians];

  let pushes = 0;
  const step = () => {
    map.updateTrafficLights(DELTA);
    traffic.updateTraffic(DELTA);
    const before = new Map(traffic.pedestrians.map((ped) => [ped, { ...ped }]));
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    for (const ped of traffic.pedestrians) {
      const was = before.get(ped);
      if (!was || was.state === 'indoors' || was.state === 'ragdoll') continue;
      const moved = Math.hypot(ped.x - was.x, ped.y - was.y);
      if (moved > Math.max(was.speed, ped.speed) * 60 * DELTA + 0.01) {
        fail(`${ped.id} moved ${moved.toFixed(1)} in one tick (${was.state} -> ${ped.state})`);
      }
    }
    const walked = new Map(traffic.pedestrians.map((ped) => [ped, { x: ped.x, y: ped.y }]));
    // Only the parked car: this is about the car its own occupants use.
    if (car.npcParked) physics.resolveAllCollisions([car], [], traffic.pedestrians, [], undefined, DELTA);
    for (const [ped, at] of walked) if (Math.hypot(ped.x - at.x, ped.y - at.y) > 0.01) pushes += 1;
  };
  return { map, traffic, car, ai, trip, step, pushes: () => pushes };
}

/** Everyone who boards is gone for good, and a wide body does not hold them off. */
function boarding(type: VehicleInstance['type']) {
  const f = parkedFixture(1, type);
  const array = f.traffic.pedestrians;
  for (let tick = 0; tick < 30 * 11; tick += 1) f.step();
  if (f.pushes() > 0) fail(`The ${type} pushed its own driver or passengers ${f.pushes()} times`);
  if (f.ai.activity !== 'driving' || f.car.npcParked) fail(`The driver never got back into the ${type}`);
  for (let tick = 0; tick < 30 * 20; tick += 1) f.step();
  if (f.traffic.pedestrians !== array) fail('The pedestrian array was replaced');
  if (array.length !== 0) {
    fail(`Boarded people are still on the street (${type}): ${array.map((p) => `${p.id} ${p.state} (${p.x.toFixed(0)},${p.y.toFixed(0)})`).join('; ')}`);
  }
}

/** A person left without a car walks to a real sidewalk and lives on it. */
function expectWalker(ped: Pedestrian, traffic: TrafficAI, label: string) {
  if (!traffic.pedestrians.includes(ped)) fail(`${label}: ${ped.id} vanished instead of walking away`);
  if (!ped.walkRoadType || ped.walkRoadCoord === undefined || ped.walkSide === undefined) {
    fail(`${label}: ${ped.id} was not bound to a sidewalk (${ped.state} at ${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
  }
  if (ped.x < 0 || ped.y < 0 || ped.x > WORLD_SIZE || ped.y > WORLD_SIZE) fail(`${label}: ${ped.id} left the world`);
  const line = ped.walkRoadCoord + ped.walkSide;
  const across = Math.abs((ped.walkRoadType === 'vertical' ? ped.x : ped.y) - line);
  // On the sidewalk, or on the short path to a front door beside it.
  if (ped.state !== 'indoors' && ped.lifeStage !== 'toDoor' && !ped.crosswalk && across > 24) {
    fail(`${label}: ${ped.id} is ${across.toFixed(0)} away from its sidewalk`);
  }
}

function abandonedCar() {
  // npc_car_0 always leaves its car behind after parking.
  const f = parkedFixture(0);
  const driver = f.trip.find((ped) => ped.id.startsWith('parking_driver_'));
  if (!driver) fail('No parked driver');
  for (let tick = 0; tick < 30 * 20; tick += 1) f.step();
  expectWalker(driver, f.traffic, 'abandoned car');
  if (f.traffic.pedestrians.length !== 1) fail('Passengers of the abandoned car are still on the street');
}

function lostCar() {
  const f = parkedFixture(1, 'kamaz_dump');
  // Early enough that the passengers are still on their way to the car.
  for (let tick = 0; tick < 10; tick += 1) f.step();
  // The player drives the car away: it leaves the NPC list.
  f.traffic.npcVehicles.splice(f.traffic.npcVehicles.indexOf(f.car), 1);
  f.car.npcParked = false;
  for (let tick = 0; tick < 30 * 20; tick += 1) f.step();
  for (const ped of f.trip) expectWalker(ped, f.traffic, 'lost car');
}

function releasedWreckDriver() {
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const car = traffic.npcVehicles[0];
  if (!car) fail('Crash fixture was not created');
  for (const other of traffic.npcVehicles) if (other !== car) other.health = 0;
  traffic.pedestrians.length = 0;
  traffic.handleVehicleCrash(car, undefined, 8, car.x, car.y);
  const driver = traffic.pedestrians[0];
  if (!driver) fail('No driver left the wreck');
  for (let tick = 0; tick < 60; tick += 1) traffic.updatePedestrians(DELTA, -9999, -9999, false);
  car.isCrashed = false;
  for (let tick = 0; tick < 30 * 12; tick += 1) {
    const { x, y, speed } = driver;
    traffic.updatePedestrians(DELTA, -9999, -9999, false);
    if (String(driver.state) !== 'indoors' && Math.hypot(driver.x - x, driver.y - y) > Math.max(speed, driver.speed) * 60 * DELTA + 0.01) {
      fail('Released wreck driver teleported');
    }
  }
  expectWalker(driver, traffic, 'released wreck');
}

function main() {
  Math.random = seededRandom(3);
  for (const type of Object.keys(VEHICLE_CONFIGS) as VehicleInstance['type'][]) boarding(type);
  abandonedCar();
  lostCar();
  releasedWreckDriver();
  console.log('FIXED: boarded people disappear, and anyone left without a car walks to a sidewalk.');
}

main();
