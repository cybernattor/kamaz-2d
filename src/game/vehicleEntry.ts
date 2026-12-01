import { sameGradeLevel } from './gradeSeparation';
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
