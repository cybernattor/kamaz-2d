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

export function drawProp(graphics: Graphics, prop: DestructibleObject) {
  graphics.clear();
  if (prop.type === 'crate') {
    rr(graphics, -prop.width / 2, -prop.height / 2, prop.width, prop.height, 1).fill(0xb45309).stroke({ color: 0x78350f, width: 2 });
    graphics.moveTo(-prop.width / 2, -prop.height / 2).lineTo(prop.width / 2, prop.height / 2).stroke({ color: 0x78350f, width: 2 });
    graphics.moveTo(prop.width / 2, -prop.height / 2).lineTo(-prop.width / 2, prop.height / 2).stroke({ color: 0x78350f, width: 2 });
  } else if (prop.type === 'fence') {
    rr(graphics, -prop.width / 2, -3, prop.width, 6, 1).fill(0xe2e8f0);
    rr(graphics, -prop.width / 2, -5, 6, 10, 1).fill(0x475569);
    rr(graphics, prop.width / 2 - 6, -5, 6, 10, 1).fill(0x475569);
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
  rr(graphics, -5, -14, 10, 28, 2).fill(0x0f172a).stroke({ color: 0x334155, width: 1.5 });
  graphics.circle(0, -9, 3.5).fill(light.state === 'red' ? 0xef4444 : 0x450a0a);
  graphics.circle(0, 0, 3.5).fill(light.state === 'yellow' ? 0xeab308 : 0x422006);
  graphics.circle(0, 9, 3.5).fill(light.state === 'green' ? 0x22c55e : 0x052e16);
  rr(graphics, 6, -4, 5, 8, 1).fill(light.pedestrianState === 'walk' ? 0x22c55e : 0xef4444);
}

type Pt = [number, number];

/** Window glass seen from above: dark, slightly blue, never sky-cyan. */
const GLASS = 0x304052;

/** Scales a colour's brightness (`factor` < 1 darkens). */
function shade(color: number, factor: number) {
  const r = Math.min(255, Math.round(((color >> 16) & 255) * factor));
  const gr = Math.min(255, Math.round(((color >> 8) & 255) * factor));
  const b = Math.min(255, Math.round((color & 255) * factor));
  return (r << 16) | (gr << 8) | b;
}

/**
 * Car paint as it looks outdoors: the UI palette (Tailwind 500/600 tones) is
 * pulled a third of the way to its own grey and darkened a little, so a red
 * car reads as a red car rather than a neon sticker.
 */
export function mutePaint(color: number, amount = 0.3) {
  const r = (color >> 16) & 255;
  const gr = (color >> 8) & 255;
  const b = color & 255;
  const grey = 0.299 * r + 0.587 * gr + 0.114 * b;
  const mix = (channel: number) => Math.round((channel * (1 - amount) + grey * amount) * 0.93);
  return (mix(r) << 16) | (mix(gr) << 8) | mix(b);
}

/** Polygon with every corner cut by a small fixed-radius curve, like pressed sheet metal. */
function roundPoly(g: Graphics, pts: Pt[], radius: number) {
  const n = pts.length;
  for (let i = 0; i < n; i += 1) {
    const p = pts[i];
    const prev = pts[(i + n - 1) % n];
    const next = pts[(i + 1) % n];
    const toPrev = Math.hypot(prev[0] - p[0], prev[1] - p[1]) || 1;
    const toNext = Math.hypot(next[0] - p[0], next[1] - p[1]) || 1;
    const d1 = Math.min(radius, toPrev / 2);
    const d2 = Math.min(radius, toNext / 2);
    const ax = p[0] + ((prev[0] - p[0]) / toPrev) * d1;
    const ay = p[1] + ((prev[1] - p[1]) / toPrev) * d1;
    const bx = p[0] + ((next[0] - p[0]) / toNext) * d2;
    const by = p[1] + ((next[1] - p[1]) / toNext) * d2;
    if (i === 0) g.moveTo(ax, ay); else g.lineTo(ax, ay);
    g.quadraticCurveTo(p[0], p[1], bx, by);
  }
  g.closePath();
  return g;
}

/** A symmetric outline from the half-widths at the given x stations (front is +x). */
function stationOutline(stations: Array<[number, number]>): Pt[] {
  const sorted = [...stations].sort((a, b) => b[0] - a[0]);
  return [...sorted.map(([x, w]): Pt => [x, -w]), ...[...sorted].reverse().map(([x, w]): Pt => [x, w])];
}

interface CarShape {
  /** Half-width at the nose tip, the bonnet end, the tail tip, as a share of the half-width. */
  nose: number;
  tail: number;
  /** x stations, as a share of half length: windscreen foot, windscreen top, roof end, rear window end. */
  cabin: [number, number, number, number];
  /** Share of the half-width the greenhouse takes up at its widest. */
  glassWidth?: number;
}

const CAR_SHAPES: Partial<Record<string, CarShape>> = {
  sedan: { nose: 0.84, tail: 0.88, cabin: [0.36, 0.08, -0.3, -0.48] },
  taxi: { nose: 0.84, tail: 0.88, cabin: [0.36, 0.08, -0.3, -0.48] },
  police: { nose: 0.84, tail: 0.88, cabin: [0.36, 0.08, -0.3, -0.48] },
  hatchback: { nose: 0.86, tail: 0.96, cabin: [0.3, 0.1, -0.5, -0.76] },
  sports: { nose: 0.62, tail: 0.8, cabin: [0.12, -0.08, -0.3, -0.52], glassWidth: 0.66 },
  heavy_4x4: { nose: 0.92, tail: 0.96, cabin: [0.26, 0.08, -0.5, -0.72] },
};

/**
 * A passenger car from above: tapered nose and tail, wheel arches, a greenhouse
 * of windscreen / roof / rear window, mirrors, lamps. `paint` is the body colour.
 */
function drawPassengerCar(g: Graphics, hl: number, hw: number, paint: number, shape: CarShape) {
  const [c0, c1, c2, c3] = shape.cabin;
  const body = stationOutline([
    [hl, hw * shape.nose * 0.82],
    [hl * 0.88, hw * shape.nose],
    [hl * 0.5, hw * 0.98],
    [hl * 0.1, hw],
    [-hl * 0.5, hw],
    [-hl * 0.86, hw * shape.tail],
    [-hl, hw * shape.tail * 0.84],
  ]);
  roundPoly(g, body, 3.2).fill(paint).stroke({ color: 0x0f172a, width: 1.1, alpha: 0.85 });
  const gw = hw * (shape.glassWidth ?? 0.8);
  // Bonnet creases, faint.
  g.moveTo(hl * c0 + 2, -gw * 0.9).lineTo(hl * 0.62, -hw * 0.46).stroke({ color: 0x0f172a, width: 0.8, alpha: 0.18 });
  g.moveTo(hl * c0 + 2, gw * 0.9).lineTo(hl * 0.62, hw * 0.46).stroke({ color: 0x0f172a, width: 0.8, alpha: 0.18 });
  // Greenhouse from above: windscreen, thin side windows and rear window are
  // one dark glass shape; the roof panel covers most of it.
  const x0 = hl * c0;
  const x1 = hl * c1;
  const x2 = hl * c2;
  const x3 = hl * c3;
  roundPoly(g, [
    [x0, -gw * 0.9], [x1, -gw], [x2, -gw], [x3, -gw * 0.86],
    [x3, gw * 0.86], [x2, gw], [x1, gw], [x0, gw * 0.9],
  ], 2.4).fill(GLASS).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.6 });
  const side = Math.max(1, hw * 0.08);
  roundPoly(g, [[x1 + 0.5, -gw + side], [x2 - 0.5, -gw + side], [x2 - 0.5, gw - side], [x1 + 0.5, gw - side]], 1.6)
    .fill(shade(paint, 1.06)).stroke({ color: 0x0f172a, width: 0.6, alpha: 0.35 });
  // Sky reflected in the windscreen and, fainter, in the rear window.
  g.poly([x0 - 1.5, -gw * 0.7, x1 + 1.5, -gw * 0.84, x1 + 1, -gw * 0.5, x0 - 2, -gw * 0.32]).fill({ color: 0xffffff, alpha: 0.16 });
  g.poly([x2 - 1, gw * 0.2, x3 + 1.5, gw * 0.3, x3 + 1.5, gw * 0.62, x2 - 1, gw * 0.7]).fill({ color: 0xffffff, alpha: 0.08 });
  // Door mirrors at the foot of the windscreen.
  rr(g, x0 - 3, -hw - 1.4, 3.2, 2.4, 1).fill(paint).stroke({ color: 0x0f172a, width: 0.7 });
  rr(g, x0 - 3, hw - 1, 3.2, 2.4, 1).fill(paint).stroke({ color: 0x0f172a, width: 0.7 });
}

/** A truck cab seen from above: roof, windscreen, mirrors, grille line. */
function drawCab(g: Graphics, x: number, w: number, h: number, paint: number) {
  rr(g, x, -h / 2, w, h, 3).fill(paint).stroke({ color: 0x0f172a, width: 1.6 });
  // Windscreen at the front (+x), roof behind it.
  roundPoly(g, [[x + w - 2, -h / 2 + 3], [x + w * 0.62, -h / 2 + 4], [x + w * 0.62, h / 2 - 4], [x + w - 2, h / 2 - 3]], 1.5)
    .fill(GLASS).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.6 });
  rr(g, x + 3, -h / 2 + 4, w * 0.55, h - 8, 2).fill(shade(paint, 1.06)).stroke({ color: 0x0f172a, width: 0.6, alpha: 0.4 });
  g.moveTo(x + w * 0.66, -h / 2 + 5).lineTo(x + w - 3, -h / 2 + 6).stroke({ color: 0xffffff, width: 1, alpha: 0.18 });
  rr(g, x + w * 0.6, -h / 2 - 2, 4, 3, 1).fill(0x111827);
  rr(g, x + w * 0.6, h / 2 - 1, 4, 3, 1).fill(0x111827);
  rr(g, x + w - 1.5, -h / 2 + 5, 1.5, h - 10, 0.5).fill(0x334155);
}

export function drawVehicle(graphics: Graphics, vehicle: VehicleInstance) {
  const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
  const halfLength = config.length / 2;
  const halfWidth = config.width / 2;
  const body = mutePaint(colorNumber(vehicle.color, 0x64748b));
  graphics.clear();

  // A soft halo around the body (the same on every side so the sprite stays
  // centred) lifts the car off the asphalt.
  rr(graphics, -halfLength - 2.5, -halfWidth - 2.5, config.length + 5, config.width + 5, 6).fill({ color: 0x000000, alpha: 0.15 });
  rr(graphics, -halfLength - 1, -halfWidth - 1, config.length + 2, config.width + 2, 4).fill({ color: 0x000000, alpha: 0.13 });

  const wheelColor = 0x111827;
  for (const side of [-1, 1]) {
    rr(graphics, -halfLength * AXLE_SHARE - WHEEL_LENGTH / 2, side * halfWidth - WHEEL_WIDTH / 2, WHEEL_LENGTH, WHEEL_WIDTH, 2).fill(wheelColor);
  }

  const shape = CAR_SHAPES[vehicle.type];
  if (vehicle.type === 'ambulance') {
    // A van: white box, short cab at the front, red stripes and cross on the roof.
    roundPoly(graphics, [[halfLength, -halfWidth * 0.88], [halfLength * 0.55, -halfWidth], [-halfLength, -halfWidth], [-halfLength, halfWidth], [halfLength * 0.55, halfWidth], [halfLength, halfWidth * 0.88]], 3)
      .fill(0xe9ecef).stroke({ color: 0x64748b, width: 1.4 });
    roundPoly(graphics, [[halfLength * 0.9, -halfWidth * 0.72], [halfLength * 0.55, -halfWidth * 0.84], [halfLength * 0.55, halfWidth * 0.84], [halfLength * 0.9, halfWidth * 0.72]], 2)
      .fill(GLASS).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.6 });
    rr(graphics, -halfLength + 2, -halfWidth + 4, config.length * 0.62, 2.4, 0.8).fill(0xb83a36);
    rr(graphics, -halfLength + 2, halfWidth - 6.4, config.length * 0.62, 2.4, 0.8).fill(0xb83a36);
    rr(graphics, -halfLength * 0.45 - 5, -1.6, 10, 3.2, 0.8).fill(0xb83a36);
    rr(graphics, -halfLength * 0.45 - 1.6, -5, 3.2, 10, 0.8).fill(0xb83a36);
    rr(graphics, halfLength * 0.5, -halfWidth - 1.6, 3.6, 2.6, 1).fill(0xe2e8f0).stroke({ color: 0x0f172a, width: 0.7 });
    rr(graphics, halfLength * 0.5, halfWidth - 1, 3.6, 2.6, 1).fill(0xe2e8f0).stroke({ color: 0x0f172a, width: 0.7 });
  } else if (vehicle.type === 'police') {
    drawPassengerCar(graphics, halfLength, halfWidth, 0xe9ecef, shape!);
    // Livery: dark bonnet and boot, doors stay white.
    roundPoly(graphics, [[halfLength * 0.98, -halfWidth * 0.66], [halfLength * 0.4, -halfWidth * 0.9], [halfLength * 0.32, -halfWidth * 0.9], [halfLength * 0.32, halfWidth * 0.9], [halfLength * 0.4, halfWidth * 0.9], [halfLength * 0.98, halfWidth * 0.66]], 2).fill({ color: 0x0f172a, alpha: 0.9 });
    roundPoly(graphics, [[-halfLength * 0.92, -halfWidth * 0.72], [-halfLength * 0.6, -halfWidth * 0.9], [-halfLength * 0.6, halfWidth * 0.9], [-halfLength * 0.92, halfWidth * 0.72]], 2).fill({ color: 0x0f172a, alpha: 0.9 });
  } else if (vehicle.type === 'kamaz_dump') {
    // Raised ribbed tipper body behind a separate cab.
    rr(graphics, -halfLength, -halfWidth + 2, halfLength * 1.1, config.width - 4, 2).fill(0xa8682a).stroke({ color: 0x5c3414, width: 2 });
    rr(graphics, -halfLength * 0.9, -halfWidth + 6, halfLength * 0.82, config.width - 12, 1).fill(0x6e3d1c);
    for (let rib = 0; rib < 3; rib += 1) {
      rr(graphics, -halfLength * 0.72 + rib * halfLength * 0.25, -halfWidth + 4.5, 2.6, config.width - 9, 0.8).fill(0xc79a3e);
    }
    drawCab(graphics, halfLength * 0.22, halfLength * 0.78, config.width - 2, body);
  } else if (vehicle.type === 'kamaz_flatbed') {
    // Open rails and boxed cargo on a flat deck.
    rr(graphics, -halfLength, -halfWidth + 3, halfLength * 1.14, config.width - 6, 1.5).fill(0x2c5068).stroke({ color: 0x1c3444, width: 2 });
    rr(graphics, -halfLength * 0.94, -halfWidth + 5, halfLength * 0.88, 2.4, 0.8).fill(0xb8c0ca);
    rr(graphics, -halfLength * 0.94, halfWidth - 7.4, halfLength * 0.88, 2.4, 0.8).fill(0xb8c0ca);
    rr(graphics, -halfLength * 0.7, -halfWidth + 9, 15, config.width - 18, 1.5).fill(0x7d8794);
    rr(graphics, -halfLength * 0.3, -halfWidth + 9, 15, config.width - 18, 1.5).fill(0xa87a3a);
    drawCab(graphics, halfLength * 0.22, halfLength * 0.78, config.width - 2, body);
  } else if (vehicle.type === 'bus') {
    roundPoly(graphics, [[halfLength, -halfWidth * 0.94], [halfLength * 0.9, -halfWidth], [-halfLength * 0.96, -halfWidth], [-halfLength, -halfWidth * 0.94], [-halfLength, halfWidth * 0.94], [-halfLength * 0.96, halfWidth], [halfLength * 0.9, halfWidth], [halfLength, halfWidth * 0.94]], 3.5)
      .fill(body).stroke({ color: 0x0f172a, width: 1.8 });
    // Windscreen, rooftop hatches, side window bands.
    roundPoly(graphics, [[halfLength - 1, -halfWidth + 3], [halfLength * 0.9, -halfWidth + 2], [halfLength * 0.9, halfWidth - 2], [halfLength - 1, halfWidth - 3]], 2)
      .fill(GLASS).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.6 });
    rr(graphics, -halfLength * 0.8, -halfWidth + 2.4, halfLength * 1.62, 3, 1).fill(GLASS);
    rr(graphics, -halfLength * 0.8, halfWidth - 5.4, halfLength * 1.62, 3, 1).fill(GLASS);
    rr(graphics, -halfLength * 0.45, -4.5, 12, 9, 1.5).fill(0x9aa3ad).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.5 });
    rr(graphics, halfLength * 0.1, -4.5, 12, 9, 1.5).fill(0x9aa3ad).stroke({ color: 0x0f172a, width: 0.7, alpha: 0.5 });
  } else if (shape) {
    drawPassengerCar(graphics, halfLength, halfWidth, body, shape);
    if (vehicle.type === 'taxi') {
      // Checker band on the doors and a roof sign.
      for (let mark = 0; mark < 5; mark += 1) {
        rr(graphics, -halfLength * 0.4 + mark * 4.4, -halfWidth + 2.2, 3.2, 2.4, 0.5).fill(mark % 2 === 0 ? 0x111827 : 0xc9ced4);
        rr(graphics, -halfLength * 0.4 + mark * 4.4, halfWidth - 4.6, 3.2, 2.4, 0.5).fill(mark % 2 === 0 ? 0x111827 : 0xc9ced4);
      }
      rr(graphics, -halfLength * 0.12 - 4, -2.4, 8, 4.8, 1).fill(0xd9b54a).stroke({ color: 0x111827, width: 0.8 });
    }
    if (vehicle.type === 'sports') {
      rr(graphics, -halfLength * 0.96, -halfWidth * 0.8, 3, halfWidth * 1.6, 1).fill(0x111827); // rear wing
    }
  } else {
    // Any other class: a plain saloon-shaped body.
    drawPassengerCar(graphics, halfLength, halfWidth, body, CAR_SHAPES.sedan!);
  }
  // Brake lamps and headlamps (the dynamic state is drawn again in the indicator overlay).
  rr(graphics, halfLength - 4, -halfWidth + 2, 4, 5, 1.5).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, halfLength - 4, halfWidth - 7, 4, 5, 1.5).fill(vehicle.headlights > 0 ? 0xfef08a : 0x94a3b8);
  rr(graphics, -halfLength - 1, -halfWidth + 2, 3, 5, 1).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);
  rr(graphics, -halfLength - 1, halfWidth - 7, 3, 5, 1).fill(vehicle.isBraking ? 0xef4444 : 0x7f1d1d);

  if (vehicle.isCrashed) rr(graphics, -halfLength - 4, -halfWidth - 4, config.length + 8, config.width + 8, 6).stroke({ color: 0xf97316, width: 3 });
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
