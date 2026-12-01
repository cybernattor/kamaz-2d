export type TrafficDirection = 'north' | 'south' | 'east' | 'west';

export interface NPCAIExtra {
  roadType: 'vertical' | 'horizontal';
  roadCoord: number; // gx or gy coordinate
  direction: TrafficDirection;
  laneIndex: 0 | 1;
  routeRoadIds: string[];
  routeIndex: number;
  rerouteCooldown: number;
  routeSourcePoiId?: string;
  routeTargetPoiId?: string;
  isTurning: boolean;
  /** The active turn is a U-turn at a capped arterial end: same road, opposite direction. */
  isUTurn?: boolean;
  /**
   * Stopped (or stopping) for an ordinary traffic reason this frame: a red
   * light, a leader in the queue, a yield. Nobody overtakes a car waiting in
   * a queue.
   */
  holding?: boolean;
  /** Too close to stop when this junction's light turned yellow: drive through. */
  committedLightId?: string;
  /** The player's former car: it stands where they left it and has no driver. */
  leftByPlayer?: boolean;
  /** Seconds spent waiting at a road end for room to swing round. */
  uTurnWait?: number;
  /** Seconds the overlap pass has kept this car from moving. */
  heldTimer?: number;
  /** While positive, crossing bodies do not hold the car (junction deadlock release). */
  escapeTimer?: number;
  turnStartPos?: { x: number; y: number };
  turnEndPos?: { x: number; y: number };
  turnControlPos?: { x: number; y: number };
  turnStartAngle: number;
  turnTargetAngle: number;
  targetRoadCoord: number;
  targetDirection: TrafficDirection;
  turnProgress: number;
  lastIntersectionId?: string;
  stuckTimer: number;
  offroadTimer: number;
  progressTimer: number;
  lastX: number;
  lastY: number;
  groundBypass?: {
    intersectionId: string;
    waypoints: Array<{ x: number; y: number }>;
    waypointIndex: number;
    /** Seconds the detour path has been blocked. */
    blockedTime?: number;
  };
  /**
   * A sideways shift from the lane centre, driven like a real lane change
   * (see driveLaneShift): an emergency swerve toward the kerb for a head-on
   * threat, or a pass around a stopped obstacle. Released once the target is
   * behind, after which the car eases back to the lane centre.
   */
  laneShift?: {
    kind: 'evade' | 'bypass' | 'park';
    targetId: string;
    /** Signed shift from the lane centre along the road's lateral axis. */
    offset: number;
    released: boolean;
    /** Bypass only: backing up to get room to pull out. */
    reversing?: boolean;
  };
  activity: 'driving' | 'parked';
  driveTimer: number;
  nextParkingIn: number;
  parkingTimer: number;
  parkingPoiId?: string;
  parkingCoordinate?: number;
  parkingSide?: -1 | 1;
  parkingPassengers?: number;
  abandonAfterParking: boolean;
}
