import { CityMap } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { VehicleInstance } from '../src/types';

const DELTA = 1 / 60;

function fail(message: string): never {
  throw new Error(message);
}

function car(speed: number, x: number, y: number): VehicleInstance {
  return {
    id: 'crosswalk-runner', type: 'sedan', x, y, angle: Math.PI / 2, speed,
    steeringAngle: 0, angularVelocity: 0, color: '#fff', health: 100, maxHealth: 100,
    headlights: 0, turnSignal: 'none', isBraking: false, isReversing: false, isHonking: false,
    isSiren: false, isPlayer: false, smokeTimer: 0,
  };
}

/**
 * The walk signal is on, but a car is still coming down the road being
 * crossed. The pedestrian must keep waiting at the kerb and only step out once
 * the road is clear.
 */
function main() {
  const cityMap = new CityMap();
  const traffic = new TrafficAI(cityMap);
  const ped = traffic.pedestrians[0];
  if (!ped) fail('Fixture pedestrian was not created');
  for (const other of traffic.pedestrians) if (other !== ped) other.x = other.y = -10000;
  for (const npc of traffic.npcVehicles) npc.health = 0;

  // Cross a north-south road at x=3000, from the west kerb to the east kerb.
  cityMap.trafficLights.push({ id: 'fixture-light', pedestrianState: 'walk' } as never);
  ped.x = 2892; ped.y = 1000; ped.state = 'waiting'; ped.speed = 1.1; ped.panicCooldown = 0;
  ped.crosswalk = {
    signalId: 'fixture-light',
    waypointIndex: 0,
    waypoints: [{ x: 2892, y: 1000 }, { x: 3108, y: 1000 }, { x: 3108, y: 1100 }],
  };

  const runner = car(14, 3000, 1000 - 14 * 60 * 1.0); // 1.0 s from the crossing
  traffic.npcVehicles.push(runner);
  traffic.updatePedestrians(DELTA, -5000, -5000, false);
  if (ped.state !== 'waiting') fail(`Pedestrian stepped out in front of a fast car: state "${ped.state}"`);

  // Road clear: the same signal now lets them go.
  runner.y = 1000 + 2000;
  traffic.updatePedestrians(DELTA, -5000, -5000, false);
  if (String(ped.state) !== 'walking') fail(`Pedestrian kept waiting on a clear road: state "${ped.state}"`);

  console.log('FIXED: pedestrians wait for a fast car to pass before using the crosswalk.');
}

main();
