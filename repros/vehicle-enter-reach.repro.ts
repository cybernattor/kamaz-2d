// The enter button is shown exactly when E would work: the player's own car or
// a parked traffic car is in reach and on the same grade level.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findEnterableVehicle, NPC_VEHICLE_REACH, OWN_VEHICLE_REACH } from '../src/game/vehicleEntry';
import type { PlayerCharacter, VehicleInstance } from '../src/types';

const fail = (msg: string) => { console.error(`vehicle-enter-reach: FAIL - ${msg}`); process.exit(1); };

const char = { x: 1000, y: 1000 } as PlayerCharacter;
const car = (id: string, dx: number, extra: Partial<VehicleInstance> = {}) =>
  ({ id, x: char.x + dx, y: char.y, speed: 0, npcParked: true, ...extra }) as VehicleInstance;
const farOwn = car('own', 5000);
const found = (own: VehicleInstance, npcs: VehicleInstance[]) => findEnterableVehicle(char, own, npcs)?.id ?? null;

if (found(farOwn, []) !== null) fail('no car around must give nothing');
if (found(farOwn, [car('npc', NPC_VEHICLE_REACH + 1)]) !== null) fail('a traffic car out of reach must not count');
if (found(farOwn, [car('npc', NPC_VEHICLE_REACH - 1)]) !== 'npc') fail('a traffic car in reach must count');
if (found(car('own', OWN_VEHICLE_REACH - 1), []) !== 'own') fail('own car in reach must count');
if (found(car('own', OWN_VEHICLE_REACH + 1), []) !== null) fail('own car out of reach must not count');
if (found(farOwn, [car('npc', 10, { npcParked: false, speed: 6 })]) !== null) fail('a car driving past cannot be entered');
if (found(farOwn, [car('npc', 10, { npcParked: false })]) !== null) fail('a car waiting with its driver cannot be entered');
if (found(car('own', 80), [car('npc', 10)]) !== 'own') fail('own car goes first');
if (found(farOwn, [car('deck', 10, { gradeLevel: 'bridge' })]) !== null) fail('a car on the bridge above is not in reach');
if (found(car('own', 10, { gradeLevel: 'tunnel' }), []) !== null) fail('own car in the tunnel below is not in reach');

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8');
if ((read('App.tsx').match(/findEnterableVehicle\(/g) ?? []).length < 2) fail('E key and button visibility must share the rule');
for (const file of ['HUD.tsx', 'VirtualControls.tsx']) {
  if (!/\(inVehicle \|\| canEnterVehicle\) && /.test(read('components', file))) fail(`${file}: enter button must hide when no car is in reach`);
}

console.log('vehicle-enter-reach: OK - button and E key agree on which car is in reach');
