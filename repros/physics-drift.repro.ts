// Breakaway and drift for the player's car: a turn taken too fast slides the car
// outward, sooner on loose ground; the handbrake slides it at any decent speed;
// letting go gets the grip back; walls end a slide.
import { PhysicsEngine } from '../src/game/physics';
import { SurfaceType } from '../src/game/surfaces';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

type Inputs = Parameters<PhysicsEngine['updatePlayerVehicle']>[1];
const NONE: Inputs = { throttle: false, brake: false, reverse: false, steerLeft: false, steerRight: false, handbrake: false };
const RIGHT: Inputs = { ...NONE, steerRight: true };

type CarType = keyof typeof VEHICLE_CONFIGS;

function car(type: CarType, kmh: number): any {
  return {
    id: 't', type, x: 1800, y: 1800, angle: 0, speed: kmh / 3.6, steeringAngle: 0, angularVelocity: 0,
    color: '#fff', health: 100, maxHealth: 100, headlights: 0, turnSignal: 'none', isBraking: false,
    isReversing: false, isHonking: false, isSiren: false, isPlayer: true, smokeTimer: 0,
  };
}

/** Drives at a held speed and returns the car plus the course measured from its path. */
function drive(type: CarType, kmh: number, inputs: Inputs, surface: SurfaceType = 'asphalt', seconds = 1.5, hz = 60) {
  const physics = new PhysicsEngine();
  const vehicle = car(type, kmh);
  let offCourse = 0;
  for (let i = 0; i < seconds * hz; i += 1) {
    vehicle.speed = kmh / 3.6;
    vehicle.x = 1800; // hold position away from the world edge
    vehicle.y = 1800;
    physics.updatePlayerVehicle(vehicle, inputs, 1 / hz, surface);
    const course = Math.atan2(vehicle.y - 1800, vehicle.x - 1800);
    offCourse = Math.atan2(Math.sin(course - vehicle.angle), Math.cos(course - vehicle.angle));
    if (kmh < 0) offCourse = 0;
  }
  return { physics, vehicle, slide: vehicle.slideAngle as number, offCourse };
}

// A turn within the tyres' reach leaves no slide and no rubber.
for (const type of ['sedan', 'sports', 'taxi'] as const) {
  const slow = drive(type, 40, RIGHT);
  check(slow.slide === 0, `${type} must grip at 40 km/h on asphalt, slid ${slow.slide.toFixed(3)}`);
  check(slow.physics.skidMarks.length === 0, `${type} leaves no skid marks while gripping`);
}

// Too fast: the car travels outward of where it points, in both directions.
const right = drive('sedan', 110, RIGHT);
const left = drive('sedan', 110, { ...NONE, steerLeft: true });
check(right.slide < -0.2, `fast right turn must slide, got ${right.slide.toFixed(3)}`);
check(left.slide > 0.2, `fast left turn must slide the other way, got ${left.slide.toFixed(3)}`);
check(right.offCourse < -0.2, `right turn: the path must run outside the nose, off by ${right.offCourse.toFixed(3)}`);
check(left.offCourse > 0.2, `left turn: the path must run outside the nose, off by ${left.offCourse.toFixed(3)}`);
check(right.physics.skidMarks.length > 0, 'a slide leaves skid marks');

// Gentle analog steering at the same speed keeps the grip: the player can avoid it.
check(drive('sedan', 110, { ...NONE, steerAxis: 0.4 }).slide === 0, 'gentle steering at speed must not slide');

// The handbrake slides outward too, at a speed where the tyres would hold.
const hand = drive('sedan', 40, { ...RIGHT, handbrake: true });
check(hand.slide < -0.2 && hand.offCourse < -0.2, `handbrake must slide outward, got ${hand.slide.toFixed(3)}`);
check(drive('sedan', 40, { ...NONE, handbrake: true }).slide === 0, 'handbrake in a straight line does not slide sideways');

// Loose ground breaks away sooner.
const on = (surface: SurfaceType) => Math.abs(drive('sedan', 75, RIGHT, surface).slide);
check(on('asphalt') === 0, 'sedan grips at 75 km/h on asphalt');
check(on('wet') > 0.06 && on('dirt') > 0.06, 'wet and dirt let the sedan slide at 75 km/h');
check(on('grass') > on('dirt'), `grass slides more than dirt (${on('grass').toFixed(3)} vs ${on('dirt').toFixed(3)})`);

// A truck stays planted on asphalt up to its top speed, but not on grass.
check(drive('kamaz_dump', VEHICLE_CONFIGS.kamaz_dump.maxSpeed, RIGHT).slide === 0, 'KAMAZ must grip on asphalt at top speed');
check(drive('kamaz_dump', VEHICLE_CONFIGS.kamaz_dump.maxSpeed, RIGHT, 'grass').slide < 0, 'KAMAZ must slide on grass at top speed');

// Reversing never slides.
check(drive('sedan', -60, { ...RIGHT, handbrake: true }).slide === 0, 'no slide in reverse');

/** Slide left `seconds` after the wheel is released at the same speed. */
function afterRelease(surface: SurfaceType, seconds: number) {
  const { physics, vehicle } = drive('sedan', 110, RIGHT, surface);
  for (let i = 0; i < seconds * 60; i += 1) {
    vehicle.speed = 110 / 3.6;
    vehicle.x = 1800;
    vehicle.y = 1800;
    physics.updatePlayerVehicle(vehicle, NONE, 1 / 60, surface);
  }
  return Math.abs(vehicle.slideAngle);
}
check(afterRelease('asphalt', 1) === 0, `grip must be back 1 s after release, left ${afterRelease('asphalt', 1).toFixed(3)}`);
check(afterRelease('grass', 0.3) > afterRelease('asphalt', 0.3), 'grip comes back more slowly on grass');

// Sliding costs speed compared with rolling straight.
function speedAfterCoast(inputs: Inputs) {
  const physics = new PhysicsEngine();
  const vehicle = car('sedan', 110);
  for (let i = 0; i < 60; i += 1) {
    vehicle.x = 1800;
    vehicle.y = 1800;
    physics.updatePlayerVehicle(vehicle, inputs, 1 / 60);
  }
  return vehicle.speed as number;
}
check(speedAfterCoast(RIGHT) < speedAfterCoast(NONE) - 1, 'a slide must scrub at least 1 m/s per second');

// A 30 Hz client slides like a 60 Hz one.
const fine = drive('sedan', 110, RIGHT, 'asphalt', 1.5, 60).slide;
const coarse = drive('sedan', 110, RIGHT, 'asphalt', 1.5, 30).slide;
check(Math.abs(coarse - fine) < Math.abs(fine) * 0.05, `30 Hz slide ${coarse.toFixed(3)} vs 60 Hz ${fine.toFixed(3)}`);

// A building wall ends the slide.
const hit = drive('sedan', 110, RIGHT);
hit.vehicle.x = 1800;
hit.vehicle.y = 1800;
hit.physics.resolveAllCollisions([hit.vehicle], [], [], [
  { id: 'wall', x: 1800, y: 1840, width: 200, height: 60 } as never,
]);
check(hit.vehicle.slideAngle === 0, 'touching a wall must end the slide');

if (failures.length > 0) {
  for (const failure of failures) console.error(`physics-drift: FAIL - ${failure}`);
  process.exit(1);
}
console.log('physics-drift: OK - tyres break away outward, by surface and handbrake, and recover');
