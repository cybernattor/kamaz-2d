import { sameGradeLevel } from './gradeSeparation';
import { isInsideBuilding } from './physics';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import type { Building } from './cityMap';
import type { PlayerCharacter, VehicleInstance } from '../types';

// One rule for both the E key and the enter button, so the button is shown
// exactly when pressing it would do something.

export const OWN_VEHICLE_REACH = 90;
export const NPC_VEHICLE_REACH = 70;

/**
 * The car a walker can get into right now: their own first, then an NPC car
 * that is parked or was left behind. A car with its driver in it - moving,
 * waiting at a light or crashed on the road - cannot be taken.
 */
export const findEnterableVehicle = (
  char: PlayerCharacter,
  own: VehicleInstance,
  npcs: VehicleInstance[],
): VehicleInstance | null => {
  const within = (vehicle: VehicleInstance, reach: number) =>
    // A car on the bridge deck above (or in the tunnel below) is not in reach.
    sameGradeLevel(char, vehicle) && Math.hypot(vehicle.x - char.x, vehicle.y - char.y) < reach;

  if (within(own, OWN_VEHICLE_REACH)) return own;
  return npcs.find((npc) => npc.npcParked && within(npc, NPC_VEHICLE_REACH)) ?? null;
};

/** How far out from the car body a driver steps. */
const EXIT_GAP = 14;

/**
 * Where a driver stepping out lands: beside a door if one is free, otherwise
 * behind or ahead of the car, then further round it. Never inside a house or on
 * the far side of one - a car parked between two houses used to put its driver
 * into a wall they could not walk out of. Null when there is nowhere to stand.
 */
export const findExitSpot = (car: VehicleInstance, buildings: Building[]): { x: number; y: number } | null => {
  const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
  const side = Math.max(35, config.width / 2 + EXIT_GAP);
  const end = config.length / 2 + EXIT_GAP;
  const forward = { x: Math.cos(car.angle), y: Math.sin(car.angle) };
  const right = { x: -forward.y, y: forward.x };
  const at = (ahead: number, aside: number) => ({
    x: car.x + forward.x * ahead + right.x * aside,
    y: car.y + forward.y * ahead + right.y * aside,
  });
  // Up on a bridge or down in a tunnel there are no houses in the way.
  if ((car.gradeLevel ?? 'ground') !== 'ground') return at(0, side);

  const inWall = (x: number, y: number) => buildings.some((b) => Math.abs(x - b.x) < b.width / 2 && Math.abs(y - b.y) < b.height / 2);
  const reachable = (spot: { x: number; y: number }) => !isInsideBuilding(buildings, spot.x, spot.y)
    && [0.25, 0.5, 0.75].every((t) => !inWall(car.x + (spot.x - car.x) * t, car.y + (spot.y - car.y) * t));
  const spots = [
    at(0, side), at(0, -side),
    // A narrower step for a tight gap, still clear of the bodywork.
    at(0, config.width / 2 + 9), at(0, -(config.width / 2 + 9)),
    at(-end, 0), at(end, 0),
    at(-end, side), at(-end, -side), at(end, side), at(end, -side),
    at(-end - 20, 0), at(end + 20, 0),
  ];
  return spots.find(reachable) ?? null;
};
