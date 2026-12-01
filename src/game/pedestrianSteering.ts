/**
 * Walking round standing vehicles. Pure geometry: a vehicle is a rectangle a
 * little larger than the body physics treats as solid, so a walker who keeps
 * out of it is never shoved, and therefore never bounces against a bumper.
 */

export interface Point {
  x: number;
  y: number;
}

export interface ObstacleBox {
  id: string;
  x: number;
  y: number;
  angle: number;
  halfLength: number;
  halfWidth: number;
}

/** Added to a body's half sizes; physics contact reaches 5 and shoves out to 7. */
const BODY_MARGIN = 6;
/** How far outside that box the detour corners and standing points are. */
const CLEAR_STEP = 3;

function toLocal(box: ObstacleBox, point: Point): Point {
  const dx = point.x - box.x;
  const dy = point.y - box.y;
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

function toWorld(box: ObstacleBox, forward: number, lateral: number): Point {
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  return { x: box.x + forward * cos - lateral * sin, y: box.y + forward * sin + lateral * cos };
}

export function isInsideBox(box: ObstacleBox, point: Point) {
  const local = toLocal(box, point);
  return Math.abs(local.x) < box.halfLength + BODY_MARGIN && Math.abs(local.y) < box.halfWidth + BODY_MARGIN;
}

/** Fraction of the segment at which it enters the box, or null when it stays outside. */
function entryAlong(box: ObstacleBox, from: Point, to: Point) {
  const a = toLocal(box, from);
  const b = toLocal(box, to);
  let enter = 0;
  let leave = 1;
  for (const [start, end, half] of [
    [a.x, b.x, box.halfLength + BODY_MARGIN],
    [a.y, b.y, box.halfWidth + BODY_MARGIN],
  ]) {
    const travel = end - start;
    if (Math.abs(travel) < 1e-9) {
      if (Math.abs(start) >= half) return null;
      continue;
    }
    const first = (-half - start) / travel;
    const second = (half - start) / travel;
    enter = Math.max(enter, Math.min(first, second));
    leave = Math.min(leave, Math.max(first, second));
  }
  return leave - enter > 1e-6 ? enter : null;
}

export function isPathClear(boxes: ObstacleBox[], from: Point, to: Point) {
  return boxes.every((box) => entryAlong(box, from, to) === null);
}

/** The points just outside each side of the box, level with `point`. */
function exitsFrom(box: ObstacleBox, point: Point) {
  const local = toLocal(box, point);
  const length = box.halfLength + BODY_MARGIN + CLEAR_STEP;
  const width = box.halfWidth + BODY_MARGIN + CLEAR_STEP;
  return [
    toWorld(box, length, local.y),
    toWorld(box, -length, local.y),
    toWorld(box, local.x, width),
    toWorld(box, local.x, -width),
  ];
}

const nearest = (candidates: Point[], to: Point) => candidates.reduce((best, candidate) =>
  Math.hypot(candidate.x - to.x, candidate.y - to.y) < Math.hypot(best.x - to.x, best.y - to.y) ? candidate : best);

/** Moves a standing point out of every body, as close to the walker as possible. */
export function standingPointOutside(boxes: ObstacleBox[], point: Point, walker: Point): Point {
  let result = point;
  for (let pass = 0; pass <= boxes.length; pass += 1) {
    const box = boxes.find((candidate) => isInsideBox(candidate, result));
    if (!box) return result;
    const exits = exitsFrom(box, result);
    const free = exits.filter((exit) => boxes.every((other) => !isInsideBox(other, exit)));
    result = nearest(free.length > 0 ? free : exits, walker);
  }
  return result;
}

/**
 * The next point to head for on the shortest way from `from` to `to` that goes
 * round the boxes. Null means there is no way: the walker is up against a body
 * that covers the target, or every way round is closed by `canStand`.
 */
export function steerAround(
  boxes: ObstacleBox[],
  from: Point,
  to: Point,
  canStand: (point: Point) => boolean
): Point | null {
  // Already overlapping a body (a car stopped against them): step out first.
  const around = boxes.find((box) => isInsideBox(box, from));
  if (around) return nearest(exitsFrom(around, from), from);

  // A target under a car: walk up to the bodywork and no further.
  let goal = to;
  let entry = 1;
  for (const box of boxes) {
    if (!isInsideBox(box, to)) continue;
    entry = Math.min(entry, entryAlong(box, from, to) ?? 1);
  }
  if (entry < 1) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const reach = Math.max(0, entry * distance - CLEAR_STEP);
    if (reach < 4) return null;
    goal = { x: from.x + (to.x - from.x) * reach / distance, y: from.y + (to.y - from.y) * reach / distance };
  }
  if (isPathClear(boxes, from, goal)) return goal;

  // Shortest path over the corners of the boxes (Dijkstra on a handful of nodes).
  const nodes: Point[] = [from, goal];
  for (const box of boxes) {
    const length = box.halfLength + BODY_MARGIN + CLEAR_STEP;
    const width = box.halfWidth + BODY_MARGIN + CLEAR_STEP;
    for (const [forward, lateral] of [[length, width], [length, -width], [-length, width], [-length, -width]]) {
      const corner = toWorld(box, forward, lateral);
      // A corner already reached is not a step to take.
      if (Math.hypot(corner.x - from.x, corner.y - from.y) < 0.5) continue;
      if (boxes.every((other) => !isInsideBox(other, corner)) && canStand(corner)) nodes.push(corner);
    }
  }
  const cost = nodes.map((_, index) => (index === 0 ? 0 : Infinity));
  const firstStep: Array<Point | null> = nodes.map(() => null);
  const open = new Set(nodes.map((_, index) => index));
  while (open.size > 0) {
    let current = -1;
    for (const index of open) if (current < 0 || cost[index] < cost[current]) current = index;
    if (cost[current] === Infinity) break;
    if (current === 1) return firstStep[1];
    open.delete(current);
    for (const next of open) {
      const total = cost[current] + Math.hypot(nodes[next].x - nodes[current].x, nodes[next].y - nodes[current].y);
      if (total < cost[next] && isPathClear(boxes, nodes[current], nodes[next])) {
        cost[next] = total;
        firstStep[next] = current === 0 ? nodes[next] : firstStep[current];
      }
    }
  }
  return null;
}
