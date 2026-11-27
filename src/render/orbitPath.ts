import { stateFromElements, type Elements } from '../sim/kepler';
import type { Body } from '../sim/body';
import type { Vec3 } from '../sim/vec3';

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
