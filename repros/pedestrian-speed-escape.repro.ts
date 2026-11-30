import { CityMap } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';
import { VehicleInstance } from '../src/types';

const DELTA = 1 / 60;
// Speeds in world units per tick: 5 (~300/s) up to 22 (~1320/s, top speed).
const SPEEDS = [5, 8, 12, 16, 22];
// Gap the pedestrian must keep from the body, in addition to the body itself.
const MIN_GAP = 4;

function fail(message: string): never {
  throw new Error(message);
}

function makeCar(speed: number, startX: number, y: number): VehicleInstance {
  return {
    id: `speed-escape-${speed}`,
    type: 'sedan',
    x: startX,
    y,
    angle: 0,
    speed,
    steeringAngle: 0,
    angularVelocity: 0,
    color: '#fff',
    health: 100,
    maxHealth: 100,
    headlights: 0,
    turnSignal: 'none',
    isBraking: false,
    isReversing: false,
    isHonking: false,
    isSiren: false,
    isPlayer: false,
    smokeTimer: 0,
  };
}

/**
 * A silent car drives straight at a pedestrian standing in its path. The
 * pedestrian must be outside the car's body (plus a gap) at every tick, at
 * every speed. Contact in Career costs the player money, so "the pedestrian
 * noticed too late" is the player's unfair loss.
 */
function run(speed: number) {
  const traffic = new TrafficAI(new CityMap());
  const ped = traffic.pedestrians[0];
  if (!ped) fail('Fixture pedestrian was not created');
  for (const other of traffic.pedestrians) {
    if (other !== ped) other.x = other.y = -10000;
  }
  for (const npc of traffic.npcVehicles) npc.health = 0;

  ped.x = 2000;
  ped.y = 1000;
  ped.targetX = ped.x;
  ped.targetY = ped.y;
  ped.state = 'walking';
  ped.walkRoadType = 'horizontal';
  ped.walkRoadCoord = 1000 - 108;
  ped.walkSide = 108;

  // Start far enough that even the fastest car is outside any sane horizon.
  const car = makeCar(speed, ped.x - Math.max(2400, speed * 60 * 3), 1000);
  traffic.npcVehicles.push(car);
  const cfg = VEHICLE_CONFIGS.sedan;
  const frontReach = cfg.length / 2 + 5;
  const sideReach = cfg.width / 2 + 5;

  let minGap = Infinity;
  for (let tick = 0; tick < 60 * 12; tick += 1) {
    traffic.updatePedestrians(DELTA, -5000, -5000, false);
    car.x += Math.cos(car.angle) * car.speed;
    car.y += Math.sin(car.angle) * car.speed;

    const dx = ped.x - car.x;
    const dy = ped.y - car.y;
    const forward = dx * Math.cos(car.angle) + dy * Math.sin(car.angle);
    const lateral = -dx * Math.sin(car.angle) + dy * Math.cos(car.angle);
    // Distance outside the contact box physics.ts uses (negative = inside).
    const outsideForward = Math.abs(forward) - frontReach;
    const outsideLateral = Math.abs(lateral) - sideReach;
    const gap = Math.max(outsideForward, outsideLateral);
    minGap = Math.min(minGap, gap);
    if (car.x > ped.x + 600) break;
  }
  return minGap;
}

function main() {
  const failures: string[] = [];
  for (const speed of SPEEDS) {
    const gap = run(speed);
    console.log(`speed ${speed}/tick: closest gap to contact box ${gap.toFixed(1)}`);
    if (gap < MIN_GAP) failures.push(`${speed}/tick (gap ${gap.toFixed(1)})`);
  }
  if (failures.length) fail(`pedestrian did not clear the car's path at: ${failures.join(', ')}`);
  console.log('FIXED: pedestrians clear a silent car\'s path at every speed.');
}

main();
