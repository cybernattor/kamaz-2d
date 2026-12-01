import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';

function main() {
  const cityMap = new CityMap();
  const traffic = new TrafficAI(cityMap);
  const physics = new PhysicsEngine();
  const vehicle = traffic.npcVehicles[0];
  const pedestrian = traffic.pedestrians[0];
  if (!vehicle || !pedestrian) throw new Error('Pedestrian fixture was not created');

  vehicle.x = 1000;
  vehicle.y = 1000;
  vehicle.angle = 0;
  vehicle.speed = 8;
  pedestrian.x = vehicle.x;
  pedestrian.y = vehicle.y + 30;
  pedestrian.state = 'walking';
  pedestrian.speechText = undefined;
  pedestrian.speechTimer = 0;

  physics.resolveAllCollisions(
    [vehicle],
    cityMap.destructibles,
    [pedestrian],
    cityMap.buildings,
    undefined,
    1 / 60
  );

  if (String(pedestrian.state) === 'ragdoll' || pedestrian.speechText) {
    throw new Error('Pedestrian reacted without touching the vehicle body');
  }

  vehicle.speed = 0;
  pedestrian.x = vehicle.x + 4;
  pedestrian.y = vehicle.y;
  physics.resolveAllCollisions(
    [vehicle], cityMap.destructibles, [pedestrian], cityMap.buildings, undefined, 1 / 60
  );
  if (
    String(pedestrian.state) === 'ragdoll' ||
    pedestrian.speechText ||
    Math.hypot(pedestrian.x - vehicle.x, pedestrian.y - vehicle.y) < 17
  ) {
    throw new Error('A stationary vehicle did not remain solid to a walking pedestrian');
  }

  // Crawling (2 km/h, and just under the 9 km/h limit): the person is moved out
  // of the way, stays on their feet, and nothing is reported as a hit.
  let hits = 0;
  for (const speed of [0.55, 2.4, -0.55]) {
    vehicle.speed = speed;
    pedestrian.x = vehicle.x + Math.sign(speed) * 8;
    pedestrian.y = vehicle.y + 2;
    pedestrian.state = 'walking';
    pedestrian.speechText = undefined;
    pedestrian.speechTimer = 0;
    pedestrian.vehicleHitCooldown = 0;
    physics.resolveAllCollisions(
      [vehicle], cityMap.destructibles, [pedestrian], cityMap.buildings, undefined, 1 / 60, undefined,
      () => { hits += 1; }
    );
    if (String(pedestrian.state) === 'ragdoll' || hits !== 0 || vehicle.speed !== speed) {
      throw new Error(`A ${speed} m/s nudge knocked the pedestrian down or was counted as a hit`);
    }
    if (Math.hypot(pedestrian.x - vehicle.x, pedestrian.y - vehicle.y) < 14) {
      throw new Error(`A crawling vehicle (${speed} m/s) passed through the pedestrian`);
    }
    if (!pedestrian.speechText) throw new Error('A nudged pedestrian should say something');
  }

  // Rolling on into them, the person slides off the bumper instead of riding it.
  vehicle.speed = 1.5;
  vehicle.angle = 0;
  vehicle.x = 1000;
  pedestrian.x = vehicle.x + 20;
  pedestrian.y = vehicle.y + 2;
  pedestrian.state = 'walking';
  for (let i = 0; i < 120; i += 1) {
    vehicle.x += vehicle.speed * 60 / 60;
    physics.resolveAllCollisions([vehicle], [], [pedestrian], [], undefined, 1 / 60);
  }
  if (vehicle.x - pedestrian.x < 20) throw new Error('A crawling vehicle carried the pedestrian along in front of it');
  if (String(pedestrian.state) === 'ragdoll') throw new Error('Being pushed aside must not knock the pedestrian down');

  // Above the limit it is a real hit.
  vehicle.speed = 3;
  pedestrian.x = vehicle.x + 8;
  pedestrian.y = vehicle.y;
  pedestrian.vehicleHitCooldown = 0;
  physics.resolveAllCollisions(
    [vehicle], cityMap.destructibles, [pedestrian], cityMap.buildings, undefined, 1 / 60, undefined,
    () => { hits += 1; }
  );
  if (String(pedestrian.state) !== 'ragdoll' || hits !== 1 || vehicle.speed >= 3) {
    throw new Error('A vehicle at 11 km/h must still knock the pedestrian down');
  }

  console.log('FIXED: a crawling vehicle only nudges a pedestrian aside; a faster one knocks them down.');
}

main();
