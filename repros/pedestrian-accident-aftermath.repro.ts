import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';
import { Pedestrian } from '../src/types';

/**
 * A knocked-down pedestrian was ghosted through by cars, and a driver who got
 * out after a crash wandered off while the car drove away by itself.
 */
const STEP = 1 / 30;
const fail = (message: string): never => { throw new Error(message); };

function fixture() {
  let state = 1;
  Math.random = () => { state = (state * 16807) % 2147483647; return (state - 1) / 2147483646; };
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const car = traffic.npcVehicles[0];
  traffic.npcVehicles = [car];
  traffic.pedestrians.length = 0;
  return { map, traffic, car, physics: new PhysicsEngine() };
}

function driverReturns() {
  const { traffic, car, physics, map } = fixture();
  car.x = 554; car.y = 1000; car.angle = Math.PI / 2;
  traffic.handleVehicleCrash(car, undefined, 8, car.x, car.y);
  const driver = traffic.pedestrians[0] ?? fail('no driver got out');
  const at = { x: car.x, y: car.y };
  let boardedAt = -1;
  for (let tick = 0; tick < 30 * 30 && boardedAt < 0; tick += 1) {
    traffic.updateTraffic(STEP);
    traffic.updatePedestrians(STEP, -9999, -9999, false);
    physics.resolveAllCollisions([car], [], traffic.pedestrians, map.buildings, undefined, STEP);
    if (traffic.pedestrians.includes(driver)) {
      if (!car.isCrashed || Math.hypot(car.x - at.x, car.y - at.y) > 1) fail(`the car left without its driver at ${(tick * STEP).toFixed(1)}s`);
      if (Math.hypot(driver.x - car.x, driver.y - car.y) > 120) fail('the driver walked away from the car');
    } else {
      boardedAt = tick * STEP;
    }
  }
  if (boardedAt < 0) fail('the driver never got back in');
  for (let tick = 0; tick < 30 * 5; tick += 1) traffic.updateTraffic(STEP);
  if (car.isCrashed || Math.hypot(car.x - at.x, car.y - at.y) < 50) fail('the car did not drive on with its driver aboard');
}

const lying = (x: number, y: number): Pedestrian => ({
  id: 'ped_down', x, y, angle: 0, speed: 0, targetX: x, targetY: y, state: 'ragdoll', health: 100,
  skinColor: '#fff', shirtColor: '#fff', pantsColor: '#fff', speechTimer: 0, ragdollTimer: 30, vx: 0, vy: 0,
});

function trafficStopsForTheFallen() {
  const { traffic, car } = fixture();
  car.x = 554; car.y = 760; car.angle = Math.PI / 2; car.speed = 8;
  const ped = lying(554, 1050);
  traffic.pedestrians.push(ped);
  for (let tick = 0; tick < 30 * 8; tick += 1) traffic.updateTraffic(STEP);
  const nose = car.y + VEHICLE_CONFIGS[car.type].length / 2;
  if (nose >= ped.y - 4) fail(`traffic drove over someone lying in the road: nose ${nose.toFixed(0)}, body ${ped.y}`);
}

function fallenAreSolid() {
  const { car, physics } = fixture();
  car.x = 554; car.y = 1000; car.angle = Math.PI / 2; car.speed = 6;
  const ped = lying(554, 1000 + VEHICLE_CONFIGS[car.type].length / 2);
  ped.vehicleHitCooldown = 1;
  let hits = 0;
  physics.resolveAllCollisions([car], [], [ped], [], undefined, STEP, undefined, () => { hits += 1; });
  const ahead = ped.y - car.y;
  if (ahead < VEHICLE_CONFIGS[car.type].length / 2 + 5 && Math.abs(ped.x - car.x) < VEHICLE_CONFIGS[car.type].width / 2 + 5) {
    fail('a car passed through a person lying down');
  }
  if (car.speed >= 6) fail('the car did not feel the person it ran into');
  if (hits !== 0) fail('a person already down was billed again');
}

driverReturns();
trafficStopsForTheFallen();
fallenAreSolid();
console.log('FIXED: crash drivers get back in before leaving, and people lying down are solid.');
