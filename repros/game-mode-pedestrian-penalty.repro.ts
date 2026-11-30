import { CityMap } from '../src/game/cityMap';
import { PhysicsEngine } from '../src/game/physics';
import { TrafficAI } from '../src/game/trafficAI';
import { MODE_RULES, debtInterest, pedestrianHitPenalty } from '../src/game/gameMode';

function fail(message: string): never {
  throw new Error(message);
}

function main() {
  // Rules table: the two modes must stay mirror images of each other.
  if (!MODE_RULES.career.economy || !MODE_RULES.career.pedestrianPenalty || MODE_RULES.career.multiplayer) {
    fail('Career must be offline with economy and penalties');
  }
  if (MODE_RULES.sandbox.economy || MODE_RULES.sandbox.pedestrianPenalty || !MODE_RULES.sandbox.multiplayer) {
    fail('Sandbox must be multiplayer with no economy and no penalties');
  }

  const slow = pedestrianHitPenalty(1);
  const fast = pedestrianHitPenalty(15);
  if (slow.fine <= 0 || slow.reputation <= 0) fail('Even a slow hit must cost something');
  if (fast.fine <= slow.fine || fast.reputation <= slow.reputation) fail('A faster hit must cost more');
  if (pedestrianHitPenalty(500).fine !== pedestrianHitPenalty(20).fine) fail('Penalty must be capped');
  if (pedestrianHitPenalty(-15).fine !== fast.fine) fail('Reversing into someone costs the same');

  // Debt costs money but can never trap the player: every mission reward
  // (the smallest is 9 500) must outweigh the worst-case interest.
  if (debtInterest(5000) !== 0 || debtInterest(0) !== 0) fail('No interest without debt');
  if (debtInterest(-10000) <= 0) fail('Debt must cost interest');
  if (debtInterest(-100000) >= 9500) fail('Interest at the debt floor would swallow a mission reward');

  const cityMap = new CityMap();
  const traffic = new TrafficAI(cityMap);
  const physics = new PhysicsEngine();
  const vehicle = traffic.npcVehicles[0];
  const pedestrian = traffic.pedestrians[0];
  if (!vehicle || !pedestrian) fail('Fixtures were not created');

  const hits: Array<{ speed: number }> = [];
  const count = () => hits.length;
  const step = () =>
    physics.resolveAllCollisions(
      [vehicle], cityMap.destructibles, [pedestrian], cityMap.buildings, undefined, 1 / 60, undefined,
      (_ped, _vehicle, speed) => hits.push({ speed })
    );

  // Near miss: no contact, no report.
  vehicle.x = 1000; vehicle.y = 1000; vehicle.angle = 0; vehicle.speed = 8;
  pedestrian.x = vehicle.x; pedestrian.y = vehicle.y + 30; pedestrian.state = 'walking';
  step();
  if (count() !== 0) fail('A near miss was reported as a hit');

  // Stationary car is solid but is not a hit.
  vehicle.speed = 0; pedestrian.x = vehicle.x + 4; pedestrian.y = vehicle.y;
  step();
  if (count() !== 0) fail('Bumping a stationary vehicle was reported as a hit');

  // Real impact: reported once, with the speed before braking.
  vehicle.speed = 8; pedestrian.x = vehicle.x + 8; pedestrian.y = vehicle.y; pedestrian.state = 'walking';
  pedestrian.vehicleHitCooldown = 0;
  step();
  if (count() !== 1) fail(`Expected exactly one hit report, got ${count()}`);
  if (Math.abs(hits[0].speed - 8) > 1e-6) fail(`Hit must report pre-impact speed, got ${hits[0].speed}`);

  // Same ragdoll lying next to the bumper must not be billed again.
  step();
  if (count() !== 1) fail('One contact was reported more than once');

  console.log('FIXED: pedestrian hits are reported once with impact speed; mode rules and penalties are consistent.');
}

main();
