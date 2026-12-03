import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';

/**
 * NPC accidents must clear: the wreck's driver comes back and drives on, and the
 * cars queued behind it get through. Pedestrians are updated like in the game
 * (App calls updatePedestrians next to updateTraffic); without that the drivers
 * never walk back and every wreck looks permanent.
 */
const DELTA = 1 / 30;
const SECONDS = 240;
const WRECK_CLEAR_LIMIT = 40;
const QUEUE_LIMIT = 90;

function main() {
  const cityMap = new CityMap();
  const traffic = new TrafficAI(cityMap);
  const physics = new PhysicsEngine();
  const crashedSince = new Map<string, number>();
  const still = new Map<string, number>();
  const previous = new Map<string, { x: number; y: number }>();
  let longestWreck = 0;
  let longestWait = 0;
  let crashes = 0;

  for (let frame = 0; frame < SECONDS / DELTA; frame += 1) {
    const time = frame * DELTA;
    cityMap.updateTrafficLights(DELTA);
    if (frame % Math.round(40 / DELTA) === Math.round(20 / DELTA)) {
      const moving = traffic.npcVehicles.filter((car) => !car.npcParked && !car.isCrashed && car.health > 0 && Math.abs(car.speed) > 3);
      const first = moving[0];
      if (first) {
        const second = moving.find((car) => car !== first && Math.hypot(car.x - first.x, car.y - first.y) < 400);
        traffic.handleVehicleCrash(first, second, 9, first.x, first.y);
        crashes += 1;
      }
    }
    traffic.updateTraffic(DELTA);
    traffic.updatePedestrians(DELTA, -9999, -9999, false, null, null);
    physics.resolveAllCollisions(traffic.npcVehicles, [], [], [], undefined, DELTA);

    for (const car of traffic.npcVehicles) {
      if (car.isCrashed) {
        if (!crashedSince.has(car.id)) crashedSince.set(car.id, time);
        longestWreck = Math.max(longestWreck, time - crashedSince.get(car.id)!);
      } else {
        crashedSince.delete(car.id);
      }
      const last = previous.get(car.id);
      const waiting = !car.npcParked && !car.isCrashed && last && Math.hypot(car.x - last.x, car.y - last.y) < 0.05;
      const seconds = waiting ? (still.get(car.id) || 0) + DELTA : 0;
      still.set(car.id, seconds);
      previous.set(car.id, { x: car.x, y: car.y });
      longestWait = Math.max(longestWait, seconds);
    }
  }

  if (crashes < 3) throw new Error(`Fixture only produced ${crashes} accidents`);
  if (longestWreck > WRECK_CLEAR_LIMIT) throw new Error(`A wreck stood on the road for ${longestWreck.toFixed(0)}s`);
  if (longestWait > QUEUE_LIMIT) throw new Error(`A car sat still for ${longestWait.toFixed(0)}s behind an accident`);
  console.log(`FIXED: ${crashes} accidents, longest wreck ${longestWreck.toFixed(0)}s, longest wait ${longestWait.toFixed(0)}s`);
}

main();
