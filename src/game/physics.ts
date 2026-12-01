import {
  DestructibleObject,
  DestructibleType,
  Particle,
  Pedestrian,
  PlayerCharacter,
  SkidMark,
  VehicleInstance,
} from '../types';
import { knockdownPhrases } from './pedestrianPhrases';
import { VEHICLE_CONFIGS } from './vehicleConfigs';
import { SURFACE_GRIP, SurfaceType, configOnSurface } from './surfaces';
import {
  MAX_PHYSICS_DELTA, SLIDE_SPEED_LOSS, effectiveWheelbase, integrateVehicleSpeed, maxGripYawRate,
  slideTarget, steerRate, steeringLockAngle, stepSlideAngle,
} from './vehicleDynamics';
import { Building, CityMap, WORLD_SIZE } from './cityMap';
import { sound } from '../audio/soundEngine';
import { SpatialHash } from './spatialHash';
import { sameGradeLevel } from './gradeSeparation';

export interface CollisionEvent {
  type: 'vehicle_vehicle' | 'vehicle_prop' | 'vehicle_ped' | 'vehicle_building';
  impactSpeed: number;
  x: number;
  y: number;
}

export type VehicleCrashHandler = (
  event: CollisionEvent,
  firstVehicle: VehicleInstance,
  secondVehicle?: VehicleInstance
) => void;

export type PedestrianHitHandler = (
  pedestrian: Pedestrian,
  vehicle: VehicleInstance,
  impactSpeed: number
) => void;

function getBuildingContact(vehicle: VehicleInstance, width: number, length: number, building: Building) {
  const forward = { x: Math.cos(vehicle.angle), y: Math.sin(vehicle.angle) };
  const lateral = { x: -forward.y, y: forward.x };
  const dx = vehicle.x - building.x;
  const dy = vehicle.y - building.y;
  let contact: { x: number; y: number; overlap: number } | undefined;

  for (const axis of [{ x: 1, y: 0 }, { x: 0, y: 1 }, forward, lateral]) {
    const vehicleRadius = length / 2 * Math.abs(axis.x * forward.x + axis.y * forward.y)
      + width / 2 * Math.abs(axis.x * lateral.x + axis.y * lateral.y);
    const buildingRadius = building.width / 2 * Math.abs(axis.x) + building.height / 2 * Math.abs(axis.y);
    const distance = dx * axis.x + dy * axis.y;
    const overlap = vehicleRadius + buildingRadius - Math.abs(distance);
    if (overlap <= 0) return undefined;
    if (!contact || overlap < contact.overlap) {
      const direction = distance >= 0 ? 1 : -1;
      contact = { x: axis.x * direction, y: axis.y * direction, overlap };
    }
  }
  return contact;
}

// How directly a car must face a wall (cosine, ~25 degrees from square on) to
// stop and bounce. Anything shallower slides along it.
const WALL_HEAD_ON = 0.9;
// How fast a sliding car's nose is turned parallel to the wall (rad/s), and the
// share of speed scrubbed off per radian turned.
const WALL_ALIGN_RATE = 5;
const WALL_SCRAPE_LOSS = 0.3;
// The player's car only scrapes along a wall it meets nearly side on (sine of
// the incidence, ~20 degrees). Any steeper and it runs into it, as a car does:
// it keeps its heading and bounces off, or just stops if it was crawling.
const WALL_GRAZE_INTO = Math.sin(0.35);
const WALL_CREEP_SPEED = 2.5;
const WALKER_RADIUS = 10;
/** Up to this speed (m/s, 9 km/h) a car only nudges a person; faster knocks them down. */
const PEDESTRIAN_KNOCKDOWN_SPEED = 2.5;
/** How far per step a nudged person slides sideways off a moving bumper. */
const PEDESTRIAN_NUDGE_ASIDE = 1.5;
/** Seconds a walker remembers a vehicle that shoved them out of its way. */
const PEDESTRIAN_OBSTACLE_MEMORY = 60;
/** A slide this large (rad) leaves rubber on the ground and squeals. */
const VISIBLE_SLIDE = 0.06;

/** Whether a walker standing at this point would overlap a building. */
export const isInsideBuilding = (buildings: Building[], x: number, y: number) =>
  buildings.some((b) => Math.abs(x - b.x) <= b.width / 2 + WALKER_RADIUS
    && Math.abs(y - b.y) <= b.height / 2 + WALKER_RADIUS);

/**
 * Speed and heading after touching a wall whose normal (pointing at the car) is
 * `contact`. Only the motion into the wall is taken away: a car moving along or
 * away from it keeps its speed, so it never gets glued to a building.
 */
function respondToWall(vehicle: VehicleInstance, contact: { x: number; y: number }, delta: number) {
  // A wall catches a sliding car: otherwise it keeps pushing itself back in.
  vehicle.slideAngle = 0;
  const travel = Math.sign(vehicle.speed);
  const headingX = Math.cos(vehicle.angle) * travel;
  const headingY = Math.sin(vehicle.angle) * travel;
  const normalPart = headingX * contact.x + headingY * contact.y;
  const into = Math.max(0, -normalPart);
  if (into === 0) return;
  // Turning the car along the wall from a steep hit threw it off the spot and
  // drove it away instead of crashing it.
  if (vehicle.isPlayer && into > WALL_GRAZE_INTO) {
    vehicle.speed = Math.abs(vehicle.speed) < WALL_CREEP_SPEED ? 0 : -vehicle.speed * 0.2;
    return;
  }
  if (into > WALL_HEAD_ON) {
    vehicle.speed = -vehicle.speed * 0.2;
    return;
  }
  // Turn the direction of travel toward the wall's tangent.
  const tangentX = headingX - normalPart * contact.x;
  const tangentY = headingY - normalPart * contact.y;
  const toTangent = Math.atan2(
    headingX * tangentY - headingY * tangentX,
    headingX * tangentX + headingY * tangentY
  );
  const maxTurn = WALL_ALIGN_RATE * delta;
  const turn = Math.max(-maxTurn, Math.min(maxTurn, toTangent));
  vehicle.angle += turn;
  vehicle.speed *= 1 - WALL_SCRAPE_LOSS * Math.abs(turn);
}

export class PhysicsEngine {
  private previousVehiclePositions = new Map<string, { x: number; y: number }>();
  public skidMarks: SkidMark[] = [];
  public particles: Particle[] = [];

  private maxSkidMarks = 500;
  private maxParticles = 800;
  private lastImpactTime: Map<string, number> = new Map();
  private buildingIndex = new SpatialHash<Building>(256);
  private propIndex = new SpatialHash<DestructibleObject>(256);
  private pedestrianIndex = new SpatialHash<Pedestrian>(256);
  private indexedBuildings?: Building[];
  private indexedDestructibles?: DestructibleObject[];

  private ensureCollisionIndexes(
    destructibles: DestructibleObject[],
    pedestrians: Pedestrian[],
    buildings: Building[]
  ) {
    if (this.indexedBuildings !== buildings) {
      this.buildingIndex.clear();
      this.buildingIndex.insertAll(buildings);
      this.indexedBuildings = buildings;
    }
    if (this.indexedDestructibles !== destructibles || this.indexedDestructibles?.length !== destructibles.length) {
      this.propIndex.clear();
      this.propIndex.insertAll(destructibles);
      this.indexedDestructibles = destructibles;
    }
    // People walk, so unlike the static indexes this one is rebuilt every step.
    // There are only a few dozen of them.
    this.pedestrianIndex.clear();
    this.pedestrianIndex.insertAll(pedestrians);
  }

  // Update Player Vehicle with Realistic Kinematics & Physics
  public updatePlayerVehicle(
    vehicle: VehicleInstance,
    inputs: {
      throttle: boolean;
      brake: boolean;
      reverse: boolean;
      steerLeft: boolean;
      steerRight: boolean;
      handbrake: boolean;
      // Continuous -1..1 steering (touch wheel/joystick). When provided it
      // overrides the digital steerLeft/steerRight pair so touch input gets
      // proportional steering instead of full-lock-or-nothing.
      steerAxis?: number;
    },
    delta: number,
    surface: SurfaceType = 'asphalt'
  ) {
    const config = VEHICLE_CONFIGS[vehicle.type] || VEHICLE_CONFIGS.kamaz_dump;
    const surfaceGrip = SURFACE_GRIP[surface];
    const isDestroyed = vehicle.health <= 0;

    // Dazed window after a hard hit: reduced steering authority and torque,
    // fading back to normal instead of snapping straight back to full
    // control the instant you tap a key.
    vehicle.dazedTimer = Math.max(0, (vehicle.dazedTimer || 0) - delta);
    const dazeFactor = vehicle.dazedTimer > 0 ? 0.45 + 0.55 * (1 - vehicle.dazedTimer / 1.2) : 1;

    // 1. Dynamic Steering Kinematics (Responsive & Speed-sensitive)
    const speedKmh = Math.abs(vehicle.speed) * 3.6;
    const speedFactor = Math.max(0.7, 1.0 - (speedKmh / (config.maxSpeed * 1.4)) * 0.3);
    const maxSteerAngle = steeringLockAngle(speedKmh) * speedFactor * dazeFactor;
    const analogSteer = typeof inputs.steerAxis === 'number';
    let targetSteer = 0;

    if (!isDestroyed) {
      if (typeof inputs.steerAxis === 'number') {
        targetSteer = Math.max(-1, Math.min(1, inputs.steerAxis)) * maxSteerAngle;
      } else {
        if (inputs.steerLeft) targetSteer -= maxSteerAngle;
        if (inputs.steerRight) targetSteer += maxSteerAngle;
      }
    }

    // Turn in gradually (slower at speed for keys), recentre quickly. Moving
    // toward zero or across it counts as returning, so counter-steer is snappy.
    const increasing = Math.abs(targetSteer) > Math.abs(vehicle.steeringAngle)
      && Math.sign(targetSteer) !== -Math.sign(vehicle.steeringAngle);
    const rate = steerRate(speedKmh, config.maxSpeed, increasing, analogSteer);
    vehicle.steeringAngle += (targetSteer - vehicle.steeringAngle) * Math.min(1, rate * delta);

    // Damaged engine power loss
    const healthPowerFactor = vehicle.health < 30 ? 0.6 : vehicle.health < 60 ? 0.85 : 1.0;
    const groundConfig = configOnSurface(config, surface);
    const dynamicsConfig = healthPowerFactor === 1 && dazeFactor === 1
      ? groundConfig
      : {
        ...groundConfig,
        acceleration: groundConfig.acceleration * healthPowerFactor * dazeFactor,
        reverseAcceleration: groundConfig.reverseAcceleration * healthPowerFactor * dazeFactor,
      };

    // 2. Longitudinal dynamics: traction, air drag, engine braking and brakes.
    // The integrator clamps delta so a stalled tab cannot teleport the vehicle.
    const speedBeforeDynamics = vehicle.speed;
    if (isDestroyed) {
      vehicle.speed = integrateVehicleSpeed(vehicle.speed, dynamicsConfig, { brake: true }, delta);
    } else {
      vehicle.speed = integrateVehicleSpeed(vehicle.speed, dynamicsConfig, inputs, delta);
    }
    vehicle.isBraking = false;

    // Handbrake drift physics
    const isDrifting = Boolean(inputs.handbrake && Math.abs(speedBeforeDynamics) > 2.5);
    vehicle.isBraking = Boolean((inputs.brake || inputs.handbrake) && Math.abs(speedBeforeDynamics) > 0.05);
    vehicle.isReversing = vehicle.speed < -0.3;

    // 4. Bicycle-model turning. A car cannot rotate around its centre while
    // stationary: yaw comes from forward travel through the front axle.
    const isMoving = Math.abs(vehicle.speed) > 0.01;
    let tyreLoad = 0;
    if (isMoving) {
      const speedSign = vehicle.speed >= 0 ? 1 : -1;
      const wheelbase = effectiveWheelbase(config.length, Math.abs(vehicle.speed) * 3.6);
      const driftMultiplier = isDrifting ? (config.id === 'sports' ? 1.5 : 1.2) : 1.0;
      // Position integration advances speed by 60 world units per second;
      // the same scale is used here so the turning radius stays consistent.
      const worldSpeed = Math.abs(vehicle.speed) * 60;
      const geometricYaw = (worldSpeed / wheelbase) * Math.tan(vehicle.steeringAngle);
      // Tyres cap cornering force, so fast light cars no longer spin around
      // their own length; the handbrake still rotates past the cap to drift.
      const gripYaw = maxGripYawRate(config.turnSpeed * surfaceGrip.lateral, worldSpeed);
      const yaw = Math.max(-gripYaw, Math.min(gripYaw, geometricYaw));
      tyreLoad = Math.abs(geometricYaw) / gripYaw;
      vehicle.angularVelocity = yaw * speedSign * driftMultiplier;
      vehicle.angle += vehicle.angularVelocity * delta;
    } else {
      vehicle.angularVelocity = 0;
    }

    // 5. Position Integration. Past the tyres' limit, or on the handbrake,
    // the car travels at an angle to where it points and loses speed doing it.
    const target = slideTarget({
      speed: vehicle.speed,
      load: tyreLoad,
      turn: Math.sign(vehicle.angularVelocity),
      steerShare: maxSteerAngle > 0 ? Math.abs(vehicle.steeringAngle) / maxSteerAngle : 0,
      handbrake: isDrifting,
    });
    const slideAngle = vehicle.speed > 0
      ? stepSlideAngle(vehicle.slideAngle ?? 0, target, surfaceGrip.lateral, delta)
      : 0;
    vehicle.slideAngle = slideAngle;
    vehicle.speed *= 1 - SLIDE_SPEED_LOSS * Math.abs(Math.sin(slideAngle)) * Math.min(delta, MAX_PHYSICS_DELTA);
    const course = vehicle.angle + slideAngle;
    const forwardVx = Math.cos(course) * vehicle.speed;
    const forwardVy = Math.sin(course) * vehicle.speed;

    vehicle.x += forwardVx * 60 * delta;
    vehicle.y += forwardVy * 60 * delta;

    // 6. World Bounds containment and edge impact response. Clamping the
    // position alone lets the vehicle keep its full speed while pressing
    // against the invisible map wall, unlike a building collision.
    const worldMin = 80;
    const worldMax = WORLD_SIZE - 80;
    const hitWorldEdge = (
      (vehicle.x <= worldMin && forwardVx < 0) ||
      (vehicle.x >= worldMax && forwardVx > 0) ||
      (vehicle.y <= worldMin && forwardVy < 0) ||
      (vehicle.y >= worldMax && forwardVy > 0)
    );
    vehicle.x = Math.max(worldMin, Math.min(worldMax, vehicle.x));
    vehicle.y = Math.max(worldMin, Math.min(worldMax, vehicle.y));
    if (hitWorldEdge) {
      // Keep a small, readable bounce while removing most impact energy. The
      // next frame's normal traction model then settles the vehicle instead
      // of allowing throttle to pin it to the boundary indefinitely.
      vehicle.speed = -vehicle.speed * 0.35;
      vehicle.angularVelocity *= 0.75;
      vehicle.slideAngle = 0;
    }

    // 7. Skid marks & Tire sounds
    // Tires only screech when braking force actually threatens to overrun
    // available grip - not on every ordinary brake press. The old check
    // (`inputs.brake && speed > 10`) fired for *any* vehicle at highway
    // speed regardless of how hard its brakes actually bite, so a heavy
    // truck's gentle multi-second stop played the same lock-up screech as
    // a sports car's emergency stop the whole way down: the sound promised
    // an instant stop the physics never delivered. Comparing configured
    // braking deceleration against a grip-derived ceiling means vehicles
    // with brakes strong relative to their tires' grip (sports cars,
    // hot hatches) skid under hard braking, while heavier/grippier
    // vehicles (trucks, buses) decelerate quietly, matching how their
    // stopping distance actually feels.
    const gripBrakingCeiling = 9 * config.grip;
    const isHardBraking = inputs.brake && Math.abs(vehicle.speed) > 10 && config.braking > gripBrakingCeiling * 0.85;
    const isSliding = isDrifting || Math.abs(vehicle.slideAngle ?? 0) > VISIBLE_SLIDE;
    if (isSliding || isHardBraking) {
      this.generateSkidMarks(vehicle, config.width, config.length);
      sound.updateSkid(true, isSliding ? 0.85 : 0.45);
    } else {
      sound.updateSkid(false);
    }

  }

  /**
   * Keep visible damage effects alive independently of who is driving. This
   * is called for all active vehicles from the simulation loop, so a burning
   * player vehicle continues to burn after the player steps out.
   */
  public updateVehicleDamageEffects(vehicle: VehicleInstance, delta: number) {
    if (vehicle.health >= 50) return;
    vehicle.smokeTimer = (vehicle.smokeTimer || 0) + delta;
    const interval = vehicle.health < 20 ? 0.04 : 0.08;
    if (vehicle.smokeTimer > interval) {
      vehicle.smokeTimer = 0;
      this.emitDamageSmoke(vehicle, vehicle.health < 22);
    }
  }

  // Generate dual tire skid marks behind vehicle
  private generateSkidMarks(vehicle: VehicleInstance, width: number, length: number) {
    const rearOffsetX = -Math.cos(vehicle.angle) * (length * 0.38);
    const rearOffsetY = -Math.sin(vehicle.angle) * (length * 0.38);
    const halfWidth = width * 0.42;
    const perpX = -Math.sin(vehicle.angle) * halfWidth;
    const perpY = Math.cos(vehicle.angle) * halfWidth;

    const leftWheelX = vehicle.x + rearOffsetX + perpX;
    const leftWheelY = vehicle.y + rearOffsetY + perpY;
    const rightWheelX = vehicle.x + rearOffsetX - perpX;
    const rightWheelY = vehicle.y + rearOffsetY - perpY;

    if (this.skidMarks.length > this.maxSkidMarks) {
      this.skidMarks.splice(0, 2);
    }

    const prevLeft = this.skidMarks[this.skidMarks.length - 2];
    if (prevLeft && Math.hypot(leftWheelX - prevLeft.x2, leftWheelY - prevLeft.y2) < 40) {
      this.skidMarks.push({
        x1: prevLeft.x2,
        y1: prevLeft.y2,
        x2: leftWheelX,
        y2: leftWheelY,
        alpha: 0.42,
        width: 3.8,
      });
      this.skidMarks.push({
        x1: prevLeft.x2 - perpX * 2,
        y1: prevLeft.y2 - perpY * 2,
        x2: rightWheelX,
        y2: rightWheelY,
        alpha: 0.42,
        width: 3.8,
      });
    } else {
      this.skidMarks.push({
        x1: leftWheelX,
        y1: leftWheelY,
        x2: leftWheelX,
        y2: leftWheelY,
        alpha: 0.42,
        width: 3.8,
      });
      this.skidMarks.push({
        x1: rightWheelX,
        y1: rightWheelY,
        x2: rightWheelX,
        y2: rightWheelY,
        alpha: 0.42,
        width: 3.8,
      });
    }
  }

  // Update Human Character on foot
  public updatePlayerCharacter(
    player: PlayerCharacter,
    inputs: {
      up: boolean;
      down: boolean;
      left: boolean;
      right: boolean;
      sprint: boolean;
      // Analog move stick (touch), screen axes in -1..1. Overrides the
      // digital keys while held; its length scales the walking speed.
      moveAxis?: { x: number; y: number } | null;
    },
    delta: number,
    buildings: Building[]
  ) {
    let dx = 0;
    let dy = 0;
    if (inputs.up) dy -= 1;
    if (inputs.down) dy += 1;
    if (inputs.left) dx -= 1;
    if (inputs.right) dx += 1;
    let analogScale = 1;
    const axis = inputs.moveAxis;
    if (axis && (axis.x !== 0 || axis.y !== 0)) {
      dx = axis.x;
      dy = axis.y;
      analogScale = Math.max(0.35, Math.min(1, Math.hypot(axis.x, axis.y)));
    }

    const isMoving = dx !== 0 || dy !== 0;
    if (isMoving) {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;

      player.angle = Math.atan2(dy, dx);
      const baseSpeed = inputs.sprint ? 5.5 : 3.2;
      player.speed = baseSpeed * analogScale;
      player.isRunning = inputs.sprint;

      const nextX = player.x + dx * player.speed * 60 * delta;
      const nextY = player.y + dy * player.speed * 60 * delta;

      // Each axis moves on its own, so walking diagonally into a wall slides
      // along it instead of stopping dead.
      if (!isInsideBuilding(buildings, nextX, player.y)) {
        player.x = Math.max(80, Math.min(WORLD_SIZE - 80, nextX));
      }
      if (!isInsideBuilding(buildings, player.x, nextY)) {
        player.y = Math.max(80, Math.min(WORLD_SIZE - 80, nextY));
      }
    } else {
      player.speed = 0;
      player.isRunning = false;
    }
  }

  // Resolve Collisions: Vehicles vs Vehicles, Props, Buildings, and Pedestrians
  public resolveAllCollisions(
    vehicles: VehicleInstance[],
    destructibles: DestructibleObject[],
    pedestrians: Pedestrian[],
    buildings: Building[],
    onPropDestroyed?: (propId: string) => void,
    delta: number = 0.016,
    onVehicleCrash?: VehicleCrashHandler,
    onPedestrianHit?: PedestrianHitHandler
  ) {
    const now = performance.now();
    this.ensureCollisionIndexes(destructibles, pedestrians, buildings);

    // Prevent one physical contact from being reported again on every frame
    // while a ragdoll is still close to the bumper.
    pedestrians.forEach((ped) => {
      ped.vehicleHitCooldown = Math.max(0, (ped.vehicleHitCooldown || 0) - delta);
    });

    // Impact cooldown keys are per vehicle pair / vehicle+building and NPC ids
    // are never reused, so the map would otherwise grow for the whole session.
    // Entries older than the longest cooldown (500ms) carry no information.
    if (this.lastImpactTime.size > 128) {
      for (const [key, time] of this.lastImpactTime) {
        if (now - time > 5000) this.lastImpactTime.delete(key);
      }
    }

    const currentVehicleIds = new Set(vehicles.map((vehicle) => vehicle.id));
    for (const id of this.previousVehiclePositions.keys()) {
      if (!currentVehicleIds.has(id)) this.previousVehiclePositions.delete(id);
    }

    // 1. Vehicle vs Vehicle Collisions (Smooth Pushing & Mass Momentum Exchange)
    for (let i = 0; i < vehicles.length; i++) {
      const v1 = vehicles[i];
      const cfg1 = VEHICLE_CONFIGS[v1.type] || VEHICLE_CONFIGS.sedan;

      for (let j = i + 1; j < vehicles.length; j++) {
        const v2 = vehicles[j];
        // One on a bridge deck (or in a tunnel) and one on the road it
        // crosses share x/y but never touch.
        if (!sameGradeLevel(v1, v2)) continue;
        // NPC pairs belong to TrafficAI, which never lets one drive into
        // another. Pushing them apart here as well, by circles wider than the
        // lanes, shoved neighbours backwards and sideways every tick.
        if (!v1.isPlayer && !v2.isPlayer) continue;
        const cfg2 = VEHICLE_CONFIGS[v2.type] || VEHICLE_CONFIGS.sedan;

        const previous1 = this.previousVehiclePositions.get(v1.id) || { x: v1.x, y: v1.y };
        const previous2 = this.previousVehiclePositions.get(v2.id) || { x: v2.x, y: v2.y };
        const dx = v2.x - v1.x;
        const dy = v2.y - v1.y;
        const dist = Math.hypot(dx, dy);
        const minDist = (cfg1.length + cfg2.length) * 0.38;

        // Use continuous detection as well as the final-position test. The
        // player is integrated at display rate while collisions are resolved
        // at a fixed 30 Hz, so a fast car can cross an NPC between two checks.
        const startX = previous2.x - previous1.x;
        const startY = previous2.y - previous1.y;
        const travelX = dx - startX;
        const travelY = dy - startY;
        const travelLengthSq = travelX * travelX + travelY * travelY;
        const closestT = travelLengthSq > 0.000001
          ? Math.max(0, Math.min(1, -(startX * travelX + startY * travelY) / travelLengthSq))
          : 0;
        const closestX = startX + travelX * closestT;
        const closestY = startY + travelY * closestT;
        const sweptDistance = Math.hypot(closestX, closestY);
        const sweptContact = sweptDistance < minDist && dist >= minDist;

        if (dist < minDist || sweptContact) {
          // Push apart based on mass ratio
          const overlap = minDist - dist;
          const contactX = sweptContact ? closestX : dx;
          const contactY = sweptContact ? closestY : dy;
          const normalDistance = Math.hypot(contactX, contactY);
          const nx = normalDistance > 0.001 ? contactX / normalDistance : (startX !== 0 ? (startX > 0 ? 1 : -1) : (v1.id < v2.id ? 1 : -1));
          const ny = normalDistance > 0.001 ? contactY / normalDistance : 0;
          const totalMass = cfg1.mass + cfg2.mass;
          const firstPlayerAnchored = v1.isPlayer && Math.abs(v1.speed) < 0.5;
          const secondPlayerAnchored = v2.isPlayer && Math.abs(v2.speed) < 0.5;

          // Heavier vehicle barely moves; lighter vehicle yields and moves away
          const ratio1 = cfg2.mass / totalMass; // v1 displacement ratio
          const ratio2 = cfg1.mass / totalMass; // v2 displacement ratio

          // A stopped player is an anchored obstacle. Do not make the player
          // oscillate backward/forward as the following NPC repeatedly
          // collides with the same bumper; move the NPC fully clear instead.
          if (sweptContact) {
            // The vehicles have already crossed by the time this fixed-step
            // check runs. Do not snap them backwards; retain their current
            // positions and still apply the impact response below.
          } else if (firstPlayerAnchored) {
            v2.x += nx * overlap;
            v2.y += ny * overlap;
          } else if (secondPlayerAnchored) {
            v1.x -= nx * overlap;
            v1.y -= ny * overlap;
          } else {
            v1.x -= nx * overlap * ratio1;
            v1.y -= ny * overlap * ratio1;
            v2.x += nx * overlap * ratio2;
            v2.y += ny * overlap * ratio2;
          }

          // Compute velocities in Cartesian plane
          const vx1 = Math.cos(v1.angle) * v1.speed;
          const vy1 = Math.sin(v1.angle) * v1.speed;
          const vx2 = Math.cos(v2.angle) * v2.speed;
          const vy2 = Math.sin(v2.angle) * v2.speed;

          // Closing speed along the collision normal
          const normalClosingSpeed = (vx1 - vx2) * nx + (vy1 - vy2) * ny;
          const relSpeed = Math.hypot(vx1 - vx2, vy1 - vy2);

          // A) High-Speed HARD Impact (Sparks, Sound, Damage)
          if (relSpeed > 5.5 && normalClosingSpeed > 2.5) {
            const pairKey = v1.id < v2.id ? `${v1.id}_${v2.id}` : `${v2.id}_${v1.id}`;
            // performance.now() is near zero when the app starts. A first
            // collision must still be able to trigger damage immediately.
            const lastHit = this.lastImpactTime.get(pairKey) ?? -Infinity;

            if (now - lastHit > 500) {
              this.lastImpactTime.set(pairKey, now);
              const impactExcess = relSpeed - 4.0;
              const dmg1 = Math.round(impactExcess * 2.2 * (cfg2.mass / totalMass));
              const dmg2 = Math.round(impactExcess * 2.2 * (cfg1.mass / totalMass));

              v1.health = Math.max(0, v1.health - dmg1);
              v2.health = Math.max(0, v2.health - dmg2);

              // A glancing/off-center hit should spin the car, not just push
              // it in a straight line. How "sideways" the contact normal is
              // relative to each vehicle's own heading decides how much of
              // the impact turns into rotation instead of a straight shove;
              // a heavier vehicle resists spinning more, matching the mass
              // ratio already used for the straight-line push above.
              const spinMagnitude = Math.min(2.4, impactExcess * 0.14);
              const v1LateralAlignment = -Math.sin(v1.angle) * nx + Math.cos(v1.angle) * ny;
              const v2LateralAlignment = -Math.sin(v2.angle) * nx + Math.cos(v2.angle) * ny;
              v1.angle -= v1LateralAlignment * spinMagnitude * (cfg2.mass / totalMass);
              v2.angle += v2LateralAlignment * spinMagnitude * (cfg1.mass / totalMass);

              // The player gets a brief window of dulled steering/throttle
              // response instead of an NPC's full roadside stop - enough to
              // feel like losing control for a moment, not a hard stop.
              if (v1.isPlayer) v1.dazedTimer = Math.max(v1.dazedTimer || 0, Math.min(1.2, impactExcess * 0.09));
              if (v2.isPlayer) v2.dazedTimer = Math.max(v2.dazedTimer || 0, Math.min(1.2, impactExcess * 0.09));

              this.emitSparks(v1.x + nx * (dist * 0.5), v1.y + ny * (dist * 0.5), 14);
              sound.playCrash(Math.min(1.0, impactExcess / 8));

              onVehicleCrash?.(
                {
                  type: 'vehicle_vehicle',
                  impactSpeed: relSpeed,
                  x: (v1.x + v2.x) * 0.5,
                  y: (v1.y + v2.y) * 0.5,
                },
                v1,
                v2
              );
            }
          }

          // B) Gentle Touch & Smooth Heavy Pushing Mechanics
          // If v1 (e.g. Kamaz) is moving into v2:
          if (normalClosingSpeed > 0.05 && !secondPlayerAnchored) {
            const pushForce = normalClosingSpeed * ratio2;

            // Push v2 smoothly in contact normal direction
            v2.x += nx * pushForce * 25 * delta;
            v2.y += ny * pushForce * 25 * delta;

            // Momentum exchange along the contact normal with a small
            // restitution. The old rule forced the pushed car to exactly 28%
            // of the hitter's speed on every step while the hitter kept its
            // own speed, so the hitter overtook it again next step and the
            // NPC stayed glued to the bumper and was carried along without
            // the player ever slowing down. An impulse leaves the pair
            // separating (pushed car at least as fast along the normal as the
            // hitter) so contact ends after one step, and the hitter loses
            // speed in proportion to the mass it has to move.
            const v1Dot = Math.cos(v1.angle) * nx + Math.sin(v1.angle) * ny;
            const v2Dot = Math.cos(v2.angle) * nx + Math.sin(v2.angle) * ny;
            const restitution = 0.2;
            const impulse = (1 + restitution) * normalClosingSpeed / (1 / cfg1.mass + 1 / cfg2.mass);
            v1.speed -= (impulse / cfg1.mass) * v1Dot;
            v2.speed += (impulse / cfg2.mass) * v2Dot;

            if (Math.abs(v2Dot) <= 0.2) {
              // Sliding sideways
              v2.x += nx * Math.abs(v1.speed) * 4 * delta;
              v2.y += ny * Math.abs(v1.speed) * 4 * delta;
              v2.angle += (nx * -Math.sin(v2.angle) + ny * Math.cos(v2.angle)) * 0.05;
            }
          } else if (normalClosingSpeed < -0.05 && !firstPlayerAnchored) {
            // v2 is moving into v1
            const pushForce = -normalClosingSpeed * ratio1;
            v1.x -= nx * pushForce * 25 * delta;
            v1.y -= ny * pushForce * 25 * delta;

            const v1Dot = -(Math.cos(v1.angle) * nx + Math.sin(v1.angle) * ny);
            if (v1Dot > 0.2) {
              v1.speed = Math.max(v1.speed, Math.abs(v2.speed) * 0.28);
            }
          }

          // The crash state owns the vehicle until the roadside recovery
          // timer expires; collision response must not relaunch a wreck.
          if (v1.isCrashed) v1.speed = 0;
          if (v2.isCrashed) v2.speed = 0;
        }
      }

      // Buildings, street props and pedestrians are all at ground level: a
      // vehicle up on a deck or down in a tunnel passes over/under them.
      if ((v1.gradeLevel ?? 'ground') !== 'ground') continue;

      // 2. Vehicle vs Buildings (Solid bounding walls)
      // Buildings are static and the city is bounded; a conservative radius
      // keeps the broad phase cheap without ever missing a nearby wall.
      for (const b of this.buildingIndex.queryRadius(v1.x, v1.y, 420)) {
        const contact = getBuildingContact(v1, cfg1.width + 2, cfg1.length + 2, b);
        if (contact) {
          // Clear the overlap in one step so the vehicle cannot remain
          // embedded in the wall and get caught there on every following tick.
          v1.x += contact.x * contact.overlap;
          v1.y += contact.y * contact.overlap;

          // Only the speed into the wall counts as an impact: scraping along
          // it at full speed does not damage the car.
          const impactSpeed = Math.max(0, -(Math.cos(v1.angle) * contact.x + Math.sin(v1.angle) * contact.y) * v1.speed);
          if (impactSpeed > 3.0) {
            const bKey = `b_${v1.id}_${b.id}`;
            const lastBHit = this.lastImpactTime.get(bKey) ?? -Infinity;
            if (now - lastBHit > 450) {
              this.lastImpactTime.set(bKey, now);
              const dmg = Math.round((impactSpeed - 2.0) * 3.5);
              v1.health = Math.max(0, v1.health - dmg);
              this.emitSparks(v1.x, v1.y, 14);
              sound.playCrash(Math.min(1.0, impactSpeed / 7));

              if (v1.isPlayer) v1.dazedTimer = Math.max(v1.dazedTimer || 0, Math.min(1.0, (impactSpeed - 2.0) * 0.07));
              // A serious solo crash also leaves an NPC driver beside the
              // wreck. Previously this callback only ran for vehicle-to-
              // vehicle impacts, so drivers stayed inside cars embedded in a
              // wall or a large roadside obstacle.
              if (!v1.isPlayer && !v1.isCrashed && impactSpeed > 5.5) {
                onVehicleCrash?.(
                  { type: 'vehicle_building', impactSpeed, x: v1.x, y: v1.y },
                  v1
                );
              }
            }
          }
          respondToWall(v1, contact, delta);
        }
      }

      // 3. Vehicle vs Destructibles (Crates, cones, lamps, hydrants, fences, barrels)
      for (const prop of this.propIndex.queryRadius(v1.x, v1.y, 160)) {
        if (prop.isDestroyed) continue;

        const pdx = prop.x - v1.x;
        const pdy = prop.y - v1.y;
        const hitDist = (cfg1.length * 0.42) + prop.width * 0.75;
        // Cheap AABB broad-phase avoids a square-root for almost every prop;
        // only objects close enough to touch need the exact circle test.
        if (Math.abs(pdx) >= hitDist || Math.abs(pdy) >= hitDist) continue;
        const pDist = Math.hypot(pdx, pdy);

        if (pDist < hitDist) {
          const hitSpeed = Math.abs(v1.speed);

          // KAMAZ delivers massive crushing force
          const isHeavy = cfg1.mass > 3000;
          const damage = Math.round((hitSpeed * 12 + (isHeavy ? 70 : 25)));

          prop.health -= damage;

          if (prop.health <= 0) {
            prop.isDestroyed = true;
            onPropDestroyed?.(prop.id);

            if (prop.type === 'crate' || prop.type === 'fence') {
              this.emitWoodSplinters(prop.x, prop.y, 28);
              sound.playCrateBreak();
            } else if (prop.type === 'hydrant') {
              this.emitWaterFountain(prop.x, prop.y);
              sound.playHydrantSplash();
            } else if (prop.type === 'lamp_pole') {
              this.emitSparks(prop.x, prop.y, 35);
              sound.playCrash(0.8);
            } else if (prop.type === 'barrel') {
              this.emitDamageSmoke({ ...v1, x: prop.x, y: prop.y }, true);
              this.emitDebris(prop.x, prop.y, '#0284c7', 20);
              sound.playCrash(0.9);
            } else if (prop.type === 'cone' || prop.type === 'trash_can') {
              this.emitDebris(prop.x, prop.y, '#f97316', 15);
              sound.playCrateBreak();
            }
          }

          // Vehicle reaction to prop
          if (prop.type === 'lamp_pole' && !isHeavy) {
            v1.speed *= 0.4;
            v1.health = Math.max(0, v1.health - 8);
          } else {
            v1.speed *= 0.94;
          }
        }
      }

      // 4. Vehicle vs Pedestrians ("человечки")
      for (const ped of this.pedestrianIndex.queryRadius(v1.x, v1.y, 100)) {
        // Someone lying in the road is still solid, cooldown or not.
        const lying = ped.state === 'ragdoll';
        if ((ped.vehicleHitCooldown || 0) > 0 && !lying) continue;
        // Indoors there is nobody to hit.
        if (ped.state === 'indoors') continue;
        // A standing car does not shove away its own occupants getting in or out.
        const boarding = Boolean(ped.parkingRole) || (ped.isDriver && ped.state === 'entering');
        if (boarding && ped.vehicleId === v1.id && Math.abs(v1.speed) <= PEDESTRIAN_KNOCKDOWN_SPEED) continue;
        const pedDx = ped.x - v1.x;
        const pedDy = ped.y - v1.y;
        // Test the pedestrian against the vehicle's oriented rectangle, not
        // a large circle around its centre. The old circle reached far beyond
        // the visible body, so people shouted even when the vehicle passed
        // beside them without touching.
        const forward = pedDx * Math.cos(v1.angle) + pedDy * Math.sin(v1.angle);
        const lateral = -pedDx * Math.sin(v1.angle) + pedDy * Math.cos(v1.angle);
        const frontReach = cfg1.length / 2 + 5;
        const sideReach = cfg1.width / 2 + 5;
        if (Math.abs(pedDx) >= frontReach + sideReach || Math.abs(pedDy) >= frontReach + sideReach) continue;

        if (Math.abs(forward) < frontReach && Math.abs(lateral) < sideReach) {
          // A person already down is pushed clear and brakes the car, but is
          // not knocked down (and billed) a second time.
          if (lying) v1.speed *= 0.7;
          if (lying || Math.abs(v1.speed) <= PEDESTRIAN_KNOCKDOWN_SPEED) {
            // A stopped or crawling vehicle is solid but hurts nobody: move
            // the person out along the nearest edge. No fall and no fine, or
            // easing forward at walking pace counted as running someone over.
            const forwardClearance = frontReach - Math.abs(forward);
            const lateralClearance = sideReach - Math.abs(lateral);
            let resolvedForward = forward;
            let resolvedLateral = lateral;
            const moving = Math.abs(v1.speed) > 0.15;
            if (forwardClearance <= lateralClearance) {
              resolvedForward = (forward >= 0 ? 1 : -1) * (frontReach + 2);
              // Otherwise a rolling bumper would carry them along in front.
              if (moving) resolvedLateral += lateral >= 0 ? PEDESTRIAN_NUDGE_ASIDE : -PEDESTRIAN_NUDGE_ASIDE;
            } else {
              resolvedLateral = (lateral >= 0 ? 1 : -1) * (sideReach + 2);
            }
            ped.x = v1.x + Math.cos(v1.angle) * resolvedForward - Math.sin(v1.angle) * resolvedLateral;
            ped.y = v1.y + Math.sin(v1.angle) * resolvedForward + Math.cos(v1.angle) * resolvedLateral;
            ped.panicCooldown = Math.max(ped.panicCooldown || 0, 0.25);
            // Remembered so the walker goes round it instead of walking back
            // into the bumper (the AI never hears of a car parked by a player
            // who got out).
            ped.obstacle = {
              vehicleId: v1.id,
              x: v1.x,
              y: v1.y,
              angle: v1.angle,
              halfLength: cfg1.length / 2,
              halfWidth: cfg1.width / 2,
              timer: PEDESTRIAN_OBSTACLE_MEMORY,
            };
            if (moving && !((ped.speechTimer || 0) > 0)) {
              ped.speechText = 'Осторожно!';
              ped.speechTimer = 1.5;
            }
            continue;
          }
          // A real hit. Move the pedestrian just beyond the bumper before
          // applying a ragdoll impulse, then slow the vehicle sharply.
          const travelDirection = v1.speed >= 0 ? 1 : -1;
          const clearance = frontReach + 6;
          ped.x = v1.x + Math.cos(v1.angle) * clearance * travelDirection;
          ped.y = v1.y + Math.sin(v1.angle) * clearance * travelDirection;
          ped.state = 'ragdoll';
          ped.ragdollTimer = 3.5;
          const angle = v1.angle + (travelDirection < 0 ? Math.PI : 0);
          const impactSpeed = Math.abs(v1.speed);
          const pushForce = Math.min(20, Math.max(2.4, impactSpeed * 1.8));
          ped.vx = Math.cos(angle) * pushForce;
          ped.vy = Math.sin(angle) * pushForce;
          v1.speed *= 0.25;

          const shouts = knockdownPhrases(v1.type);
          ped.speechText = shouts[Math.floor(Math.random() * shouts.length)];
          ped.speechTimer = 2.8;
          ped.vehicleHitCooldown = 1.0;
          onPedestrianHit?.(ped, v1, impactSpeed);

          this.emitDebris(ped.x, ped.y, ped.shirtColor, 8);
          sound.playCrash(0.35);
        }
      }
    }

    for (const vehicle of vehicles) {
      this.previousVehiclePositions.set(vehicle.id, { x: vehicle.x, y: vehicle.y });
    }
  }

  // Update Particles (Decay, motion)
  public updateParticles(delta: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * 60 * delta;
      p.y += p.vy * 60 * delta;
      p.alpha -= p.decay * delta;
      p.size *= (1 + 0.35 * delta); // expansion

      if (p.alpha <= 0 || p.size <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  // Particle Emitters
  public emitDamageSmoke(vehicle: VehicleInstance, isFire: boolean) {
    const angle = vehicle.angle + Math.PI + (Math.random() * 0.4 - 0.2);
    const offset = (VEHICLE_CONFIGS[vehicle.type]?.length || 45) * 0.32;
    const px = vehicle.x + Math.cos(angle) * offset;
    const py = vehicle.y + Math.sin(angle) * offset;

    this.particles.push({
      id: `part_${Math.random()}`,
      x: px,
      y: py,
      vx: (Math.random() - 0.5) * 1.8,
      vy: (Math.random() - 0.5) * 1.8 - 1.4,
      size: 4 + Math.random() * 5,
      color: isFire ? (Math.random() > 0.4 ? '#f97316' : '#ef4444') : '#475569',
      alpha: 0.85,
      decay: 1.1,
      type: isFire ? 'fire' : 'smoke',
    });
  }

  public emitSparks(x: number, y: number, count: number) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 5.5;
      this.particles.push({
        id: `spark_${Math.random()}`,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2 + Math.random() * 2.5,
        color: Math.random() > 0.3 ? '#fef08a' : '#f97316',
        alpha: 1.0,
        decay: 3.2,
        type: 'spark',
      });
    }
  }

  // Public compatibility helpers used by multiplayer events and the workshop
  // HUD. Keep the effect creation inside PhysicsEngine so remote and local
  // destruction use the same particle budget and rendering path.
  public spawnSparks(x: number, y: number) {
    this.emitSparks(x, y, 6);
  }

  public spawnExplosionParticles(x: number, y: number, type: DestructibleType) {
    if (type === 'hydrant') {
      this.emitWaterFountain(x, y);
      return;
    }
    if (type === 'crate' || type === 'fence') {
      this.emitWoodSplinters(x, y, 16);
      return;
    }
    if (type === 'lamp_pole') {
      this.emitSparks(x, y, 18);
      return;
    }
    if (type === 'barrel') {
      this.emitDamageSmoke({
        id: 'remote-destruction',
        type: 'sedan',
        x,
        y,
        angle: 0,
        speed: 0,
        steeringAngle: 0,
        angularVelocity: 0,
        color: '#64748b',
        health: 1,
        maxHealth: 1,
        headlights: 0,
        turnSignal: 'none',
        isBraking: false,
        isReversing: false,
        isHonking: false,
        isSiren: false,
        isPlayer: false,
        smokeTimer: 0,
      }, true);
      this.emitDebris(x, y, '#0284c7', 12);
      return;
    }
    this.emitDebris(x, y, type === 'cone' || type === 'trash_can' ? '#f97316' : '#94a3b8', 10);
  }

  public emitWoodSplinters(x: number, y: number, count: number) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2 + Math.random() * 6.5;
      this.particles.push({
        id: `splinter_${Math.random()}`,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3 + Math.random() * 4.5,
        color: '#b45309',
        alpha: 1.0,
        decay: 1.4,
        type: 'splinter',
        angle: Math.random() * Math.PI,
      });
    }
  }

  public emitWaterFountain(x: number, y: number) {
    for (let i = 0; i < 40; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.2 + Math.random() * 4.5;
      this.particles.push({
        id: `water_${Math.random()}`,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 4.0,
        size: 3 + Math.random() * 5,
        color: '#38bdf8',
        alpha: 0.95,
        decay: 1.6,
        type: 'water',
      });
    }
  }

  public emitDebris(x: number, y: number, color: string, count: number) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.8 + Math.random() * 4.5;
      this.particles.push({
        id: `deb_${Math.random()}`,
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2 + Math.random() * 3.5,
        color,
        alpha: 0.9,
        decay: 1.8,
        type: 'dust',
      });
    }
  }
}
