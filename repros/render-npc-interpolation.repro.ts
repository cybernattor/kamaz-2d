// Bots are simulated at 30Hz and drawn at the display rate. What is drawn must
// move evenly on 60Hz and 144Hz screens, without touching the simulation and
// without sliding across the map after a teleport.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FixedStepAccumulator } from '../src/game/fixedStep';
import { MAX_INTERPOLATED_STEP, PoseInterpolator } from '../src/game/renderInterpolation';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };
const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;

type Bot = { id: string; x: number; y: number; angle: number; state?: string; color?: string };
const bot = (id: string, x = 0, extra: Partial<Bot> = {}): Bot => ({ id, x, y: 0, angle: 0, ...extra });

/** World units per second. */
const VELOCITY = 180;

/** Drives the interpolator the way the game loop does; returns drawn x per frame. */
function run(frameDeltas: number[], label: string) {
  const simulation = new FixedStepAccumulator();
  const poses = new PoseInterpolator<Bot>();
  const mover = bot('mover');
  const list = [mover];
  const control = bot('mover');
  const controlSimulation = new FixedStepAccumulator();
  const drawn: number[] = [];
  let steppedAt = -1;
  frameDeltas.forEach((delta, frame) => {
    simulation.consume(delta, (step) => {
      poses.capture(list);
      mover.x += VELOCITY * step;
      if (steppedAt < 0) steppedAt = frame;
    });
    controlSimulation.consume(delta, (step) => { control.x += VELOCITY * step; });
    const alpha = simulation.pendingSeconds / simulation.stepSeconds;
    check(alpha >= 0 && alpha <= 1, `${label}: alpha ${alpha} out of range at frame ${frame}`);
    const before = JSON.stringify(mover);
    drawn.push(poses.interpolate(list, alpha)[0].x);
    check(JSON.stringify(mover) === before, `${label}: drawing changed the simulation at frame ${frame}`);
  });
  check(mover.x === control.x, `${label}: interpolation changed where the simulation ended up`);
  return { drawn, steppedAt };
}

// Even motion: once the first step has happened, every frame moves the drawn bot
// by exactly the distance that frame's time covers.
for (const hz of [60, 144, 75]) {
  // Frame timestamps rounded like a browser's, so deltas are not all identical.
  const stamp = (frame: number) => Math.round((frame * 10000) / hz) / 10;
  const jittered = Array.from({ length: hz * 5 }, (_, i) => (stamp(i + 1) - stamp(i)) / 1000);
  const exact = Array.from({ length: hz * 5 }, () => 1 / hz);
  for (const [label, deltas] of [[`${hz}Hz`, exact], [`${hz}Hz rounded timestamps`, jittered]] as const) {
    const { drawn, steppedAt } = run(deltas, label);
    let worst = 0;
    let backwards = 0;
    for (let i = steppedAt + 1; i < drawn.length; i += 1) {
      const moved = drawn[i] - drawn[i - 1];
      if (moved < -1e-9) backwards += 1;
      worst = Math.max(worst, Math.abs(moved - VELOCITY * deltas[i]));
    }
    for (let i = 1; i <= steppedAt; i += 1) check(drawn[i] >= drawn[i - 1], `${label}: went backwards before the first step`);
    check(backwards === 0, `${label}: went backwards ${backwards} times`);
    check(worst < 1e-6, `${label}: uneven motion, a frame was off by ${worst} units`);
  }
}

// Slow frames: the accumulator drops time, alpha stays in range and the bot
// still never goes back.
{
  const deltas = Array.from({ length: 400 }, (_, i) => [1 / 60, 0.1, 0.05, 1 / 144, 0.067, 1 / 30, 0, 0.0999][i % 8]);
  const { drawn } = run(deltas, 'hitches');
  for (let i = 1; i < drawn.length; i += 1) check(drawn[i] >= drawn[i - 1] - 1e-9, `hitches: went backwards at frame ${i}`);
}

// Float error at exactly 60Hz must not push alpha outside [0, 1].
{
  const simulation = new FixedStepAccumulator();
  let outside = 0;
  for (let i = 0; i < 200000; i += 1) {
    simulation.consume(i % 1000 === 999 ? 1 : 1 / 60, () => {});
    const alpha = simulation.pendingSeconds / simulation.stepSeconds;
    if (!(alpha >= 0 && alpha <= 1)) outside += 1;
  }
  check(outside === 0, `alpha left [0, 1] ${outside} times`);
}

// Poses between steps, without writing to the originals.
{
  const poses = new PoseInterpolator<Bot>();
  const car = bot('car', 100, { y: 50, angle: 3.1, color: 'red' });
  const parked = bot('parked', 500);
  const list = [car, parked];
  check(poses.interpolate(list, 0.5)[0] === car, 'before the first step bots are drawn where they are');
  poses.capture(list);
  car.x = 120;
  car.y = 60;
  car.angle = -3.1;
  car.color = 'blue';
  const snapshot = JSON.stringify(list);
  const half = poses.interpolate(list, 0.5);
  const view = half[0];
  check(view !== car && near(view.x, 110) && near(view.y, 55), `halfway pose is wrong: ${view.x}, ${view.y}`);
  check(near(Math.abs(view.angle), Math.PI), `the heading must turn the short way, got ${view.angle}`);
  check(view.color === 'blue' && view.id === 'car', 'the copy must carry the current look');
  check(half[1] === parked, 'a bot that did not move needs no copy');
  check(JSON.stringify(list) === snapshot && list[0] === car, 'drawing must not touch the simulation');
  const low = poses.interpolate(list, -1)[0].x;
  const high = poses.interpolate(list, 2)[0].x;
  check(low === 100 && high === 120, `alpha must be clamped, got ${low} and ${high}`);
  car.color = 'green';
  const again = poses.interpolate(list, 0.25);
  check(again === half && again[0] === view && view.color === 'green', 'the array and copies must be reused and refreshed');
}

// Jumps and newcomers appear at once; the departed leave at once.
{
  const poses = new PoseInterpolator<Bot>((entity) => entity.state === 'indoors');
  const jumper = bot('jumper', 0);
  const resident = bot('resident', 200, { state: 'indoors' });
  const leaving = bot('leaving', 300);
  const list = [jumper, resident, leaving];
  poses.capture(list);
  jumper.x = MAX_INTERPOLATED_STEP + 1;
  // Walks out of the door: moves a short way, but was not visible before.
  resident.state = 'leaving';
  resident.x = 230;
  const newcomer = bot('newcomer', 900);
  list.push(newcomer);
  let drawn = poses.interpolate(list, 0);
  check(drawn[0].x === jumper.x, `a teleport must not be interpolated, drawn at ${drawn[0].x}`);
  check(drawn[1].x === 230, `someone leaving a building must appear at the door, drawn at ${drawn[1].x}`);
  check(drawn[3] === newcomer, 'a new bot is drawn where it is');

  // Taken out between two steps (the player boards it).
  const remaining = list.filter((entity) => entity !== leaving);
  drawn = poses.interpolate(remaining, 0.5);
  check(drawn.length === 3 && drawn.every((entity) => entity.id !== 'leaving'), 'a removed bot must not stay on screen');

  // Gone for a step, then the same id again: no travel from the old spot.
  poses.capture(remaining);
  leaving.x = 310;
  check(poses.interpolate([...remaining, leaving], 0)[3] === leaving, 'an old pose must be forgotten');

  // Another object reusing an id is not the same bot.
  const replaced = bot('newcomer', 940);
  check(poses.interpolate([replaced], 0)[0] === replaced, 'a replaced object must not inherit a pose');

  // An ordinary step right at the limit is still motion.
  const fast = bot('fast', 0);
  poses.capture([fast]);
  fast.x = MAX_INTERPOLATED_STEP;
  check(near(poses.interpolate([fast], 0.5)[0].x, MAX_INTERPOLATED_STEP / 2), 'fast motion must stay interpolated');
}

// The game loop: remember poses before each step, draw the interpolated ones.
const app = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'App.tsx'), 'utf8').split('\r\n').join('\n');
const captureAt = app.indexOf('vehiclePoses.capture(trafficRef.current.npcVehicles);');
const walkersAt = app.indexOf('pedestrianPoses.capture(trafficRef.current.pedestrians);');
const updateAt = app.indexOf('trafficRef.current.updateTraffic(');
check(captureAt > app.indexOf('simulation.consume(') && captureAt < updateAt, 'vehicle poses must be captured inside each step, before it');
check(walkersAt > app.indexOf('simulation.consume(') && walkersAt < updateAt, 'pedestrian poses must be captured inside each step, before it');
check(app.includes('vehiclePoses.interpolate(trafficRef.current.npcVehicles, alpha)'), 'the renderer must get interpolated vehicles');
check(app.includes('pedestrianPoses.interpolate(trafficRef.current.pedestrians, alpha)'), 'the renderer must get interpolated pedestrians');

if (failures.length > 0) {
  for (const failure of failures.slice(0, 20)) console.error(`render-npc-interpolation: FAIL - ${failure}`);
  process.exit(1);
}
console.log('render-npc-interpolation: OK - even motion between steps, jumps snap, simulation untouched');
