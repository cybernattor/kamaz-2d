// Buildings behave like walls: a car running along one scrapes past without
// catching, a car driving into one at an angle crashes into it instead of being
// turned away, a creeping one rests against it, and a walker moving diagonally
// keeps going along the wall.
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

// Shallow contact scrapes along: no catching, no stop.
for (const angle of [5, 10, 15]) {
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(-angle), 6);
  const { deepest, slowest } = drive(physics, vehicle, { throttle: true }, 2);
  check(slowest > 2.5, `${angle}deg with throttle: speed dropped to ${slowest.toFixed(2)}`);
  check(vehicle.x - 1500 > 400, `${angle}deg: car did not travel along the wall (${(vehicle.x - 1500).toFixed(0)})`);
  check(deepest > 2100, `${angle}deg: car centre went into the wall (y=${deepest.toFixed(0)})`);
  check(vehicle.health === 100, `a ${angle}deg graze must not damage the car (health ${vehicle.health})`);
}

// Resting along the row of houses, a touch must not hold the car: it drives off
// across the seams between them, whether the wheel is straight, away or slightly in.
for (const angle of [0, 1, 4]) {
  for (const steerAxis of [1, 0, -0.15]) {
    for (const x of [1500, 1537, 1575, 1612]) {
      const physics = new PhysicsEngine();
      const vehicle = car(degrees(-angle), 0);
      vehicle.x = x;
      vehicle.y = 2100 + 12;
      let caught = false;
      for (let i = 0; i < 90; i += 1) {
        physics.updatePlayerVehicle(vehicle, { ...idle, throttle: true, steerAxis }, DELTA);
        const before = vehicle.speed;
        physics.resolveAllCollisions([vehicle], [], [], wall, undefined, DELTA);
        caught = caught || (before > 0.3 && vehicle.speed < before * 0.5);
      }
      const where = `along the wall at ${angle}deg, steer ${steerAxis}, x=${x}`;
      check(!caught && vehicle.speed > 3, `${where}: the car caught on the wall (speed ${vehicle.speed.toFixed(1)})`);
      check(vehicle.health === 100, `${where}: touching must not damage the car`);
    }
  }
}

// At speed and at an angle the car runs into the wall: damaged, stopped short,
// still pointing where it was.
for (const angle of [30, 45, 60]) {
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(-angle), 10);
  const { deepest } = drive(physics, vehicle, { throttle: true }, 2);
  const turned = Math.abs(vehicle.angle - degrees(-angle)) * 180 / Math.PI;
  check(turned < 1, `${angle}deg at speed: the wall turned the car by ${turned.toFixed(0)}deg`);
  check(vehicle.x - 1500 < 150, `${angle}deg at speed: car ran on along the wall (${(vehicle.x - 1500).toFixed(0)})`);
  check(deepest > 2100, `${angle}deg at speed: car centre went into the wall`);
  check(vehicle.health < 100, `${angle}deg at speed must damage the car`);
}

{
  // Backing along the wall slides too.
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(180 + 12), -3);
  drive(physics, vehicle, { reverse: true }, 2);
  check(vehicle.x - 1500 > 150, `reversing at 12deg: car stuck (${(vehicle.x - 1500).toFixed(0)})`);
}

{
  // Traffic keeps steering itself along a wall instead of stopping in it.
  const physics = new PhysicsEngine();
  const npc = { ...car(degrees(-35), 6), id: 'npc', isPlayer: false };
  physics.resolveAllCollisions([npc], [], [], wall, undefined, DELTA);
  npc.y = 2115;
  physics.resolveAllCollisions([npc], [], [], wall, undefined, DELTA);
  check(npc.speed > 3 && npc.angle > degrees(-35), 'an NPC must still be eased along the wall');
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

// Creeping a corner into a wall from a standstill, throttle held: the car stays
// put and keeps its heading, and still backs away.
for (const angle of [25, 35, 55, 75]) {
  const physics = new PhysicsEngine();
  const vehicle = car(degrees(-angle), 0);
  vehicle.y = 2145;
  drive(physics, vehicle, { throttle: true }, 1);
  const rest = { x: vehicle.x, y: vehicle.y };
  const { deepest } = drive(physics, vehicle, { throttle: true }, 2);
  const turned = Math.abs(vehicle.angle - degrees(-angle)) * 180 / Math.PI;
  check(turned < 1, `creeping at ${angle}deg: the wall turned the car by ${turned.toFixed(0)}deg`);
  const crept = Math.hypot(vehicle.x - rest.x, vehicle.y - rest.y);
  check(crept < 12, `creeping at ${angle}deg: car did not rest against the wall (moved ${crept.toFixed(0)})`);
  check(rest.y < 2140, `creeping at ${angle}deg: car was held away from the wall (y=${rest.y.toFixed(0)})`);
  check(deepest > 2100, `creeping at ${angle}deg: car centre went into the wall`);
  check(vehicle.health === 100, `creeping at ${angle}deg must not damage the car`);
  const pinned = vehicle.y;
  drive(physics, vehicle, { reverse: true }, 2);
  check(vehicle.y - pinned > 20, `creeping at ${angle}deg: car could not back away (moved ${(vehicle.y - pinned).toFixed(0)})`);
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
console.log('physics-building-slide: OK - grazes slide, angled hits crash, creeping cars rest, walkers slide');
