import type { TrajectoryOptions } from './integrator';
import {
    propagateYoshida,
    YOSHIDA_STEP_FRACTION as SHARED_STEP_FRACTION,
    type YoshidaPropagationResult,
} from './yoshidaPropagation';

export const YOSHIDA_STEP_FRACTION = SHARED_STEP_FRACTION;

export interface YoshidaForecastOptions extends TrajectoryOptions {
    stepFraction?: number;
}

export type YoshidaForecastResult = YoshidaPropagationResult;

export function propagateForecastYoshida(
    world: Parameters<typeof propagateYoshida>[0],
    ship: Parameters<typeof propagateYoshida>[1],
    t0: number,
    t1: number,
    options: YoshidaForecastOptions = {}
): YoshidaForecastResult {
    return propagateYoshida(world, ship, t0, t1, options);
}
