import { shapeSteer } from '../src/components/VirtualControls';

function check(name: string, ok: boolean) {
  if (!ok) {
    console.error(`FAIL: ${name}`);
    process.exitCode = 1;
  }
}

check('центр даёт ноль (мёртвая зона)', shapeSteer(0) === 0 && shapeSteer(0.05) === 0 && shapeSteer(-0.05) === 0);
check('полный ход даёт упор', shapeSteer(1) === 1 && shapeSteer(-1) === -1);
check('за пределами ход зажат в [-1, 1]', shapeSteer(3) === 1 && shapeSteer(-3) === -1);
check('симметрия влево и вправо', Math.abs(shapeSteer(0.4) + shapeSteer(-0.4)) < 1e-12);
let previous = -Infinity;
let monotonic = true;
for (let raw = -1; raw <= 1; raw += 0.05) {
  const value = shapeSteer(raw);
  if (value < previous - 1e-12) monotonic = false;
  previous = value;
}
check('чем дальше палец, тем сильнее поворот', monotonic);
check('середина хода не даёт упор', shapeSteer(0.5) > 0 && shapeSteer(0.5) < 0.5);

if (!process.exitCode) console.log('FIXED: форма руля сенсорного стика: мёртвая зона, симметрия, упор, плавная кривая.');
