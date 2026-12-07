import { describe, it, expect } from 'vitest';
import { v3, len } from '../../src/sim/vec3';
import { elementsFromState } from '../../src/sim/kepler';
import { createWorld } from '../../src/sim/world';
import { integrate } from '../../src/sim/integrator';
import type { ShipState } from '../../src/sim/ship';
import type { Body } from '../../src/sim/body';

const MU = 3.986e12;
const R = 6.371e5;

// Single-body world (1a fixed at origin) to isolate two-body energy conservation.
function oneBodyWorld() {
    const b: Body = {
        id: '1a',
        name: '1a',
        kind: 'planet',
        mu: MU,
        radius: R,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
        atmosphere: null,
        position: v3(0, 0, 0),
    };
    return createWorld([b]);
}

function circularShip(): ShipState {
    const r = R + 200e3;
    const vc = Math.sqrt(MU / r);
    return {
        r: v3(r, 0, 0),
        v: v3(0, vc, 0),
        attitude: { w: 1, x: 0, y: 0, z: 0 },
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 30,
        mass: 1000,
        dragCoef: 0,
    };
}

describe('integrate (leapfrog)', () => {
    it('circular orbit: semi-major axis drifts < 0.1% over 100 revolutions', () => {
        const world = oneBodyWorld();
        const ship = circularShip();
        const a0 = len(ship.r);
        const T = (2 * Math.PI) / Math.sqrt(MU / a0 ** 3);
        const res = integrate(world, ship, 0, 100 * T);
        const a1 = elementsFromState(res.r, res.v, MU).a;
        expect(Number.isFinite(a1)).toBe(true);
        expect(Math.abs(a1 - a0) / a0).toBeLessThan(0.001);
    });
});
