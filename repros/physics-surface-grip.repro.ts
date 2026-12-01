import { CityMap, WORLD_SIZE } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { SURFACE_GRIP, SurfaceType } from '../src/game/surfaces';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';

function fail(message: string): never {
  throw new Error(message);
}

type Inputs = Parameters<PhysicsEngine['updatePlayerVehicle']>[1];
const NONE: Inputs = { throttle: false, brake: false, reverse: false, steerLeft: false, steerRight: false, handbrake: false };

function car(type: keyof typeof VEHICLE_CONFIGS, kmh: number): any {
  return {
    id: 't', type, x: 1800, y: 1800, angle: 0, speed: kmh / 3.6, steeringAngle: 0, angularVelocity: 0,
    color: '#fff', health: 100, maxHealth: 100, headlights: 0, turnSignal: 'none', isBraking: false,
    isReversing: false, isHonking: false, isSiren: false, isPlayer: true, smokeTimer: 0,
  };
}

/** Distance in world units to a full stop from `kmh` with the brake held. */
function stoppingDistance(type: keyof typeof VEHICLE_CONFIGS, kmh: number, surface: SurfaceType | undefined, hz = 60) {
  const physics = new PhysicsEngine();
  const vehicle = car(type, kmh);
  vehicle.x = 300; // far from the world edge, which would clamp a long stop
  const startX = vehicle.x;
  for (let i = 0; i < hz * 60 && vehicle.speed > 0.01; i += 1) {
    physics.updatePlayerVehicle(vehicle, { ...NONE, brake: true }, 1 / hz, surface);
  }
  if (vehicle.speed > 0.01) fail(`${type} never stopped on ${surface}`);
  return vehicle.x - startX;
}

/** Steady yaw rate with the wheel held left at a constant speed. */
function heldYaw(type: keyof typeof VEHICLE_CONFIGS, kmh: number, surface: SurfaceType | undefined) {
  const physics = new PhysicsEngine();
  const vehicle = car(type, kmh);
  for (let i = 0; i < 90; i += 1) {
    vehicle.speed = kmh / 3.6;
    physics.updatePlayerVehicle(vehicle, { ...NONE, steerLeft: true }, 1 / 60, surface);
  }
  return Math.abs(vehicle.angularVelocity);
}

/** Speed reached after flooring the throttle for 20 s (acceleration and drag). */
function topSpeed(type: keyof typeof VEHICLE_CONFIGS, surface: SurfaceType | undefined) {
  const physics = new PhysicsEngine();
  const vehicle = car(type, 0);
  for (let i = 0; i < 60 * 20; i += 1) {
    vehicle.x = 1800; // hold position: the world edge would bounce the car
    physics.updatePlayerVehicle(vehicle, { ...NONE, throttle: true }, 1 / 60, surface);
  }
  return vehicle.speed;
}

function main() {
  // The table: asphalt is the baseline, everything else is strictly worse and
  // the ordering is the one players expect.
  const keys = ['lateral', 'braking', 'traction'] as const;
  for (const key of keys) {
    if (SURFACE_GRIP.asphalt[key] !== 1) fail(`asphalt ${key} must be 1`);
    if (!(SURFACE_GRIP.grass[key] < SURFACE_GRIP.dirt[key] && SURFACE_GRIP.dirt[key] < 1)) fail(`${key}: want grass < dirt < asphalt`);
    if (!(SURFACE_GRIP.wet[key] < 1 && SURFACE_GRIP.wet[key] > SURFACE_GRIP.grass[key])) fail(`${key}: want grass < wet < asphalt`);
  }

  // Asphalt is bit-for-bit the old behaviour: omitting the surface changes nothing.
  for (const type of ['sedan', 'sports', 'kamaz_dump'] as const) {
    if (stoppingDistance(type, 40, undefined) !== stoppingDistance(type, 40, 'asphalt')) fail(`${type}: asphalt differs from the default`);
    if (heldYaw(type, 80, undefined) !== heldYaw(type, 80, 'asphalt')) fail(`${type}: asphalt yaw differs from the default`);
  }

  // Braking: each worse surface needs a longer run, by a clear margin.
  for (const type of ['sedan', 'sports', 'kamaz_dump'] as const) {
    const asphalt = stoppingDistance(type, 40, 'asphalt');
    const wet = stoppingDistance(type, 40, 'wet');
    const dirt = stoppingDistance(type, 40, 'dirt');
    const grass = stoppingDistance(type, 40, 'grass');
    console.log(`${type}: stop from 40 km/h asphalt ${asphalt.toFixed(0)}, wet ${wet.toFixed(0)}, dirt ${dirt.toFixed(0)}, grass ${grass.toFixed(0)}`);
    if (!(asphalt * 1.2 < dirt && dirt < grass && asphalt * 1.2 < wet)) fail(`${type}: stopping distances not ordered by surface`);
    if (!(grass > asphalt * 1.6)) fail(`${type}: grass must lengthen the stop by at least 60%`);
  }

  // Cornering: the same held wheel turns the car less on loose ground.
  for (const type of ['sedan', 'sports'] as const) {
    const asphalt = heldYaw(type, 100, 'asphalt');
    const dirt = heldYaw(type, 100, 'dirt');
    const grass = heldYaw(type, 100, 'grass');
    if (!(grass < dirt && dirt < asphalt)) fail(`${type}: yaw at 100 km/h not ordered (${asphalt.toFixed(2)} / ${dirt.toFixed(2)} / ${grass.toFixed(2)})`);
  }

  // Traction and drag: soft ground lowers the speed a floored throttle reaches.
  const road = topSpeed('sedan', 'asphalt');
  const verge = topSpeed('sedan', 'grass');
  if (!(verge < road * 0.9)) fail(`grass top speed ${verge.toFixed(1)} should be well under asphalt ${road.toFixed(1)}`);
  if (!(verge > 3)) fail('grass must slow the car, not pin it');

  // Stable at a coarse step: a 30 Hz client stops within 5% of a 60 Hz one.
  for (const surface of ['asphalt', 'grass'] as const) {
    const fine = stoppingDistance('sedan', 40, surface, 60);
    const coarse = stoppingDistance('sedan', 40, surface, 30);
    if (Math.abs(coarse - fine) / fine > 0.05) fail(`${surface}: 30 Hz stop ${coarse.toFixed(0)} vs 60 Hz ${fine.toFixed(0)}`);
  }

  // The map reports surfaces: asphalt on roads, dirt on tracks, grass elsewhere.
  const map = new CityMap();
  const arterial = map.roads.find((road) => road.roadClass === 'arterial');
  if (!arterial) fail('no arterial road in the map');
  const mid = arterial.points[Math.floor(arterial.points.length / 2)];
  if (map.surfaceAt(mid.x, mid.y) !== 'asphalt') fail('an arterial must be asphalt');
  if (map.surfaceAt(mid.x, mid.y, 'bridge') !== 'asphalt') fail('a bridge deck is always paved');

  let foundDirt = false;
  for (const road of map.roads.filter((candidate) => candidate.roadClass === 'dirt')) {
    for (let i = 1; i < road.points.length && !foundDirt; i += 1) {
      const a = road.points[i - 1];
      const b = road.points[i];
      for (let t = 0.1; t < 1 && !foundDirt; t += 0.1) {
        if (map.surfaceAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) === 'dirt') foundDirt = true;
      }
    }
  }
  if (!foundDirt) fail('no point of a dirt road reports dirt');

  let foundGrass = false;
  let asphaltCells = 0;
  for (let x = 100; x < WORLD_SIZE - 100 && !foundGrass; x += 100) {
    for (let y = 100; y < WORLD_SIZE - 100; y += 100) {
      const surface = map.surfaceAt(x, y);
      if (surface === 'grass') { foundGrass = true; if (map.isOnRoad(x, y)) fail('grass reported on a road'); break; }
      if (surface === 'asphalt') asphaltCells += 1;
    }
  }
  if (!foundGrass) fail('no grass anywhere in the world');

  console.log('FIXED: grip depends on the surface; asphalt is unchanged; the map reports asphalt, dirt and grass.');
}

main();
