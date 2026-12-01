import { CityMap } from '../src/game/cityMap';
import { greetingPhrases, knockdownPhrases } from '../src/game/pedestrianPhrases';
import { TrafficAI } from '../src/game/trafficAI';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';
import { VehicleCategory, VehicleInstance } from '../src/types';

/** People praised the player's KAMAZ while the player walked or drove a sedan. */
const TRUCK = /камаз|тягач/i;
const fail = (message: string): never => { throw new Error(message); };

for (const type of [null, ...Object.keys(VEHICLE_CONFIGS)] as Array<VehicleCategory | null>) {
  const truck = type?.startsWith('kamaz') ?? false;
  const lines = [...greetingPhrases(type), ...(type ? knockdownPhrases(type) : [])];
  if (!truck && lines.some((line) => TRUCK.test(line))) fail(`${type ?? 'on foot'} hears about a truck`);
  if (truck && !greetingPhrases(type).some((line) => TRUCK.test(line))) fail(`${type} gets no truck greeting`);
}

/** What walkers actually say next to a honking player, in and out of a car. */
function said(ride: VehicleCategory | null) {
  const traffic = new TrafficAI(new CityMap());
  const parked: VehicleInstance = { ...traffic.npcVehicles[0], id: 'player', type: 'kamaz_dump', x: -5000, speed: 0, isPlayer: true };
  const lines: string[] = [];
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const ped = traffic.pedestrians[attempt % traffic.pedestrians.length];
    Object.assign(ped, { state: 'walking', speechTimer: 0, speechText: undefined, panicTimer: 0, panicCooldown: 0 });
    traffic.updatePedestrians(1 / 30, ped.x + 20, ped.y, attempt % 2 === 0, { ...parked, type: ride ?? 'kamaz_dump' }, ride);
    traffic.updatePedestrians(1 / 30, ped.x + 20, ped.y, false, parked, ride);
    if (ped.speechText) lines.push(ped.speechText);
  }
  return lines;
}

// On foot, with the player's truck parked somewhere: no truck talk.
const walking = said(null);
if (walking.length === 0) fail('nobody spoke to the walking player');
if (walking.some((line) => TRUCK.test(line))) fail(`walking player was told: ${walking.find((line) => TRUCK.test(line))}`);
if (said('sedan').some((line) => TRUCK.test(line))) fail('a sedan driver heard about a truck');

console.log('FIXED: pedestrians talk about what the player is really in.');
