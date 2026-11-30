import { VehicleConfig, VehicleInstance } from '../types';
import { VEHICLE_CONFIGS } from './vehicleConfigs';

/**
 * Deceleration an NPC plans its stops with. The speed integrator brakes at
 * config.braking * 0.72 once the target is well below the current speed;
 * a quarter of that is held in reserve because it only brakes once the
 * target is 0.5 below the current speed, so a car planned at full service
 * braking lags its curve and arrives short.
 */
export function getPlanningBraking(config: VehicleConfig) {
  return config.braking * 0.72 * 0.75;
}

/**
 * Fastest speed from which an NPC can still stop within `room` world units.
 * Speed moves a car `speed` units per 1/60 s, so braking from v to 0 at
 * rate b covers 60 * v^2 / (2 * b) units.
 */
export function getStoppingCurveSpeed(config: VehicleConfig, room: number) {
  return Math.sqrt((2 * getPlanningBraking(config) * Math.max(0, room)) / 60);
}

export type BodyPose = { x: number; y: number; angle: number; type: VehicleInstance['type'] };

/**
 * Gap between two vehicle bodies as oriented rectangles (separating axis
 * test); negative when they overlap. Circles sized by vehicle length are far
 * wider than a car, so a bus counted a car standing beside its path as
 * blocking it.
 */
export function getBodyClearance(first: BodyPose, second: BodyPose) {
  const corners = (body: BodyPose) => {
    const config = VEHICLE_CONFIGS[body.type] || VEHICLE_CONFIGS.sedan;
    const fx = Math.cos(body.angle);
    const fy = Math.sin(body.angle);
    const hl = config.length / 2;
    const hw = config.width / 2;
    return [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]]
      .map(([a, b]) => ({ x: body.x + fx * a - fy * b, y: body.y + fy * a + fx * b }));
  };
  const a = corners(first);
  const b = corners(second);
  let best = -Infinity;
  for (const body of [first, second]) {
    for (const axis of [
      { x: Math.cos(body.angle), y: Math.sin(body.angle) },
      { x: -Math.sin(body.angle), y: Math.cos(body.angle) },
    ]) {
      let minA = Infinity; let maxA = -Infinity; let minB = Infinity; let maxB = -Infinity;
      for (const point of a) { const p = point.x * axis.x + point.y * axis.y; minA = Math.min(minA, p); maxA = Math.max(maxA, p); }
      for (const point of b) { const p = point.x * axis.x + point.y * axis.y; minB = Math.min(minB, p); maxB = Math.max(maxB, p); }
      best = Math.max(best, minB - maxA, minA - maxB);
    }
  }
  return best;
}
