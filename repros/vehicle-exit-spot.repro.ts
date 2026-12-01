import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Building, CityMap } from '../src/game/cityMap';
import { isInsideBuilding, PhysicsEngine } from '../src/game/physics';
import { findExitSpot, OWN_VEHICLE_REACH } from '../src/game/vehicleEntry';
import type { PlayerCharacter, VehicleInstance } from '../src/types';

/** Stepping out between two close houses put the driver inside one, unable to move. */
const fail = (message: string): never => { throw new Error(message); };

const template = new CityMap().buildings[0];
const house = (id: string, x: number): Building => ({ ...template, id, x, y: 1000, width: 100, height: 200 });
const car = { x: 1000, y: 1000, angle: -Math.PI / 2, type: 'sedan' } as VehicleInstance;

function check(label: string, houses: Building[]) {
  const spot = findExitSpot(car, houses) ?? fail(`${label}: no exit found`);
  if (isInsideBuilding(houses, spot.x, spot.y)) fail(`${label}: the driver stepped into a house`);
  if (Math.hypot(spot.x - car.x, spot.y - car.y) >= OWN_VEHICLE_REACH) fail(`${label}: too far to get back in`);
  const walker = { ...spot, speed: 0, angle: 0 } as PlayerCharacter;
  const physics = new PhysicsEngine();
  for (let tick = 0; tick < 60; tick += 1) {
    physics.updatePlayerCharacter(walker, { up: false, down: true, left: false, right: false, sprint: false }, 1 / 60, houses);
  }
  if (Math.hypot(walker.x - spot.x, walker.y - spot.y) < 20) fail(`${label}: the driver cannot walk away`);
  return spot;
}

const open = check('open street', []);
if (Math.abs(open.y - car.y) > 1) fail('with room to spare the driver steps out beside the door');
// Houses 20 units from each side of the sedan: no room beside either door.
check('narrow gap', [house('west', 919), house('east', 1081)]);
check('wall on the right', [house('east', 1081)]);
// Boxed in on every side: stay in the car.
if (findExitSpot(car, [{ ...template, id: 'box', x: 1000, y: 1000, width: 400, height: 400 }]) !== null) fail('a walled-in driver must stay in');

const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8');
if (!/if \(!spot\) \{\s*pushFeedEvent\(/.test(app)) fail('a driver who cannot get out must be told why');

console.log('FIXED: the driver never steps out into a house, and is told when there is no way out.');
