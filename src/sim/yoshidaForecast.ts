import type { TrajectoryOptions } from './integrator';
import {
    propagateYoshidaAdaptive,
    YOSHIDA_STEP_FRACTION as SHARED_STEP_FRACTION,
    type YoshidaPropagationResult,
} from './yoshidaPropagation';

export const YOSHIDA_STEP_FRACTION = SHARED_STEP_FRACTION;

export interface YoshidaForecastOptions extends TrajectoryOptions {
    // Initial block-size guess as a fraction of local sqrt(r^3/mu). Default 0.01.
    stepFraction?: number;
}

export type YoshidaForecastResult = YoshidaPropagationResult;

export function propagateForecastYoshida(
    world: Parameters<typeof propagateYoshidaAdaptive>[0],
    ship: Parameters<typeof propagateYoshidaAdaptive>[1],
    t0: number,
    t1: number,
    options: YoshidaForecastOptions = {}
): YoshidaForecastResult {
    return propagateYoshidaAdaptive(world, ship, t0, t1, options);
}
