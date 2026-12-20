import { stateFromElements, type Elements } from '../sim/kepler';
import type { Body } from '../sim/body';
import { sub, type Vec3 } from '../sim/vec3';
import { bodyPosition, type World } from '../sim/world';
import type { TrajectorySample } from '../sim/integrator';

// Expresses a world-frame trajectory sample in the body's translating frame
// at the sample epoch; the map later anchors that frame at the body's current position.
export function trajectorySampleRelativeTo(
    world: World,
    bodyId: string,
    sample: TrajectorySample
): Vec3 {
    return sub(sample.r, bodyPosition(world, bodyId, sample.t));
}

export function orbitPath(el: Elements, segments: number): Vec3[] {
    if (!Number.isFinite(el.e) || !Number.isFinite(el.a) || el.a * (1 - el.e * el.e) <= 0)
        return [];
    const pts: Vec3[] = [];
    if (el.e < 1) {
        for (let k = 0; k <= segments; k++) {
            pts.push(stateFromElements({ ...el, nu: (2 * Math.PI * k) / segments }).r);
        }
    } else {
        const nuMax = 0.9 * Math.acos(-1 / el.e);
        for (let k = 0; k <= segments; k++) {
            pts.push(stateFromElements({ ...el, nu: -nuMax + (2 * nuMax * k) / segments }).r);
        }
    }
    return pts;
}

export function bodyOrbitPath(body: Body, parentMu: number, segments: number): Vec3[] {
    if (!body.orbit) return [];
    const { a, e, i, phase0 } = body.orbit;
    return orbitPath({ a, e, i, Omega: 0, omega: 0, nu: phase0, mu: parentMu }, segments);
}

export function pickBody(
    screenPoints: { body: Body; x: number; y: number }[],
    clickX: number,
    clickY: number,
    maxDistPx = 30
): Body | null {
    let best: Body | null = null;
    let bestD = maxDistPx;
    for (const p of screenPoints) {
        const d = Math.hypot(p.x - clickX, p.y - clickY);
        if (d < bestD) {
            bestD = d;
            best = p.body;
        }
    }
    return best;
}

export interface ScreenTrajectoryPoint {
    x: number;
    y: number;
    t: number;
}

// Nearest point on a screen-projected trajectory polyline; returns its timestamp.
export function pickTrajectoryTime(
    points: ScreenTrajectoryPoint[],
    clickX: number,
    clickY: number,
    maxDistPx = 15
): number | null {
    if (points.length === 0) return null;
    if (points.length === 1) {
        return Math.hypot(points[0].x - clickX, points[0].y - clickY) <= maxDistPx
            ? points[0].t
            : null;
    }
    let bestD = maxDistPx;
    let bestT: number | null = null;
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        const k =
            len2 > 0
                ? Math.max(0, Math.min(1, ((clickX - a.x) * dx + (clickY - a.y) * dy) / len2))
                : 0;
        const px = a.x + dx * k;
        const py = a.y + dy * k;
        const d = Math.hypot(px - clickX, py - clickY);
        if (d < bestD) {
            bestD = d;
            bestT = a.t + (b.t - a.t) * k;
        }
    }
    return bestT;
}
