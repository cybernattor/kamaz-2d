import { Pedestrian, VehicleInstance } from '../types';
import { CityMap, CROSSWALK_DEPTH, WORLD_SIZE } from './cityMap';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import type { NPCAIExtra, TrafficDirection } from './trafficTypes';

/** Gap a dodging pedestrian keeps from a car body, beyond its contact box. */
const PEDESTRIAN_DODGE_GAP = 14;
/** Seconds a dodging pedestrian stays put after the car's closest approach. */
const PEDESTRIAN_DODGE_HOLD = 0.5;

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
    const roadType = ped.walkRoadType || 'vertical';
    const roadCoord = ped.walkRoadCoord ?? this.gridX[0];
    const side = ped.walkSide ?? this.sidewalkOffset;
    const current = roadType === 'vertical' ? ped.y : ped.x;
    const bounds = this.getPedestrianAxisBounds(
      current,
      this.pedestrianCrossings(ped, roadType)
    );
    let direction = ped.walkDirection ?? 1;
    const destination = direction > 0 ? bounds.upper : bounds.lower;

    if (ped.walkRoadType && ped.walkRoadCoord !== undefined && ped.walkSide !== undefined
      && Math.abs(destination - current) < 25 && Math.random() < 0.35
      && this.beginPedestrianCrosswalk(ped, destination, direction)) return;

    // A pedestrian follows one side of a block to its end. The previous
    // random destination could be behind them on every update, producing a
    // conspicuous back-and-forth shuffle on an otherwise empty sidewalk.
    if (Math.abs(destination - current) < 25) {
      direction = direction === 1 ? -1 : 1;
    }
    ped.walkDirection = direction;
    const target = direction > 0 ? bounds.upper : bounds.lower;
    if (roadType === 'vertical') {
      ped.targetX = roadCoord + side;
      ped.targetY = target;
    } else {
      ped.targetX = target;
      ped.targetY = roadCoord + side;
    }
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
  private pedestrianCrossings(ped: Pedestrian, axis: 'vertical' | 'horizontal') {
    const grid = axis === 'vertical' ? this.gridY : this.gridX;
    const line = (ped.walkRoadCoord ?? (axis === 'vertical' ? ped.x : ped.y)) + (ped.walkSide ?? 0);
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

  private getPedestrianAxisBounds(value: number, crossingRoads: number[]) {
    let lower = 100;
    let upper = WORLD_SIZE - 100;
    for (const road of crossingRoads) {
      if (value < road) {
        upper = Math.min(upper, road - this.sidewalkOffset);
        break;
      }
      lower = Math.max(lower, road + this.sidewalkOffset);
    }

    // If a legacy save placed a pedestrian in the 220px crossing buffer,
    // return a safe side of that road instead of allowing a new target to
    // perpetuate the invalid position.
    if (lower > upper) {
      const road = crossingRoads.reduce((nearest, candidate) =>
        Math.abs(candidate - value) < Math.abs(nearest - value) ? candidate : nearest
      );
      return value < road
        ? { lower: Math.max(100, road - this.sidewalkOffset - 60), upper: road - this.sidewalkOffset }
        : { lower: road + this.sidewalkOffset, upper: Math.min(WORLD_SIZE - 100, road + this.sidewalkOffset + 60) };
    }
    return { lower, upper };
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

  private updatePedestrianCrosswalk(ped: Pedestrian, delta: number, playerVehicle?: VehicleInstance | null) {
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

    const dx = waypoint.x - ped.x;
    const dy = waypoint.y - ped.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 8) {
      crossing.waypointIndex += 1;
      return true;
    }
    const step = Math.min(distance, ped.speed * 60 * delta);
    ped.angle = Math.atan2(dy, dx);
    ped.x += (dx / distance) * step;
    ped.y += (dy / distance) * step;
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
      const probe = { walkRoadCoord: roadCoord, walkSide: side, x: 0, y: 0 } as Pedestrian;
      // Non-grid roads cut across sidewalks, so a fixed spread can land on a
      // carriageway or in a pocket too short to walk in. Slide along the
      // sidewalk to the first spot that has both kerb clearance and room.
      let spread = 280 + (i * 240) % spreadRange;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const candidate = 280 + ((i * 240) + attempt * 97) % spreadRange;
        const cx = isVert ? roadCoord + side : candidate;
        const cy = isVert ? candidate : roadCoord + side;
        const room = this.getPedestrianAxisBounds(candidate, this.pedestrianCrossings(probe, axis));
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
      ped.crosswalk = undefined;
      ped.state = 'fleeing';
      ped.angle = Math.atan2(normalY * side, normalX * side);
      return;
    }
    if (ped.walkRoadType === 'vertical') {
      const bounds = this.getPedestrianAxisBounds(ped.y, this.pedestrianCrossings(ped, 'vertical'));
      ped.panicTargetX = (ped.walkRoadCoord ?? ped.x) + (ped.walkSide ?? 108);
      ped.panicTargetY = ped.y >= fromY ? bounds.upper : bounds.lower;
    } else {
      const bounds = this.getPedestrianAxisBounds(ped.x, this.pedestrianCrossings(ped, 'horizontal'));
      ped.panicTargetX = ped.x >= fromX ? bounds.upper : bounds.lower;
      ped.panicTargetY = (ped.walkRoadCoord ?? ped.y) + (ped.walkSide ?? 108);
    }
    ped.panicTimer = 0.9;
    ped.panicCooldown = 1.5;
    ped.dodging = false;
    ped.crosswalk = undefined;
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

  public updatePedestrians(delta: number, playerX: number, playerY: number, playerHonking: boolean, playerVehicle?: VehicleInstance | null) {
    const dialogPhrases = [
      'Привет, КАМАЗист!',
      'Хороший денёк!',
      'Вот это мощный тягач!',
      'Эй, осторожнее на поворотах!',
      'Смотри на светофор!',
      'Уступаю дорогу!',
      'Красивый КАМАЗ!',
      'Удачи на маршруте!',
      'Привет!',
    ];

    const hornStarted = playerHonking && !this.wasPlayerHonking;
    this.wasPlayerHonking = playerHonking;

    for (const ped of this.pedestrians) {
      ped.panicCooldown = Math.max(0, (ped.panicCooldown || 0) - delta);
      // Speech timer
      if (ped.speechTimer > 0) {
        ped.speechTimer -= delta;
        if (ped.speechTimer <= 0) {
          ped.speechText = undefined;
        }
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
          ped.parkingRole = undefined;
          ped.vehicleId = undefined;
          ped.state = 'walking';
          ped.speed = 1.1;
          this.choosePedestrianWaypoint(ped);
          continue;
        }

        if (ped.parkingRole === 'waiting') {
          ped.parkingTimer = Math.max(0, (ped.parkingTimer || 0) - delta);
          ped.state = 'waiting';
          if (ped.parkingTimer <= 0) {
            if (parkedAi.abandonAfterParking) {
              // A minority of trips end here: the driver leaves the car at a
              // destination parking lot and continues on foot.
              ped.parkingRole = undefined;
              ped.vehicleId = undefined;
              ped.state = 'walking';
              ped.speed = 1.1;
              ped.lifeStage = 'sidewalk';
              this.choosePedestrianWaypoint(ped);
              continue;
            }
            ped.parkingRole = 'entering';
            ped.state = 'entering';
            ped.targetX = parkedVehicle.x;
            ped.targetY = parkedVehicle.y;
          }
          continue;
        }

        const distanceToParkingTarget = Math.hypot(ped.targetX - ped.x, ped.targetY - ped.y);
        if (distanceToParkingTarget <= 18) {
          if (ped.parkingRole === 'exiting') {
            ped.parkingRole = 'waiting';
            ped.state = 'waiting';
            ped.parkingTimer = 3.5;
          } else if (ped.id.startsWith('parking_driver_')) {
            ped.state = 'indoors';
            ped.parkingRole = undefined;
            ped.vehicleId = undefined;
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
          } else {
            // Passengers disappear into the vehicle; only the driver controls
            // when the parked NPC is allowed to resume driving.
            ped.state = 'indoors';
            ped.parkingRole = undefined;
            ped.vehicleId = undefined;
          }
          continue;
        }

        const parkingAngle = Math.atan2(ped.targetY - ped.y, ped.targetX - ped.x);
        ped.angle = parkingAngle;
        ped.state = ped.parkingRole === 'exiting' ? 'leaving' : 'entering';
        ped.x += Math.cos(parkingAngle) * ped.speed * 60 * delta;
        ped.y += Math.sin(parkingAngle) * ped.speed * 60 * delta;
        continue;
      }

      if (ped.isDriver) {
        const crashedVehicle = ped.vehicleId
          ? this.npcVehicles.find((vehicle) => vehicle.id === ped.vehicleId)
          : undefined;

        if (!crashedVehicle?.isCrashed) {
          ped.isDriver = false;
          ped.vehicleId = undefined;
          ped.state = 'walking';
          ped.speed = 1.1;
          this.choosePedestrianWaypoint(ped);
        } else {
          // The driver has left the wreck and stays beside it while the
          // complaint bubble is visible. No teleporting back into the car.
          ped.state = 'talking';
          ped.speed = 0;
          const distanceToArgument = Math.hypot(ped.targetX - ped.x, ped.targetY - ped.y);
          if (distanceToArgument > 26) {
            const argumentAngle = Math.atan2(ped.targetY - ped.y, ped.targetX - ped.x);
            ped.angle = argumentAngle;
            ped.x += Math.cos(argumentAngle) * 2.2 * 60 * delta;
            ped.y += Math.sin(argumentAngle) * 2.2 * 60 * delta;
          }
          continue;
        }
      }

      if (ped.state === 'indoors') {
        ped.indoorTimer = Math.max(0, (ped.indoorTimer || 0) - delta);
        if (ped.indoorTimer <= 0) {
          const entrance = ped.buildingId
            ? this.getBuildingEntrance(ped.buildingId, ped.walkRoadType || 'vertical', ped.walkRoadCoord ?? this.gridX[0], ped.walkSide ?? this.sidewalkOffset)
            : null;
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

      // Ragdoll Physics Recovery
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
        }
        continue;
      }

      const distToPlayer = Math.hypot(playerX - ped.x, playerY - ped.y);

      // A horn is an edge-triggered event. While the key is held, the
      // pedestrian follows one stable escape target instead of recalculating
      // a new direction every frame and visibly vibrating in place.
      if ((ped.panicTimer || 0) > 0) {
        const panicTargetX = ped.panicTargetX ?? ped.x;
        const panicTargetY = ped.panicTargetY ?? ped.y;
        const panicDistance = Math.hypot(panicTargetX - ped.x, panicTargetY - ped.y);
        if (panicDistance > 18) {
          const panicAngle = Math.atan2(panicTargetY - ped.y, panicTargetX - ped.x);
          ped.state = 'fleeing';
          ped.angle = panicAngle;
          ped.speed = 2.0;
          ped.x += Math.cos(panicAngle) * ped.speed * 60 * delta;
          ped.y += Math.sin(panicAngle) * ped.speed * 60 * delta;
        } else if (ped.dodging) {
          // Out of the car's path: hold still until it has passed.
          ped.state = 'waiting';
        } else {
          ped.panicTimer = 0;
          ped.state = 'walking';
          ped.speed = 1.1;
        }
        ped.panicTimer = Math.max(0, (ped.panicTimer || 0) - delta);
        if (ped.panicTimer <= 0 && ped.dodging) {
          ped.dodging = false;
          ped.state = 'walking';
          ped.speed = 1.1;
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

      if (this.updatePedestrianCrosswalk(ped, delta, (playerVehicle?.gradeLevel ?? 'ground') === 'ground' ? playerVehicle : null)) continue;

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
          ped.speed = 1.1;
          if (!this.assignBuildingTrip(ped)) this.choosePedestrianWaypoint(ped);
          continue;
        }
        // Pick new waypoint along sidewalks
        this.choosePedestrianWaypoint(ped);
      } else {
        const moveAngle = Math.atan2(ped.targetY - ped.y, ped.targetX - ped.x);
        ped.angle = moveAngle;
        ped.x += Math.cos(moveAngle) * ped.speed * 60 * delta;
        ped.y += Math.sin(moveAngle) * ped.speed * 60 * delta;
        if (ped.lifeStage !== 'toDoor' && ped.walkRoadType === 'vertical') {
          const bounds = this.getPedestrianAxisBounds(ped.y, this.pedestrianCrossings(ped, 'vertical'));
          ped.x = (ped.walkRoadCoord ?? ped.x) + (ped.walkSide ?? 108);
          ped.y = Math.max(bounds.lower, Math.min(bounds.upper, ped.y));
        } else if (ped.lifeStage !== 'toDoor') {
          const bounds = this.getPedestrianAxisBounds(ped.x, this.pedestrianCrossings(ped, 'horizontal'));
          ped.y = (ped.walkRoadCoord ?? ped.y) + (ped.walkSide ?? 108);
          ped.x = Math.max(bounds.lower, Math.min(bounds.upper, ped.x));
        }
      }
    }
  }
}
