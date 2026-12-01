// Buildings must not zero the speed or glue anything to the wall: a glancing
// car slides along it, a head-on one still stops short and can back away, and
// a walker moving diagonally keeps going along the wall.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Building } from '../src/game/cityMap';
import { isInsideBuilding, PhysicsEngine } from '../src/game/physics';
import type { PlayerCharacter, VehicleInstance } from '../src/types';

const DELTA = 1 / 60;
const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

// A long wall of real-sized houses standing flush: the south face is y = 2100,
// traffic is below it. The seams between houses must not catch the car.
const wall = Array.from({ length: 20 }, (_, i) =>
  ({ id: `house${i}`, x: 1200 + i * 150, y: 2025, width: 150, height: 150 }) as Building);
const idle = { throttle: false, brake: false, reverse: false, steerLeft: false, steerRight: false, handbrake: false };

const car = (angle: number, speed: number): VehicleInstance => ({
  id: 'player', type: 'sedan', x: 1500, y: 2170, angle, speed, steeringAngle: 0, angularVelocity: 0,
  color: '#fff', health: 100, maxHealth: 100, headlights: 0, turnSignal: 'none', isBraking: false,
  isReversing: false, isHonking: false, isSiren: false, isPlayer: true, smokeTimer: 0,
});

const drive = (physics: PhysicsEngine, vehicle: VehicleInstance, inputs: Partial<typeof idle>, seconds: number) => {
  let deepest = Infinity;
  let slowest = Infinity;
  for (let i = 0; i < seconds / DELTA; i += 1) {
    physics.updatePlayerVehicle(vehicle, { ...idle, ...inputs }, DELTA);
    physics.resolveAllCollisions([vehicle], [], [], wall, undefined, DELTA);
    deepest = Math.min(deepest, vehicle.y);
    slowest = Math.min(slowest, vehicle.speed);
  }
  return { deepest, slowest };
};

const degrees = (value: number) => value * Math.PI / 180;

for (const angle of [15, 35, 55]) {
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(-angle), 6);
  const { deepest, slowest } = drive(physics, vehicle, { throttle: true }, 2);
  check(slowest > 2.5, `${angle}deg with throttle: speed dropped to ${slowest.toFixed(2)}`);
  check(vehicle.x - 1500 > 400, `${angle}deg: car did not travel along the wall (${(vehicle.x - 1500).toFixed(0)})`);
  check(deepest > 2100, `${angle}deg: car centre went into the wall (y=${deepest.toFixed(0)})`);
  if (angle === 15) check(vehicle.health === 100, `a 15deg graze must not damage the car (health ${vehicle.health})`);
}

{
  // Backing along the wall slides too.
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(180 + 30), -3);
  drive(physics, vehicle, { reverse: true }, 2);
  check(vehicle.x - 1500 > 150, `reversing at 30deg: car stuck (${(vehicle.x - 1500).toFixed(0)})`);
}

{
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(-90), 6);
  const { deepest } = drive(physics, vehicle, { throttle: true }, 1);
  check(deepest > 2100, `head-on: car went into the wall (y=${deepest.toFixed(0)})`);
  check(vehicle.health < 100, 'head-on at speed must still damage the car');
  const pinned = vehicle.y;
  drive(physics, vehicle, { reverse: true }, 2);
  check(vehicle.y - pinned > 50, `head-on: car could not back away (moved ${(vehicle.y - pinned).toFixed(0)})`);
}

{
  const physics = new PhysicsEngine();
  const walker = { x: 1500, y: 2120, angle: 0, speed: 0 } as PlayerCharacter;
  for (let i = 0; i < 60; i += 1) {
    physics.updatePlayerCharacter(walker, { up: true, down: false, left: false, right: true, sprint: false }, DELTA, wall);
  }
  check(walker.x - 1500 > 80, `walker stuck on the wall when moving diagonally (${(walker.x - 1500).toFixed(0)})`);
  check(walker.y >= 2110, `walker went into the wall (y=${walker.y.toFixed(0)})`);
}

// Stepping out of a car parked along a wall must not put the driver inside it.
check(isInsideBuilding(wall, 1500, 2105), 'a spot against the wall must count as inside the house');
check(!isInsideBuilding(wall, 1500, 2130), 'a spot clear of the wall must not count as inside');
const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8');
check(/isInsideBuilding\(buildings, v\.x/.test(app), 'exiting a car must avoid stepping into a house');

if (failures.length > 0) {
  for (const failure of failures) console.error(`physics-building-slide: FAIL - ${failure}`);
  process.exit(1);
}
console.log('physics-building-slide: OK - cars and walkers slide along buildings instead of sticking');
