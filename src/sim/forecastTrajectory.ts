import type { World } from './world';
import type { TrajectoryOptions, TrajectoryResult } from './integrator';
import type { ShipState } from './ship';
import { propagateForecastYoshida } from './yoshidaForecast';

// Forecast-only integrator: Yoshida-6 gravity with Strang drag split and
// adaptive step-doubling blocks capped by maxSubstepsPerBlock.
// Live flight keeps fixed 16-step blocks via propagateTrajectory.
export function propagateForecast(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: TrajectoryOptions = {}
): TrajectoryResult {
    return propagateForecastYoshida(world, ship, t0, t1, options);
}
