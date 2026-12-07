import { describe, it, expect } from 'vitest';
import { v3, len, dist } from '../../src/sim/vec3';
import { createWorld } from '../../src/sim/world';
import { bodyPosition, dominantBody } from '../../src/sim/world';
import { integrate } from '../../src/sim/integrator';
import { elementsFromState } from '../../src/sim/kepler';
import type { Body } from '../../src/sim/body';
import type { ShipState } from '../../src/sim/ship';

const AU = 1.496e10;
const MU_S = 1.327e20;
const MU_1A = 3.986e12;
const MU_1B = 3.0e12;
const R1 = 10 * AU;
const R2 = 15 * AU;

const star: Body = {
    id: 'star1',
    name: 'Star 1',
    kind: 'star',
    mu: MU_S,
    radius: 6.96e7,
    parent: null,
    orbit: null,
    rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
    atmosphere: null,
    position: v3(0, 0, 0),
};
const planet1a: Body = {
    id: '1a',
    name: '1a',
    kind: 'planet',
    mu: MU_1A,
    radius: 6.371e5,
    parent: 'star1',
    orbit: { a: R1, e: 0, i: 0, phase0: 0 },
    rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
    atmosphere: null,
};
function planet1b(a: number, phase0: number): Body {
    return {
        id: '1b',
        name: '1b',
        kind: 'planet',
        mu: MU_1B,
        radius: 5.7e5,
        parent: 'star1',
        orbit: { a, e: 0, i: 0, phase0 },
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere: null,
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

const soi = (a: number, mu: number) => a * Math.pow(mu / MU_S, 0.4);

describe('interplanetary transfer', () => {
    it('Hohmann ellipse 10→15 AU reaches apoapsis and conserves a', () => {
        const at = (R1 + R2) / 2;
        const vp = Math.sqrt(MU_S * (2 / R1 - 1 / at));
        const thalf = Math.PI * Math.sqrt(at ** 3 / MU_S);
        const world = createWorld([star]);
        const res = integrate(world, ship(v3(R1, 0, 0), v3(0, vp, 0)), 0, thalf, 200000);
        expect(len(res.r) / R2).toBeCloseTo(1, 1); // within ~10%
        const a = elementsFromState(res.r, res.v, MU_S).a;
        expect(a / at).toBeCloseTo(1, 2); // within ~1%
        expect(dominantBody(world, res.r, res.t).id).toBe('star1');
    });

    it('phased 1a→1b transfer encounters 1b and dominantBody switches', () => {
        const at = (R1 + R2) / 2;
        const thalf = Math.PI * Math.sqrt(at ** 3 / MU_S);
        const rStart = R1 + 3 * soi(R1, MU_1A);
        const vStart = Math.sqrt(MU_S * (2 / rStart - 1 / at));
        const initial = createWorld([star, planet1a, planet1b(R2, 0)]);
        const res = integrate(initial, ship(v3(rStart, 0, 0), v3(0, vStart, 0)), 0, thalf, 200000);

        // phase 1b (at the ship's arrival radius) to meet the ship at arrival
        const aArr = len(res.r);
        const ang = Math.atan2(res.r.y, res.r.x);
        const n1b = Math.sqrt(MU_S / aArr ** 3);
        const phase1b = ang - n1b * res.t;
        const world = createWorld([star, planet1a, planet1b(aArr, phase1b)]);

        const d = dist(res.r, bodyPosition(world, '1b', res.t));
        expect(d).toBeLessThan(2 * soi(R2, MU_1B));
        expect(dominantBody(world, res.r, res.t).id).toBe('1b');
    });
});
