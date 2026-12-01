import { CityMap } from '../src/game/cityMap';
import { TrafficAI } from '../src/game/trafficAI';
import { findEnterableVehicle } from '../src/game/vehicleEntry';
import type { PlayerCharacter } from '../src/types';

/** Getting into another car used to delete the one the player had left. */
const fail = (message: string): never => { throw new Error(message); };

const traffic = new TrafficAI(new CityMap());
const [first, second] = [traffic.npcVehicles[0], traffic.npcVehicles[1]];
first.speed = 0;
second.speed = 0;
traffic.npcVehicles = traffic.npcVehicles.filter((car) => car !== first);
const own = { ...first, isPlayer: true };
const at = { x: own.x, y: own.y };

const mine = traffic.takeVehicle(own, second);
if (mine.id !== second.id || !mine.isPlayer) fail('the player did not get the new car');
if (traffic.npcVehicles.some((car) => car.id === second.id)) fail('the taken car is still in traffic');
const left = traffic.npcVehicles.find((car) => car.id === own.id) ?? fail('the previous car disappeared');

const walkers = traffic.pedestrians.length;
traffic.handleVehicleCrash(left, undefined, 9, left.x, left.y);
if (traffic.pedestrians.length !== walkers) fail('a driver climbed out of an empty car');

for (let tick = 0; tick < 30 * 60; tick += 1) traffic.updateTraffic(1 / 30, mine);
if (!traffic.npcVehicles.includes(left)) fail('the left car vanished later');
if (Math.hypot(left.x - at.x, left.y - at.y) > 0.01) fail('the left car drove off by itself');

const walker = { x: left.x, y: left.y + 40 } as PlayerCharacter;
if (findEnterableVehicle(walker, { ...mine, x: -5000 }, [left])?.id !== left.id) fail('the left car cannot be entered again');
const back = traffic.takeVehicle(mine, left);
if (back.id !== own.id || !traffic.npcVehicles.some((car) => car.id === second.id)) fail('swapping back lost a car');

console.log('FIXED: the car the player leaves stays in the street and can be taken again.');
