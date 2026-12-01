// Wheels of a vehicle: the front pair mirrors the rear, lies under the body and
// turns less than the real steering angle so it never sticks out like a flap.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WHEEL_LENGTH, WHEEL_WIDTH, frontWheelPoses } from '../src/game/pixiShapes';
import { VEHICLE_CONFIGS } from '../src/game/vehicleConfigs';
import { LOW_SPEED_STEER_LOCK } from '../src/game/vehicleDynamics';

const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };

for (const config of Object.values(VEHICLE_CONFIGS)) {
  const poses = frontWheelPoses({ type: config.id, steeringAngle: LOW_SPEED_STEER_LOCK });
  check(poses.length === 2 && poses[0].y === -poses[1].y, `${config.id}: front wheels must sit symmetrically`);
  for (const pose of poses) {
    check(pose.rotation > 0.25 && pose.rotation <= 0.45, `${config.id}: full lock is drawn at ${(pose.rotation * 180 / Math.PI).toFixed(0)}deg, want 15-26`);
    // How far the turned wheel reaches past the side of the body.
    const reach = Math.abs(WHEEL_LENGTH / 2 * Math.sin(pose.rotation)) + Math.abs(WHEEL_WIDTH / 2 * Math.cos(pose.rotation));
    check(Math.abs(pose.y) === config.width / 2 && reach <= 6, `${config.id}: the turned wheel sticks out ${reach.toFixed(1)}px`);
    check(pose.x + WHEEL_LENGTH / 2 < config.length / 2, `${config.id}: the front wheel pokes out past the nose`);
  }
  check(frontWheelPoses({ type: config.id, steeringAngle: -0.3 })[0].rotation < 0, `${config.id}: wheels must follow the steering side`);
}

const renderer = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'game', 'pixiRenderer.ts'), 'utf8');
check(renderer.includes('layer.addChildAt(steeringWheels, 0)'), 'the front wheels must be drawn under the body');

if (failures.length > 0) {
  for (const failure of failures) console.error(`render-vehicle-wheels: FAIL - ${failure}`);
  process.exit(1);
}
console.log('render-vehicle-wheels: OK - front wheels under the body, mirrored and moderately turned');
