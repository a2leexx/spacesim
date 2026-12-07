import { describe, it, expect } from 'vitest';
import { v3, len, add, scale, sub } from '../../src/sim/vec3';
import { createWorld } from '../../src/sim/world';
import { accelerationAt } from '../../src/sim/gravity';
import { integrate } from '../../src/sim/integrator';
import type { Body } from '../../src/sim/body';
import type { ShipState } from '../../src/sim/ship';

const AU = 1.496e10;
const MU = 1.327e20;
const D = 10000 * AU;

function star(id: string, x: number): Body {
    return {
        id,
        name: id,
        kind: 'star',
        mu: MU,
        radius: 6.96e7,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere: null,
        position: v3(x, 0, 0),
    };
}

function ship(r: ShipState['r'], v: ShipState['v']): ShipState {
    return {
        r,
        v,
        attitude: { w: 1, x: 0, y: 0, z: 0 },
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 30,
        mass: 1000,
        dragCoef: 0,
    };
}

describe('interstellar field', () => {
    it('midpoint acceleration is the vector sum (equal stars cancel), finite', () => {
        const world = createWorld([star('star1', 0), star('star2', D)]);
        const mid = v3(D / 2, 0, 0);
        const a = accelerationAt(world, mid, 0);
        // manual sum
        const d1 = sub(v3(0, 0, 0), mid);
        const d2 = sub(v3(D, 0, 0), mid);
        const expected = add(scale(d1, MU / len(d1) ** 3), scale(d2, MU / len(d2) ** 3));
        expect(Number.isFinite(a.x)).toBe(true);
        expect(len(sub(a, expected))).toBeLessThan(1e-12);
        expect(len(a)).toBeLessThan(1e-9); // cancellation at midpoint
    });

    it('off-midpoint acceleration points toward the nearer star', () => {
        const world = createWorld([star('star1', 0), star('star2', D)]);
        const p = v3(D / 2 - 0.1 * D, 0, 0); // nearer star1
        const a = accelerationAt(world, p, 0);
        expect(a.x).toBeLessThan(0); // pulled toward star1 (-X)
    });

    it('coasting trajectory curves under the combined field (not a straight line)', () => {
        const world = createWorld([star('star1', 0), star('star2', D)]);
        const v0 = 1000;
        const s = ship(v3(D / 2, 0, 0), v3(0, v0, 0));
        const res = integrate(world, s, 0, 1e10, 100000);
        expect(Number.isFinite(res.r.y)).toBe(true);
        expect(res.v.y).toBeLessThan(v0); // gravity bent the velocity
        expect(Math.abs(res.r.x - D / 2)).toBeLessThan(0.01 * D); // symmetry kept
    });
});
