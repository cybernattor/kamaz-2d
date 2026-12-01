import { Pedestrian, VehicleConfig, VehicleInstance } from '../types';
import { CityMap, CROSSWALK_DEPTH, Intersection, RoadSegment, WORLD_SIZE } from './cityMap';
import { KMH_TO_WORLD_SPEED, VEHICLE_CONFIGS } from './vehicleConfigs';
import { integrateVehicleSpeed } from './vehicleDynamics';
import { SpatialHash } from './spatialHash';
import { PedestrianAI } from './pedestrianAI';
import { BodyPose, getBodyClearance, getPlanningBraking, getStoppingCurveSpeed } from './npcGeometry';
import type { NPCAIExtra, TrafficDirection } from './trafficTypes';

export type { NPCAIExtra, TrafficDirection } from './trafficTypes';

/** Distance before a capped arterial end at which an NPC turns around. */
const ROAD_END_TURN_DISTANCE = 90;
/** Speed an NPC turns around at the end of an arterial. */
const ROAD_END_CRAWL_SPEED = 1.5;
/** How far past its start point a road-end U-turn reaches. */
const ROAD_END_UTURN_REACH = 40;
/**
 * Steepest heading, relative to the lane, a car takes while shifting
 * sideways (tan of ~24 degrees). Lateral movement comes only from forward
 * motion along that heading, so a car never slides sideways on the spot.
 */
const MAX_LANE_SHIFT_SLOPE = 0.45;
/** Speed an NPC backs up at to get room to pull out around a stopped vehicle. */
const BYPASS_REVERSE_SPEED = 1.2;
/** Parking bays stay this far from a capped arterial end. */
const ROAD_END_PARKING_MARGIN = 260;
/** Parking bays stay this far from the centre of a crossing road. */
const PARKING_JUNCTION_MARGIN = 220;
/** Bumper gap left behind a parked car, enough to steer out around it. */
const PARKED_PASS_ROOM = 90;
/** Longest a car waits on a blocked junction detour before dropping it. */
const GROUND_BYPASS_PATIENCE = 4;
/** A car this close to a junction centre, with nothing to stop it, takes the right of way. */
const JUNCTION_CLAIM_DISTANCE = 190;
/** Distance along the lane to a junction centre at which a driver picks a way. */
const TURN_DECISION_DISTANCE = 120;
/** Speed through a junction turn, and swinging round at a road end. */
const JUNCTION_TURN_SPEED = 6.5;
const U_TURN_SPEED = 2.5;
/** Distance to a road end within which cars sort out who turns round first. */
const ROAD_END_QUEUE_RANGE = 340;
/** Where the others wait, clear of the leader's arc. */
const ROAD_END_HOLD_DISTANCE = ROAD_END_TURN_DISTANCE + 120;
/** Longest a car waits for its arc to clear before going regardless (anti-jam). */
const U_TURN_PATIENCE = 20;
/** Integration steps per tick along a turning arc. */
const TURN_SLICES = 8;
/** Free room required around a car at spawn. */
const SPAWN_GAP = 20;
/** Bodies closer than this may not be driven any closer to each other. */
const NPC_HOLD_GAP = 2;
/** A car held this long by crossing traffic is let through, so a junction cannot lock up. */
const HELD_ESCAPE_SECONDS = 6;
/** Longest a released car may ignore crossing bodies while getting out of the way. */
const ESCAPE_SECONDS = 4;
/** Sideways correction a car can always make per second, even when barely rolling. */
const MIN_LANE_RETURN_SPEED = 20;
/** Margin added to the bodies' widths when judging whether the player is in the way. */
const PLAYER_LANE_MARGIN = 4;
/** Shortest range at which a red or yellow light is noticed. */
const MIN_LIGHT_LOOKAHEAD = 230;
/** A car this far past its stop line is in the junction and carries on. */
const STOP_LINE_TOLERANCE = 6;
/** Speed a car keeps while closing the last units to its stop line. */
const STOP_LINE_CREEP_SPEED = 0.4;
/** Speed a turning car never drops below unless something told it to stop. */
const MIN_TURN_SPEED = 1.5;

type Point2 = { x: number; y: number };

/** A point on a turning path and the direction of travel there, per unit of progress. */
type TurnPath = (t: number) => { x: number; y: number; dx: number; dy: number };

/** A junction turn: a quadratic arc whose control point is the corner. */
function cornerPath(start: Point2, control: Point2, end: Point2): TurnPath {
  return (t) => {
    const u = 1 - t;
    return {
      x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
      y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
      dx: 2 * (u * (control.x - start.x) + t * (end.x - control.x)),
      dy: 2 * (u * (control.y - start.y) + t * (end.y - control.y)),
    };
  };
}

/**
 * A U-turn: half an ellipse that leaves along the old heading and arrives along
 * the opposite one. A quadratic arc set off diagonally, so the car crossed the
 * whole road sideways.
 */
function uTurnPath(start: Point2, end: Point2, heading: number): TurnPath {
  const halfX = (end.x - start.x) / 2;
  const halfY = (end.y - start.y) / 2;
  const reachX = Math.cos(heading) * ROAD_END_UTURN_REACH;
  const reachY = Math.sin(heading) * ROAD_END_UTURN_REACH;
  return (t) => {
    const along = Math.sin(Math.PI * t);
    const across = Math.cos(Math.PI * t);
    return {
      x: start.x + halfX * (1 - across) + reachX * along,
      y: start.y + halfY * (1 - across) + reachY * along,
      dx: Math.PI * (halfX * along + reachX * across),
      dy: Math.PI * (halfY * along + reachY * across),
    };
  };
}

/** Where a car stood when the tick began, for the overlap pass. */
interface CarPose extends BodyPose {
  turn: Pick<NPCAIExtra, 'isTurning' | 'isUTurn' | 'turnProgress' | 'roadType' | 'roadCoord' | 'direction' | 'routeIndex'> | undefined;
}



/** Per-car scratch state shared by the stages of TrafficAI.updateTraffic. */
interface TrafficStepState {
  car: VehicleInstance;
  ai: NPCAIExtra;
  config: VehicleConfig;
  delta: number;
  playerVehicle: VehicleInstance | null | undefined;
  sirenActive: boolean;
  cruiseSpeed: number;
  targetSpeed: number;
  shouldStop: boolean;
  emergencyBrake: boolean;
  waitingForTrafficLight: boolean;
  /** Distance left to a stop line the car must not cross this tick. */
  lineStopDistance: number | undefined;
  /** A turn ended this tick and already placed the car. */
  turnCompleted?: boolean;
  parkingDistance: number | undefined;
  blockedByTraffic: boolean;
  blockedByPlayer: boolean;
  blockedObstacle: VehicleInstance | null;
  activeIntersection: { inter: Intersection; approachDistance: number } | null;
}


export class TrafficAI {
  public npcVehicles: VehicleInstance[] = [];
  /** Same array the pedestrian system owns; callers and physics read it here. */
  public pedestrians: Pedestrian[];
  private readonly pedestrianAI: PedestrianAI;
  private aiData: Map<string, NPCAIExtra> = new Map();
  private intersectionReservations: Map<string, string> = new Map();
  private intersectionReservationAge: Map<string, number> = new Map();
  // Rebuilt once per simulation tick and shared by spacing, braking and
  // pedestrian safety checks. The old implementation rebuilt it 16 times.
  private readonly vehicleIndex = new SpatialHash<VehicleInstance>(256);
  private readonly pedestrianIndex = new SpatialHash<Pedestrian>(128);

  private cityMap: CityMap;
  private maxCars = 40;
  private maxPedestrians = 35;

  private gridX: number[];
  private gridY: number[];
  /** Along-axis extent of each grid arterial, keyed by `${roadType}:${roadCoord}`. */
  private arterialExtents = new Map<string, { min: number; max: number; halfWidth: number; lanesPerDirection: number }>();
  private laneOffset = 34;
  private laneSpacing = 54;
  // Arterials are 220px wide. Keeping people another 32px beyond the curb
  // makes their corridor unambiguously a sidewalk, not the outer traffic lane.
  private readonly sidewalkOffset = 142;

  constructor(cityMap: CityMap) {
    this.cityMap = cityMap;
    this.gridX = cityMap.roads.filter((road) => road.isVertical && road.roadClass === 'arterial').map((road) => road.x1);
    this.gridY = cityMap.roads.filter((road) => !road.isVertical && road.roadClass === 'arterial').map((road) => road.y1);
    if (this.gridX.length < 2) this.gridX = [520, 1320, 2200, 3040];
    if (this.gridY.length < 2) this.gridY = [620, 1450, 2320, 3100];
    this.spawnInitialTraffic();
    this.pedestrianAI = new PedestrianAI({
      cityMap,
      gridX: this.gridX,
      gridY: this.gridY,
      sidewalkOffset: this.sidewalkOffset,
      maxPedestrians: this.maxPedestrians,
      getVehicles: () => this.npcVehicles,
      getParkingAi: (vehicleId) => this.aiData.get(vehicleId),
      getTargetLane: (roadType, roadCoord, direction, laneIndex) => this.getTargetLane(roadType, roadCoord, direction, laneIndex),
    });
    this.pedestrians = this.pedestrianAI.pedestrians;
  }

  private getTargetLane(roadType: 'vertical' | 'horizontal', roadCoord: number, direction: TrafficDirection, laneIndex: 0 | 1 = 0) {
    const laneOffset = this.laneOffset + laneIndex * this.laneSpacing;
    if (roadType === 'vertical') {
      return {
        x: direction === 'south' ? roadCoord + laneOffset : roadCoord - laneOffset,
        angle: direction === 'south' ? Math.PI / 2 : -Math.PI / 2,
      };
    } else {
      return {
        y: direction === 'east' ? roadCoord + laneOffset : roadCoord - laneOffset,
        angle: direction === 'east' ? 0 : Math.PI,
      };
    }
  }

  private getNpcCruiseSpeed(car: VehicleInstance, ai: NPCAIExtra) {
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const road = this.cityMap.roads.find((candidate) =>
      candidate.roadClass === 'arterial' &&
      Boolean(candidate.isVertical) === (ai.roadType === 'vertical') &&
      Math.abs((ai.roadType === 'vertical' ? candidate.x1 : candidate.y1) - ai.roadCoord) < 2
    );
    // Retain the stable city-flow baseline, while respecting a lower posted
    // limit whenever a mapped arterial supplies one. Tight turns are capped
    // independently below, rather than slowing every straight-road queue.
    const baseline = Math.min(15, Math.max(8, config.maxSpeed * KMH_TO_WORLD_SPEED * 0.58));
    const postedLimit = road?.speedLimit;
    return postedLimit === undefined ? baseline : Math.min(baseline, postedLimit * KMH_TO_WORLD_SPEED * 0.9);
  }

  private getCurrentRoadId(ai: NPCAIExtra) {
    const road = this.cityMap.roads.find((candidate) =>
      candidate.roadClass === 'arterial' &&
      Boolean(candidate.isVertical) === (ai.roadType === 'vertical') &&
      Math.abs((ai.roadType === 'vertical' ? candidate.x1 : candidate.y1) - ai.roadCoord) < 2
    );
    return road?.id;
  }

  private getRouteTurn(ai: NPCAIExtra, inter: Intersection): boolean | null {
    if (!ai.routeRoadIds.length || !ai.routeTargetPoiId) return null;
    const currentRoadId = this.getCurrentRoadId(ai);
    if (currentRoadId) {
      const currentIndex = ai.routeRoadIds.indexOf(currentRoadId, Math.max(0, ai.routeIndex));
      if (currentIndex >= 0) ai.routeIndex = currentIndex;
    }
    let nextRoadId = ai.routeRoadIds[ai.routeIndex + 1];
    while (nextRoadId === currentRoadId) {
      ai.routeIndex += 1;
      nextRoadId = ai.routeRoadIds[ai.routeIndex + 1];
    }
    if (!nextRoadId) return null;
    const nextRoad = this.cityMap.roads.find((road) => road.id === nextRoadId);
    if (!nextRoad) return null;
    if (Boolean(nextRoad.isVertical) === (ai.roadType === 'vertical')) return false;

    const target = this.cityMap.pois.find((poi) => poi.id === ai.routeTargetPoiId);
    if (!target) return null;
    if (ai.roadType === 'vertical') {
      // calculateIntersectionTurn maps south->west and north->east to a right turn.
      return ai.direction === 'south' ? target.x < inter.x : target.x > inter.x;
    }
    // calculateIntersectionTurn maps east->south and west->north to a right turn.
    return ai.direction === 'east' ? target.y > inter.y : target.y < inter.y;
  }

  private planParkingStop(car: VehicleInstance, ai: NPCAIExtra) {
    if (ai.parkingCoordinate !== undefined) return;
    // Pull over only from the kerb lane: from an inner lane the move cuts
    // across traffic in the outer one.
    const extentForLanes = this.getArterialExtent(ai);
    if (extentForLanes && ai.laneIndex !== extentForLanes.lanesPerDirection - 1) return;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const candidates = this.cityMap.pois
      .map((poi) => ({
        poi,
        lateral: ai.roadType === 'vertical' ? Math.abs(poi.x - lane.x!) : Math.abs(poi.y - lane.y!),
        along: ai.roadType === 'vertical' ? poi.y : poi.x,
      }))
      .sort((a, b) => a.lateral - b.lateral);
    const forward = (value: number) => ai.direction === 'south' || ai.direction === 'east'
      ? value - (ai.roadType === 'vertical' ? car.y : car.x)
      : (ai.roadType === 'vertical' ? car.y : car.x) - value;
    // A bay already taken - parked in or claimed by another car on this
    // road - is not free: two cars pulling into the same spot collided.
    const bayTaken = (along: number) => this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherAi = this.aiData.get(other.id);
      if (!otherAi || otherAi.roadType !== ai.roadType || otherAi.roadCoord !== ai.roadCoord) return false;
      const otherAlong = otherAi.parkingCoordinate
        ?? (otherAi.activity === 'parked' ? (ai.roadType === 'vertical' ? other.y : other.x) : undefined);
      return otherAlong !== undefined && Math.abs(otherAlong - along) < 140;
    });
    // Keep the bay clear of the capped road ends, where cars slow down and
    // turn around; a bay past the end parks the car off the asphalt.
    const extent = this.getArterialExtent(ai);
    const parkingMin = extent ? extent.min + ROAD_END_PARKING_MARGIN : 180;
    const parkingMax = extent ? extent.max - ROAD_END_PARKING_MARGIN : WORLD_SIZE - 180;
    const bayFor = (along: number) => Math.max(parkingMin, Math.min(parkingMax, along));
    // Nor may it sit in or beside a junction: a car parked there blocks every
    // turn into that lane.
    const crossRoads = ai.roadType === 'vertical' ? this.gridY : this.gridX;
    const nearJunction = (along: number) => crossRoads.some((coordinate) => Math.abs(along - coordinate) < PARKING_JUNCTION_MARGIN);
    const selected = candidates.find((candidate) => forward(bayFor(candidate.along)) > 180
      && !nearJunction(bayFor(candidate.along)) && !bayTaken(bayFor(candidate.along)));
    if (!selected) return;
    ai.parkingPoiId = selected.poi.id;
    // Always the kerb on this car's own side: parking toward a building
    // across the road put the car in the oncoming lane, where it blocked
    // traffic until it left.
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    ai.parkingSide = Math.sign(laneCoord - ai.roadCoord) >= 0 ? 1 : -1;
    ai.parkingCoordinate = bayFor(selected.along);
  }

  /** Along-axis extent of the grid arterial the car is driving on, if any. */
  private getArterialExtent(ai: NPCAIExtra) {
    const key = `${ai.roadType}:${ai.roadCoord}`;
    let extent = this.arterialExtents.get(key);
    if (!extent) {
      const road = this.cityMap.roads.find((candidate) =>
        candidate.roadClass === 'arterial' &&
        candidate.isVertical === (ai.roadType === 'vertical') &&
        Math.abs((ai.roadType === 'vertical' ? candidate.x1 : candidate.y1) - ai.roadCoord) < 1
      );
      if (!road) return undefined;
      const along = road.points.map((point) => (ai.roadType === 'vertical' ? point.y : point.x));
      extent = { min: Math.min(...along), max: Math.max(...along), halfWidth: road.width / 2, lanesPerDirection: road.lanesPerDirection };
      this.arterialExtents.set(key, extent);
    }
    return extent;
  }

  /** Distance left to the capped end of the arterial in the car's direction of travel. */
  private getRoadEndDistance(car: VehicleInstance, ai: NPCAIExtra) {
    const extent = this.getArterialExtent(ai);
    if (!extent) return undefined;
    const position = ai.roadType === 'vertical' ? car.y : car.x;
    return ai.direction === 'south' || ai.direction === 'east'
      ? extent.max - position
      : position - extent.min;
  }

  /**
   * Turn around at a capped arterial end on a U-shaped Bezier into the
   * opposite lane. Flipping `direction` alone left the lane-keeping
   * controller to improvise the arc: it swung wide off the asphalt, and
   * while the car still faced its old heading the spacing pass misread
   * which car was in front and shoved queued cars past the road end.
   * Running it as a turn keeps the arc on the road and makes the spacing
   * pass treat the car as manoeuvring.
   */
  /** Geometry of a road-end U-turn into the opposite lane from the car's current spot. */
  private planRoadEndUTurn(car: VehicleInstance, ai: NPCAIExtra) {
    const targetDirection: TrafficDirection = ai.direction === 'north' ? 'south'
      : ai.direction === 'south' ? 'north'
      : ai.direction === 'west' ? 'east'
      : 'west';
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, targetDirection, ai.laneIndex);
    const endPos = ai.roadType === 'vertical' ? { x: lane.x!, y: car.y } : { x: car.x, y: lane.y! };
    const forwardX = Math.cos(car.angle);
    const forwardY = Math.sin(car.angle);
    const toEndX = endPos.x - car.x;
    const toEndY = endPos.y - car.y;
    // Rotate toward the side the opposite lane is on (+angle turns right
    // in screen space, where y points down).
    const turnSign = toEndX * -forwardY + toEndY * forwardX >= 0 ? 1 : -1;
    // The arc's furthest point is half the control point's reach.
    const controlPos = {
      x: (car.x + endPos.x) / 2 + forwardX * ROAD_END_UTURN_REACH * 2,
      y: (car.y + endPos.y) / 2 + forwardY * ROAD_END_UTURN_REACH * 2,
    };
    return { targetDirection, startPos: { x: car.x, y: car.y }, endPos, controlPos, turnSign };
  }

  /**
   * A U-turn crosses the opposite lane, so - like a real driver - only start
   * it when nothing is on or near the arc. Swinging into an occupied lane
   * shoved the car waiting there off the asphalt.
   */
  private isRoadEndUTurnClear(car: VehicleInstance, plan: ReturnType<TrafficAI['planRoadEndUTurn']>) {
    // A car rolling up in the neighbouring lane would meet the arc. A standing
    // one is judged by where it stands, so two waiting cars cannot lock.
    const rolling = this.npcVehicles.some((other) => other.id !== car.id && other.health > 0 && other.speed > 0.5
      && Math.cos(other.angle - car.angle) > 0.7 && this.isInNeighbouringLaneNearby(car, other));
    return !rolling && this.isArcClear(car, uTurnPath(plan.startPos, plan.endPos, car.angle));
  }

  /**
   * The arc is clear, or the car has waited so long that it goes anyway: two
   * cars side by side at the end of a road can each stand on the other's arc.
   */
  private mayStartUTurn(car: VehicleInstance, ai: NPCAIExtra, plan: ReturnType<TrafficAI['planRoadEndUTurn']>) {
    return (ai.uTurnWait ?? 0) > U_TURN_PATIENCE || this.isRoadEndUTurnClear(car, plan);
  }

  /** Another car heading for the same road end is nearer to it (the inner lane wins a tie). */
  private isBehindAtRoadEnd(car: VehicleInstance, ai: NPCAIExtra, distance: number) {
    return this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0 || other.isCrashed || other.npcParked) return false;
      const otherAi = this.aiData.get(other.id);
      if (!otherAi || otherAi.isTurning || otherAi.roadType !== ai.roadType || otherAi.roadCoord !== ai.roadCoord
        || otherAi.direction !== ai.direction) return false;
      const otherDistance = this.getRoadEndDistance(other, otherAi);
      if (otherDistance === undefined || otherDistance >= ROAD_END_QUEUE_RANGE) return false;
      return otherDistance < distance - 1
        || (Math.abs(otherDistance - distance) <= 1 && otherAi.laneIndex < ai.laneIndex);
    });
  }

  /** Somebody on this road is swinging round at the end this car is heading for. */
  private isUTurnInProgressAhead(car: VehicleInstance, ai: NPCAIExtra) {
    return this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherAi = this.aiData.get(other.id);
      return Boolean(
        otherAi?.isTurning && otherAi.isUTurn && otherAi.roadType === ai.roadType && otherAi.roadCoord === ai.roadCoord
          && otherAi.direction === ai.direction && Math.hypot(other.x - car.x, other.y - car.y) < 220
      );
    });
  }

  /**
   * Turn around at a capped arterial end on a U-shaped Bezier into the
   * opposite lane. Flipping `direction` alone left the lane-keeping
   * controller to improvise the arc: it swung wide off the asphalt, and
   * while the car still faced its old heading the spacing pass misread
   * which car was in front and shoved queued cars past the road end.
   * Running it as a turn keeps the arc on the road and makes the spacing
   * pass treat the car as manoeuvring.
   */
  private beginRoadEndUTurn(car: VehicleInstance, ai: NPCAIExtra, plan: ReturnType<TrafficAI['planRoadEndUTurn']>) {
    ai.isTurning = true;
    ai.isUTurn = true;
    ai.uTurnWait = 0;
    ai.turnProgress = 0;
    ai.turnStartPos = plan.startPos;
    ai.turnEndPos = plan.endPos;
    ai.turnControlPos = plan.controlPos;
    ai.turnStartAngle = car.angle;
    // Just short of pi so the interpolation keeps the chosen turn side.
    ai.turnTargetAngle = car.angle + plan.turnSign * (Math.PI - 1e-3);
    ai.targetRoadCoord = ai.roadCoord;
    ai.targetDirection = plan.targetDirection;
    car.turnSignal = plan.turnSign > 0 ? 'right' : 'left';
    // A car that arrived faster than it can swing round slows right here.
    car.speed = Math.min(car.speed, U_TURN_SPEED);
  }

  /**
   * Commit to one swerve toward the kerb for a vehicle coming head-on in
   * this car's lane. Real drivers brake hard and steer for the shoulder,
   * never into oncoming traffic, and do not change their minds mid-swerve;
   * re-choosing a side every frame is what made the old bypass orbit the
   * player. Returns false when there is no room, leaving braking alone.
   */
  private beginEvasion(car: VehicleInstance, ai: NPCAIExtra, threat: VehicleInstance) {
    const extent = this.getArterialExtent(ai);
    if (!extent) return false;
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    const kerbSide = Math.sign(laneCoord - ai.roadCoord) || 1;
    // Room between the lane centre and the kerb, keeping the whole body on
    // the asphalt.
    const room = extent.halfWidth - Math.abs(laneCoord - ai.roadCoord) - config.width / 2 - 6;
    const shift = Math.min(room, config.width * 1.6);
    if (shift < config.width * 0.5) return false;
    const offset = kerbSide * shift;

    // The kerb-side path must be free of other traffic (parked cars, a
    // neighbouring lane) along the stretch the swerve covers.
    const forwardX = Math.cos(lane.angle);
    const forwardY = Math.sin(lane.angle);
    const along = ai.roadType === 'vertical' ? car.y : car.x;
    for (const ahead of [0, 40, 80, 120]) {
      const point = ai.roadType === 'vertical'
        ? { x: laneCoord + offset, y: along + forwardY * ahead }
        : { x: along + forwardX * ahead, y: laneCoord + offset };
      const blocked = this.npcVehicles.some((other) => {
        if (other.id === car.id || other.id === threat.id || other.health <= 0) return false;
        const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
        return Math.hypot(other.x - point.x, other.y - point.y) < (config.length + otherConfig.length) * 0.5 + 8;
      });
      if (blocked) return false;
    }

    ai.laneShift = { kind: 'evade', targetId: threat.id, offset, released: false };
    TrafficAI.honk(car, 600);
    return true;
  }

  /**
   * Drive along the lane while shifting sideways toward the lane-shift offset
   * (or back to the lane centre once released). The sideways step is bounded
   * by forward travel times MAX_LANE_SHIFT_SLOPE and the heading follows the
   * actual path, so the car steers like a car: no sliding when stopped and
   * no spinning on the spot.
   */
  private driveLaneShift(car: VehicleInstance, ai: NPCAIExtra, delta: number) {
    const shift = ai.laneShift!;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    const current = ai.roadType === 'vertical' ? car.x : car.y;
    let target = laneCoord + (shift.released ? 0 : shift.offset);
    if (shift.released && this.isLaneOccupiedAlongside(car, ai)) {
      // Someone is beside us in the lane we are returning to: hold the
      // offset until they have gone by instead of merging into them.
      target = current;
    }
    const forwardStep = Math.max(0, car.speed) * 60 * delta;
    const maxLateral = forwardStep * MAX_LANE_SHIFT_SLOPE;
    const lateralStep = Math.max(-maxLateral, Math.min(maxLateral, target - current));
    const forwardX = Math.cos(lane.angle);
    const forwardY = Math.sin(lane.angle);
    const moveX = forwardX * forwardStep + (ai.roadType === 'vertical' ? lateralStep : 0);
    const moveY = forwardY * forwardStep + (ai.roadType === 'vertical' ? 0 : lateralStep);
    car.x += moveX;
    car.y += moveY;
    if (Math.hypot(moveX, moveY) > 0.05) car.angle = Math.atan2(moveY, moveX);
    // Reversing: straight back along the current heading.
    if (car.speed < 0) {
      car.x += Math.cos(car.angle) * car.speed * 60 * delta;
      car.y += Math.sin(car.angle) * car.speed * 60 * delta;
    }
    if (shift.released && Math.abs(target - (ai.roadType === 'vertical' ? car.x : car.y)) < 0.5) {
      ai.laneShift = undefined;
      car.angle = lane.angle;
      car.turnSignal = 'none';
    }
  }

  /** Indicator for a sideways shift: the driver's right is (-sin, cos) of the heading in screen space. */
  private getShiftSignal(ai: NPCAIExtra, offset: number): 'left' | 'right' {
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const rightAxis = ai.roadType === 'vertical' ? -Math.sin(lane.angle) : Math.cos(lane.angle);
    return offset * rightAxis > 0 ? 'right' : 'left';
  }

  /**
   * The lane centre is taken within a body length ahead or behind, or a car
   * coming up from behind would reach us before we finish merging.
   */
  private isLaneOccupiedAlongside(car: VehicleInstance, ai: NPCAIExtra) {
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    return this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
      const { along } = this.getLaneRelation(car, ai, other);
      const otherAcross = ai.roadType === 'vertical' ? other.x : other.y;
      const closingFromBehind = along < 0 ? Math.max(0, other.speed - car.speed) * 60 * 1.5 : 0;
      return along > -((carConfig.length + otherConfig.length) / 2 + 10 + closingFromBehind) &&
        along < (carConfig.length + otherConfig.length) / 2 + 10 &&
        Math.abs(otherAcross - laneCoord) < (carConfig.width + otherConfig.width) / 2 + 2;
    });
  }

  /**
   * Mirror check: a vehicle behind in the corridor at `targetAcross` that
   * would reach us within a couple of seconds at its closing speed.
   */
  private isCorridorThreatFromBehind(car: VehicleInstance, ai: NPCAIExtra, targetAcross: number, playerVehicle?: VehicleInstance | null) {
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const vehicles = playerVehicle ? [...this.npcVehicles, playerVehicle] : this.npcVehicles;
    return vehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
      const { along } = this.getLaneRelation(car, ai, other);
      if (along >= (carConfig.length + otherConfig.length) / 2) return false;
      const otherAcross = ai.roadType === 'vertical' ? other.x : other.y;
      if (Math.abs(otherAcross - targetAcross) >= (carConfig.width + otherConfig.width) / 2 + 4) return false;
      const closing = Math.max(0, Math.abs(other.speed) - Math.max(0, car.speed));
      return along > -((carConfig.length + otherConfig.length) / 2 + 20 + closing * 60 * 2);
    });
  }

  /** Position of `other` in this car's lane frame: along the lane and across it. */
  private getLaneRelation(car: VehicleInstance, ai: NPCAIExtra, other: VehicleInstance) {
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const forwardX = Math.cos(lane.angle);
    const forwardY = Math.sin(lane.angle);
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    return {
      along: dx * forwardX + dy * forwardY,
      across: ai.roadType === 'vertical' ? other.x - car.x : other.y - car.y,
    };
  }

  /**
   * Whether the player's body reaches into the strip this car drives along:
   * its lane, or where it is right now. Judged by body widths - a fixed
   * distance wider than the lane spacing took a player in the next lane for
   * one in this lane.
   */
  private isPlayerInPath(car: VehicleInstance, ai: NPCAIExtra, player: VehicleInstance) {
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const playerConfig = VEHICLE_CONFIGS[player.type] || VEHICLE_CONFIGS.sedan;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const relative = player.angle - lane.angle;
    const playerHalf = (Math.abs(Math.sin(relative)) * playerConfig.length + Math.abs(Math.cos(relative)) * playerConfig.width) / 2;
    const reach = config.width / 2 + playerHalf + PLAYER_LANE_MARGIN;
    const playerAcross = ai.roadType === 'vertical' ? player.x : player.y;
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    const carAcross = ai.roadType === 'vertical' ? car.x : car.y;
    return Math.abs(playerAcross - laneCoord) < reach || Math.abs(playerAcross - carAcross) < reach;
  }

  /** True when two vehicles' bodies overlap across the lane (would collide if aligned). */
  private overlapsAcross(car: VehicleInstance, ai: NPCAIExtra, other: VehicleInstance, margin = 2) {
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
    const { across } = this.getLaneRelation(car, ai, other);
    return Math.abs(across) < (carConfig.width + otherConfig.width) / 2 + margin;
  }

  /**
   * Plan a pass around a stopped vehicle in this car's lane: the side with a
   * clear corridor that stays on the asphalt. The pass itself is a lane
   * shift, so the car steers out on a real curve instead of chasing
   * waypoints it cannot physically reach - the old waypoint bypass put its
   * first point straight beside the car, which a car with a turning radius
   * can only circle, and stopped for good whenever it came within a
   * centre-to-centre safe gap of the obstacle, which passing alongside always
   * does.
   */
  private startBypass(car: VehicleInstance, ai: NPCAIExtra, obstacle: VehicleInstance, playerVehicle?: VehicleInstance | null) {
    if (ai.laneShift || ai.groundBypass || ai.isTurning) return false;
    if (Math.abs(obstacle.speed) > 1) return false;
    // Overtake a stopped player, or an NPC stopped for no traffic reason -
    // never a car simply waiting its turn in a queue or at a light.
    if (!obstacle.isPlayer && !obstacle.isCrashed && !obstacle.npcParked && this.aiData.get(obstacle.id)?.holding) return false;

    // A parked car fills the outer lane, possibly for good (its driver may
    // never return): move over into the free inner lane and stay in it.
    if (obstacle.npcParked && ai.laneIndex > 0 && this.changeToInnerLane(car, ai, obstacle, playerVehicle)) return true;

    // Only one NPC may pull out around obstacles on a road segment at a time,
    // so two passes never converge on the same gap.
    const competing = this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0 || other.isCrashed) return false;
      const otherAi = this.aiData.get(other.id);
      return Boolean(
        otherAi?.laneShift?.kind === 'bypass' && !otherAi.laneShift.released &&
          otherAi.roadType === ai.roadType &&
          otherAi.roadCoord === ai.roadCoord &&
          otherAi.direction === ai.direction &&
          Math.hypot(other.x - car.x, other.y - car.y) < 260
      );
    });
    if (competing) return false;

    const extent = this.getArterialExtent(ai);
    if (!extent) return false;
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const obstacleConfig = VEHICLE_CONFIGS[obstacle.type] || VEHICLE_CONFIGS.sedan;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    const obstacleAcross = ai.roadType === 'vertical' ? obstacle.x : obstacle.y;
    const clearance = (carConfig.width + obstacleConfig.width) / 2 + 10;
    const { along: obstacleAlong } = this.getLaneRelation(car, ai, obstacle);
    const passEnd = obstacleAlong + (carConfig.length + obstacleConfig.length) / 2 + 40;
    const forwardX = Math.cos(lane.angle);
    const forwardY = Math.sin(lane.angle);
    const vehicles = playerVehicle ? [...this.npcVehicles, playerVehicle] : this.npcVehicles;

    const options = ([-1, 1] as const).map((side) => {
      const targetAcross = obstacleAcross + side * clearance;
      const onAsphalt = Math.abs(targetAcross - ai.roadCoord) <= extent.halfWidth - carConfig.width / 2 - 4;
      // Pass on this direction's own carriageway, never across the centre
      // line: the corridor check is a snapshot, and oncoming traffic closes
      // on a car in its lane faster than any pass completes.
      const ownCarriageway = Math.sign(targetAcross - ai.roadCoord) === Math.sign(laneCoord - ai.roadCoord) &&
        Math.abs(targetAcross - ai.roadCoord) >= carConfig.width / 2 + 2;
      let freeSpace = Infinity;
      for (let along = 0; along <= passEnd; along += 30) {
        const point = ai.roadType === 'vertical'
          ? { x: targetAcross, y: car.y + forwardY * along }
          : { x: car.x + forwardX * along, y: targetAcross };
        for (const other of vehicles) {
          if (other.id === car.id || other.id === obstacle.id || other.health <= 0) continue;
          const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
          const room = Math.hypot(other.x - point.x, other.y - point.y) - (carConfig.length + otherConfig.length) / 2 - 6;
          freeSpace = Math.min(freeSpace, room);
        }
      }
      const mirrorClear = !this.isCorridorThreatFromBehind(car, ai, targetAcross, playerVehicle);
      return { side, offset: targetAcross - laneCoord, onAsphalt: onAsphalt && ownCarriageway && mirrorClear, freeSpace };
    });

    const selected = options
      .filter((option) => option.onAsphalt && option.freeSpace >= 0)
      .sort((first, second) => second.freeSpace - first.freeSpace)[0];
    if (!selected) return false;

    ai.laneShift = { kind: 'bypass', targetId: obstacle.id, offset: selected.offset, released: false };
    ai.progressTimer = 0;
    ai.stuckTimer = 0;
    car.turnSignal = this.getShiftSignal(ai, selected.offset);
    return true;
  }

  /** Move one lane toward the centre line when that lane is clear past the obstacle. */
  private changeToInnerLane(car: VehicleInstance, ai: NPCAIExtra, obstacle: VehicleInstance, playerVehicle?: VehicleInstance | null) {
    const inner = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, 0);
    const innerCoord = ai.roadType === 'vertical' ? inner.x! : inner.y!;
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const obstacleConfig = VEHICLE_CONFIGS[obstacle.type] || VEHICLE_CONFIGS.sedan;
    const { along: obstacleAlong, across } = this.getLaneRelation(car, ai, obstacle);
    // Sideways room comes only from forward travel: without enough of it the
    // car would steer into the obstacle and stay there.
    const needAcross = Math.max(0, (carConfig.width + obstacleConfig.width) / 2 + 2 - Math.abs(across));
    if (obstacleAlong - (carConfig.length + obstacleConfig.length) / 2 < needAcross / MAX_LANE_SHIFT_SLOPE) return false;
    const passEnd = obstacleAlong + carConfig.length;
    const vehicles = playerVehicle ? [...this.npcVehicles, playerVehicle] : this.npcVehicles;
    const occupied = vehicles.some((other) => {
      if (other.id === car.id || other.id === obstacle.id || other.health <= 0) return false;
      const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
      const across = ai.roadType === 'vertical' ? other.x : other.y;
      if (Math.abs(across - innerCoord) >= (carConfig.width + otherConfig.width) / 2 + 2) return false;
      const { along } = this.getLaneRelation(car, ai, other);
      return along > -((carConfig.length + otherConfig.length) / 2 + 20) && along < passEnd;
    });
    if (occupied || this.isCorridorThreatFromBehind(car, ai, innerCoord, playerVehicle)) return false;
    ai.laneIndex = 0;
    // A released shift eases the car onto its (new) lane centre.
    ai.laneShift = { kind: 'bypass', targetId: obstacle.id, offset: 0, released: true };
    ai.parkingCoordinate = undefined;
    ai.progressTimer = 0;
    ai.stuckTimer = 0;
    const innerNow = ai.roadType === 'vertical' ? car.x : car.y;
    car.turnSignal = this.getShiftSignal(ai, innerCoord - innerNow);
    return true;
  }

  /**
   * Speed and gear for an active bypass. Returns a speed cap, or 'reverse'
   * when the car must back up for room to pull out.
   */
  private controlBypass(
    car: VehicleInstance,
    ai: NPCAIExtra,
    cruiseSpeed: number,
    playerVehicle?: VehicleInstance | null
  ): number | 'reverse' {
    const shift = ai.laneShift!;
    const obstacle = (playerVehicle && playerVehicle.id === shift.targetId)
      ? playerVehicle
      : this.npcVehicles.find((candidate) => candidate.id === shift.targetId);
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    if (!obstacle || obstacle.health <= 0 || Math.abs(obstacle.speed) > 2) {
      shift.released = true;
      shift.reversing = false;
      return cruiseSpeed;
    }
    const obstacleConfig = VEHICLE_CONFIGS[obstacle.type] || VEHICLE_CONFIGS.sedan;
    const { along } = this.getLaneRelation(car, ai, obstacle);
    const halfLengths = (carConfig.length + obstacleConfig.length) / 2;
    if (along < -(halfLengths + 20)) {
      // Rear bumper is clear of the obstacle's front: merge back.
      shift.released = true;
      shift.reversing = false;
      return cruiseSpeed;
    }

    const passSpeed = Math.max(3, Math.min(6.5, cruiseSpeed * 0.55));
    // Still mostly in our own lane and someone is coming up fast in the
    // corridor we are moving into: call the pass off and stay put.
    const laneForShift = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoordForShift = ai.roadType === 'vertical' ? laneForShift.x! : laneForShift.y!;
    const acrossNow = ai.roadType === 'vertical' ? car.x : car.y;
    if (
      Math.abs(acrossNow - laneCoordForShift) < Math.abs(shift.offset) / 2 &&
      this.isCorridorThreatFromBehind(car, ai, laneCoordForShift + shift.offset, playerVehicle)
    ) {
      shift.released = true;
      shift.reversing = false;
      car.turnSignal = 'none';
      return 0;
    }
    if (!this.overlapsAcross(car, ai, obstacle)) {
      shift.reversing = false;
      return passSpeed;
    }

    // Still overlapping across the lane: the nose must not reach the
    // obstacle before the shift has cleared it. Lateral travel comes only
    // from forward travel, so the room needed is the remaining sideways
    // distance divided by the shift slope.
    const current = ai.roadType === 'vertical' ? car.x : car.y;
    const obstacleAcross = ai.roadType === 'vertical' ? obstacle.x : obstacle.y;
    const needAcross = (carConfig.width + obstacleConfig.width) / 2 + 2 - Math.abs(current - obstacleAcross);
    const neededRoom = Math.max(0, needAcross) / MAX_LANE_SHIFT_SLOPE + 6;
    const bumperGap = along - halfLengths;

    if (shift.reversing || (bumperGap < neededRoom && Math.abs(car.speed) < 0.3)) {
      if (bumperGap >= neededRoom) {
        shift.reversing = false;
        return 0;
      }
      // Back up only on asphalt and only if the lane behind is clear.
      const extent = this.getArterialExtent(ai);
      const position = ai.roadType === 'vertical' ? car.y : car.x;
      const roadBehind = !extent ? 0 : (ai.direction === 'south' || ai.direction === 'east')
        ? position - extent.min
        : extent.max - position;
      const behindClear = roadBehind > carConfig.length / 2 + 30 && !this.npcVehicles.some((other) => {
        if (other.id === car.id || other.health <= 0) return false;
        const relation = this.getLaneRelation(car, ai, other);
        const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
        return relation.along < 0 &&
          relation.along > -((carConfig.length + otherConfig.length) / 2 + 30) &&
          Math.abs(relation.across) < (carConfig.width + otherConfig.width) / 2 + 4;
      });
      if (!behindClear) {
        // Boxed in: give up on the pass and queue normally.
        ai.laneShift = undefined;
        car.turnSignal = 'none';
        return 0;
      }
      shift.reversing = true;
      return 'reverse';
    }
    return Math.min(passSpeed, getStoppingCurveSpeed(carConfig, bumperGap - 4));
  }

  /** Any vehicle in or overlapping the kerbside bay this car is heading for. */
  private isParkingBayOccupied(car: VehicleInstance, ai: NPCAIExtra, bayOffset: number) {
    if (ai.parkingCoordinate === undefined) return false;
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const bayAcross = (ai.roadType === 'vertical' ? lane.x! : lane.y!) + bayOffset;
    const bay = ai.roadType === 'vertical'
      ? { x: bayAcross, y: ai.parkingCoordinate }
      : { x: ai.parkingCoordinate, y: bayAcross };
    return this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
      const along = ai.roadType === 'vertical' ? Math.abs(other.y - bay.y) : Math.abs(other.x - bay.x);
      const across = ai.roadType === 'vertical' ? Math.abs(other.x - bay.x) : Math.abs(other.y - bay.y);
      return along < (config.length + otherConfig.length) / 2 + 10 && across < (config.width + otherConfig.width) / 2 + 4;
    });
  }

  /** Shift from the lane centre to a kerbside bay: tight against the kerb, body just on the asphalt. */
  private getParkingBayOffset(car: VehicleInstance, ai: NPCAIExtra) {
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const extent = this.getArterialExtent(ai);
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
    // Kerb on this car's own side of the road it is on now.
    const side = Math.sign(laneCoord - ai.roadCoord) || 1;
    const bayCentre = ai.roadCoord + side * ((extent?.halfWidth ?? 110) - config.width / 2 - 2);
    return bayCentre - laneCoord;
  }

  private beginParking(car: VehicleInstance, ai: NPCAIExtra) {
    ai.activity = 'parked';
    ai.parkingTimer = 8 + (Number(car.id.replace(/\D/g, '')) % 5);
    ai.parkingPassengers = 1 + (Number(car.id.replace(/\D/g, '')) % 2);
    ai.abandonAfterParking = Number(car.id.replace(/\D/g, '')) % 7 === 0;
    ai.parkingCoordinate = undefined;
    ai.driveTimer = 0;
    ai.nextParkingIn = 30 + (Number(car.id.replace(/\D/g, '')) % 6) * 8;
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    // The car has already pulled into the bay (see the 'park' lane shift);
    // it stays where it stopped instead of being teleported sideways.
    car.angle = lane.angle;
    ai.laneShift = undefined;
    car.turnSignal = 'none';
    car.speed = 0;
    car.isBraking = true;
    car.npcParked = true;

    // The sidewalk is measured from the road's centre line: measured from the
    // lane it lay inside the houses.
    const kerb = ai.roadCoord + this.sidewalkOffset * (ai.parkingSide || 1);
    const exitX = ai.roadType === 'vertical' ? kerb : car.x;
    const exitY = ai.roadType === 'vertical' ? car.y : kerb;
    this.pedestrians.push({
      id: `parking_driver_${car.id}_${Math.floor(performance.now())}`,
      x: car.x,
      y: car.y,
      angle: Math.atan2(exitY - car.y, exitX - car.x),
      speed: 1.5,
      targetX: exitX,
      targetY: exitY,
      state: 'leaving',
      health: 100,
      skinColor: '#fed7aa',
      shirtColor: '#2563eb',
      pantsColor: '#1e293b',
      speechTimer: 0,
      ragdollTimer: 0,
      vx: 0,
      vy: 0,
      vehicleId: car.id,
      parkingRole: 'exiting',
      parkingTimer: 1.5,
    });
    for (let i = 0; i < (ai.parkingPassengers || 0); i += 1) {
      this.pedestrians.push({
        id: `parking_passenger_${car.id}_${i}_${Math.floor(performance.now())}`,
        // Waiting along the sidewalk, not out towards the houses.
        x: ai.roadType === 'vertical' ? exitX : exitX + (i + 1) * 18,
        y: ai.roadType === 'vertical' ? exitY + (i + 1) * 18 : exitY,
        angle: Math.atan2(car.y - exitY, car.x - exitX),
        speed: 1.35,
        targetX: car.x,
        targetY: car.y,
        state: 'walking',
        health: 100,
        skinColor: '#fde047',
        shirtColor: '#10b981',
        pantsColor: '#334155',
        speechTimer: 0,
        ragdollTimer: 0,
        vx: 0,
        vy: 0,
        vehicleId: car.id,
        parkingRole: 'entering',
        parkingTimer: 0,
      });
    }
  }

  private getIntersectionApproachDistance(
    car: VehicleInstance,
    ai: NPCAIExtra,
    inter: Intersection
  ): number | null {
    const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);

    if (ai.roadType === 'vertical') {
      if (Math.abs(inter.x - ai.roadCoord) > 70) return null;
      if (Math.abs(car.x - lane.x!) > 52) return null;
      return ai.direction === 'south' ? inter.y - car.y : car.y - inter.y;
    }

    if (Math.abs(inter.y - ai.roadCoord) > 70) return null;
    if (Math.abs(car.y - lane.y!) > 52) return null;
    return ai.direction === 'east' ? inter.x - car.x : car.x - inter.x;
  }

  /**
   * Straight-line closing speed between two vehicles, in the same units and
   * formula physics.ts uses to decide whether an impact is a "hard" one. AI
   * gap-keeping below uses this to step aside for a genuine ram instead of
   * teleporting the NPC clear of a collision the player was trying to make.
   */
  private static honk(car: VehicleInstance, durationMs: number) {
    if (car.isHonking) return;
    car.isHonking = true;
    setTimeout(() => { car.isHonking = false; }, durationMs);
  }

  private static isClosingFast(mover: VehicleInstance, target: VehicleInstance, threshold = 5.5) {
    const dx = target.x - mover.x;
    const dy = target.y - mover.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.001) return Math.abs(mover.speed) > threshold;
    const vx = Math.cos(mover.angle) * mover.speed;
    const vy = Math.sin(mover.angle) * mover.speed;
    // Velocity component along the line to the target - not raw relative
    // speed, which would also flag a fast NPC closing on a stationary
    // player (normal queueing) as a "ram". This only fires when the mover
    // itself is driving toward the target.
    return (vx * dx + vy * dy) / dist > threshold;
  }

  private getActiveIntersection(car: VehicleInstance, ai: NPCAIExtra) {
    if (ai.isTurning && ai.lastIntersectionId) {
      const turningIntersection = this.cityMap.intersections.find((inter) => inter.id === ai.lastIntersectionId);
      if (turningIntersection) return { inter: turningIntersection, approachDistance: 0 };
    }

    let active: { inter: Intersection; approachDistance: number } | null = null;
    for (const inter of this.cityMap.intersections) {
      if (inter.trafficControlled === false) continue;
      const approachDistance = this.getIntersectionApproachDistance(car, ai, inter);
      if (approachDistance === null || approachDistance < -120 || approachDistance > 190) continue;
      if (!active || Math.abs(approachDistance) < Math.abs(active.approachDistance)) {
        active = { inter, approachDistance };
      }
    }
    return active;
  }

  private startGroundBypass(car: VehicleInstance, ai: NPCAIExtra, inter: Intersection) {
    if (ai.groundBypass || ai.isTurning) return false;

    // The ground detour is a narrow temporary lane. Serializing it per
    // junction prevents two queues from entering the same corridor and being
    // pushed around by the spacing solver.
    const anotherBypass = this.npcVehicles.some((candidate) => {
      if (candidate.id === car.id || candidate.health <= 0 || candidate.isCrashed) return false;
      return this.aiData.get(candidate.id)?.groundBypass?.intersectionId === inter.id;
    });
    if (anotherBypass) return false;

    const forwardX = Math.cos(car.angle);
    const forwardY = Math.sin(car.angle);
    const lateralX = -forwardY;
    const lateralY = forwardX;
    const side = car.id.charCodeAt(car.id.length - 1) % 2 === 0 ? 1 : -1;
    const detourOffset = 112;
    const pastIntersection = inter.size / 2 + 112;
    const sidePoint = {
      x: car.x + lateralX * side * detourOffset + forwardX * 18,
      y: car.y + lateralY * side * detourOffset + forwardY * 18,
    };
    const pastPoint = {
      x: inter.x + forwardX * pastIntersection + lateralX * side * detourOffset,
      y: inter.y + forwardY * pastIntersection + lateralY * side * detourOffset,
    };
    const targetLane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
    const rejoinPoint = ai.roadType === 'vertical'
      ? { x: targetLane.x!, y: pastPoint.y }
      : { x: pastPoint.x, y: targetLane.y! };

    ai.groundBypass = {
      intersectionId: inter.id,
      waypoints: [sidePoint, pastPoint, rejoinPoint],
      waypointIndex: 0,
    };
    // This car is deliberately leaving the conflict zone instead of crossing
    // it normally. Keeping its old reservation until the five-second cleanup
    // timeout makes every perpendicular approach wait behind a car that is
    // already clearing the junction, which turns a single obstruction into a
    // visible gridlock.
    if (this.intersectionReservations.get(inter.id) === car.id) {
      this.intersectionReservations.delete(inter.id);
      this.intersectionReservationAge.delete(inter.id);
    }
    ai.progressTimer = 0;
    ai.stuckTimer = 0;
    car.isBraking = false;
    car.turnSignal = 'hazard';
    return true;
  }

  private updateGroundBypass(car: VehicleInstance, ai: NPCAIExtra, delta: number, cruiseSpeed: number) {
    const bypass = ai.groundBypass;
    if (!bypass) return false;

    const waypoint = bypass.waypoints[bypass.waypointIndex];
    if (!waypoint) {
      ai.groundBypass = undefined;
      car.turnSignal = 'none';
      return false;
    }

    const dx = waypoint.x - car.x;
    const dy = waypoint.y - car.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 14) {
      bypass.waypointIndex += 1;
      return true;
    }

    const bypassSpeed = Math.min(7.5, Math.max(5.5, cruiseSpeed * 0.55));
    // The detour runs off the lanes, where no queue logic protects it: stop
    // for anything in the way instead of driving through it.
    // Look as far along the path as it takes to stop from this speed.
    const carConfig = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const stoppingDistance = (60 * Math.max(0, car.speed) ** 2) / (2 * carConfig.braking);
    const lookAhead = Math.min(distance, Math.max(40, stoppingDistance + 30));
    const pathBlocked = this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0) return false;
      const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
      const reach = (carConfig.length + otherConfig.length) / 2 + 6;
      for (let ahead = 10; ahead <= lookAhead; ahead += 15) {
        const probe = { x: car.x + (dx / distance) * ahead, y: car.y + (dy / distance) * ahead };
        if (Math.hypot(other.x - probe.x, other.y - probe.y) < reach) return true;
      }
      return false;
    });
    if (pathBlocked) {
      bypass.blockedTime = (bypass.blockedTime ?? 0) + delta;
      if (bypass.blockedTime > GROUND_BYPASS_PATIENCE) {
        // The detour is blocked too: give it up rather than sit across a lane.
        ai.groundBypass = undefined;
        car.turnSignal = 'none';
        return false;
      }
      car.speed = integrateVehicleSpeed(car.speed, carConfig, { brake: true }, delta);
      car.isBraking = true;
      car.x += Math.cos(car.angle) * car.speed * 60 * delta;
      car.y += Math.sin(car.angle) * car.speed * 60 * delta;
      return true;
    }
    const desiredAngle = Math.atan2(dy, dx);
    const angleDelta = Math.atan2(
      Math.sin(desiredAngle - car.angle),
      Math.cos(desiredAngle - car.angle)
    );
    const maxTurnPerFrame = Math.min(0.26, Math.max(0.08, 15 * delta));
    car.angle += Math.max(-maxTurnPerFrame, Math.min(maxTurnPerFrame, angleDelta));
    const alignment = Math.max(0.18, Math.cos(angleDelta));
    const steeringSpeedFactor = Math.min(1, alignment * 1.6);
    car.speed = Math.min(
      bypassSpeed * steeringSpeedFactor,
      distance / Math.max(delta * 60, 1)
    );
    car.isBraking = false;
    car.turnSignal = 'hazard';
    car.x += Math.cos(car.angle) * car.speed * 60 * delta;
    car.y += Math.sin(car.angle) * car.speed * 60 * delta;
    return true;
  }

  private getStopLineCoordinate(car: VehicleInstance, ai: NPCAIExtra, inter: Intersection) {
    const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
    const distanceFromCenter = inter.size / 2 + CROSSWALK_DEPTH + config.length / 2 + 8;

    if (ai.roadType === 'vertical') {
      if (ai.direction === 'south') return inter.y - distanceFromCenter;
      if (ai.direction === 'north') return inter.y + distanceFromCenter;
    } else {
      if (ai.direction === 'east') return inter.x - distanceFromCenter;
      if (ai.direction === 'west') return inter.x + distanceFromCenter;
    }

    return null;
  }

  /** Distance the car still has to its stop line; negative once it is past. */
  private getStopLineDistance(car: VehicleInstance, ai: NPCAIExtra, inter: Intersection) {
    const stopLine = this.getStopLineCoordinate(car, ai, inter);
    if (stopLine === null) return null;
    const position = ai.roadType === 'vertical' ? car.y : car.x;
    return ai.direction === 'south' || ai.direction === 'east' ? stopLine - position : position - stopLine;
  }

  /**
   * Stop for a junction. A car short of its line brakes up to it; one past the
   * line but not yet among the crossing lanes brakes where it is; one already
   * among them drives on, or two cars in the box wait for each other for good.
   * It is never put back: moving a car to the line it had overrun was visible
   * as a jump backwards.
   */
  private requestJunctionStop(s: TrafficStepState, inter: Intersection) {
    const remaining = this.getStopLineDistance(s.car, s.ai, inter);
    if (remaining !== null && remaining >= -STOP_LINE_TOLERANCE) {
      s.lineStopDistance = Math.min(s.lineStopDistance ?? Infinity, Math.max(0, remaining));
    } else if ((this.getIntersectionApproachDistance(s.car, s.ai, inter) ?? 0) > inter.size / 2 + s.config.length / 2) {
      s.shouldStop = true;
      s.emergencyBrake = true;
    }
  }

  private cleanupIntersectionReservations(delta: number) {
    for (const [intersectionId, ownerId] of this.intersectionReservations) {
      const age = (this.intersectionReservationAge.get(intersectionId) || 0) + delta;
      this.intersectionReservationAge.set(intersectionId, age);
      const inter = this.cityMap.intersections.find((candidate) => candidate.id === intersectionId);
      const owner = this.npcVehicles.find((car) => car.id === ownerId && car.health > 0);
      const ownerAi = owner ? this.aiData.get(owner.id) : undefined;
      // A healthy crossing is completed well before this timeout. If a
      // reservation survives longer, it is stale and must not deadlock every
      // approach behind it.
      if (age > 5 || !inter || !owner || !ownerAi) {
        this.intersectionReservations.delete(intersectionId);
        this.intersectionReservationAge.delete(intersectionId);
        continue;
      }

      if (ownerAi.isTurning && ownerAi.lastIntersectionId === intersectionId) {
        if (Math.hypot(owner.x - inter.x, owner.y - inter.y) > 150) {
          this.intersectionReservations.delete(intersectionId);
          this.intersectionReservationAge.delete(intersectionId);
        }
        continue;
      }

      const approachDistance = this.getIntersectionApproachDistance(owner, ownerAi, inter);
      if (approachDistance === null || approachDistance < -120 || approachDistance > 190) {
        this.intersectionReservations.delete(intersectionId);
        this.intersectionReservationAge.delete(intersectionId);
      }
    }
  }

  private shouldYieldAtIntersection(car: VehicleInstance, ai: NPCAIExtra, shouldStop: boolean) {
    if (ai.isTurning) return false;

    const active = this.getActiveIntersection(car, ai);
    if (!active) return false;

    // Do not drive into a junction somebody is still crossing: once two cars
    // meet among the lanes neither can give way without backing up.
    const remaining = this.getStopLineDistance(car, ai, active.inter);
    if (remaining !== null && remaining >= -STOP_LINE_TOLERANCE && this.isJunctionOccupiedByCrossing(car, ai, active.inter)) {
      return true;
    }

    let ownerId = this.intersectionReservations.get(active.inter.id);
    if (ownerId && ownerId !== car.id) {
      const owner = this.npcVehicles.find((candidate) => candidate.id === ownerId && candidate.health > 0);
      const ownerAi = owner ? this.aiData.get(owner.id) : undefined;
      const ownerApproachDistance = owner && ownerAi
        ? this.getIntersectionApproachDistance(owner, ownerAi, active.inter)
        : null;
      const ownerInJunction = Boolean(
        owner && ownerAi &&
          ((ownerAi.isTurning && ownerAi.lastIntersectionId === active.inter.id) ||
            (ownerApproachDistance !== null && ownerApproachDistance <= JUNCTION_CLAIM_DISTANCE && ownerApproachDistance > -120))
      );

      // A vehicle that has stopped before the conflict zone (for example at a
      // red light or behind a queue) does not own the crossing. Releasing this
      // stale reservation prevents a perpendicular lane from waiting forever.
      if (!ownerInJunction) {
        this.intersectionReservations.delete(active.inter.id);
        this.intersectionReservationAge.delete(active.inter.id);
        ownerId = undefined;
      } else if (ownerAi && !ownerAi.isTurning && ownerAi.roadType === ai.roadType) {
        // The traffic signal already separates north-south from east-west.
        // Serializing every car through one reservation throttles a green
        // platoon to one vehicle at a time and creates queues on empty roads.
        return false;
      } else if (active.approachDistance > 20) {
        return true;
      }
    } else if (!ownerId && !shouldStop && active.approachDistance <= JUNCTION_CLAIM_DISTANCE) {
      // Claim only after traffic-light and same-lane braking checks pass. A
      // vehicle stopped at a red light therefore cannot block the junction.
      this.intersectionReservations.set(active.inter.id, car.id);
      this.intersectionReservationAge.set(active.inter.id, 0);
    }

    return false;
  }

  /** A car crossing this car's way - from the other road, or mid-turn - is inside the junction. */
  private isJunctionOccupiedByCrossing(car: VehicleInstance, ai: NPCAIExtra, inter: Intersection) {
    const half = inter.size / 2;
    return this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0 || other.npcParked) return false;
      if (Math.abs(other.x - inter.x) >= half || Math.abs(other.y - inter.y) >= half) return false;
      const otherAi = this.aiData.get(other.id);
      return Boolean(otherAi && (otherAi.roadType !== ai.roadType || otherAi.isTurning));
    });
  }

  private areSameTrafficLane(first: NPCAIExtra, second: NPCAIExtra) {
    if (first.isTurning || second.isTurning || first.roadType !== second.roadType) return false;
    if (first.roadCoord !== second.roadCoord || first.direction !== second.direction) return false;

    const firstLane = this.getTargetLane(first.roadType, first.roadCoord, first.direction, first.laneIndex);
    const secondLane = this.getTargetLane(second.roadType, second.roadCoord, second.direction, second.laneIndex);
    return first.roadType === 'vertical'
      ? Math.abs(firstLane.x! - secondLane.x!) < 10
      : Math.abs(firstLane.y! - secondLane.y!) < 10;
  }

  private capturePoses() {
    const poses = new Map<string, CarPose>();
    for (const car of this.npcVehicles) {
      const ai = this.aiData.get(car.id);
      poses.set(car.id, {
        x: car.x,
        y: car.y,
        angle: car.angle,
        type: car.type,
        turn: ai && {
          isTurning: ai.isTurning,
          isUTurn: ai.isUTurn,
          turnProgress: ai.turnProgress,
          roadType: ai.roadType,
          roadCoord: ai.roadCoord,
          direction: ai.direction,
          routeIndex: ai.routeIndex,
        },
      });
    }
    return poses;
  }

  /**
   * Final safety pass: no car may end the tick closer to another body than it
   * started it. The offender gives up this tick's movement and waits. Pushing
   * cars apart instead (the old solver) moved them backwards and sideways, and
   * lane keeping and the throttle drove them straight back in, which read as
   * constant twitching.
   */
  private holdOverlappingCars(start: Map<string, CarPose>, delta: number) {
    const held = new Set<string>();
    for (const car of this.npcVehicles) {
      const ai = this.aiData.get(car.id);
      if (!ai?.escapeTimer) continue;
      ai.escapeTimer = Math.max(0, ai.escapeTimer - delta);
      // The release ends as soon as the car has driven clear of everyone.
      const startPose = start.get(car.id);
      const moved = startPose && Math.hypot(car.x - startPose.x, car.y - startPose.y) > 0.05;
      if (moved && this.npcVehicles.every((other) => other === car || other.health <= 0
        || Math.hypot(other.x - car.x, other.y - car.y) > 130 || getBodyClearance(car, other) >= NPC_HOLD_GAP)) {
        ai.escapeTimer = 0;
      }
    }

    // Holding one car can leave another driving into it, hence the passes.
    for (let pass = 0; pass < 6; pass += 1) {
      this.vehicleIndex.clear();
      this.vehicleIndex.insertAll(this.npcVehicles);
      let changed = false;
      for (const first of this.npcVehicles) {
        if (first.health <= 0 || (first.gradeLevel ?? 'ground') !== 'ground') continue;
        for (const second of this.vehicleIndex.queryRadius(first.x, first.y, 130)) {
          if (second.id <= first.id || second.health <= 0 || (second.gradeLevel ?? 'ground') !== 'ground') continue;
          if (Math.hypot(second.x - first.x, second.y - first.y) > 130) continue;
          const clearance = getBodyClearance(first, second);
          if (clearance >= NPC_HOLD_GAP) continue;
          const firstStart = start.get(first.id);
          const secondStart = start.get(second.id);
          if (!firstStart || !secondStart) continue;
          // Standing or moving apart is always allowed.
          if (clearance >= getBodyClearance(firstStart, secondStart) - 0.01) continue;
          changed = this.holdPair(first, second, start, held) || changed;
        }
      }
      if (!changed) break;
    }

    for (const car of this.npcVehicles) {
      const ai = this.aiData.get(car.id);
      if (ai) ai.heldTimer = held.has(car.id) ? (ai.heldTimer ?? 0) + delta : 0;
    }
  }

  /** Stops whichever of the pair drove into the other. True when a car was newly held. */
  private holdPair(first: VehicleInstance, second: VehicleInstance, start: Map<string, CarPose>, held: Set<string>) {
    // Crossing and turning cars can end up mutually blocked; a straight queue
    // or a wreck cannot, and nobody is ever let through those.
    const turning = Boolean(this.aiData.get(first.id)?.isTurning || this.aiData.get(second.id)?.isTurning);
    // A parked car may never move again, so nobody waits on one for good either.
    // Cars abreast are no queue either: one sliding into its lane can wedge
    // against the other with neither ahead.
    const offsetAlong = Math.abs((second.x - first.x) * Math.cos(first.angle) + (second.y - first.y) * Math.sin(first.angle));
    const abreast = offsetAlong < ((VEHICLE_CONFIGS[first.type] || VEHICLE_CONFIGS.sedan).length
      + (VEHICLE_CONFIGS[second.type] || VEHICLE_CONFIGS.sedan).length) / 2 - 6;
    const crossing = (turning || abreast || first.npcParked || second.npcParked || Math.cos(first.angle - second.angle) < 0.7)
      && !first.isCrashed && !second.isCrashed;
    const released = (car: VehicleInstance) => crossing && Boolean(this.aiData.get(car.id)?.escapeTimer);
    // One car of a stuck pair at a time is let through; the other keeps waiting.
    if (crossing && !released(first) && !released(second)) {
      const stuck = [first, second]
        .filter((car) => (this.aiData.get(car.id)?.heldTimer ?? 0) > HELD_ESCAPE_SECONDS)
        .sort((a, b) => this.aiData.get(b.id)!.heldTimer! - this.aiData.get(a.id)!.heldTimer!)[0];
      if (stuck) {
        const ai = this.aiData.get(stuck.id)!;
        ai.escapeTimer = ESCAPE_SECONDS;
        ai.heldTimer = 0;
      }
    }

    // The car that has the other one in front of it is the one driving into it.
    const facing = (car: VehicleInstance, other: VehicleInstance) => {
      const pose = start.get(car.id)!;
      const target = start.get(other.id)!;
      const length = Math.hypot(target.x - pose.x, target.y - pose.y) || 1;
      return ((target.x - pose.x) * Math.cos(pose.angle) + (target.y - pose.y) * Math.sin(pose.angle)) / length;
    };
    const ordered = facing(first, second) >= facing(second, first) ? [first, second] : [second, first];
    // Bodies that already overlap come apart only if the one ahead may drive off.
    const overlapping = getBodyClearance(start.get(first.id)!, start.get(second.id)!) < 0;
    const candidates = ordered.filter((car) => !held.has(car.id) && !car.isCrashed && this.aiData.has(car.id)
      && !released(car) && !(overlapping && facing(car, car === first ? second : first) <= 0));
    if (candidates.length === 0) return false;
    // Prefer stopping just one of the two, so the other can drive clear.
    const enough = candidates.find((car) => {
      const other = car === first ? second : first;
      const pose = start.get(car.id)!;
      return getBodyClearance(pose, other) >= Math.min(NPC_HOLD_GAP, getBodyClearance(pose, start.get(other.id)!)) - 0.01;
    });
    for (const car of enough ? [enough] : candidates) {
      this.holdCar(car, start.get(car.id)!);
      held.add(car.id);
    }
    return true;
  }

  /** Undo this tick's movement and stand still. */
  private holdCar(car: VehicleInstance, pose: CarPose) {
    const ai = this.aiData.get(car.id)!;
    // A turn that finished this tick has already handed the car to its new
    // road: rewind that too, so position and road keep agreeing.
    if (pose.turn?.isTurning) Object.assign(ai, pose.turn);
    // A turn that began this tick starts from where the car now stands again.
    else if (ai.isTurning) ai.turnProgress = 0;
    car.x = pose.x;
    car.y = pose.y;
    car.angle = pose.angle;
    car.speed = 0;
    car.isBraking = true;
    if (ai.laneShift?.kind === 'bypass' && !ai.laneShift.released) {
      // The pass corridor became occupied after it was chosen. Abandon the
      // pass and ease back into the queue.
      ai.laneShift.released = true;
      ai.laneShift.reversing = false;
      ai.progressTimer = 0;
      car.turnSignal = 'none';
    }
  }

  private spawnInitialTraffic() {
    const types = [
      'sedan',
      'hatchback',
      'kamaz_dump',
      'ambulance',
      'police',
      'heavy_4x4',
      'taxi',
      'sports',
      'bus',
      'kamaz_flatbed',
    ] as const;

    const colors = [
      '#0d9488',
      '#e11d48',
      '#0284c7',
      '#f97316',
      '#eab308',
      '#9333ea',
      '#ffffff',
      '#334155',
      '#10b981',
      '#475569',
    ];

    for (let i = 0; i < this.maxCars; i++) {
      const isVert = i % 2 === 0;
      const roadCoord = isVert ? this.gridX[i % this.gridX.length] : this.gridY[i % this.gridY.length];
      const forward = Math.floor(i / 2) % 2 === 0;
      const direction: TrafficDirection = isVert
        ? forward
          ? 'south'
          : 'north'
        : forward
        ? 'east'
        : 'west';

      const laneIndex = (i % 4 === 1 ? 1 : 0) as 0 | 1;
      const lane = this.getTargetLane(isVert ? 'vertical' : 'horizontal', roadCoord, direction, laneIndex);
      const crossRoadCoordinates = isVert ? this.gridY : this.gridX;
      let roadPos = 300 + ((i * 270) % (WORLD_SIZE - 600));
      const type = types[i % types.length];
      // Never spawn a car inside a junction or into another car. Several
      // deterministic spawn slots used to land exactly at a crossing or on top
      // of each other, which looked like an AI accident from the first frame.
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const pose: BodyPose = { x: isVert ? lane.x! : roadPos, y: isVert ? roadPos : lane.y!, angle: lane.angle, type };
        const inJunction = crossRoadCoordinates.some((coordinate) => Math.abs(roadPos - coordinate) < 180);
        if (!inJunction && this.npcVehicles.every((other) => getBodyClearance(pose, other) >= SPAWN_GAP)) break;
        roadPos = 300 + ((roadPos - 300 + 260) % (WORLD_SIZE - 600));
      }

      const x = isVert ? lane.x! : roadPos;
      const y = isVert ? roadPos : lane.y!;
      const angle = lane.angle;

      let color = colors[i % colors.length];

      if (type === 'police') color = '#0f172a';
      else if (type === 'ambulance') color = '#ffffff';
      else if (type === 'kamaz_dump') color = '#f97316';
      else if (type === 'kamaz_flatbed') color = '#0284c7';
      else if (type === 'taxi') color = '#eab308';

      const carId = `npc_car_${i}`;
      const car: VehicleInstance = {
        id: carId,
        type,
        x,
        y,
        angle,
        // Start from a rolling speed; spawning at cruise speed caused a
        // visible launch before the traffic controller could react.
        speed: 1.5 + Math.random() * 2.5,
        steeringAngle: 0,
        angularVelocity: 0,
        color,
        health: 100,
        maxHealth: 100,
        headlights: 1,
        turnSignal: 'none',
        isBraking: false,
        isReversing: false,
        isHonking: false,
        isSiren: type === 'ambulance' || type === 'police',
        isPlayer: false,
        smokeTimer: 0,
      };

      this.npcVehicles.push(car);
      const routeSourcePoiId = this.cityMap.pois[i % this.cityMap.pois.length]?.id || 'poi_depot';
      const routeTargetPoiId = this.cityMap.pois[(i * 3 + 2) % this.cityMap.pois.length]?.id || 'poi_market';
      this.aiData.set(carId, {
        roadType: isVert ? 'vertical' : 'horizontal',
        roadCoord,
        direction,
        laneIndex,
        routeRoadIds: this.cityMap.getRouteBetweenPois(routeSourcePoiId, routeTargetPoiId),
        routeIndex: 0,
        rerouteCooldown: 0,
        routeSourcePoiId,
        routeTargetPoiId,
        isTurning: false,
        turnProgress: 0,
        turnStartAngle: angle,
        turnTargetAngle: angle,
        targetRoadCoord: roadCoord,
        targetDirection: direction,
        stuckTimer: 0,
        offroadTimer: 0,
        progressTimer: 0,
        lastX: x,
        lastY: y,
        activity: 'driving',
        driveTimer: 0,
        nextParkingIn: 18 + (i % 6) * 7,
        parkingTimer: 0,
        abandonAfterParking: false,
      });
    }
  }

  /**
   * The player gets out of `left` for good and into `target`, a traffic car.
   * The old car stays in the street as an empty one; the returned car is the
   * player's from now on.
   */
  public takeVehicle(left: VehicleInstance, target: VehicleInstance): VehicleInstance {
    this.npcVehicles = this.npcVehicles.filter((vehicle) => vehicle.id !== target.id);
    this.aiData.delete(target.id);
    const empty: VehicleInstance = {
      ...left, isPlayer: false, npcParked: true, speed: 0, angularVelocity: 0, steeringAngle: 0,
      isBraking: false, isReversing: false, isHonking: false, isSiren: false, turnSignal: 'none',
    };
    this.npcVehicles.push(empty);
    this.aiData.delete(empty.id);
    Object.assign(this.getOrCreateAi(empty), { activity: 'parked', leftByPlayer: true });
    return {
      ...target, isPlayer: true, npcParked: false, speed: 0, turnSignal: 'none',
      isCrashed: false, crashTimer: undefined, crashSpeech: undefined, crashSpeechTimer: undefined,
    };
  }

  public handleVehicleCrash(
    firstVehicle: VehicleInstance,
    secondVehicle: VehicleInstance | undefined,
    impactSpeed: number,
    x: number,
    y: number
  ) {
    const participants = [firstVehicle, secondVehicle].filter(
      // An empty car the player left has nobody to climb out and complain.
      (vehicle): vehicle is VehicleInstance => Boolean(vehicle && !vehicle.isPlayer && !this.aiData.get(vehicle.id)?.leftByPlayer)
    );
    if (participants.length === 0) return;

    const complaints = [
      'Вы вообще смотрите на дорогу?',
      'Спокойно, без паники. Вызываем помощь.',
      'Вот это поворот... Машину жалко.',
      'Нужно оформить аварию и освободить проезд.',
      'Крыло помяли. Давайте разберёмся спокойно.',
    ];
    const damage = Math.min(58, Math.max(12, Math.round((impactSpeed - 2) * 4.5)));

    participants.forEach((vehicle, index) => {
      if (vehicle.isCrashed) return;

      vehicle.isCrashed = true;
      vehicle.crashTimer = 12;
      vehicle.crashSpeech = complaints[index % complaints.length];
      vehicle.crashSpeechTimer = 4.5;
      vehicle.health = Math.max(8, vehicle.health - damage);
      vehicle.speed = 0;
      vehicle.steeringAngle = 0;
      vehicle.angularVelocity = 0;
      vehicle.turnSignal = 'hazard';
      vehicle.isBraking = true;

      const side = index === 0 ? -1 : 1;
      const exitOffset = (VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.sedan).width * 0.9;
      const driverX = vehicle.x - Math.sin(vehicle.angle) * exitOffset * side;
      const driverY = vehicle.y + Math.cos(vehicle.angle) * exitOffset * side;
      const driverId = `driver_${vehicle.id}`;
      const existingDriver = this.pedestrians.find((ped) => ped.id === driverId);

      if (!existingDriver) {
        this.pedestrians.push({
          id: driverId,
          x: driverX,
          y: driverY,
          angle: Math.atan2(y - driverY, x - driverX),
          speed: 0,
          targetX: x + Math.cos(vehicle.angle) * 18,
          targetY: y + Math.sin(vehicle.angle) * 18,
          state: 'talking',
          health: 100,
          skinColor: index === 0 ? '#fed7aa' : '#fde047',
          shirtColor: index === 0 ? '#2563eb' : '#dc2626',
          pantsColor: '#1e293b',
          speechText: vehicle.crashSpeech,
          speechTimer: 4.5,
          ragdollTimer: 0,
          vx: 0,
          vy: 0,
          isDriver: true,
          vehicleId: vehicle.id,
          walkDirection: side > 0 ? 1 : -1,
        });
      }
    });
  }

  // Update NPC Traffic Simulation
  public updateTraffic(delta: number, playerVehicle?: VehicleInstance | null) {
    const sirenActive = Boolean(playerVehicle && playerVehicle.isSiren);
    // Street traffic only ever drives at ground level. A player up on a
    // bridge deck or down in a tunnel is heard (siren) but is no obstacle:
    // the cars on the avenue under the bridge must not brake for it.
    if ((playerVehicle?.gradeLevel ?? 'ground') !== 'ground') playerVehicle = null;
    this.cleanupIntersectionReservations(delta);
    this.vehicleIndex.clear();
    this.vehicleIndex.insertAll(this.npcVehicles);
    this.pedestrianIndex.clear();
    this.pedestrianIndex.insertAll(this.pedestrians);
    const startPoses = this.capturePoses();

    for (const car of this.npcVehicles) {
      if (this.updateCrashedCar(car, delta)) continue;
      if (car.health <= 0) continue; // Wrecked vehicle

      const ai = this.getOrCreateAi(car);

      const config = VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan;
      const parking = this.updateParkingStage(car, ai, delta);
      if (parking.skip) continue;
      const cruiseSpeed = this.getNpcCruiseSpeed(car, ai);
      if (this.updateGroundBypass(car, ai, delta, cruiseSpeed)) {
        ai.lastX = car.x;
        ai.lastY = car.y;
        continue;
      }
      this.updateProgressAndReroute(car, ai, delta);
      // Traffic uses the same world-unit scale as the player physics. Keeping
      // NPCs below 16 px/frame leaves enough distance to react to a light and
      // prevents the first frame burst from turning into a traffic pile-up.
      const s: TrafficStepState = {
        car,
        ai,
        config,
        delta,
        playerVehicle,
        sirenActive,
        cruiseSpeed,
        targetSpeed: cruiseSpeed,
        shouldStop: false,
        // Full brake-pedal stop for an imminent collision, rather than the
        // service braking the speed target produces.
        emergencyBrake: false,
        waitingForTrafficLight: false,
        lineStopDistance: undefined,
        parkingDistance: parking.parkingDistance,
        blockedByTraffic: false,
        blockedByPlayer: false,
        blockedObstacle: null,
        activeIntersection: null,
      };

      this.recoverOffRoad(s);
      this.applySirenYield(s);
      this.detectTrafficLightStop(s);

      this.applyIntersectionYield(s);
      this.scanObstacles(s);

      // Waiting out a red light is not a lack of progress: counting it let a
      // long red trip the stuck-recovery on the first green frame. Being held
      // up by a parked car is, light or no light.
      if (s.waitingForTrafficLight && !s.blockedObstacle?.npcParked) ai.progressTimer = 0;

      this.applyPlayerAvoidance(s);
      if (this.startBypassesWhenBlocked(s)) continue;
      this.holdStopLineAndYieldToPedestrians(s);
      if (this.recoverFromDeadlock(s)) continue;
      this.startIntersectionTurn(s);

      // A turn takes over steering; an unfinished swerve does not carry into it.
      if (ai.isTurning) ai.laneShift = undefined;

      this.executeIntersectionTurn(s);
      this.completeTurnAndClearIntersection(s);
      this.limitSpeedForParkingAndRoadEnd(s);

      ai.holding = s.shouldStop || s.targetSpeed < 0.5 || s.lineStopDistance !== undefined;

      const reverseForRoom = this.applyBypassControl(s);
      this.integrateSpeed(s, reverseForRoom);
      this.driveStraightOrShift(s);
      this.startRoadEndUTurnIfNeeded(s);
    }


    this.holdOverlappingCars(startPoses, delta);
  }

  /** Crashed cars sit still with hazards on until the timer runs out. True means the car was crashed and the caller skips it. */
  private updateCrashedCar(car: VehicleInstance, delta: number): boolean {
    if (!car.isCrashed) return false;
      car.speed = 0;
      car.isBraking = true;
      car.turnSignal = 'hazard';
      car.crashTimer = Math.max(0, (car.crashTimer || 0) - delta);
      car.crashSpeechTimer = Math.max(0, (car.crashSpeechTimer || 0) - delta);

      // It stays where it is until its driver, out on the road, is back in.
      const driverOut = this.pedestrians.some((ped) => ped.isDriver && ped.vehicleId === car.id);
      if ((car.crashTimer || 0) <= 0 && !driverOut) {
        car.isCrashed = false;
        car.crashTimer = undefined;
        car.crashSpeech = undefined;
        car.crashSpeechTimer = undefined;
        car.turnSignal = 'none';
        car.isBraking = false;
      }
    return true;
  }

  private getOrCreateAi(car: VehicleInstance): NPCAIExtra {
    let ai = this.aiData.get(car.id);
    if (!ai) {
      ai = {
        roadType: 'vertical',
        roadCoord: this.gridX[0],
        direction: 'south',
        laneIndex: 0,
        routeRoadIds: [],
        routeIndex: 0,
        rerouteCooldown: 0,
        isTurning: false,
        turnProgress: 0,
        turnStartAngle: Math.PI / 2,
        turnTargetAngle: Math.PI / 2,
        targetRoadCoord: this.gridX[0],
        targetDirection: 'south',
        stuckTimer: 0,
        offroadTimer: 0,
        progressTimer: 0,
        lastX: car.x,
        lastY: car.y,
        activity: 'driving',
        driveTimer: 0,
        nextParkingIn: 30,
        parkingTimer: 0,
        abandonAfterParking: false,
      };
      this.aiData.set(car.id, ai);
    }
    return ai;
  }

  /** Parked cars idle; driving cars may plan, approach and pull into a parking bay. `skip` ends the car's update for this tick. */
  private updateParkingStage(car: VehicleInstance, ai: NPCAIExtra, delta: number): { skip: boolean; parkingDistance: number | undefined } {
    if (ai.activity === 'parked') {
      ai.parkingTimer = Math.max(0, ai.parkingTimer - delta);
      car.speed = 0;
      car.isBraking = true;
      car.npcParked = true;
      return { skip: true, parkingDistance: undefined };
    }
    ai.driveTimer += delta;
    if (ai.driveTimer >= ai.nextParkingIn && !ai.isTurning && !ai.laneShift && !ai.groundBypass) {
      this.planParkingStop(car, ai);
    }
    let parkingDistance: number | undefined;
    if (ai.parkingCoordinate !== undefined && !ai.isTurning) {
      const current = ai.roadType === 'vertical' ? car.y : car.x;
      parkingDistance = ai.direction === 'south' || ai.direction === 'east'
        ? ai.parkingCoordinate - current
        : current - ai.parkingCoordinate;
      const bayOffset = this.getParkingBayOffset(car, ai);
      // Signal and start pulling over early enough for the sideways
      // move, which only happens while rolling forward.
      const pullOverRoom = Math.abs(bayOffset) / MAX_LANE_SHIFT_SLOPE + 30;
      if (parkingDistance > 0 && parkingDistance < pullOverRoom + 60 && this.isParkingBayOccupied(car, ai, bayOffset)) {
        // Someone got there first: drive on rather than pull into them.
        ai.parkingCoordinate = undefined;
        if (ai.laneShift?.kind === 'park') ai.laneShift.released = true;
      } else if (!ai.laneShift && parkingDistance > 0 && parkingDistance < pullOverRoom) {
        ai.laneShift = { kind: 'park', targetId: '', offset: bayOffset, released: false };
        car.turnSignal = this.getShiftSignal(ai, bayOffset);
      }
      if (ai.laneShift?.kind === 'park' && !ai.laneShift.released) {
        const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
        const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
        const across = ai.roadType === 'vertical' ? car.x : car.y;
        if (Math.abs(across - (laneCoord + ai.laneShift.offset)) < 1.5 && Math.abs(car.speed) < 0.4) {
          this.beginParking(car, ai);
          return { skip: true, parkingDistance };
        }
      }
      if (parkingDistance < -60) {
        // Overshot the bay (held up by traffic): give up on this stop.
        ai.parkingCoordinate = undefined;
        if (ai.laneShift?.kind === 'park') ai.laneShift.released = true;
        parkingDistance = undefined;
      }
    }
    return { skip: false, parkingDistance };
  }

  private updateProgressAndReroute(car: VehicleInstance, ai: NPCAIExtra, delta: number) {
    const movementSinceLastTick = Math.hypot(car.x - ai.lastX, car.y - ai.lastY);
    ai.progressTimer = movementSinceLastTick < 0.2 ? ai.progressTimer + delta : 0;
    ai.rerouteCooldown = Math.max(0, ai.rerouteCooldown - delta);
    ai.lastX = car.x;
    ai.lastY = car.y;
    // Hysteresis: a blocked route may be reconsidered, but not every frame.
    // This is the traffic equivalent of a driver waiting for the next safe
    // gap instead of oscillating between two turns.
    if (
      ai.progressTimer > 1.4 &&
      ai.rerouteCooldown <= 0 &&
      ai.routeSourcePoiId &&
      ai.routeTargetPoiId
    ) {
      const blockedRoadIds = this.npcVehicles
        .filter((candidate) => candidate.id !== car.id && candidate.isCrashed)
        .map((candidate) => ai.routeRoadIds[Math.min(ai.routeIndex, Math.max(0, ai.routeRoadIds.length - 1))])
        .filter((roadId): roadId is string => Boolean(roadId));
      const alternative = this.cityMap.getRouteBetweenPois(
        ai.routeSourcePoiId,
        ai.routeTargetPoiId,
        blockedRoadIds,
        (edge) => {
          const road = this.cityMap.roads.find((candidate) => candidate.id === edge.roadId);
          if (!road) return 0;
          const occupancy = this.npcVehicles.filter((candidate) => {
            if (candidate.id === car.id || candidate.health <= 0) return false;
            return road.points.some((point) => Math.hypot(candidate.x - point.x, candidate.y - point.y) < 130);
          }).length;
          const crashed = this.npcVehicles.some((candidate) =>
            candidate.id !== car.id && candidate.isCrashed && road.points.some((point) => Math.hypot(candidate.x - point.x, candidate.y - point.y) < 150)
          );
          return occupancy * 24 + (crashed ? 12000 : 0);
        }
      );
      if (alternative.length > 0) {
        ai.routeRoadIds = alternative;
        ai.routeIndex = 0;
        ai.rerouteCooldown = 2.2;
      }
    }
  }

  /** 1. Off-Road Recovery: Check if shoved far off the road grid */
  private recoverOffRoad(s: TrafficStepState) {
    const { car, ai, delta } = s;
    let nearestRoadDist = 9999;
    let nearestIsVert = true;
    let nearestCoord = this.gridX[0];

    for (const gx of this.gridX) {
      const d = Math.abs(car.x - gx);
      if (d < nearestRoadDist) {
        nearestRoadDist = d;
        nearestIsVert = true;
        nearestCoord = gx;
      }
    }
    for (const gy of this.gridY) {
      const d = Math.abs(car.y - gy);
      if (d < nearestRoadDist) {
        nearestRoadDist = d;
        nearestIsVert = false;
        nearestCoord = gy;
      }
    }

    if (nearestRoadDist > 110 && !ai.groundBypass) {
      ai.offroadTimer += delta;
      if (ai.offroadTimer > 2.0) {
        // Adopt the nearest road, heading the way the car already faces; lane
        // keeping then drives it back instead of placing it there.
        ai.offroadTimer = 0;
        ai.isTurning = false;
        ai.isUTurn = false;
        ai.laneShift = undefined;
        ai.parkingCoordinate = undefined;
        ai.roadType = nearestIsVert ? 'vertical' : 'horizontal';
        ai.roadCoord = nearestCoord;
        ai.direction = nearestIsVert
          ? (Math.sin(car.angle) >= 0 ? 'south' : 'north')
          : (Math.cos(car.angle) >= 0 ? 'east' : 'west');
      }
    } else {
      ai.offroadTimer = 0;
    }
  }

  /** 2. Emergency Siren Yielding */
  private applySirenYield(s: TrafficStepState) {
    const { car, playerVehicle, sirenActive } = s;
    if (sirenActive && playerVehicle && !car.isSiren) {
      const distToEmergency = Math.hypot(playerVehicle.x - car.x, playerVehicle.y - car.y);
      if (distToEmergency < 260) {
        s.targetSpeed *= 0.35;
      }
    }
  }

  /** 3. Traffic Light Stop Detection (Before intersection) */
  private detectTrafficLightStop(s: TrafficStepState) {
    const { car, ai, config } = s;
    // 3. Traffic Light Stop Detection (Before intersection)
    if (car.isSiren || ai.isTurning) return;
    // Look far enough to brake for the line on a curve: a short fixed window
    // was less than the stopping distance, so cars stopped dead or overshot.
    const stoppingDistance = (60 * Math.max(0, car.speed) ** 2) / (2 * getPlanningBraking(config));
    let nearest = Infinity;
    for (const inter of this.cityMap.intersections) {
      if (inter.trafficControlled === false) continue;
      // Once the car has entered this junction, it must clear it even if
      // the new direction is red after a turn.
      if (ai.lastIntersectionId === inter.id) continue;
      const vertical = ai.roadType === 'vertical';
      // Two lanes per direction place the inner lane farther from the
      // road center, so check the road corridor.
      if (Math.abs(vertical ? car.x - inter.x : car.y - inter.y) >= 110) continue;
      const forward = ai.direction === 'south' || ai.direction === 'east' ? 1 : -1;
      const distAxis = (vertical ? inter.y - car.y : inter.x - car.x) * forward;
      const remaining = this.getStopLineDistance(car, ai, inter);
      if (remaining === null || remaining < -STOP_LINE_TOLERANCE || distAxis <= 0) continue;
      if (remaining >= Math.max(MIN_LIGHT_LOOKAHEAD, stoppingDistance + 60) || remaining >= nearest) continue;
      // The light a driver faces is named after the side they arrive from.
      const side = ai.direction === 'south' ? 'north'
        : ai.direction === 'north' ? 'south'
        : ai.direction === 'east' ? 'west'
        : 'east';
      const light = this.cityMap.trafficLights.find((t) => t.intersectionId === inter.id && t.direction === side);
      if (!light || light.state === 'green') {
        if (ai.committedLightId === inter.id) ai.committedLightId = undefined;
        continue;
      }
      if (ai.committedLightId === inter.id) continue;
      // Too close to stop on yellow even standing on the brake: drive through.
      const hardStop = (60 * Math.max(0, car.speed) ** 2) / (2 * config.braking);
      if (light.state === 'yellow' && car.speed > 1 && remaining < hardStop) {
        ai.committedLightId = inter.id;
        continue;
      }
      nearest = remaining;
    }
    if (nearest !== Infinity) {
      s.waitingForTrafficLight = true;
      s.lineStopDistance = Math.max(0, nearest);
    }
  }

  /** 4. Intersection Conflict Avoidance */
  private applyIntersectionYield(s: TrafficStepState) {
    const { car, ai } = s;
    // 4. Intersection Conflict Avoidance
    // Traffic lights control normal flow, but cars can still arrive during
    // phase changes or while another vehicle is completing a turn. Reserve
    // the crossing with a deterministic priority so perpendicular NPCs do
    // not enter the same junction at the same time.
    if (this.shouldYieldAtIntersection(car, ai, s.shouldStop || s.lineStopDistance !== undefined)) {
      const activeIntersection = this.getActiveIntersection(car, ai);
      if (activeIntersection) this.requestJunctionStop(s, activeIntersection.inter);
      else s.shouldStop = true;
    }
  }

  /** 5. Obstacle / Vehicle Distance Safe Braking */
  private scanObstacles(s: TrafficStepState) {
    const { car, ai, config, playerVehicle } = s;
    // 5. Obstacle / Vehicle Distance Safe Braking
                s.activeIntersection = this.getActiveIntersection(car, ai);
    if (!ai.isTurning) {
      // Look as far ahead as this car needs to stop: a fixed short range
      // left a car at cruise speed short of braking room behind a queue.
      const scanRange = Math.max(220, (60 * Math.max(0, car.speed) ** 2) / (2 * getPlanningBraking(config)) + 80);
      const allObstacles = this.vehicleIndex.queryRadius(car.x, car.y, scanRange);
      if (playerVehicle && Math.hypot(playerVehicle.x - car.x, playerVehicle.y - car.y) <= scanRange) {
        allObstacles.push(playerVehicle);
      }
      // The scan reacts to the first leader it finds, so it must be the
      // nearest one; the spatial hash returns neighbours in cell order.
      allObstacles.sort((first, second) =>
        Math.hypot(first.x - car.x, first.y - car.y) - Math.hypot(second.x - car.x, second.y - car.y)
      );
      for (const other of allObstacles) {
        if (other.id === car.id) continue;
        if (!other.isPlayer && other.health <= 0) continue;
        // A car left up on a bridge is no obstacle to the street below.
        if ((other.gradeLevel ?? 'ground') !== 'ground') continue;
        // Mid lane shift, only bodies that actually overlap across the
        // lane are in the way; the vehicle being passed is handled by
        // controlBypass.
        if (ai.laneShift && (other.id === ai.laneShift.targetId || !this.overlapsAcross(car, ai, other))) continue;

        // Perpendicular cars are governed by the intersection reservation
        // system. Treating them as a same-lane obstacle here made a car at
        // the stop line brake for a vehicle crossing in front of it, which
        // could freeze both approaches for an entire light cycle.
        const otherAi = other.isPlayer ? undefined : this.aiData.get(other.id);
        // Wrecks and abandoned cars stand anywhere: what counts is whether
        // their bodies are in the way, not which lane they are filed under.
        const sameTrafficLane = Boolean(
          otherAi && (otherAi.leftByPlayer
            ? this.overlapsAcross(car, ai, other)
            : this.areSameTrafficLane(ai, otherAi) || (other.isCrashed && this.overlapsAcross(car, ai, other)))
        ) || Boolean(
          other.isPlayer && Math.cos(other.angle - car.angle) > 0.35
        );
        if (!sameTrafficLane) {
          // An oncoming car waiting in its own lane on this same road -
          // going straight, not turning - crosses nobody's path. Treating
          // it as a junction conflict let an oncoming queue lock this
          // approach (and, at road ends, deadlock both directions).
          const oncomingSameRoad = Boolean(
            otherAi && !otherAi.isTurning && !ai.isTurning &&
              otherAi.roadType === ai.roadType &&
              otherAi.roadCoord === ai.roadCoord &&
              otherAi.direction !== ai.direction
          );
          const otherInConflictZone = Boolean(
            !oncomingSameRoad &&
            s.activeIntersection &&
            otherAi &&
            s.activeIntersection.approachDistance > -20 &&
            Math.hypot(other.x - s.activeIntersection.inter.x, other.y - s.activeIntersection.inter.y) < 105 &&
            Math.hypot(other.x - car.x, other.y - car.y) < 145 &&
            Math.abs(other.speed) < 1.0
          );
          if (otherInConflictZone) {
            s.blockedByTraffic = true;
            this.requestJunctionStop(s, s.activeIntersection!.inter);
          }
          continue;
        }

          const dx = other.x - car.x;
          const dy = other.y - car.y;
          const dist = Math.hypot(dx, dy);

        if (dist < scanRange && dist > 1) {
          const forwardX = Math.cos(car.angle);
          const forwardY = Math.sin(car.angle);
          const dot = (dx * forwardX + dy * forwardY) / dist;
          const playerInSameLane = !other.isPlayer || this.isPlayerInPath(car, ai, other);

          if (dot > 0.82 && playerInSameLane) {
            const otherConfig = VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan;
            // Bumper-to-bumper queue gap. The NPC value used to be shorter
            // than a car (bodies overlapping), so this snap and the spacing
            // pass (which wants half-lengths + 8) fought every frame.
            // Plus a margin that grows with speed: drivers keep more room
            // the faster they go, so a leader braking hard does not leave
            // the follower nowhere to stop.
            const safeFollowingDistance = other.isPlayer
              ? (config.length + otherConfig.length) * 0.5 + 24
              // A parked car is passed, not queued behind.
              : other.npcParked ? (config.length + otherConfig.length) * 0.5 + PARKED_PASS_ROOM
              : (config.length + otherConfig.length) * 0.5 + 12 + Math.max(0, car.speed) * 4;
            // A player closing in hard enough to count as a hit (physics.ts
            // uses the same 5.5 threshold to trigger crash damage) should
            // land one - not get dodged by the AI teleporting itself to a
            // clean gap every step, which made the player unable to ever
            // actually hit a car ahead of it.
            const isPlayerRam = other.isPlayer && TrafficAI.isClosingFast(other, car);
            if (dist < safeFollowingDistance && !isPlayerRam) {
              if (other.isPlayer) s.blockedByPlayer = true;
              s.blockedObstacle = other;
              if (other.isPlayer) {
                s.targetSpeed = Math.min(s.targetSpeed, Math.max(0, other.speed * 0.92));
              } else {
                // Inside the queue gap: stop hard. No position override -
                // teleporting the follower to the gap could jump it a car
                // length or more, and any residual overlap is the spacing
                // pass's job.
                s.shouldStop = true;
                if (car.speed > 0.5) s.emergencyBrake = true;
              }
              if (
                s.activeIntersection &&
                s.activeIntersection.approachDistance > -20 &&
                Math.hypot(other.x - s.activeIntersection.inter.x, other.y - s.activeIntersection.inter.y) < 105 &&
                Math.abs(other.speed) < 1.0
              ) {
                s.blockedByTraffic = true;
              }
              if (dist < 26 && !car.isHonking && Math.random() < 0.04) {
                car.isHonking = true;
                setTimeout(() => {
                  car.isHonking = false;
                }, 500);
              }
            } else if (!isPlayerRam) {
              // Follow on a stopping curve: match the leader's speed when
              // close, and only as fast as can still stop at the queue gap.
              const leaderSpeed = Math.max(0, other.speed || 0);
              const room = dist - safeFollowingDistance - Math.max(0, car.speed);
              // Match the leader exactly: a fraction of its speed compounds
              // down a platoon and slowed every queue behind the first car.
              s.targetSpeed = Math.min(s.targetSpeed, leaderSpeed + getStoppingCurveSpeed(config, room));
              const closingSpeed = Math.max(0, car.speed - leaderSpeed);
              if (closingSpeed > 0.5 && room < (60 * closingSpeed ** 2) / (2 * config.braking * 0.72)) s.emergencyBrake = true;
            }
            break;
          }
        }
      }
    }
  }

  private applyPlayerAvoidance(s: TrafficStepState) {
    const { car, ai, config, playerVehicle } = s;
    // The player can stop inside the conflict zone and is not required to
    // follow NPC lane rules. After a short wait, use a safe low-speed ground
    // detour instead of making the whole approach queue forever.
    const playerBlocksActiveIntersection = Boolean(
      !ai.isTurning &&
      s.activeIntersection &&
      playerVehicle &&
      !playerVehicle.isCrashed &&
      Math.abs(playerVehicle.speed) < 0.8 &&
      s.activeIntersection.approachDistance > -20 &&
      Math.hypot(playerVehicle.x - s.activeIntersection.inter.x, playerVehicle.y - s.activeIntersection.inter.y) < 120
    );
    if (playerBlocksActiveIntersection) {
      s.blockedByPlayer = true;
      this.requestJunctionStop(s, s.activeIntersection!.inter);
    }

    // Dedicated player following controller. It works independently of the
    // short-radius obstacle scan, so a stopped player is caught early enough
    // for the NPC to settle behind the bumper rather than tap it first.
    if (ai.laneShift?.kind === 'evade' && !ai.laneShift.released && (!playerVehicle || playerVehicle.id !== ai.laneShift.targetId)) {
      ai.laneShift.released = true;
    }
    if (playerVehicle && !ai.isTurning) {
      const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
      const playerDx = playerVehicle.x - car.x;
      const playerDy = playerVehicle.y - car.y;
      // Judge the player in the lane's frame, not the body's: mid-swerve
      // the body is yawed, which would swing a head-on threat out of the
      // "same lane" window and cancel the braking.
      const forwardX = Math.cos(lane.angle);
      const forwardY = Math.sin(lane.angle);
      const aheadDistance = playerDx * forwardX + playerDy * forwardY;
      const sameLane = this.isPlayerInPath(car, ai, playerVehicle);
      const headingOpposition = Math.cos(playerVehicle.angle - lane.angle);
      const isHeadOnThreat = sameLane && aheadDistance > 0 && aheadDistance < 240 && headingOpposition < -0.65;

      if (isHeadOnThreat) {
        // Emergency response: full braking plus, room permitting, one
        // committed swerve toward the kerb. Contact, if it still happens,
        // is left to physics.
        s.targetSpeed = 0;
        s.shouldStop = true;
        s.emergencyBrake = true;
        s.blockedByPlayer = true;
        if (!ai.laneShift) this.beginEvasion(car, ai, playerVehicle);
      }
      if (ai.laneShift?.kind === 'evade' && !ai.laneShift.released && ai.laneShift.targetId === playerVehicle.id) {
        // Hold the swerve until the threat has passed alongside or turned
        // away, then ease back into the lane.
        const threatPassed = aheadDistance < -(config.length + (VEHICLE_CONFIGS[playerVehicle.type] || VEHICLE_CONFIGS.sedan).length) * 0.5;
        if (threatPassed || (!isHeadOnThreat && aheadDistance > 260) || headingOpposition > -0.3) {
          ai.laneShift.released = true;
        }
      }

      const playerConfig = VEHICLE_CONFIGS[playerVehicle.type] || VEHICLE_CONFIGS.sedan;
      const safeGap = (config.length + playerConfig.length) * 0.5 + 24;
      const stoppingDistance = (60 * Math.max(0, car.speed) ** 2) / (2 * getPlanningBraking(config));
      const followRange = Math.max(210, safeGap + stoppingDistance + 40);
      const playerClosingFast = TrafficAI.isClosingFast(playerVehicle, car);
      // Passing or swerving past the player: following rules do not apply
      // once the bodies no longer overlap across the lane.
      const followPlayer = !(ai.laneShift && (
        (ai.laneShift.kind === 'bypass' && ai.laneShift.targetId === playerVehicle.id && !ai.laneShift.released) ||
        !this.overlapsAcross(car, ai, playerVehicle)
      ));

      if (followPlayer && !isHeadOnThreat && !playerClosingFast && sameLane && aheadDistance > 0 && aheadDistance < followRange) {
        // Brake along a stopping curve: the fastest speed from which
        // service braking can still settle at safeGap behind the player.
        // Seeing the player only at the old fixed 210 range left a car at
        // cruise speed several hundred units short of the room it needs
        // to stop, so it ploughed into a stopped player. This is a speed
        // target only, so following a moving player stays smooth.
        const room = aheadDistance - safeGap - Math.max(0, car.speed);
        s.targetSpeed = Math.min(s.targetSpeed, Math.max(0, playerVehicle.speed * 0.92) + getStoppingCurveSpeed(config, room));
        // Closing on a slower player too fast for service braking to stop
        // in the room left: stand on the brake, as a driver would.
        const closingSpeed = Math.max(0, car.speed - Math.max(0, playerVehicle.speed));
        const serviceStoppingDistance = (60 * closingSpeed ** 2) / (2 * config.braking * 0.72);
        if (closingSpeed > 0.5 && room < serviceStoppingDistance) s.emergencyBrake = true;
      }

      if (sameLane && aheadDistance < 0 && aheadDistance > -200 && playerClosingFast) {
        // Rammed from behind: a real driver cannot dodge sideways in time.
        // Lean on the horn and keep driving rather than braking into it.
        TrafficAI.honk(car, 700);
      }

      if (followPlayer && !isHeadOnThreat && sameLane && aheadDistance > 0 && aheadDistance < 210) {
        if (playerClosingFast) {
          // The player is backing into the NPC. There is nowhere sensible
          // to swerve to from a standstill-speed queue: sound the horn,
          // stop, and leave any contact to physics.
          s.targetSpeed = 0;
          s.shouldStop = true;
          s.blockedByPlayer = true;
          TrafficAI.honk(car, 700);
        } else {
          s.blockedByPlayer = true;
          s.blockedObstacle = playerVehicle;
          // One frame's worth of coasting at the car's current speed can
          // cross straight through a gap that still looked safe when this
          // frame started (world units move ~car.speed per frame).
          const projectedAheadDistance = aheadDistance - Math.max(0, car.speed);
          if (projectedAheadDistance <= safeGap && Math.abs(playerVehicle.speed) < 0.5) {
            // Last resort for a stationary player only, e.g. a car that
            // spawned or turned in too close to stop on the curve above:
            // stand on the brake, and stop dead only at the bumper. The car
            // is never repositioned relative to the player.
            s.shouldStop = true;
            s.emergencyBrake = true;
            const bumperGap = aheadDistance - (config.length + playerConfig.length) * 0.5;
            if (bumperGap - Math.max(0, car.speed) * 60 * s.delta < PLAYER_LANE_MARGIN) car.speed = 0;
          }
        }
      }
    }
  }

  /** True when a ground bypass started and the car is done for this tick. */
  private startBypassesWhenBlocked(s: TrafficStepState): boolean {
    const { car, ai, playerVehicle } = s;
    if (s.blockedObstacle && !s.activeIntersection && ai.progressTimer > 0.45) {
      this.startBypass(car, ai, s.blockedObstacle, playerVehicle);
    }
    if (s.blockedByPlayer && s.activeIntersection && ai.progressTimer > 2.5) {
      if (this.startGroundBypass(car, ai, s.activeIntersection.inter)) return true;
    }
    return false;
  }

  /** Stop-line braking, then 6. Pedestrian Safety Braking */
  private holdStopLineAndYieldToPedestrians(s: TrafficStepState) {
    const { car, ai, config } = s;
    if (s.lineStopDistance !== undefined && !ai.isTurning) {
      const room = s.lineStopDistance;
      if (room <= 1) {
        s.shouldStop = true;
        car.speed = Math.min(car.speed, 0);
      } else {
        const curve = STOP_LINE_CREEP_SPEED + getStoppingCurveSpeed(config, room);
        s.targetSpeed = Math.min(s.targetSpeed, curve);
        if (car.speed > curve + 0.5) s.emergencyBrake = true;
      }
    }

    // 6. Pedestrian Safety Braking
    const stoppingDistance = (60 * Math.max(0, car.speed) ** 2) / (2 * getPlanningBraking(config));
    const crossingReach = config.length / 2 + stoppingDistance + 30;
    for (const ped of this.pedestrianIndex.queryRadius(car.x, car.y, Math.max(55, crossingReach))) {
      if (ped.state === 'indoors') continue;
      const pdx = ped.x - car.x;
      const pdy = ped.y - car.y;
      const pDist = Math.hypot(pdx, pdy);

      if (pDist < 50) {
        const forwardX = Math.cos(car.angle);
        const forwardY = Math.sin(car.angle);
        const dot = (pdx * forwardX + pdy * forwardY) / pDist;

        if (dot > 0.8) {
          s.shouldStop = true;
          break;
        }
      }

      // Someone on a crossing ahead, or lying in the road, is braked for from
      // stopping distance: the short range above is far too late at road speed.
      if (ped.state === 'ragdoll' || (ped.crosswalk && ped.state === 'walking' && !ai.isTurning)) {
        const ahead = pdx * Math.cos(car.angle) + pdy * Math.sin(car.angle);
        const aside = Math.abs(-pdx * Math.sin(car.angle) + pdy * Math.cos(car.angle));
        if (ahead > 0 && ahead < crossingReach && aside < config.width / 2 + 16) {
          const curve = getStoppingCurveSpeed(config, ahead - config.length / 2 - 18);
          s.targetSpeed = Math.min(s.targetSpeed, curve);
          if (car.speed > curve + 0.5) s.emergencyBrake = true;
        }
      }
    }
  }

  /** Stuck recovery. True means the car is done for this tick. */
  private recoverFromDeadlock(s: TrafficStepState): boolean {
    const { car, ai, delta } = s;
    // Recover from a genuine deadlock without breaking a normal red-light
    // queue. A traffic phase is shorter than this timeout, so a car that has
    // waited through a full phase is safe to re-seed behind the stop line.
    // Every other reader of cityMap.intersections filters out uncontrolled
    // landmarks (roundabouts, T-junctions) since NPCs never queue at them;
    // this one didn't, so a map with more landmark markers than signalled
    // crossings made most of the road network "near an intersection" and
    // gave cars a 12s stuck tolerance almost everywhere instead of 2.5s.
    const nearIntersection = this.cityMap.intersections.some(
      (inter) => inter.trafficControlled !== false && Math.hypot(inter.x - car.x, inter.y - car.y) < 150
    );
    if (ai.progressTimer > 0.75 && !ai.isTurning) {
      ai.stuckTimer += delta;
      const stuckLimit = nearIntersection ? 12 : 2.5;
      if (
        ai.progressTimer > stuckLimit &&
        (!s.waitingForTrafficLight || ai.progressTimer > 18)
      ) {
        ai.stuckTimer = 0;
        if (ai.laneShift) {
          // Never snap a car that is beside an obstacle back into its
          // lane; drop the manoeuvre and let it ease back on its own.
          ai.laneShift.released = true;
          ai.laneShift.reversing = false;
          ai.progressTimer = 0;
          return true;
        }
        const activeIntersection = this.getActiveIntersection(car, ai);
        if (activeIntersection) {
          const ownerId = this.intersectionReservations.get(activeIntersection.inter.id);
          if (ownerId && ownerId !== car.id) {
            const owner = this.npcVehicles.find((candidate) => candidate.id === ownerId && candidate.health > 0);
            const ownerAi = owner ? this.aiData.get(owner.id) : undefined;
            const ownerInJunction = Boolean(
              owner && ownerAi &&
                ((ownerAi.isTurning && ownerAi.lastIntersectionId === activeIntersection.inter.id) ||
                  Math.hypot(owner.x - activeIntersection.inter.x, owner.y - activeIntersection.inter.y) < 60)
            );

            const ownerBlocked = Boolean(owner && Math.abs(owner.speed) <= 0.6);
            if (ownerInJunction && !ownerBlocked && ai.progressTimer < stuckLimit) {
              ai.stuckTimer = 11.5;
              return true;
            }
            // If the reservation owner itself is stopped in the conflict
            // zone, release it so one vehicle can escape instead of making
            // both approaches wait forever.
            this.intersectionReservations.delete(activeIntersection.inter.id);
            this.intersectionReservationAge.delete(activeIntersection.inter.id);
          }
        }

        // Recovery only frees the reservation and restarts the timers: lane
        // keeping brings the car back, and nothing is moved by hand.
        ai.progressTimer = 0;
        ai.stuckTimer = 0;
        ai.lastX = car.x;
        ai.lastY = car.y;
      }
    } else {
      ai.stuckTimer = 0;
    }
    return false;
  }

  /** 7. Intersection Turning Navigation & Lane Handover */
  private startIntersectionTurn(s: TrafficStepState) {
    const { car, ai } = s;
    // 7. Intersection Turning Navigation & Lane Handover
    if (!ai.isTurning && !s.shouldStop && s.lineStopDistance === undefined) {
      for (const inter of this.cityMap.intersections) {
        if (inter.trafficControlled === false) continue;
        // Measured along the lane: by straight-line distance a car in the
        // outer lane decided after it had passed the lane it was turning into,
        // and backed up along the arc to reach it.
        const heading = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex).angle;
        const toX = inter.x - car.x;
        const toY = inter.y - car.y;
        const along = toX * Math.cos(heading) + toY * Math.sin(heading);
        const across = Math.abs(-toX * Math.sin(heading) + toY * Math.cos(heading));

        // Check if right at intersection entrance
        if (along > 0 && along < TURN_DECISION_DISTANCE && across < 110 && ai.lastIntersectionId !== inter.id) {
          ai.lastIntersectionId = inter.id;

          const routeTurn = this.getRouteTurn(ai, inter);
          const roll = routeTurn === null ? Math.random() : routeTurn ? 0.1 : 0.5;
          if (roll < 0.32) {
            // Decide Turn: Left or Right
            const isRightTurn = roll < 0.16;
            const turnResult = this.calculateIntersectionTurn(
              inter,
              ai.roadType,
              ai.direction,
              isRightTurn,
              ai.laneIndex
            );

            // Never stop inside the junction to wait for the arc: a car that
            // cannot turn right now simply carries on straight.
            if (turnResult && this.isIntersectionTurnClear(car, inter, turnResult)) {
              ai.isTurning = true;
              ai.turnProgress = 0;
              ai.turnStartPos = { x: car.x, y: car.y };
              ai.turnEndPos = turnResult.endPos;
              ai.turnControlPos = turnResult.controlPos;
              ai.turnStartAngle = car.angle;
              ai.turnTargetAngle = turnResult.targetAngle;
              ai.targetRoadCoord = turnResult.targetRoadCoord;
              ai.targetDirection = turnResult.targetDirection;
              car.turnSignal = isRightTurn ? 'right' : 'left';
              this.intersectionReservations.set(inter.id, car.id);
              this.intersectionReservationAge.set(inter.id, 0);
              // Commit to the turn before the car reaches the Bezier arc,
              // giving the normal brake integrator time to shed speed.
              s.targetSpeed = Math.min(s.targetSpeed, 8);
            } else {
              car.turnSignal = 'none';
            }
          } else {
            // Straight
            car.turnSignal = 'none';
          }
          break;
        }
      }
    }
  }

  /**
   * A junction turn is started only when the junction is this car's: nobody
   * else holds it, no crossing or oncoming car is in it or rolling into it,
   * and nothing stands on the arc.
   */
  private isIntersectionTurnClear(
    car: VehicleInstance,
    inter: Intersection,
    plan: { endPos: { x: number; y: number }; controlPos: { x: number; y: number }; targetAngle: number }
  ) {
    const owner = this.intersectionReservations.get(inter.id);
    if (owner && owner !== car.id) return false;
    // The arc must lead forwards from where the car is.
    const ahead = (plan.controlPos.x - car.x) * Math.cos(car.angle) + (plan.controlPos.y - car.y) * Math.sin(car.angle);
    if (ahead < 8) return false;
    const contested = this.npcVehicles.some((other) => {
      if (other.id === car.id || other.health <= 0 || other.npcParked) return false;
      if (Math.cos(other.angle - car.angle) > 0.7 && !this.aiData.get(other.id)?.isTurning) {
        // Followers in this car's own lane are no obstacle to the turn; one
        // coming up in the neighbouring lane would meet the arc.
        return this.isInNeighbouringLaneNearby(car, other);
      }
      const dx = inter.x - other.x;
      const dy = inter.y - other.y;
      const inside = Math.abs(dx) < inter.size / 2 && Math.abs(dy) < inter.size / 2;
      const rollingIn = other.speed > 1 && Math.hypot(dx, dy) < JUNCTION_CLAIM_DISTANCE
        && dx * Math.cos(other.angle) + dy * Math.sin(other.angle) > 0;
      return inside || rollingIn;
    });
    if (contested) return false;
    return this.isArcClear(car, cornerPath({ x: car.x, y: car.y }, plan.controlPos, plan.endPos));
  }

  private isInNeighbouringLaneNearby(car: VehicleInstance, other: VehicleInstance) {
    const widths = (VEHICLE_CONFIGS[car.type] || VEHICLE_CONFIGS.sedan).width
      + (VEHICLE_CONFIGS[other.type] || VEHICLE_CONFIGS.sedan).width;
    const dx = other.x - car.x;
    const dy = other.y - car.y;
    const aside = Math.abs(-dx * Math.sin(car.angle) + dy * Math.cos(car.angle));
    return aside >= widths / 2 && aside < 80 && Math.hypot(dx, dy) < 160;
  }

  /** Whether the car's body, posed along a turning arc, clears every other car. */
  private isArcClear(car: VehicleInstance, path: TurnPath) {
    return [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1].every((t) => {
      const point = path(t);
      const pose: BodyPose = { x: point.x, y: point.y, angle: Math.atan2(point.dy, point.dx), type: car.type };
      return !this.npcVehicles.some((other) =>
        other.id !== car.id && other.health > 0 &&
        Math.hypot(other.x - pose.x, other.y - pose.y) < 160 &&
        getBodyClearance(pose, other) < 8
      );
    });
  }

  /** 8. Execute Smooth Bezier Intersection Turn */
  private executeIntersectionTurn(s: TrafficStepState) {
    const { car, ai, delta } = s;
    // 8. Execute Smooth Bezier Intersection Turn
    if (ai.isTurning && ai.turnStartPos && ai.turnEndPos && ai.turnControlPos) {
      // The same cap governs every model, so buses and sport coupes do not
      // slide around corners alike.
      s.targetSpeed = Math.min(s.targetSpeed, ai.isUTurn ? U_TURN_SPEED : JUNCTION_TURN_SPEED);
      // The arc is driven at the car's own speed, like any other stretch of
      // road; a rate unrelated to its length made cars lurch in and out of turns.
      const speed = s.shouldStop ? Math.max(0, car.speed) : Math.max(MIN_TURN_SPEED, car.speed);
      const path = ai.isUTurn
        ? uTurnPath(ai.turnStartPos, ai.turnEndPos, ai.turnStartAngle)
        : cornerPath(ai.turnStartPos, ai.turnControlPos, ai.turnEndPos);
      // In small slices: the pace changes quickly where one leg is short.
      for (let slice = 0; slice < TURN_SLICES; slice += 1) {
        const point = path(Math.min(1, ai.turnProgress));
        ai.turnProgress += (speed * 60 * delta) / TURN_SLICES / Math.max(40, Math.hypot(point.dx, point.dy));
      }

      if (ai.turnProgress >= 1.0) {
        // Completed turn: transfer directly to destination lane
        ai.isTurning = false;
        // This tick's travel is spent finishing the arc.
        s.turnCompleted = true;
        car.x = ai.turnEndPos.x;
        car.y = ai.turnEndPos.y;
        car.angle = ai.turnTargetAngle;
        car.turnSignal = 'none';

        if (ai.isUTurn) {
          ai.isUTurn = false;
          ai.direction = ai.targetDirection;
        } else {
          ai.roadType = ai.roadType === 'vertical' ? 'horizontal' : 'vertical';
          ai.roadCoord = ai.targetRoadCoord;
          ai.direction = ai.targetDirection;
          // A parking stop planned on the previous road means nothing here.
          ai.parkingCoordinate = undefined;
          ai.routeIndex = Math.min(ai.routeRoadIds.length, ai.routeIndex + 1);
          if (ai.routeIndex >= ai.routeRoadIds.length - 1 && ai.routeTargetPoiId) {
            const nextPoi = this.cityMap.pois[(Number(car.id.replace(/\D/g, '')) + ai.routeIndex + 3) % this.cityMap.pois.length];
            if (nextPoi) {
              ai.routeSourcePoiId = ai.routeTargetPoiId;
              ai.routeTargetPoiId = nextPoi.id;
              ai.routeRoadIds = this.cityMap.getRouteBetweenPois(ai.routeSourcePoiId, ai.routeTargetPoiId);
              ai.routeIndex = 0;
            }
          }
        }
      } else {
        const point = path(ai.turnProgress);
        car.x = point.x;
        car.y = point.y;
        // The body points where it is going.
        if (Math.hypot(point.dx, point.dy) > 1e-3) car.angle = Math.atan2(point.dy, point.dx);
      }
    }
  }

  private completeTurnAndClearIntersection(s: TrafficStepState) {
    const { car, ai } = s;
    // Defensive turn completion: a contact correction or an interrupted
    // frame must never leave an AI record with progress past 1.0 while the
    // car is still marked as turning. Such a record skips normal movement
    // forever and looks like a parked car at the corner.
    if (ai.isTurning && ai.turnProgress >= 1) {
      ai.isTurning = false;
      if (ai.turnEndPos) {
        car.x = ai.turnEndPos.x;
        car.y = ai.turnEndPos.y;
      }
      car.angle = ai.turnTargetAngle;
      car.turnSignal = 'none';
      if (ai.isUTurn) {
        ai.isUTurn = false;
      } else {
        ai.roadType = ai.roadType === 'vertical' ? 'horizontal' : 'vertical';
        ai.roadCoord = ai.targetRoadCoord;
        ai.parkingCoordinate = undefined;
      }
      ai.direction = ai.targetDirection;
    }

    // Clear intersection trigger once safely past
    if (ai.lastIntersectionId && !ai.isTurning) {
      const inter = this.cityMap.intersections.find((i) => i.id === ai.lastIntersectionId);
      if (inter && Math.hypot(inter.x - car.x, inter.y - car.y) > inter.size / 2 + CROSSWALK_DEPTH + 24) {
        ai.lastIntersectionId = undefined;
      }
    }
  }

  private limitSpeedForParkingAndRoadEnd(s: TrafficStepState) {
    const { car, ai, config } = s;
    if (ai.laneShift?.kind === 'park' && !ai.laneShift.released && s.parkingDistance !== undefined) {
      // Roll to a stop at the bay, slowly enough to complete the pull-in.
      s.targetSpeed = Math.min(s.targetSpeed, 1.2 + getStoppingCurveSpeed(config, s.parkingDistance));
      const lane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);
      const across = ai.roadType === 'vertical' ? car.x : car.y;
      const laneCoord = ai.roadType === 'vertical' ? lane.x! : lane.y!;
      if (Math.abs(across - (laneCoord + ai.laneShift.offset)) < 1.5) s.shouldStop = true;
    }

    // Approaching the capped end of an arterial: slow to a crawl on a
    // stopping curve so the turnaround below happens at walking pace. At
    // cruise speed the lane-keeping controller swung the U-turn wide, past
    // the end of the asphalt, and the spacing pass shoved the queue behind
    // it further off the road.
    if (!ai.isTurning) {
      const roadEndDistance = this.getRoadEndDistance(car, ai);
      if (roadEndDistance !== undefined) {
        const room = roadEndDistance - ROAD_END_TURN_DISTANCE;
        s.targetSpeed = Math.min(s.targetSpeed, ROAD_END_CRAWL_SPEED + getStoppingCurveSpeed(config, room));
        // Too fast to make the turn point on service braking: brake hard
        // rather than sail past the end of the asphalt.
        const excess = Math.max(0, car.speed - ROAD_END_CRAWL_SPEED);
        if (excess > 0.5 && room < (60 * excess ** 2) / (2 * config.braking * 0.72)) s.emergencyBrake = true;
        // Hold back while someone else is turning round just ahead.
        if (roadEndDistance < ROAD_END_TURN_DISTANCE + 110 && this.isUTurnInProgressAhead(car, ai)) s.shouldStop = true;
        // Cars take the end of a road one at a time: whoever is behind waits
        // well short of the turn point, out of the leader's arc. Side by side
        // there, each stood on the other's arc.
        if (roadEndDistance < ROAD_END_QUEUE_RANGE && this.isBehindAtRoadEnd(car, ai, roadEndDistance)) {
          const holdRoom = roadEndDistance - ROAD_END_HOLD_DISTANCE;
          s.targetSpeed = Math.min(s.targetSpeed, getStoppingCurveSpeed(config, holdRoom));
          if (holdRoom < 4) s.shouldStop = true;
          if (car.speed > 0.5 && holdRoom < (60 * car.speed ** 2) / (2 * config.braking * 0.72)) s.emergencyBrake = true;
        }
        // At the turn point with the arc occupied: wait for a gap.
        if (room < 4 && !this.mayStartUTurn(car, ai, this.planRoadEndUTurn(car, ai))) {
          ai.uTurnWait = (ai.uTurnWait ?? 0) + s.delta;
          s.shouldStop = true;
        }
      }
    }
  }

  private applyBypassControl(s: TrafficStepState): boolean {
    const { car, ai, playerVehicle, cruiseSpeed } = s;
    let reverseForRoom = false;
    if (ai.laneShift?.kind === 'bypass' && !ai.laneShift.released && !ai.isTurning) {
      const bypassControl = this.controlBypass(car, ai, cruiseSpeed, playerVehicle);
      if (bypassControl === 'reverse') reverseForRoom = true;
      else s.targetSpeed = Math.min(s.targetSpeed, bypassControl);
    }
    return reverseForRoom;
  }

  /** 9. Speed Integration. */
  private integrateSpeed(s: TrafficStepState, reverseForRoom: boolean) {
    const { car, config, delta } = s;
    const speedBeforeIntegration = car.speed;
    if (reverseForRoom && !s.shouldStop) {
      // Creep back at walking pace to make room to pull out.
      car.speed = Math.max(-BYPASS_REVERSE_SPEED, integrateVehicleSpeed(car.speed, config, { reverse: true }, delta));
    } else {
      car.speed = integrateVehicleSpeed(car.speed, config, s.emergencyBrake
        ? { brake: true }
        : { targetSpeed: s.shouldStop ? 0 : s.targetSpeed }, delta);
    }
    if (s.lineStopDistance !== undefined) {
      car.speed = Math.min(car.speed, s.lineStopDistance / Math.max(delta * 60, 1e-3));
    }
    car.isBraking = s.shouldStop || car.speed < speedBeforeIntegration - 0.01;
    car.isReversing = car.speed < -0.3;
  }

  /** 10. Straight Road Driving & Active Lane-Centering */
  private driveStraightOrShift(s: TrafficStepState) {
    const { car, ai, delta } = s;
    if (s.turnCompleted) return;
    if (!ai.isTurning && ai.laneShift) {
      this.driveLaneShift(car, ai, delta);
    } else if (!ai.isTurning) {
      const targetLane = this.getTargetLane(ai.roadType, ai.roadCoord, ai.direction, ai.laneIndex);

      // Integrate forward motion along current heading
      const vx = Math.cos(car.angle) * car.speed;
      const vy = Math.sin(car.angle) * car.speed;
      car.x += vx * 60 * delta;
      car.y += vy * 60 * delta;

      // Active Lane Keeping Controller. The sideways step is bounded by how
      // fast the car is rolling, so a car far off its lane drives back to it
      // instead of sliding there.
      const maxLateral = Math.max(MIN_LANE_RETURN_SPEED, Math.abs(car.speed) * 60 * MAX_LANE_SHIFT_SLOPE) * delta;
      const error = ai.roadType === 'vertical' ? targetLane.x! - car.x : targetLane.y! - car.y;
      const step = Math.max(-maxLateral, Math.min(maxLateral, error * Math.min(1.0, 4.0 * delta)));
      if (ai.roadType === 'vertical') car.x += step;
      else car.y += step;
      // Align heading
      const diff = Math.atan2(Math.sin(targetLane.angle - car.angle), Math.cos(targetLane.angle - car.angle));
      car.angle += diff * Math.min(1.0, 4.8 * delta);
    }
  }

  private startRoadEndUTurnIfNeeded(s: TrafficStepState) {
    const { car, ai } = s;
    if (!ai.isTurning) {
      const roadEndDistance = this.getRoadEndDistance(car, ai);
      // One car at a time: two arcs from neighbouring lanes cross each other.
      if (roadEndDistance !== undefined && roadEndDistance < ROAD_END_TURN_DISTANCE && !this.isUTurnInProgressAhead(car, ai)) {
        const plan = this.planRoadEndUTurn(car, ai);
        if (this.mayStartUTurn(car, ai, plan)) this.beginRoadEndUTurn(car, ai, plan);
      }
    }
  }


  // Calculate Turn Path through Intersection
  private calculateIntersectionTurn(
    inter: Intersection,
    currentRoadType: 'vertical' | 'horizontal',
    currentDirection: TrafficDirection,
    isRightTurn: boolean,
    laneIndex: 0 | 1 = 0
  ): {
    endPos: { x: number; y: number };
    controlPos: { x: number; y: number };
    targetAngle: number;
    targetRoadCoord: number;
    targetDirection: TrafficDirection;
  } | null {
    const gx = inter.x;
    const gy = inter.y;
    const off = this.laneOffset + laneIndex * this.laneSpacing;
    // The arc must end beyond its control point, or the car backs up to
    // finish a turn into the outer lane.
    const reach = Math.max(68, off + 30);

    if (currentRoadType === 'vertical') {
      if (currentDirection === 'south') {
        if (isRightTurn) {
          // South -> West
          return {
            endPos: { x: gx - reach, y: gy - off },
            controlPos: { x: gx + off, y: gy - off },
            targetAngle: Math.PI,
            targetRoadCoord: gy,
            targetDirection: 'west',
          };
        } else {
          // South -> East
          return {
            endPos: { x: gx + reach, y: gy + off },
            controlPos: { x: gx + off, y: gy + off },
            targetAngle: 0,
            targetRoadCoord: gy,
            targetDirection: 'east',
          };
        }
      } else {
        // north
        if (isRightTurn) {
          // North -> East
          return {
            endPos: { x: gx + reach, y: gy + off },
            controlPos: { x: gx - off, y: gy + off },
            targetAngle: 0,
            targetRoadCoord: gy,
            targetDirection: 'east',
          };
        } else {
          // North -> West
          return {
            endPos: { x: gx - reach, y: gy - off },
            controlPos: { x: gx - off, y: gy - off },
            targetAngle: Math.PI,
            targetRoadCoord: gy,
            targetDirection: 'west',
          };
        }
      }
    } else {
      // horizontal
      if (currentDirection === 'east') {
        if (isRightTurn) {
          // East -> South
          return {
            endPos: { x: gx + off, y: gy + reach },
            controlPos: { x: gx + off, y: gy + off },
            targetAngle: Math.PI / 2,
            targetRoadCoord: gx,
            targetDirection: 'south',
          };
        } else {
          // East -> North
          return {
            endPos: { x: gx - off, y: gy - reach },
            controlPos: { x: gx - off, y: gy + off },
            targetAngle: -Math.PI / 2,
            targetRoadCoord: gx,
            targetDirection: 'north',
          };
        }
      } else {
        // west
        if (isRightTurn) {
          // West -> North
          return {
            endPos: { x: gx - off, y: gy - reach },
            controlPos: { x: gx - off, y: gy - off },
            targetAngle: -Math.PI / 2,
            targetRoadCoord: gx,
            targetDirection: 'north',
          };
        } else {
          // West -> South
          return {
            endPos: { x: gx + off, y: gy + reach },
            controlPos: { x: gx + off, y: gy - off },
            targetAngle: Math.PI / 2,
            targetRoadCoord: gx,
            targetDirection: 'south',
          };
        }
      }
    }
  }

  public updatePedestrians(delta: number, playerX: number, playerY: number, playerHonking: boolean, playerVehicle?: VehicleInstance | null,
    playerRide?: VehicleInstance['type'] | null) {
    this.pedestrianAI.updatePedestrians(delta, playerX, playerY, playerHonking, playerVehicle, playerRide);
  }
}
