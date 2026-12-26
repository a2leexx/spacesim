import type { World } from './world';
import type { TrajectoryOptions, TrajectoryResult } from './integrator';
import type { ShipState } from './ship';
import { propagateForecastYoshida } from './yoshidaForecast';

// Forecast-only integrator: Yoshida-6 gravity with Strang drag split and
// horizon-independent block-local step (YOSHIDA_STEP_FRACTION).
// The simulation itself keeps leapfrog in integrator.ts.
export function propagateForecast(
    world: World,
    ship: ShipState,
    t0: number,
    t1: number,
    options: TrajectoryOptions = {}
): TrajectoryResult {
    return propagateForecastYoshida(world, ship, t0, t1, options);
}
