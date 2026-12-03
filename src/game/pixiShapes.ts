import { Graphics } from 'pixi.js';
import { DestructibleObject, TrafficLight, VehicleInstance } from '../types';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import { colorNumber } from './pixiUtils';

/** Pure Graphics drawing for sprite templates; no renderer state involved. */

/** Every wheel is this size and sits under the body, half of it showing. */
export const WHEEL_LENGTH = 12;
export const WHEEL_WIDTH = 6;
/** Axles sit this share of the half length ahead of and behind the middle. */
const AXLE_SHARE = 0.62;
/** The front wheels are drawn turned by this share of the real steering angle,
 *  which at full lock (35 degrees) looked broken from above. */
const WHEEL_TURN_SHARE = 0.65;

/** Where the two front wheels sit and how far they are turned. */
export function frontWheelPoses(vehicle: Pick<VehicleInstance, 'type' | 'steeringAngle'>) {
  const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
  return ([-1, 1] as const).map((side) => ({
    x: (config.length / 2) * AXLE_SHARE,
    y: side * (config.width / 2),
    rotation: vehicle.steeringAngle * WHEEL_TURN_SHARE,
  }));
}

/** Rounded rectangle whose radius can never exceed half of either side. */
function rr(g: Graphics, x: number, y: number, w: number, h: number, r: number) {
  return g.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2)));
}

/**
 * Chaikin corner cutting: turns a polygon into a smooth, rounded outline.
 * Two passes round every corner without moving the silhouette much.
 */
function smoothPoly(points: number[], passes = 2) {
  let pts: Array<[number, number]> = [];
  for (let i = 0; i < points.length; i += 2) pts.push([points[i], points[i + 1]]);
  for (let pass = 0; pass < passes; pass += 1) {
    const next: Array<[number, number]> = [];
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = next;
  }
  return pts.flat();
}

/** Soft top light and bottom shade over a rounded body: reads as a curved roof. */
function shine(g: Graphics, x: number, y: number, w: number, h: number, r: number) {
  rr(g, x + 1.5, y + 1.5, w - 3, h * 0.36, r).fill({ color: 0xffffff, alpha: 0.16 });
  rr(g, x + 1.5, y + h * 0.7, w - 3, h * 0.27, r).fill({ color: 0x000000, alpha: 0.13 });
}

/** Window glass: rounded, with a thin glint across the upper edge. */
function glass(g: Graphics, x: number, y: number, w: number, h: number, r = 3) {
  rr(g, x, y, w, h, r).fill(0x7dd3fc).stroke({ color: 0x0c4a6e, width: 0.8, alpha: 0.6 });
  rr(g, x + 1.2, y + 1, Math.max(0, w - 2.4), Math.max(0, h * 0.28), 1.5).fill({ color: 0xffffff, alpha: 0.45 });
}

export function drawProp(graphics: Graphics, prop: DestructibleObject) {
  graphics.clear();
  if (prop.type === 'crate') {
    rr(graphics, -prop.width / 2, -prop.height / 2, prop.width, prop.height, 3).fill(0xb45309).stroke({ color: 0x78350f, width: 2 });
    graphics.moveTo(-prop.width / 2, -prop.height / 2).lineTo(prop.width / 2, prop.height / 2).stroke({ color: 0x78350f, width: 2 });
    graphics.moveTo(prop.width / 2, -prop.height / 2).lineTo(-prop.width / 2, prop.height / 2).stroke({ color: 0x78350f, width: 2 });
  } else if (prop.type === 'fence') {
    rr(graphics, -prop.width / 2, -3, prop.width, 6, 3).fill(0xe2e8f0);
    rr(graphics, -prop.width / 2, -5, 6, 10, 3).fill(0x475569);
    rr(graphics, prop.width / 2 - 6, -5, 6, 10, 3).fill(0x475569);
  } else if (prop.type === 'lamp_pole') {
    graphics.circle(0, 0, 6).fill(0x475569);
    graphics.circle(0, 0, 3).fill(0xfef08a);
  } else {
    const color = prop.type === 'cone' ? 0xea580c : prop.type === 'hydrant' ? 0xdc2626 : prop.type === 'barrel' ? 0x0284c7 : 0x1e293b;
    graphics.circle(0, 0, prop.type === 'trash_can' ? 6 : 7).fill(color);
  }
}

export function drawTrafficLight(graphics: Graphics, light: TrafficLight) {
  graphics.clear();
  rr(graphics, -5, -14, 10, 28, 4.5).fill(0x0f172a).stroke({ color: 0x334155, width: 1.5 });
  graphics.circle(0, -9, 3.5).fill(light.state === 'red' ? 0xef4444 : 0x450a0a);
  graphics.circle(0, 0, 3.5).fill(light.state === 'yellow' ? 0xeab308 : 0x422006);
  graphics.circle(0, 9, 3.5).fill(light.state === 'green' ? 0x22c55e : 0x052e16);
  rr(graphics, 6, -4, 5, 8, 2.5).fill(light.pedestrianState === 'walk' ? 0x22c55e : 0xef4444);
}

export function drawVehicle(graphics: Graphics, vehicle: VehicleInstance) {
  const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
  const halfLength = config.length / 2;
  const halfWidth = config.width / 2;
  const body = colorNumber(vehicle.color, 0x64748b);
  graphics.clear();

  // A soft halo around the body (the same on every side so the sprite stays
  // centred) lifts the car off the asphalt.
  const heavy = vehicle.type === 'bus' || vehicle.type.startsWith('kamaz') || vehicle.type === 'heavy_4x4';
  const radius = heavy ? 5 : Math.min(9, config.width * 0.3);
  rr(graphics, -halfLength - 2.5, -halfWidth - 2.5, config.length + 5, config.width + 5, radius + 2).fill({ color: 0x000000, alpha: 0.16 });
  rr(graphics, -halfLength - 1, -halfWidth - 1, config.length + 2, config.width + 2, radius + 1).fill({ color: 0x000000, alpha: 0.14 });

  const wheelColor = 0x111827;
  for (const side of [-1, 1]) {
    rr(graphics, -halfLength * AXLE_SHARE - WHEEL_LENGTH / 2, side * halfWidth - WHEEL_WIDTH / 2, WHEEL_LENGTH, WHEEL_WIDTH, 2.5).fill(wheelColor);
  }

  // Each class gets one strong top-down cue that survives the normal game
  // zoom. The scene is too dense for fussy detail: silhouette and livery
  // must identify a vehicle before its colour does.
  if (vehicle.type === 'ambulance') {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(0xffffff).stroke({ color: 0xe2e8f0, width: 1.5 });
    rr(graphics, -halfLength + 3, -halfWidth + 4, config.length - 6, 3, 1.5).fill(0xdc2626);
    rr(graphics, -halfLength + 3, halfWidth - 7, config.length - 6, 3, 1.5).fill(0xdc2626);
    rr(graphics, -6, -2, 12, 4, 1.5).fill(0xdc2626);
    rr(graphics, -2, -6, 4, 12, 1.5).fill(0xdc2626);
    glass(graphics, halfLength * 0.45, -halfWidth + 3, 5, config.width - 6, 2);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  } else if (vehicle.type === 'police') {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(0x0f172a);
    rr(graphics, -halfLength * 0.2, -halfWidth + 2, halfLength * 0.8, config.width - 4, radius - 2).fill(0xffffff);
    glass(graphics, halfLength * 0.35, -halfWidth + 3, 5, config.width - 6, 2);
    glass(graphics, -halfLength * 0.55, -halfWidth + 3, 4, config.width - 6, 2);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  } else if (vehicle.type === 'kamaz_dump') {
    // Raised ribbed tipper body and a separate cab make the KAMAZ readable
    // as working machinery rather than a long orange sedan.
    rr(graphics, -halfLength, -halfWidth + 3, halfLength * 1.15, config.width - 6, 4).fill(0xd97706).stroke({ color: 0x78350f, width: 2 });
    rr(graphics, -halfLength * 0.85, -halfWidth + 6, halfLength * 0.78, config.width - 12, 3).fill(0x92400e);
    for (let rib = 0; rib < 3; rib += 1) {
      rr(graphics, -halfLength * 0.7 + rib * halfLength * 0.24, -halfWidth + 5, 3, config.width - 10, 1.5).fill(0xfbbf24);
    }
    rr(graphics, halfLength * 0.2, -halfWidth, halfLength * 0.8, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2 });
    glass(graphics, halfLength * 0.5, -halfWidth + 4, halfLength * 0.22, config.width - 8, 3);
    shine(graphics, halfLength * 0.2, -halfWidth, halfLength * 0.8, config.width, radius);
  } else if (vehicle.type === 'kamaz_flatbed') {
    // Open rails and boxed cargo distinguish the flatbed from a dump body.
    rr(graphics, -halfLength, -halfWidth + 4, halfLength * 1.16, config.width - 8, 4).fill(0x075985).stroke({ color: 0x0c4a6e, width: 2 });
    rr(graphics, -halfLength * 0.92, -halfWidth + 6, halfLength * 0.85, 3, 1.5).fill(0xe2e8f0);
    rr(graphics, -halfLength * 0.92, halfWidth - 9, halfLength * 0.85, 3, 1.5).fill(0xe2e8f0);
    rr(graphics, -halfLength * 0.7, -halfWidth + 9, 15, config.width - 18, 3).fill(0x94a3b8);
    rr(graphics, -halfLength * 0.3, -halfWidth + 9, 15, config.width - 18, 3).fill(0xf59e0b);
    rr(graphics, halfLength * 0.2, -halfWidth, halfLength * 0.8, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2 });
    glass(graphics, halfLength * 0.5, -halfWidth + 4, halfLength * 0.22, config.width - 8, 3);
    shine(graphics, halfLength * 0.2, -halfWidth, halfLength * 0.8, config.width, radius);
  } else if (vehicle.type === 'bus') {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2 });
    rr(graphics, -halfLength * 0.78, -halfWidth + 4, halfLength * 1.45, 4, 2).fill(0xbfe9ff);
    rr(graphics, -halfLength * 0.78, halfWidth - 8, halfLength * 1.45, 4, 2).fill(0xbfe9ff);
    rr(graphics, -5, -halfWidth + 3, 7, config.width - 6, 2.5).fill(0xf8fafc);
    rr(graphics, -halfLength * 0.45, -5, 11, 10, 3).fill(0x0f172a);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  } else if (vehicle.type === 'taxi') {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2 });
    for (let mark = 0; mark < 4; mark += 1) {
      rr(graphics, -halfLength * 0.48 + mark * 6, -halfWidth + 2, 4, 4, 1).fill(mark % 2 === 0 ? 0x111827 : 0xf8fafc);
      rr(graphics, -halfLength * 0.48 + mark * 6, halfWidth - 6, 4, 4, 1).fill(mark % 2 === 0 ? 0x111827 : 0xf8fafc);
    }
    rr(graphics, -2, -5, 9, 10, 3).fill(0xf8fafc).stroke({ color: 0x111827, width: 1.5 });
    glass(graphics, halfLength * 0.22, -halfWidth + 3, halfLength * 0.3, config.width - 6, 4);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  } else if (vehicle.type === 'sports') {
    graphics.poly(smoothPoly([-halfLength, -halfWidth * 0.58, -halfLength * 0.62, -halfWidth, halfLength * 0.76, -halfWidth, halfLength, 0, halfLength * 0.76, halfWidth, -halfLength * 0.62, halfWidth, -halfLength, halfWidth * 0.58])).fill(body).stroke({ color: 0x0f172a, width: 2 });
    graphics.poly(smoothPoly([-halfLength * 0.22, -halfWidth + 3, halfLength * 0.48, -halfWidth + 3, halfLength * 0.62, 0, halfLength * 0.48, halfWidth - 3, -halfLength * 0.22, halfWidth - 3])).fill(0x7dd3fc).stroke({ color: 0x0c4a6e, width: 0.8, alpha: 0.6 });
    rr(graphics, -halfLength * 0.9, -halfWidth - 3, 8, 2, 1).fill(0x111827);
    rr(graphics, -halfLength * 0.9, halfWidth + 1, 8, 2, 1).fill(0x111827);
    shine(graphics, -halfLength * 0.9, -halfWidth, config.length * 0.9, config.width, radius);
  } else if (vehicle.type === 'hatchback') {
    graphics.poly(smoothPoly([-halfLength * 0.8, -halfWidth, halfLength, -halfWidth, halfLength, halfWidth, -halfLength * 0.8, halfWidth, -halfLength, halfWidth * 0.48, -halfLength, -halfWidth * 0.48], 1)).fill(body).stroke({ color: 0x0f172a, width: 2 });
    glass(graphics, -halfLength * 0.16, -halfWidth + 3, halfLength * 0.45, config.width - 6, 4);
    rr(graphics, -halfLength * 0.82, -halfWidth + 4, 5, config.width - 8, 2).fill(0x475569);
    shine(graphics, -halfLength * 0.8, -halfWidth, config.length * 0.9, config.width, radius);
  } else if (vehicle.type === 'heavy_4x4') {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2 });
    rr(graphics, -halfLength * 0.82, -halfWidth - 2, 16, 4, 2).fill(0x111827);
    rr(graphics, -halfLength * 0.82, halfWidth - 2, 16, 4, 2).fill(0x111827);
    rr(graphics, -halfLength * 0.72, -halfWidth + 5, halfLength * 0.54, config.width - 10, 3).fill(0x334155);
    glass(graphics, halfLength * 0.08, -halfWidth + 3, halfLength * 0.42, config.width - 6, 4);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  } else {
    rr(graphics, -halfLength, -halfWidth, config.length, config.width, radius).fill(body).stroke({ color: 0x0f172a, width: 2, alpha: 0.75 });
    glass(graphics, -halfLength * 0.1, -halfWidth + 3, halfLength * 0.42, config.width - 6, 4);
    rr(graphics, -halfLength * 0.62, -halfWidth + 5, halfLength * 0.28, config.width - 10, 3).fill(0x94a3b8);
    shine(graphics, -halfLength, -halfWidth, config.length, config.width, radius);
  }
  // The flashing lightbar is dynamic (it alternates color on a timer) so it
  // belongs on the indicator overlay in drawVehicleIndicators, not on this
  // cached-per-type-and-color body texture.
  rr(graphics, halfLength - 4, -halfWidth + 2, 4, 5, 2).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, halfLength - 4, halfWidth - 7, 4, 5, 2).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, -halfLength - 1, -halfWidth + 2, 3, 5, 1.5).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);
  rr(graphics, -halfLength - 1, halfWidth - 7, 3, 5, 1.5).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);

  if (vehicle.isCrashed) rr(graphics, -halfLength - 4, -halfWidth - 4, config.length + 8, config.width + 8, radius + 3).stroke({ color: 0xf97316, width: 3 });
}

export function drawVehicleIndicators(graphics: Graphics, vehicle: VehicleInstance) {
  const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
  const halfLength = config.length / 2;
  const halfWidth = config.width / 2;
  graphics.clear();
  rr(graphics, halfLength - 4, -halfWidth + 2, 4, 5, 2).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, halfLength - 4, halfWidth - 7, 4, 5, 2).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, -halfLength - 1, -halfWidth + 2, 3, 5, 1.5).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);
  rr(graphics, -halfLength - 1, halfWidth - 7, 3, 5, 1.5).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);
  if (vehicle.turnSignal !== 'none' && Math.floor(Date.now() / 350) % 2 === 0) {
    const left = vehicle.turnSignal === 'left' || vehicle.turnSignal === 'hazard';
    const right = vehicle.turnSignal === 'right' || vehicle.turnSignal === 'hazard';
    const signalPoints = [
      ...(left ? [[halfLength - 2, -halfWidth + 2], [-halfLength + 2, -halfWidth + 2]] : []),
      ...(right ? [[halfLength - 2, halfWidth - 2], [-halfLength + 2, halfWidth - 2]] : []),
    ];
    for (const [x, y] of signalPoints) {
      graphics.circle(x, y, 6).fill({ color: 0xf59e0b, alpha: 0.2 });
      graphics.circle(x, y, 4).fill(0xf59e0b);
    }
  }
  // Emergency lightbar. Ambulance/police used to render as a plain sedan
  // with no siren livery at all — this is what actually identifies them
  // as emergency vehicles at a glance, flashing on the same 150ms cadence
  // as the Canvas renderer.
  const flash = Math.floor(Date.now() / 150) % 2 === 0;
  if (vehicle.type === 'ambulance') {
    rr(graphics, halfLength * 0.1, -8, 8, 16, 3).fill(flash ? 0xef4444 : 0x3b82f6);
  } else if (vehicle.type === 'police') {
    rr(graphics, -2, -7, 6, 7, 2.5).fill(flash ? 0xef4444 : 0x3b82f6);
    rr(graphics, -2, 0, 6, 7, 2.5).fill(flash ? 0x3b82f6 : 0xef4444);
  }
  if (vehicle.isCrashed) {
    rr(graphics, -halfLength - 4, -halfWidth - 4, config.length + 8, config.width + 8, 10).stroke({ color: 0xf97316, width: 3 });
    // "!" warning marker above the vehicle, approximated without a Text
    // object (this graphic is cached/regenerated as a texture, so a glyph
    // would need to be baked in some other way): a triangle plus a stem
    // and dot standing in for the exclamation mark.
    graphics.poly([0, -halfWidth - 19, 10, -halfWidth - 4, -10, -halfWidth - 4]).fill(0xfacc15);
    graphics.rect(-1.5, -halfWidth - 17, 3, 8).fill(0x111827);
    graphics.circle(0, -halfWidth - 6, 1.6).fill(0x111827);
  }
}
