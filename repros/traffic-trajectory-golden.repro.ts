import { createHash } from 'node:crypto';
import { CityMap } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { VehicleInstance } from '../src/types';

/**
 * Characterization test for the traffic simulation. A seeded run (fixed random,
 * a player who drives, turns and runs the siren) is reduced to a fingerprint of
 * every NPC and pedestrian position once a second. A pure refactor of
 * trafficAI.ts / pedestrianAI.ts must not change it.
 *
 * If you change behaviour ON PURPOSE, this fails by design: check that the new
 * trajectories are what you meant, then paste the printed fingerprints below.
 * Never update them to make a refactor pass: that is exactly the regression
 * this test exists to catch.
 */
const SEEDS = [1, 7];
const TICKS = 3000;
const GOLDEN: Record<number, string> = {
  1: '4e93eb0aa1146197',
  7: '096074c10b62c027',
};

function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function fingerprint(seed: number) {
  const original = Math.random;
  Math.random = seededRandom(seed);
  try {
    const traffic = new TrafficAI(new CityMap());
    const player: VehicleInstance = {
      id: 'golden-player', type: 'sedan', x: 1320, y: 1450, angle: 0, speed: 6, steeringAngle: 0,
      angularVelocity: 0, color: '#fff', health: 100, maxHealth: 100, headlights: 0, turnSignal: 'none',
      isBraking: false, isReversing: false, isHonking: false, isSiren: false, isPlayer: true, smokeTimer: 0,
    };
    const hash = createHash('sha256');
    for (let tick = 0; tick < TICKS; tick += 1) {
      player.x += Math.cos(player.angle) * player.speed;
      player.y += Math.sin(player.angle) * player.speed;
      if (tick % 400 === 399) player.angle += Math.PI / 2;
      player.isSiren = tick % 900 > 700;
      traffic.updateTraffic(1 / 60, player);
      traffic.updatePedestrians(1 / 60, player.x, player.y, false, player);
      if (tick % 60 === 0) {
        for (const car of traffic.npcVehicles) {
          hash.update(`${car.x.toFixed(2)},${car.y.toFixed(2)},${car.angle.toFixed(3)},${car.speed.toFixed(3)};`);
        }
        for (const ped of traffic.pedestrians) hash.update(`${ped.x.toFixed(1)},${ped.y.toFixed(1)},${ped.state};`);
        hash.update('|');
      }
    }
    return hash.digest('hex').slice(0, 16);
  } finally {
    Math.random = original;
  }
}

function main() {
  const bad: string[] = [];
  for (const seed of SEEDS) {
    const actual = fingerprint(seed);
    console.log(`seed ${seed}: ${actual}`);
    if (actual !== GOLDEN[seed]) bad.push(`seed ${seed}: expected ${GOLDEN[seed]}, got ${actual}`);
  }
  if (bad.length) throw new Error(`Traffic trajectories changed:\n  ${bad.join('\n  ')}`);
  console.log('FIXED: seeded traffic and pedestrian trajectories are unchanged.');
}

main();
