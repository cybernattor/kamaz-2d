/**
 * Стик «куда повернул, туда едет»: палец задаёт направление движения на экране
 * (камера не вращается, север сверху), а руль подбирается так, чтобы машина
 * довернула к нему. Скоростью по-прежнему управляют газ, тормоз и задний ход.
 */

/** Рассогласование, при котором руль уже повёрнут до упора (рад, ≈ 34°). */
export const HEADING_FULL_LOCK_RAD = 0.6;

export function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  const wrapped = (((angle + Math.PI) % turn) + turn) % turn - Math.PI;
  return wrapped === -Math.PI ? Math.PI : wrapped;
}

/**
 * Руль -1..1 для физики (`steerAxis`: плюс = нос вправо при движении вперёд).
 * `stickAngle` — направление, куда хочет ехать игрок. При заднем ходе нос должен
 * смотреть в обратную сторону, а физика сама переворачивает знак поворота на
 * задней скорости, поэтому знак руля меняется ещё раз.
 */
export function headingSteer(stickAngle: number, carAngle: number, backward: boolean): number {
  const noseTarget = backward ? stickAngle + Math.PI : stickAngle;
  const error = wrapAngle(noseTarget - carAngle);
  const steer = Math.max(-1, Math.min(1, error / HEADING_FULL_LOCK_RAD));
  return backward ? -steer : steer;
}
