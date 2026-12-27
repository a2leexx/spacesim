import type { World } from '../sim/world';
import { bodyPosition, bodyVelocity } from '../sim/world';
import { elementsFromState, meanMotion } from '../sim/kepler';
import { sub } from '../sim/vec3';
import type { ShipState } from '../sim/ship';

export const FALLBACK_NODE_STEP_SECONDS = 600; // 10 min fallback for open/unbound orbits
export const MIN_NODE_LEAD_SECONDS = 10; // keep node safely ahead of Game's past-node clear

// Remaining time to the node, formatted like "42s", "18m 30s" or "2h 15m".
export function formatNodeCountdown(seconds: number): string {
    const total = Math.max(0, Math.round(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
    return `${s}s`;
}

// Current ship's orbital period relative to the node reference body.
// Open/parabolic trajectories have no closed period and use a fixed step.
export function maneuverOrbitPeriodSeconds(
    world: World,
    ship: ShipState,
    refBodyId: string,
    t: number
): number {
    const ref = world.byId.get(refBodyId);
    if (!ref) return FALLBACK_NODE_STEP_SECONDS;
    const rRel = sub(ship.r, bodyPosition(world, ref.id, t));
    const vRel = sub(ship.v, bodyVelocity(world, ref.id, t));
    const el = elementsFromState(rRel, vRel, ref.mu);
    if (Number.isFinite(el.a) && el.a > 0 && el.e < 1) {
        return (2 * Math.PI) / meanMotion(ref.mu, el.a);
    }
    return FALLBACK_NODE_STEP_SECONDS;
}

export function shiftedNodeTimeForOrbits(
    world: World,
    ship: ShipState,
    refBodyId: string,
    currentNodeTime: number,
    now: number,
    orbits: number
): number {
    const period = maneuverOrbitPeriodSeconds(world, ship, refBodyId, now);
    const next = currentNodeTime + orbits * period;
    return Math.max(now + MIN_NODE_LEAD_SECONDS, next);
}
