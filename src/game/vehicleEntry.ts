import { sameGradeLevel } from './gradeSeparation';
import type { PlayerCharacter, VehicleInstance } from '../types';

// One rule for both the E key and the enter button, so the button is shown
// exactly when pressing it would do something.

export const OWN_VEHICLE_REACH = 90;
export const NPC_VEHICLE_REACH = 70;

/** The car a walker can get into right now: their own first, then traffic. */
export const findEnterableVehicle = (
  char: PlayerCharacter,
  own: VehicleInstance,
  npcs: VehicleInstance[],
): VehicleInstance | null => {
  const within = (vehicle: VehicleInstance, reach: number) =>
    // A car on the bridge deck above (or in the tunnel below) is not in reach.
    sameGradeLevel(char, vehicle) && Math.hypot(vehicle.x - char.x, vehicle.y - char.y) < reach;

  if (within(own, OWN_VEHICLE_REACH)) return own;
  return npcs.find((npc) => within(npc, NPC_VEHICLE_REACH)) ?? null;
};
