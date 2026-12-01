import { CityMap } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { VehicleInstance } from '../src/types';

/**
 * NPC cars used to be repositioned by hand: next to a player who had just got
 * into the neighbouring car, back to an overrun stop line, apart from each
 * other, and onto the Bezier arc after such a push. All of it read as
 * twitching. A car may only move forward, or back up when it chooses to.
 */
const STEP = 1 / 30;

function seed(value: number) {
  let state = value;
  Math.random = () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

/** The player gets into one of two cars standing side by side. */
function adjacentLane(playerLane: 0 | 1, ahead: number) {
  const traffic = new TrafficAI(new CityMap());
  const internals = traffic as unknown as {
    aiData: Map<string, Record<string, unknown> & { roadCoord: number }>;
    getTargetLane(type: 'vertical', coord: number, direction: 'south', lane: number): { x: number };
  };
  const [mine, other] = [traffic.npcVehicles[0], traffic.npcVehicles[2]];
  const roadCoord = internals.aiData.get(mine.id)!.roadCoord;
  traffic.npcVehicles = [mine, other];
  traffic.pedestrians.length = 0;
  for (const [car, lane, y] of [[mine, playerLane, 1000 + ahead], [other, 1 - playerLane, 1000]] as const) {
    car.type = 'sedan';
    car.x = internals.getTargetLane('vertical', roadCoord, 'south', lane).x;
    car.y = y;
    car.angle = Math.PI / 2;
    car.speed = 0;
    Object.assign(internals.aiData.get(car.id)!, {
      roadType: 'vertical', roadCoord, direction: 'south', laneIndex: lane, nextParkingIn: 1e9, lastX: car.x, lastY: car.y,
    });
  }
  // What entering a car does in App.tsx.
  traffic.npcVehicles = [other];
  const player: VehicleInstance = { ...mine, isPlayer: true };
  const startX = other.x;
  for (let tick = 0; tick < 90; tick += 1) {
    const before = other.y;
    traffic.updateTraffic(STEP, player);
    if (other.y < before - 0.01 || Math.abs(other.x - startX) > 1) {
      throw new Error(`Neighbour of a player in lane ${playerLane} (${ahead} ahead) jerked away at tick ${tick}: `
        + `x ${startX.toFixed(1)} -> ${other.x.toFixed(1)}, y ${before.toFixed(1)} -> ${other.y.toFixed(1)}`);
    }
  }
}

/** Long free-flowing run: no car slides backwards, jumps, or jams for good. */
function longRun(value: number) {
  seed(value);
  const map = new CityMap();
  const traffic = new TrafficAI(map);
  const still = new Map<string, number>();
  let worstStill = 0;
  for (let tick = 0; tick < 30 * 300; tick += 1) {
    const turnState = (traffic as unknown as { aiData: Map<string, { isTurning: boolean; isUTurn?: boolean }> }).aiData;
    const before = new Map(traffic.npcVehicles.map((car) => [car.id, {
      x: car.x, y: car.y, angle: car.angle, turning: turnState.get(car.id)?.isTurning ?? false,
    }]));
    map.updateTrafficLights(STEP);
    traffic.updateTraffic(STEP);
    traffic.updatePedestrians(STEP, -9999, -9999, false);
    for (const car of traffic.npcVehicles) {
      const from = before.get(car.id)!;
      const dx = car.x - from.x;
      const dy = car.y - from.y;
      const moved = Math.hypot(dx, dy);
      const along = dx * Math.cos(from.angle) + dy * Math.sin(from.angle);
      const where = `seed ${value}, ${car.id} at ${(tick * STEP).toFixed(1)}s`;
      if (along < -1 && !car.isReversing && car.speed >= 0) {
        throw new Error(`${where}: moved ${(-along).toFixed(1)} backwards without reversing`);
      }
      // Forward travel plus the sideways lane correction, with room for a turn's last step.
      const allowed = Math.max(8, Math.abs(car.speed) * 60 * STEP * 1.8);
      if (moved > allowed + 12) throw new Error(`${where}: jumped ${moved.toFixed(1)} in one step`);
      // Through a turn the body must point where it is going, at turning speed.
      const ai = (traffic as unknown as { aiData: Map<string, { isTurning: boolean; isUTurn?: boolean; turnProgress?: number }> }).aiData.get(car.id);
      // The tick a turn begins is still ordinary driving.
      if (ai?.isTurning && from.turning && moved > 2) {
        const heading = Math.atan2(Math.sin(from.angle) + Math.sin(car.angle), Math.cos(from.angle) + Math.cos(car.angle));
        const off = Math.abs(Math.atan2(Math.sin(Math.atan2(dy, dx) - heading), Math.cos(Math.atan2(dy, dx) - heading)));
        if (off > Math.PI / 6) throw new Error(`${where}: slid sideways in a turn, ${(off * 180 / Math.PI).toFixed(0)} degrees off its heading`);
      }
      if (ai?.isTurning && from.turning && ai.isUTurn && ai.turnProgress! > 0 && moved > 7) throw new Error(`${where}: swung round at ${(moved / (60 * STEP)).toFixed(1)}`);
      const ticks = !car.npcParked && moved < 0.05 ? (still.get(car.id) ?? 0) + 1 : 0;
      still.set(car.id, ticks);
      worstStill = Math.max(worstStill, ticks * STEP);
    }
  }
  if (worstStill > 45) throw new Error(`seed ${value}: a car stood still for ${worstStill.toFixed(1)}s`);
  return worstStill;
}

function main() {
  for (const lane of [0, 1] as const) {
    for (const ahead of [20, 1, -1, -20]) adjacentLane(lane, ahead);
  }
  const worst = [1, 7, 3].map(longRun);
  console.log(`FIXED: no NPC is repositioned by hand; longest stop ${Math.max(...worst).toFixed(1)}s.`);
}

main();
