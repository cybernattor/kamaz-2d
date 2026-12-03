import { PhysicsEngine } from '../src/game/physics';
import { HEADING_FULL_LOCK_RAD, headingSteer, wrapAngle } from '../src/game/headingSteer';

function check(name: string, ok: boolean, detail = '') {
  if (!ok) {
    console.error(`FAIL: ${name} ${detail}`);
    process.exitCode = 1;
  }
}

// Чистая функция.
check('wrapAngle держит диапазон (-π, π]', Math.abs(wrapAngle(3 * Math.PI) - Math.PI) < 1e-9 && Math.abs(wrapAngle(-2.5 * Math.PI) + Math.PI / 2) < 1e-9);
check('цель справа от носа: руль вправо', headingSteer(Math.PI / 2, 0, false) > 0);
check('цель слева от носа: руль влево', headingSteer(-Math.PI / 2, 0, false) < 0);
check('нос уже туда смотрит: руль прямо', headingSteer(1, 1, false) === 0);
check('малое рассогласование: руль не на упоре', Math.abs(headingSteer(0.1, 0, false)) < 1 && headingSteer(0.1, 0, false) > 0);
check('большое рассогласование: упор', headingSteer(2, 0, false) === 1 && headingSteer(-2, 0, false) === -1);
check('через границу ±π кратчайший путь', headingSteer(-3, 3, false) > 0);
check('назад: нос к северу при руле вправо (физика на заднем ходу переворачивает знак)', headingSteer(Math.PI / 2, 0, true) === 1);
check('полный упор не раньше, чем рассогласование HEADING_FULL_LOCK_RAD', Math.abs(headingSteer(HEADING_FULL_LOCK_RAD, 0, false) - 1) < 1e-9);

// Замкнутый цикл на настоящей физике: машина доезжает до заданного направления и не раскачивается.
function drive(startAngle: number, stickAngle: number, kmh: number, backward: boolean, seconds = 8) {
  const physics = new PhysicsEngine();
  const vehicle: any = {
    id: 't', type: 'sedan', x: 1800, y: 1800, angle: startAngle, speed: (backward ? -1 : 1) * kmh / 3.6,
    steeringAngle: 0, angularVelocity: 0, color: '#fff', health: 100, maxHealth: 100, headlights: 0,
    turnSignal: 'none', isBraking: false, isReversing: false, isHonking: false, isSiren: false, isPlayer: true, smokeTimer: 0,
  };
  const target = backward ? stickAngle + Math.PI : stickAngle;
  let maxOvershoot = 0;
  const initialSign = Math.sign(wrapAngle(target - startAngle));
  for (let i = 0; i < seconds * 60; i++) {
    vehicle.speed = (backward ? -1 : 1) * kmh / 3.6;
    vehicle.x = 1800;
    vehicle.y = 1800;
    physics.updatePlayerVehicle(vehicle, {
      throttle: !backward, brake: false, reverse: backward, steerLeft: false, steerRight: false, handbrake: false,
      steerAxis: headingSteer(stickAngle, vehicle.angle, backward),
    }, 1 / 60);
    const err = wrapAngle(target - vehicle.angle);
    if (Math.sign(err) === -initialSign) maxOvershoot = Math.max(maxOvershoot, Math.abs(err));
  }
  return { error: Math.abs(wrapAngle(target - vehicle.angle)), maxOvershoot };
}

const deg = (r: number) => (r * 180) / Math.PI;
for (const [name, start, stick, kmh, back] of [
  ['вперёд, цель справа 90° на 30 км/ч', 0, Math.PI / 2, 30, false],
  ['вперёд, цель слева 90° на 30 км/ч', 0, -Math.PI / 2, 30, false],
  ['вперёд, разворот на 150° на 20 км/ч', 0, 2.6, 20, false],
  ['вперёд, быстро 80 км/ч, цель 40°', 0, 0.7, 80, false],
  ['назад, цель 90° на 10 км/ч', 0, Math.PI / 2, 10, true],
] as const) {
  const { error, maxOvershoot } = drive(start, stick, kmh, back);
  check(`${name}: доехал до направления`, deg(error) < 4, `ошибка ${deg(error).toFixed(1)}°`);
  check(`${name}: без раскачки`, deg(maxOvershoot) < 12, `перерегулирование ${deg(maxOvershoot).toFixed(1)}°`);
}

if (!process.exitCode) console.log('FIXED: стик направления доворачивает машину вперёд и назад без раскачки.');
