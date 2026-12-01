/**
 * Render interpolation for entities simulated at a fixed step and drawn at the
 * display rate. The player and the camera move every frame while bots move 30
 * times a second, so drawing their raw positions makes them jerk back and forth
 * against the camera. Drawing them between the last two simulation steps costs
 * one step (33ms) of visual delay and makes their motion even.
 *
 * Display only: simulation objects are read, never written. Moving entities are
 * returned as pooled copies; everything that reads or changes the world keeps
 * using the originals.
 */

/** A longer move than this within one step is a jump, not motion (world units). */
export const MAX_INTERPOLATED_STEP = 80;

export interface InterpolatedEntity {
  id: string;
  x: number;
  y: number;
  angle: number;
}

interface PoseSlot<T> {
  source: T;
  /** Pose before the latest simulation step. */
  x: number;
  y: number;
  angle: number;
  hidden: boolean;
  capture: number;
  view?: T;
}

export class PoseInterpolator<T extends InterpolatedEntity> {
  private readonly slots = new Map<string, PoseSlot<T>>();
  private readonly output: T[] = [];
  private captureCount = 0;

  /**
   * @param isHidden entities that were not on screen before the step appear
   * where they are now instead of travelling there from their old spot.
   */
  constructor(private readonly isHidden: (entity: T) => boolean = () => false) {}

  /** Remembers where everything is. Call right before each simulation step. */
  public capture(entities: readonly T[]) {
    const capture = ++this.captureCount;
    let kept = 0;
    for (const entity of entities) {
      let slot = this.slots.get(entity.id);
      if (!slot) {
        slot = { source: entity, x: 0, y: 0, angle: 0, hidden: false, capture: 0 };
        this.slots.set(entity.id, slot);
      } else if (slot.source !== entity) {
        slot.source = entity;
        slot.view = undefined;
      }
      slot.x = entity.x;
      slot.y = entity.y;
      slot.angle = entity.angle;
      slot.hidden = this.isHidden(entity);
      if (slot.capture !== capture) kept += 1;
      slot.capture = capture;
    }
    if (this.slots.size > kept) {
      for (const [id, slot] of this.slots) {
        if (slot.capture !== capture) this.slots.delete(id);
      }
    }
  }

  /**
   * What to draw this frame: `alpha` 0 is the captured pose, 1 the current one.
   * Follows the current list, so removed entities vanish at once and new ones
   * show up where they are. The array and the copies are reused by the next
   * call.
   */
  public interpolate(entities: readonly T[], alpha: number): T[] {
    const blend = Math.max(0, Math.min(1, alpha));
    const output = this.output;
    output.length = entities.length;
    for (let i = 0; i < entities.length; i += 1) {
      const entity = entities[i];
      output[i] = this.pose(entity, blend);
    }
    return output;
  }

  private pose(entity: T, blend: number): T {
    const slot = this.slots.get(entity.id);
    if (!slot || slot.source !== entity || slot.hidden) return entity;
    const dx = entity.x - slot.x;
    const dy = entity.y - slot.y;
    // Shortest arc: headings wrap around at +-PI.
    const turn = Math.atan2(Math.sin(entity.angle - slot.angle), Math.cos(entity.angle - slot.angle));
    if (dx === 0 && dy === 0 && turn === 0) return entity;
    if (dx * dx + dy * dy > MAX_INTERPOLATED_STEP * MAX_INTERPOLATED_STEP) return entity;
    const view = slot.view ? Object.assign(slot.view, entity) : (slot.view = { ...entity });
    view.x = slot.x + dx * blend;
    view.y = slot.y + dy * blend;
    view.angle = slot.angle + turn * blend;
    return view;
  }
}
