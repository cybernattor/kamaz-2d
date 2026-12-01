import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';
import { Pedestrian } from '../src/types';

/**
 * Walkers used to stroll over rooftops: building trips crossed neighbouring
 * houses, dodges and car passengers ended up inside them. Houses are solid.
 */
const STEP = 1 / 30;
/** Seconds a walker may spend without making any headway before it counts as stuck. */
const STUCK_SECONDS = 30;

function run(seed: number) {
  let state = seed;
  Math.random = () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const physics = new PhysicsEngine();
  const insideHouse = (ped: Pedestrian) => map.buildings.find((b) =>
    Math.abs(ped.x - b.x) < b.width / 2 - 3 && Math.abs(ped.y - b.y) < b.height / 2 - 3);
  const anchors = new Map<Pedestrian, { x: number; y: number; since: number }>();
  for (let tick = 0; tick < 30 * 300; tick += 1) {
    const now = tick * STEP;
    map.updateTrafficLights(STEP);
    traffic.updateTraffic(STEP);
    traffic.updatePedestrians(STEP, -9999, -9999, false);
    physics.resolveAllCollisions(traffic.npcVehicles, map.destructibles, traffic.pedestrians, map.buildings, undefined, STEP,
      (event, first, second) => traffic.handleVehicleCrash(first, second, event.impactSpeed, event.x, event.y));
    for (const ped of traffic.pedestrians) {
      if (ped.state === 'indoors') {
        anchors.delete(ped);
        continue;
      }
      const house = insideHouse(ped);
      if (house) {
        throw new Error(`seed ${seed}: ${ped.id} (${ped.state}) is on top of ${house.id} `
          + `at ${now.toFixed(1)}s, (${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
      }
      const anchor = anchors.get(ped);
      if (ped.state !== 'walking' || !anchor || Math.hypot(ped.x - anchor.x, ped.y - anchor.y) > 25) {
        anchors.set(ped, { x: ped.x, y: ped.y, since: now });
      } else if (now - anchor.since > STUCK_SECONDS) {
        throw new Error(`seed ${seed}: ${ped.id} has been walking on the spot near (${ped.x.toFixed(0)},${ped.y.toFixed(0)})`);
      }
    }
  }
}

function main() {
  for (const seed of [1, 7]) run(seed);
  console.log('FIXED: pedestrians keep off the houses and still get where they are going.');
}

main();
