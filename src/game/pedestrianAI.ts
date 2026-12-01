import { Pedestrian, VehicleInstance } from '../types';
import { CityMap, CROSSWALK_DEPTH, WORLD_SIZE } from './cityMap';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import { isPathClear, ObstacleBox, Point, standingPointOutside, steerAround } from './pedestrianSteering';
import { greetingPhrases } from './pedestrianPhrases';
import type { NPCAIExtra, TrafficDirection } from './trafficTypes';

/** Gap a dodging pedestrian keeps from a car body, beyond its contact box. */
const PEDESTRIAN_DODGE_GAP = 14;
/** Seconds a dodging pedestrian stays put after the car's closest approach. */
const PEDESTRIAN_DODGE_HOLD = 0.5;
// Walking speeds, in world units per tick at 60 ticks a second.
const WALK_SPEED = 1.1;
const FLEE_SPEED = 2.0;
const DRIVER_SPEED = 2.2;
/** Further than this from its sidewalk line, a walker heads back to it first. */
const OFF_SIDEWALK = 24;
/** Shortest piece of sidewalk between two roads that keeps the full kerb margin. */
const MIN_STRETCH = 60;
/** A walker boxed into less than this has nowhere to pace and moves elsewhere. */
const MIN_PACE = 40;
/** A piece of sidewalk shorter than this is too small to pace up and down on. */
const SHORT_STRETCH = 150;
/** How long a walker with nowhere to go stands before heading back along it. */
const SHORT_STRETCH_PAUSE = 5;
/** Pause after turning back from something that cannot be walked around. */
const BLOCKED_HOLD = 0.8;
/** Longest anyone spends trying to reach the car they are boarding, in seconds. */
const BOARDING_TIMEOUT = 12;
/** Vehicles at or below this speed are walked round; physics only nudges at it. */
const STANDING_SPEED = 2.5;
/** How far away (per axis) a standing vehicle is taken into account. */
const OBSTACLE_RANGE = 200;

/** What the pedestrians need from the traffic simulation that owns them. */
export interface PedestrianWorld {
  cityMap: CityMap;
  gridX: number[];
  gridY: number[];
  sidewalkOffset: number;
  maxPedestrians: number;
  getVehicles(): VehicleInstance[];
  getParkingAi(vehicleId: string): NPCAIExtra | undefined;
  getTargetLane(
    roadType: 'vertical' | 'horizontal',
    roadCoord: number,
    direction: TrafficDirection,
    laneIndex?: 0 | 1
  ): { x?: number; y?: number; angle: number };
}

/**
 * Everyday pedestrians: sidewalks, crosswalks, building trips, dodging cars and
 * the short walks parked drivers take. Split out of TrafficAI, which keeps a
 * thin facade over it.
 */
export class PedestrianAI {
  public pedestrians: Pedestrian[] = [];
  private wasPlayerHonking = false;
  private readonly cityMap: CityMap;
  private readonly gridX: number[];
  private readonly gridY: number[];
  private readonly sidewalkOffset: number;
  private readonly maxPedestrians: number;
  private readonly getParkingAi: PedestrianWorld['getParkingAi'];
  private readonly getTargetLane: PedestrianWorld['getTargetLane'];
  private readonly getVehicles: PedestrianWorld['getVehicles'];

  constructor(world: PedestrianWorld) {
    this.cityMap = world.cityMap;
    this.gridX = world.gridX;
    this.gridY = world.gridY;
    this.sidewalkOffset = world.sidewalkOffset;
    this.maxPedestrians = world.maxPedestrians;
    this.getParkingAi = world.getParkingAi;
    this.getTargetLane = world.getTargetLane;
    this.getVehicles = world.getVehicles;
    this.spawnInitialPedestrians();
  }

  private get npcVehicles() {
    return this.getVehicles();
  }

  private choosePedestrianWaypoint(ped: Pedestrian) {
    const roadType = ped.walkRoadType;
    if (!roadType || ped.walkRoadCoord === undefined || ped.walkSide === undefined) {
      this.bindToSidewalk(ped);
      return;
    }
    const current = roadType === 'vertical' ? ped.y : ped.x;
    const bounds = this.getSidewalkStretch(roadType, ped.walkRoadCoord + ped.walkSide, current);
    if (bounds.upper - bounds.lower < MIN_PACE) {
      this.bindToSidewalk(ped);
      return;
    }
    let direction = ped.walkDirection ?? 1;
    const destination = direction > 0 ? bounds.upper : bounds.lower;

    // On a short piece between two roads, take any chance to cross and move on.
    const cramped = bounds.upper - bounds.lower < SHORT_STRETCH;
    if (Math.abs(destination - current) < 25 && (cramped || Math.random() < 0.35)
      && this.beginPedestrianCrosswalk(ped, destination, direction)) return;

    // A pedestrian follows one side of a block to its end. The previous
    // random destination could be behind them on every update, producing a
    // conspicuous back-and-forth shuffle on an otherwise empty sidewalk.
    if (Math.abs(destination - current) < 25) {
      direction = direction === 1 ? -1 : 1;
      // With nowhere to cross, wait a while: turning straight round every
      // second read as twitching back and forth.
      if (cramped) {
        ped.holdTimer = SHORT_STRETCH_PAUSE;
        ped.state = 'waiting';
      }
    }
    ped.walkDirection = direction;
    this.targetAlongSidewalk(ped, direction > 0 ? bounds.upper : bounds.lower);
  }

  /** The coordinate of a walker's sidewalk line, across the road it follows. */
  private sidewalkLine(ped: Pedestrian) {
    return (ped.walkRoadCoord ?? this.gridX[0]) + (ped.walkSide ?? this.sidewalkOffset);
  }

  /** The stretch of a walker's own sidewalk around the coordinate `along` it. */
  private ownStretch(ped: Pedestrian, along: number) {
    return this.getSidewalkStretch(ped.walkRoadType ?? 'vertical', this.sidewalkLine(ped), along);
  }

  /** Aims a walker at a coordinate along their own sidewalk line. */
  private targetAlongSidewalk(ped: Pedestrian, along: number) {
    if (ped.walkRoadType === 'horizontal') {
      ped.targetX = along;
      ped.targetY = this.sidewalkLine(ped);
    } else {
      ped.targetX = this.sidewalkLine(ped);
      ped.targetY = along;
    }
  }

  private isInBuilding(x: number, y: number) {
    return this.cityMap.buildings.some((b) => Math.abs(x - b.x) <= b.width / 2 + 6 && Math.abs(y - b.y) <= b.height / 2 + 6);
  }

  /** How much of the straight walk to a point runs over roads and through houses. */
  private offPavementLength(from: Point, to: Point) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(distance / 20));
    let road = 0;
    let building = 0;
    for (let step = 1; step <= steps; step += 1) {
      const x = from.x + (to.x - from.x) * step / steps;
      const y = from.y + (to.y - from.y) * step / steps;
      if (this.cityMap.clearanceToRoads({ x, y, width: 0, height: 0 }) < -8) road += distance / steps;
      if (this.isInBuilding(x, y)) building += distance / steps;
    }
    return { road, building };
  }

  /**
   * Gives someone with no sidewalk (or thrown off it) the nearest one that is
   * reachable on foot, preferring a walk that stays off the roads. They get a
   * target on it and walk there; nobody is moved by this.
   */
  private bindToSidewalk(ped: Pedestrian) {
    const candidates: Array<{ distance: number; point: Point; axis: 'vertical' | 'horizontal'; roadCoord: number; side: number; along: number; forward: boolean }> = [];
    for (const axis of ['vertical', 'horizontal'] as const) {
      for (const roadCoord of axis === 'vertical' ? this.gridX : this.gridY) {
        for (const side of [-this.sidewalkOffset, this.sidewalkOffset]) {
          const line = roadCoord + side;
          const current = axis === 'vertical' ? ped.y : ped.x;
          const ends = [-Infinity, ...this.pedestrianCrossings(axis, line), Infinity];
          for (let i = 1; i < ends.length; i += 1) {
            const lower = Math.max(100, ends[i - 1] + this.sidewalkOffset);
            const upper = Math.min(WORLD_SIZE - 100, ends[i] - this.sidewalkOffset);
            if (upper - lower < MIN_STRETCH) continue;
            const closest = Math.max(lower, Math.min(upper, current));
            // The closest spot may sit on a driveway: try a little either way.
            for (const shift of [0, 40, -40, 80, -80, 160, -160]) {
              const along = Math.max(lower, Math.min(upper, closest + shift));
              const point = axis === 'vertical' ? { x: line, y: along } : { x: along, y: line };
              const distance = Math.hypot(point.x - ped.x, point.y - ped.y);
              candidates.push({ distance, point, axis, roadCoord, side, along, forward: upper - along >= along - lower });
            }
          }
        }
      }
    }
    candidates.sort((first, second) => first.distance - second.distance);

    let best: (typeof candidates)[number] | null = null;
    let bestCost = Infinity;
    for (const candidate of candidates) {
      // The cost is never below the distance, so nothing further can win.
      if (candidate.distance >= bestCost) break;
      if (this.cityMap.clearanceToRoads({ x: candidate.point.x, y: candidate.point.y, width: 0, height: 0 }) < 8) continue;
      const off = this.offPavementLength(ped, candidate.point);
      const cost = candidate.distance + off.road * 4 + off.building * 8;
      if (cost < bestCost) {
        best = candidate;
        bestCost = cost;
      }
    }
    if (!best) return;
    ped.walkRoadType = best.axis;
    ped.walkRoadCoord = best.roadCoord;
    ped.walkSide = best.side;
    ped.walkDirection = best.forward ? 1 : -1;
    ped.lifeStage = 'sidewalk';
    ped.buildingId = undefined;
    ped.crosswalk = undefined;
    this.targetAlongSidewalk(ped, best.along);
  }

  /** The car trip, argument or tumble is over: carry on as an ordinary walker. */
  private becomeWalker(ped: Pedestrian) {
    ped.parkingRole = undefined;
    ped.vehicleId = undefined;
    ped.isDriver = false;
    ped.boardingTimer = undefined;
    ped.panicTimer = 0;
    ped.dodging = false;
    ped.state = 'walking';
    ped.speed = WALK_SPEED;
    this.bindToSidewalk(ped);
  }

  private abandonBuildingTrip(ped: Pedestrian) {
    ped.lifeStage = 'sidewalk';
    ped.buildingId = undefined;
    const along = ped.walkRoadType === 'horizontal' ? ped.x : ped.y;
    const bounds = this.ownStretch(ped, along);
    this.targetAlongSidewalk(ped, Math.max(bounds.lower, Math.min(bounds.upper, along)));
  }

  /** Something that cannot be walked round is in the way: pause and head back. */
  private turnBack(ped: Pedestrian) {
    if (ped.lifeStage === 'toSidewalk' || ped.lifeStage === 'toDoor') this.abandonBuildingTrip(ped);
    ped.walkDirection = ped.walkDirection === -1 ? 1 : -1;
    const bounds = this.ownStretch(ped, ped.walkRoadType === 'horizontal' ? ped.x : ped.y);
    if (bounds.upper - bounds.lower < MIN_PACE) this.bindToSidewalk(ped);
    else this.targetAlongSidewalk(ped, ped.walkDirection > 0 ? bounds.upper : bounds.lower);
    ped.holdTimer = BLOCKED_HOLD;
    ped.state = 'waiting';
  }

  /**
   * Where a walker who has left their sidewalk line (a dodge, a shove) steps
   * back onto it, or null when they are close enough to carry straight on.
   */
  private getSidewalkReturn(ped: Pedestrian): Point | null {
    const vertical = ped.walkRoadType !== 'horizontal';
    const line = this.sidewalkLine(ped);
    if (Math.abs((vertical ? ped.x : ped.y) - line) <= OFF_SIDEWALK) return null;
    const bounds = this.ownStretch(ped, vertical ? ped.targetY : ped.targetX);
    const along = Math.max(bounds.lower, Math.min(bounds.upper, vertical ? ped.y : ped.x));
    return vertical ? { x: line, y: along } : { x: along, y: line };
  }

  /** Vehicles standing (or crawling) at ground level, as shapes to walk round. */
  private getStandingVehicles(playerVehicle?: VehicleInstance | null) {
    const boxes: ObstacleBox[] = [];
    const known = new Set<string>();
    for (const vehicle of playerVehicle ? [...this.npcVehicles, playerVehicle] : this.npcVehicles) {
      known.add(vehicle.id);
      if ((vehicle.gradeLevel ?? 'ground') !== 'ground' || Math.abs(vehicle.speed) > STANDING_SPEED) continue;
      const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
      boxes.push({ id: vehicle.id, x: vehicle.x, y: vehicle.y, angle: vehicle.angle, halfLength: config.length / 2, halfWidth: config.width / 2 });
    }
    return { boxes, known };
  }

  /** Houses close enough to be in the way: solid, so walkers go round them. */
  private buildingsNear(ped: Pedestrian): ObstacleBox[] {
    return this.cityMap.buildings
      .filter((b) => Math.abs(b.x - ped.x) < OBSTACLE_RANGE + b.width / 2
        && Math.abs(b.y - ped.y) < OBSTACLE_RANGE + b.height / 2)
      .map((b) => ({ id: b.id, x: b.x, y: b.y, angle: 0, halfLength: b.width / 2, halfWidth: b.height / 2 }));
  }

  private obstaclesNear(ped: Pedestrian, standing: { boxes: ObstacleBox[]; known: Set<string> }) {
    // People getting into or out of a car are not blocked by that car.
    const own = ped.parkingRole || (ped.isDriver && ped.state === 'entering') ? ped.vehicleId : undefined;
    const near = standing.boxes.filter((box) => box.id !== own
      && Math.abs(box.x - ped.x) < OBSTACLE_RANGE && Math.abs(box.y - ped.y) < OBSTACLE_RANGE);
    // A car only the physics knows about: the player's, left while on foot.
    const felt = ped.obstacle;
    if (felt && felt.vehicleId !== own && !standing.known.has(felt.vehicleId)) near.push({ ...felt, id: felt.vehicleId });
    near.push(...this.buildingsNear(ped));
    return near;
  }

  /**
   * One step toward a point, going round standing vehicles. Never further than
   * the walker's speed allows. False when there is no way forward.
   */
  private walkToward(ped: Pedestrian, goal: Point, delta: number, obstacles: ObstacleBox[]) {
    let next: Point | null = goal;
    if (obstacles.length > 0) {
      // Only people already in the road, or with business there, may go round a
      // car on its road side.
      let mayUseRoad: boolean | undefined;
      const onRoad = (x: number, y: number) => this.cityMap.clearanceToRoads({ x, y, width: 0, height: 0 }) < -8;
      next = steerAround(obstacles, ped, goal, (point) => {
        mayUseRoad ??= Boolean(ped.crosswalk || ped.parkingRole || ped.isDriver) || onRoad(ped.x, ped.y);
        return !this.isInBuilding(point.x, point.y) && (mayUseRoad || !onRoad(point.x, point.y));
      });
    }
    if (!next) return false;
    const dx = next.x - ped.x;
    const dy = next.y - ped.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 0.001) return true;
    const step = Math.min(distance, ped.speed * 60 * delta);
    ped.angle = Math.atan2(dy, dx);
    ped.x += (dx / distance) * step;
    ped.y += (dy / distance) * step;
    return true;
  }

  private getBuildingEntrance(buildingId: string, roadType: 'vertical' | 'horizontal', roadCoord: number, side: number) {
    const building = this.cityMap.buildings.find((candidate) => candidate.id === buildingId);
    if (!building) return null;
    const sign = side >= 0 ? 1 : -1;
    if (roadType === 'vertical') {
      return {
        sidewalkX: roadCoord + side,
        sidewalkY: Math.max(120, Math.min(WORLD_SIZE - 120, building.y)),
        doorX: building.x - sign * (building.width / 2 + 8),
        doorY: Math.max(building.y - building.height / 2 + 16, Math.min(building.y + building.height / 2 - 16, building.y)),
      };
    }
    return {
      sidewalkX: Math.max(120, Math.min(WORLD_SIZE - 120, building.x)),
      sidewalkY: roadCoord + side,
      doorX: Math.max(building.x - building.width / 2 + 16, Math.min(building.x + building.width / 2 - 16, building.x)),
      doorY: building.y - sign * (building.height / 2 + 8),
    };
  }

  /** True when the straight segment runs through any house other than the one being visited. */
  private pathCrossesBuilding(from: Point, to: Point, visiting: string) {
    const others = this.cityMap.buildings
      .filter((b) => b.id !== visiting)
      .map((b) => ({ id: b.id, x: b.x, y: b.y, angle: 0, halfLength: b.width / 2, halfWidth: b.height / 2 }));
    return !isPathClear(others, from, to);
  }

  /** True when the straight segment runs over the drivable surface of any road. */
  private pathCrossesRoad(fromX: number, fromY: number, toX: number, toY: number) {
    const steps = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / 30));
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      const clearance = this.cityMap.clearanceToRoads({
        x: fromX + (toX - fromX) * t,
        y: fromY + (toY - fromY) * t,
        width: 0,
        height: 0,
      });
      if (clearance < -8) return true;
    }
    return false;
  }

  private assignBuildingTrip(ped: Pedestrian) {
    if (this.cityMap.buildings.length === 0) return false;
    const seed = Number(ped.id.replace(/\D/g, '')) || 0;
    const roadType = ped.walkRoadType || 'vertical';
    const roadCoord = ped.walkRoadCoord ?? (roadType === 'vertical' ? this.gridX[0] : this.gridY[0]);
    const side = ped.walkSide ?? this.sidewalkOffset;

    // A resident can only enter a building from the sidewalk side they are
    // already walking on, and only one they can reach without crossing a road.
    // Candidates are the nearest buildings (rotated by id so residents do not
    // all pick the same one), not a random building anywhere on the map.
    const candidates = this.cityMap.buildings
      // Not straight back into the house just left.
      .filter((building) => building.id !== ped.buildingId)
      .filter((building) => (roadType === 'vertical'
        ? (building.x - roadCoord) * side
        : (building.y - roadCoord) * side) > 0)
      .map((building) => ({ building, distance: Math.hypot(building.x - ped.x, building.y - ped.y) }))
      .filter((candidate) => candidate.distance <= 500)
      .sort((first, second) => first.distance - second.distance)
      .slice(0, 8);

    for (let offset = 0; offset < candidates.length; offset += 1) {
      const { building } = candidates[(seed + offset) % candidates.length];
      const entrance = this.getBuildingEntrance(building.id, roadType, roadCoord, side);
      if (!entrance) continue;
      // The building can be near yet have other roads in between.
      if (this.pathCrossesRoad(ped.x, ped.y, entrance.sidewalkX, entrance.sidewalkY)
        || this.pathCrossesRoad(entrance.sidewalkX, entrance.sidewalkY, entrance.doorX, entrance.doorY)) continue;
      // Nor may another house stand between the walker and the door.
      const kerb = { x: entrance.sidewalkX, y: entrance.sidewalkY };
      if (this.pathCrossesBuilding(ped, kerb, building.id)
        || this.pathCrossesBuilding(kerb, { x: entrance.doorX, y: entrance.doorY }, building.id)) continue;
      ped.buildingId = building.id;
      ped.lifeStage = 'toSidewalk';
      ped.targetX = entrance.sidewalkX;
      ped.targetY = entrance.sidewalkY;
      return true;
    }
    return false;
  }

  private readonly pedestrianCrossingCache = new Map<string, number[]>();

  /**
   * Coordinates along a pedestrian's walking axis where a road cuts across the
   * sidewalk line. The arterial grid alone is not enough: the ring road,
   * access roads and country routes are polylines that also cross sidewalks,
   * and walkers used to stroll straight across them.
   */
  private pedestrianCrossings(axis: 'vertical' | 'horizontal', line: number) {
    const grid = axis === 'vertical' ? this.gridY : this.gridX;
    const key = `${axis}:${Math.round(line)}`;
    const cached = this.pedestrianCrossingCache.get(key);
    if (cached) return cached;

    const crossings = [...grid];
    for (const road of this.cityMap.roads) {
      for (let i = 1; i < road.points.length; i += 1) {
        const a = road.points[i - 1];
        const b = road.points[i];
        const sideA = (axis === 'vertical' ? a.x : a.y) - line;
        const sideB = (axis === 'vertical' ? b.x : b.y) - line;
        if (sideA * sideB >= 0) continue; // parallel to, or entirely on one side of, the sidewalk
        const t = sideA / (sideA - sideB);
        const at = axis === 'vertical' ? a.y + (b.y - a.y) * t : a.x + (b.x - a.x) * t;
        // A bridge passes over the sidewalk and a tunnel under it: walkers
        // carry on instead of waiting at a crossing that is not there.
        const where = axis === 'vertical' ? { x: line, y: at } : { x: at, y: line };
        if (road.gradeCrossings?.some((point) => Math.hypot(point.x - where.x, point.y - where.y) < 400)) continue;
        // The arterial that defines this crossing is already in the grid list.
        if (crossings.every((known) => Math.abs(known - at) > 60)) crossings.push(at);
      }
    }
    crossings.sort((first, second) => first - second);
    this.pedestrianCrossingCache.set(key, crossings);
    return crossings;
  }

  /**
   * The piece of a sidewalk line a walker at `value` can pace along. It keeps
   * `sidewalkOffset` clear of the roads cutting across at either end; where two
   * roads are too close for that, it is whatever real pavement lies between
   * them. Every point of one stretch gets the same answer, so a walker is never
   * bounced between two of them.
   */
  private getSidewalkStretch(axis: 'vertical' | 'horizontal', line: number, value: number) {
    let before = -Infinity;
    let after = Infinity;
    for (const road of this.pedestrianCrossings(axis, line)) {
      if (value < road) {
        after = road;
        break;
      }
      before = road;
    }
    const lower = Math.max(100, before + this.sidewalkOffset);
    const upper = Math.min(WORLD_SIZE - 100, after - this.sidewalkOffset);
    if (upper - lower >= MIN_STRETCH) return { lower, upper };

    const isPavement = (at: number) => this.cityMap.clearanceToRoads(axis === 'vertical'
      ? { x: line, y: at, width: 0, height: 0 }
      : { x: at, y: line, width: 0, height: 0 }) >= 8;
    let first = value;
    let last = value;
    if (isPavement(value)) {
      while (first - 4 > Math.max(100, before) && isPavement(first - 4)) first -= 4;
      while (last + 4 < Math.min(WORLD_SIZE - 100, after) && isPavement(last + 4)) last += 4;
    }
    return { lower: first, upper: last };
  }

  private beginPedestrianCrosswalk(ped: Pedestrian, destination: number, direction: -1 | 1) {
    const axis = ped.walkRoadType || 'vertical';
    const roadCoord = ped.walkRoadCoord ?? (axis === 'vertical' ? this.gridX[0] : this.gridY[0]);
    const crossingRoad = destination + direction * this.sidewalkOffset;
    const inter = this.cityMap.intersections.find((candidate) =>
      candidate.trafficControlled !== false && (axis === 'vertical'
        ? Math.abs(candidate.x - roadCoord) < 20 && Math.abs(candidate.y - crossingRoad) < 20
        : Math.abs(candidate.y - roadCoord) < 20 && Math.abs(candidate.x - crossingRoad) < 20)
    );
    if (!inter) return false;

    const lightDirection = axis === 'vertical' ? 'east' : 'north';
    const light = this.cityMap.trafficLights.find((candidate) =>
      candidate.intersectionId === inter.id && candidate.direction === lightDirection
    );
    if (!light) return false;

    const side = ped.walkSide ?? this.sidewalkOffset;
    const crossOffset = Math.min(this.sidewalkOffset, inter.size / 2 + CROSSWALK_DEPTH / 2);
    const farSide = crossingRoad + direction * this.sidewalkOffset;
    // Another road close behind this one would leave nowhere to step off to.
    const landing = this.getSidewalkStretch(axis, roadCoord + side, farSide);
    if (landing.upper - landing.lower < MIN_STRETCH
      || Math.abs((direction > 0 ? landing.lower : landing.upper) - farSide) > 1) return false;
    const crosswalk = axis === 'vertical'
      ? inter.x + Math.sign(side) * crossOffset
      : inter.y + Math.sign(side) * crossOffset;
    ped.crosswalk = {
      signalId: light.id,
      waypointIndex: 0,
      waypoints: axis === 'vertical'
        ? [
            { x: crosswalk, y: destination },
            { x: crosswalk, y: farSide },
            { x: roadCoord + side, y: farSide },
          ]
        : [
            { x: destination, y: crosswalk },
            { x: farSide, y: crosswalk },
            { x: farSide, y: roadCoord + side },
          ],
    };
    ped.state = 'waiting';
    return true;
  }

  private updatePedestrianCrosswalk(ped: Pedestrian, delta: number, obstacles: ObstacleBox[], playerVehicle?: VehicleInstance | null) {
    const crossing = ped.crosswalk;
    if (!crossing) return false;

    if (ped.state === 'waiting') {
      const signal = this.cityMap.trafficLights.find((light) => light.id === crossing.signalId);
      if (signal?.pedestrianState !== 'walk') return true;
      // A green walk signal is not a licence to step in front of a car that
      // is still bearing down on the crossing (a red-light runner, or traffic
      // clearing the junction). Judge the middle of the roadway to be crossed.
      const kerb = crossing.waypoints[0];
      const far = crossing.waypoints[1];
      if (kerb && far && this.findApproachingDanger({ x: (kerb.x + far.x) / 2, y: (kerb.y + far.y) / 2 }, playerVehicle)) return true;
      ped.state = 'walking';
    }

    const waypoint = crossing.waypoints[crossing.waypointIndex];
    if (!waypoint) {
      ped.crosswalk = undefined;
      ped.state = 'walking';
      this.choosePedestrianWaypoint(ped);
      return true;
    }

    const distance = Math.hypot(waypoint.x - ped.x, waypoint.y - ped.y);
    if (distance < 8) {
      crossing.waypointIndex += 1;
      return true;
    }
    // Should the crossing be cut short, never head back to a target left on the
    // other side of the road.
    ped.targetX = waypoint.x;
    ped.targetY = waypoint.y;
    if (!this.walkToward(ped, waypoint, delta, obstacles)) {
      // A car stands on this spot: carry on from beside it, or give up the
      // crossing and make for the nearest sidewalk.
      if (distance < 120) crossing.waypointIndex += 1;
      else this.bindToSidewalk(ped);
    }
    return true;
  }

  private spawnInitialPedestrians() {
    const skinColors = ['#fbcfe8', '#fed7aa', '#fde047', '#e2e8f0', '#d6d3d1'];
    const shirtColors = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#f97316'];
    const pantsColors = ['#1e293b', '#334155', '#475569', '#1e1b4b', '#0f172a'];

    for (let i = 0; i < this.maxPedestrians; i++) {
      const isVert = i % 2 === 0;
      const roadCoord = isVert ? this.gridX[i % this.gridX.length] : this.gridY[i % this.gridY.length];
      const side = (i % 4 < 2 ? 1 : -1) * this.sidewalkOffset;
      const spreadRange = WORLD_SIZE - 560;
      const axis = isVert ? 'vertical' : 'horizontal';
      // Non-grid roads cut across sidewalks, so a fixed spread can land on a
      // carriageway or in a pocket too short to walk in. Slide along the
      // sidewalk to the first spot that has both kerb clearance and room.
      let spread = 280 + (i * 240) % spreadRange;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const candidate = 280 + ((i * 240) + attempt * 97) % spreadRange;
        const cx = isVert ? roadCoord + side : candidate;
        const cy = isVert ? candidate : roadCoord + side;
        const room = this.getSidewalkStretch(axis, roadCoord + side, candidate);
        spread = candidate;
        if (room.upper - room.lower >= 60 && candidate >= room.lower && candidate <= room.upper
          && this.cityMap.clearanceToRoads({ x: cx, y: cy, width: 0, height: 0 }) >= 20) break;
      }

      const px = isVert ? roadCoord + side : spread;
      const py = isVert ? spread : roadCoord + side;

      this.pedestrians.push({
        id: `ped_${i}`,
        x: px,
        y: py,
        angle: Math.random() * Math.PI * 2,
        speed: 1.1 + Math.random() * 0.8,
        targetX: px,
        targetY: py,
        state: 'walking',
        health: 100,
        skinColor: skinColors[i % skinColors.length],
        shirtColor: shirtColors[i % shirtColors.length],
        pantsColor: pantsColors[i % pantsColors.length],
        speechTimer: 0,
        ragdollTimer: 0,
        vx: 0,
        vy: 0,
        walkRoadType: isVert ? 'vertical' : 'horizontal',
        walkRoadCoord: roadCoord,
        walkSide: side,
        walkDirection: i % 2 === 0 ? 1 : -1,
      });
      const pedestrian = this.pedestrians[this.pedestrians.length - 1];
      // Most residents have a destination instead of pacing the same block;
      // a small remainder keeps streets visibly populated between visits.
      if (i % 4 !== 0) this.assignBuildingTrip(pedestrian);
      else this.choosePedestrianWaypoint(pedestrian);
    }
  }

  // Update Pedestrians ("человечки")
  /**
   * Shared by the honk reaction and the new proactive danger check: pick one
   * stable point along the sidewalk to run to, away from (fromX, fromY).
   */
  private triggerPedestrianPanic(
    ped: Pedestrian,
    fromX: number,
    fromY: number,
    threat?: { heading: number; type: VehicleInstance['type']; timeToClosestApproach: number }
  ) {
    const angleAway = Math.atan2(ped.y - fromY, ped.x - fromX);
    // Halfway over a zebra the crossing is resumed afterwards, not forgotten.
    const crossingTo = ped.crosswalk && ped.crosswalk.waypointIndex > 0
      ? ped.crosswalk.waypoints[ped.crosswalk.waypointIndex]
      : undefined;
    // A dash for safety ends a half-made visit to a front door.
    if (ped.lifeStage === 'toDoor') this.abandonBuildingTrip(ped);
    ped.holdTimer = undefined;
    if (threat) {
      // Running along the pavement is no escape from a car that is itself
      // travelling along it: the car simply catches up. Step sideways off its
      // path instead.
      const normalX = -Math.sin(threat.heading);
      const normalY = Math.cos(threat.heading);
      const offset = (ped.x - fromX) * normalX + (ped.y - fromY) * normalY;
      // Dead centre of the path: step away from the road, never into it.
      const outward = ped.walkRoadType === 'vertical'
        ? { x: Math.sign(ped.walkSide ?? 1) || 1, y: 0 }
        : { x: 0, y: Math.sign(ped.walkSide ?? 1) || 1 };
      const side = Math.abs(offset) > 8 ? Math.sign(offset) : (normalX * outward.x + normalY * outward.y >= 0 ? 1 : -1);
      const config = VEHICLE_CONFIGS[threat.type] || VEHICLE_CONFIGS.sedan;
      // Body half-width + contact margin + walking gap, plus the 18 units of
      // slack at which the flee loop considers the target reached.
      const clearLateral = config.width / 2 + 5 + PEDESTRIAN_DODGE_GAP + 18;
      const travel = Math.max(0, clearLateral - Math.abs(offset)) + 6;
      ped.panicTargetX = ped.x + normalX * side * travel;
      ped.panicTargetY = ped.y + normalY * side * travel;
      // Stay out of the way until the car has actually gone by, not for a
      // fixed time: a fast car is still on its way when a fixed timer ends.
      ped.panicTimer = Math.max(0.9, threat.timeToClosestApproach + PEDESTRIAN_DODGE_HOLD);
      ped.panicCooldown = Math.max(1.5, ped.panicTimer + 0.3);
      ped.dodging = true;
      if (!crossingTo) ped.crosswalk = undefined;
      ped.state = 'fleeing';
      ped.angle = Math.atan2(normalY * side, normalX * side);
      return;
    }
    if (crossingTo) {
      // Hurry on across: running along the road would be worse.
      ped.panicTargetX = crossingTo.x;
      ped.panicTargetY = crossingTo.y;
    } else if (ped.walkRoadType === 'vertical') {
      const bounds = this.ownStretch(ped, ped.y);
      ped.panicTargetX = this.sidewalkLine(ped);
      ped.panicTargetY = ped.y >= fromY ? bounds.upper : bounds.lower;
    } else {
      const bounds = this.ownStretch(ped, ped.x);
      ped.panicTargetX = ped.x >= fromX ? bounds.upper : bounds.lower;
      ped.panicTargetY = this.sidewalkLine(ped);
    }
    ped.panicTimer = 0.9;
    ped.panicCooldown = 1.5;
    ped.dodging = false;
    if (!crossingTo) ped.crosswalk = undefined;
    ped.state = 'fleeing';
    ped.angle = angleAway;
  }

  /**
   * Find a vehicle whose current, straight-line trajectory will overlap a
   * pedestrian's personal space soon.  This deliberately uses time to the
   * closest approach, rather than a simple proximity check: a car going
   * alongside the pavement is harmless, while a fast car on a collision
   * course is noticed before the physics body makes contact.
   */
  private findApproachingDanger(ped: { x: number; y: number }, playerVehicle?: VehicleInstance | null) {
    const vehicles = playerVehicle ? [...this.npcVehicles, playerVehicle] : this.npcVehicles;
    let nearestDanger: { x: number; y: number; heading: number; type: VehicleInstance['type']; timeToClosestApproach: number } | null = null;

    for (const vehicle of vehicles) {
      if (vehicle.health <= 0 && !vehicle.isPlayer) continue;
      const dx = ped.x - vehicle.x;
      const dy = ped.y - vehicle.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.001) continue;

      // Vehicle speed is stored in world units per simulation tick, while
      // this prediction is expressed in seconds.
      const speedPerSecond = Math.abs(vehicle.speed) * 60;
      if (speedPerSecond < 270) continue; // slow parking/crawling is safe
      const vx = Math.cos(vehicle.angle) * vehicle.speed * 60;
      const vy = Math.sin(vehicle.angle) * vehicle.speed * 60;
      const closingSpeed = (vx * dx + vy * dy) / dist;
      if (closingSpeed < 270) continue;

      const speedSquared = vx * vx + vy * vy;
      const timeToClosestApproach = (vx * dx + vy * dy) / speedSquared;
      // Do not react after an already-missed contact; give people enough
      // time to visibly step away, without making them flee from traffic far
      // down the road.
      if (timeToClosestApproach < 0.18 || timeToClosestApproach > 1.4) continue;

      const closestX = dx - vx * timeToClosestApproach;
      const closestY = dy - vy * timeToClosestApproach;
      const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan;
      const safeClearance = Math.max(32, config.width / 2 + 18);
      if (Math.hypot(closestX, closestY) > safeClearance) continue;

      if (!nearestDanger || timeToClosestApproach < nearestDanger.timeToClosestApproach) {
        nearestDanger = { x: vehicle.x, y: vehicle.y, heading: vehicle.speed >= 0 ? vehicle.angle : vehicle.angle + Math.PI, type: vehicle.type, timeToClosestApproach };
      }
    }
    return nearestDanger;
  }

  /** `playerRide` is what the player is sitting in, null on foot; a parked car of theirs may still be passed in. */
  public updatePedestrians(delta: number, playerX: number, playerY: number, playerHonking: boolean, playerVehicle?: VehicleInstance | null,
    playerRide: VehicleInstance['type'] | null = playerVehicle?.type ?? null) {
    const dialogPhrases = greetingPhrases(playerRide);

    const hornStarted = playerHonking && !this.wasPlayerHonking;
    this.wasPlayerHonking = playerHonking;

    const standing = this.getStandingVehicles(playerVehicle);
    /** People who got into a car this tick. */
    const boarded = new Set<Pedestrian>();

    for (const ped of this.pedestrians) {
      ped.panicCooldown = Math.max(0, (ped.panicCooldown || 0) - delta);
      if (ped.obstacle && (ped.obstacle.timer -= delta) <= 0) ped.obstacle = undefined;
      // Speech timer
      if (ped.speechTimer > 0) {
        ped.speechTimer -= delta;
        if (ped.speechTimer <= 0) {
          ped.speechText = undefined;
        }
      }

      // Ragdoll Physics Recovery. Comes first: a driver or passenger who is
      // knocked down stays down too.
      if (ped.state === 'ragdoll') {
        ped.ragdollTimer -= delta;
        ped.x += ped.vx * 60 * delta;
        ped.y += ped.vy * 60 * delta;
        ped.vx *= 0.92;
        ped.vy *= 0.92;

        if (ped.ragdollTimer <= 0) {
          ped.state = 'walking';
          ped.speechText = 'Ух, задело... Живой!';
          ped.speechTimer = 2.5;
          // Thrown who knows where: walk to whichever sidewalk is closest now.
          if (!ped.parkingRole && !ped.isDriver) this.becomeWalker(ped);
        }
        continue;
      }

      // Parking stops are small, visible trips rather than a hidden timer:
      // the driver walks away from the car, waits, then returns and boards.
      // Passenger pedestrians use the same state with a one-way trip into it.
      if (ped.parkingRole) {
        const parkedVehicle = ped.vehicleId
          ? this.npcVehicles.find((vehicle) => vehicle.id === ped.vehicleId)
          : undefined;
        const parkedAi = parkedVehicle ? this.getParkingAi(parkedVehicle.id) : undefined;
        if (!parkedVehicle || !parkedAi || parkedVehicle.isCrashed) {
          this.becomeWalker(ped);
          continue;
        }

        if (ped.parkingRole === 'waiting') {
          ped.parkingTimer = Math.max(0, (ped.parkingTimer || 0) - delta);
          ped.state = 'waiting';
          if (ped.parkingTimer <= 0) {
            if (parkedAi.abandonAfterParking) {
              // A minority of trips end here: the driver leaves the car at a
              // destination parking lot and continues on foot.
              this.becomeWalker(ped);
              continue;
            }
            ped.parkingRole = 'entering';
            ped.state = 'entering';
            ped.boardingTimer = 0;
            ped.targetX = parkedVehicle.x;
            ped.targetY = parkedVehicle.y;
          }
          continue;
        }

        const isDriverBoarding = ped.id.startsWith('parking_driver_');
        let givingUp = false;
        if (ped.parkingRole === 'entering') {
          ped.boardingTimer = (ped.boardingTimer || 0) + delta;
          givingUp = ped.boardingTimer > BOARDING_TIMEOUT;
          // A passenger whose car has left, or who cannot get to it, walks.
          if (!isDriverBoarding && (givingUp || !parkedVehicle.npcParked)) {
            this.becomeWalker(ped);
            continue;
          }
          ped.targetX = parkedVehicle.x;
          ped.targetY = parkedVehicle.y;
        }

        const distanceToParkingTarget = Math.hypot(ped.targetX - ped.x, ped.targetY - ped.y);
        // The driver is let in after the timeout as well, or the car would stay
        // parked for good behind whatever is in the way.
        if (distanceToParkingTarget <= 18 || givingUp) {
          if (ped.parkingRole === 'exiting') {
            ped.parkingRole = 'waiting';
            ped.state = 'waiting';
            ped.parkingTimer = 3.5;
            continue;
          }
          if (isDriverBoarding) {
            parkedAi.activity = 'driving';
            parkedAi.driveTimer = 0;
            parkedAi.parkingTimer = 0;
            parkedAi.parkingPoiId = undefined;
            parkedAi.parkingCoordinate = undefined;
            parkedAi.parkingSide = undefined;
            parkedAi.routeSourcePoiId = parkedAi.routeTargetPoiId;
            const nextPoi = this.cityMap.pois[
              (this.cityMap.pois.findIndex((poi) => poi.id === parkedAi.routeSourcePoiId) + 3) % this.cityMap.pois.length
            ];
            if (nextPoi && parkedAi.routeSourcePoiId) {
              parkedAi.routeTargetPoiId = nextPoi.id;
              parkedAi.routeRoadIds = this.cityMap.getRouteBetweenPois(parkedAi.routeSourcePoiId, nextPoi.id);
              parkedAi.routeIndex = 0;
            }
            parkedVehicle.npcParked = false;
            parkedVehicle.isBraking = false;
            // Pull out of the bay the way it pulled in: a gradual shift back
            // to the lane that waits for a gap in passing traffic.
            const parkedLane = this.getTargetLane(parkedAi.roadType, parkedAi.roadCoord, parkedAi.direction, parkedAi.laneIndex);
            const bayOffset = parkedAi.roadType === 'vertical'
              ? parkedVehicle.x - parkedLane.x!
              : parkedVehicle.y - parkedLane.y!;
            parkedAi.laneShift = { kind: 'park', targetId: '', offset: bayOffset, released: true };
          }
          // Whoever got in is gone from the street; only the driver controls
          // when the parked NPC is allowed to resume driving.
          boarded.add(ped);
          continue;
        }

        ped.state = ped.parkingRole === 'exiting' ? 'leaving' : 'entering';
        const walked = this.walkToward(ped, { x: ped.targetX, y: ped.targetY }, delta, this.obstaclesNear(ped, standing));
        if (!walked && ped.parkingRole === 'exiting') {
          // Another car covers the spot they were heading for: wait here.
          ped.parkingRole = 'waiting';
          ped.state = 'waiting';
          ped.parkingTimer = 3.5;
        }
        continue;
      }

      if (ped.isDriver) {
        const crashedVehicle = ped.vehicleId
          ? this.npcVehicles.find((vehicle) => vehicle.id === ped.vehicleId)
          : undefined;

        if (!crashedVehicle?.isCrashed) {
          this.becomeWalker(ped);
        } else if ((crashedVehicle.crashTimer ?? 0) <= 0) {
          // The argument is over: walk back and get in. The car waits for it.
          if (ped.state !== 'entering') ped.boardingTimer = 0;
          ped.state = 'entering';
          ped.speed = DRIVER_SPEED;
          ped.boardingTimer = (ped.boardingTimer || 0) + delta;
          ped.targetX = crashedVehicle.x;
          ped.targetY = crashedVehicle.y;
          // Let in after the timeout as well, or a wreck against a wall would
          // stand there for good.
          if (Math.hypot(ped.targetX - ped.x, ped.targetY - ped.y) <= 18 || ped.boardingTimer > BOARDING_TIMEOUT) {
            boarded.add(ped);
          } else {
            this.walkToward(ped, { x: ped.targetX, y: ped.targetY }, delta, this.obstaclesNear(ped, standing));
          }
        } else {
          // The driver has left the wreck and stays beside it while the
          // complaint bubble is visible. No teleporting back into the car.
          ped.state = 'talking';
          // The spot to argue at is the point of impact, which is usually under
          // the bodywork: stand just outside it instead.
          const obstacles = this.obstaclesNear(ped, standing);
          const spot = standingPointOutside(obstacles, { x: ped.targetX, y: ped.targetY }, ped);
          ped.targetX = spot.x;
          ped.targetY = spot.y;
          ped.speed = Math.hypot(spot.x - ped.x, spot.y - ped.y) > 26 ? DRIVER_SPEED : 0;
          if (ped.speed > 0 && !this.walkToward(ped, spot, delta, obstacles)) ped.speed = 0;
        }
        continue;
      }

      if (ped.state === 'indoors') {
        ped.indoorTimer = Math.max(0, (ped.indoorTimer || 0) - delta);
        if (ped.indoorTimer <= 0) {
          const entrance = ped.buildingId
            ? this.getBuildingEntrance(ped.buildingId, ped.walkRoadType || 'vertical', ped.walkRoadCoord ?? this.gridX[0], ped.walkSide ?? this.sidewalkOffset)
            : null;
          ped.speed = WALK_SPEED;
          if (entrance) {
            ped.state = 'leaving';
            ped.lifeStage = 'toDoor';
            ped.x = entrance.doorX;
            ped.y = entrance.doorY;
            ped.targetX = entrance.sidewalkX;
            ped.targetY = entrance.sidewalkY;
          } else {
            ped.state = 'walking';
            ped.lifeStage = 'sidewalk';
            this.choosePedestrianWaypoint(ped);
          }
        }
        continue;
      }

      if (!ped.walkRoadType) this.bindToSidewalk(ped);

      const distToPlayer = Math.hypot(playerX - ped.x, playerY - ped.y);

      // A horn is an edge-triggered event. While the key is held, the
      // pedestrian follows one stable escape target instead of recalculating
      // a new direction every frame and visibly vibrating in place.
      if ((ped.panicTimer || 0) > 0) {
        const panicTargetX = ped.panicTargetX ?? ped.x;
        const panicTargetY = ped.panicTargetY ?? ped.y;
        const panicDistance = Math.hypot(panicTargetX - ped.x, panicTargetY - ped.y);
        if (panicDistance > 18) {
          ped.state = 'fleeing';
          ped.speed = FLEE_SPEED;
          if (!this.walkToward(ped, { x: panicTargetX, y: panicTargetY }, delta, this.obstaclesNear(ped, standing))) {
            ped.state = 'waiting';
          }
        } else if (ped.dodging) {
          // Out of the car's path: hold still until it has passed.
          ped.state = 'waiting';
        } else {
          ped.panicTimer = 0;
        }
        ped.panicTimer = Math.max(0, (ped.panicTimer || 0) - delta);
        if (ped.panicTimer <= 0) {
          ped.dodging = false;
          ped.state = 'walking';
          ped.speed = WALK_SPEED;
        }
        continue;
      }

      // Reaction to player honk or close presence
      if (distToPlayer < 110 && (hornStarted || Math.random() < 0.0015) && (ped.panicCooldown || 0) <= 0) {
        if (ped.speechTimer <= 0) {
          ped.speechText = dialogPhrases[Math.floor(Math.random() * dialogPhrases.length)];
          ped.speechTimer = 3.2;
        }
        this.triggerPedestrianPanic(ped, playerX, playerY);
        continue;
      }

      // Proactive danger reaction: any vehicle (not only an honking player)
      // closing in fast enough to be a real near-miss. Silent traffic used
      // to be invisible to pedestrians even bearing straight down on them.
      if ((ped.panicCooldown || 0) <= 0) {
        // Walkers are at ground level; a vehicle on a bridge is no danger.
        const groundPlayer = (playerVehicle?.gradeLevel ?? 'ground') === 'ground' ? playerVehicle : null;
        const danger = this.findApproachingDanger(ped, groundPlayer);
        if (danger) {
          if (ped.speechTimer <= 0) {
            ped.speechText = 'Куда прёшь?!';
            ped.speechTimer = 2.2;
          }
          this.triggerPedestrianPanic(ped, danger.x, danger.y, { heading: danger.heading, type: danger.type, timeToClosestApproach: danger.timeToClosestApproach });
          continue;
        }
      }

      if (ped.holdTimer !== undefined) {
        ped.holdTimer -= delta;
        if (ped.holdTimer > 0) {
          ped.state = 'waiting';
          continue;
        }
        ped.holdTimer = undefined;
        ped.state = 'walking';
      }

      const obstacles = this.obstaclesNear(ped, standing);
      if (this.updatePedestrianCrosswalk(ped, delta, obstacles, (playerVehicle?.gradeLevel ?? 'ground') === 'ground' ? playerVehicle : null)) continue;

      // Standard sidewalk pathfinding
      const distToTarget = Math.hypot(ped.targetX - ped.x, ped.targetY - ped.y);
      if (distToTarget < 18) {
        if (ped.lifeStage === 'toSidewalk' && ped.buildingId) {
          const entrance = this.getBuildingEntrance(ped.buildingId, ped.walkRoadType || 'vertical', ped.walkRoadCoord ?? this.gridX[0], ped.walkSide ?? this.sidewalkOffset);
          if (entrance) {
            ped.lifeStage = 'toDoor';
            ped.state = 'entering';
            ped.targetX = entrance.doorX;
            ped.targetY = entrance.doorY;
            continue;
          }
        }
        if (ped.lifeStage === 'toDoor' && ped.state === 'entering') {
          ped.state = 'indoors';
          ped.lifeStage = 'indoors';
          ped.indoorTimer = 7 + (Number(ped.id.replace(/\D/g, '')) % 12);
          ped.speed = 0;
          continue;
        }
        if (ped.lifeStage === 'toDoor' && ped.state === 'leaving') {
          ped.state = 'walking';
          ped.lifeStage = 'sidewalk';
          ped.speed = WALK_SPEED;
          if (!this.assignBuildingTrip(ped)) this.choosePedestrianWaypoint(ped);
          continue;
        }
        // Pick new waypoint along sidewalks
        this.choosePedestrianWaypoint(ped);
      } else {
        const target = { x: ped.targetX, y: ped.targetY };
        let goal = target;
        // Back to the sidewalk first, on foot, unless a car makes that a detour.
        const back = ped.lifeStage !== 'toDoor' ? this.getSidewalkReturn(ped) : null;
        if (back && isPathClear(obstacles, ped, target) && isPathClear(obstacles, ped, back)
          && isPathClear(obstacles, back, target)) goal = back;
        if (!this.walkToward(ped, goal, delta, obstacles)) this.turnBack(ped);
      }
    }

    if (boarded.size > 0) {
      // In place: TrafficAI and the renderer hold this very array.
      let kept = 0;
      for (const ped of this.pedestrians) {
        if (!boarded.has(ped)) this.pedestrians[kept++] = ped;
      }
      this.pedestrians.length = kept;
    }
  }
}
