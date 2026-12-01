import { VehicleConfig } from '../types';

/**
 * What the wheels run on. `wet` is not produced by the map yet: it is the
 * hook for rain and puddles (stage 3), kept here so grip is tuned in one place.
 */
export type SurfaceType = 'asphalt' | 'dirt' | 'grass' | 'wet';

export interface SurfaceGrip {
  /** Share of normal cornering grip (multiplies the tyre lateral limit). */
  lateral: number;
  /** Share of normal braking deceleration. */
  braking: number;
  /** Share of normal drive acceleration. */
  traction: number;
  /** Extra rolling resistance in m/s^2 (soft ground drags the car). */
  drag: number;
}

export const SURFACE_GRIP: Record<SurfaceType, SurfaceGrip> = {
  asphalt: { lateral: 1, braking: 1, traction: 1, drag: 0 },
  wet: { lateral: 0.7, braking: 0.65, traction: 0.8, drag: 0 },
  dirt: { lateral: 0.75, braking: 0.7, traction: 0.8, drag: 0.12 },
  grass: { lateral: 0.55, braking: 0.5, traction: 0.6, drag: 0.35 },
};

/**
 * The vehicle's longitudinal config as the given surface lets it act. Asphalt
 * returns the very same object, so the default path costs nothing and every
 * pre-existing behaviour is untouched.
 */
export function configOnSurface(config: VehicleConfig, surface: SurfaceType): VehicleConfig {
  if (surface === 'asphalt') return config;
  const grip = SURFACE_GRIP[surface];
  return {
    ...config,
    acceleration: config.acceleration * grip.traction,
    reverseAcceleration: config.reverseAcceleration * grip.traction,
    braking: config.braking * grip.braking,
    rollingResistance: config.rollingResistance + grip.drag,
  };
}
