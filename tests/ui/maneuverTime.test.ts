import { describe, expect, it } from 'vitest';
import { createWorld } from '../../src/sim/world';
import type { Body } from '../../src/sim/body';
import { IDENTITY_QUAT, type ShipState } from '../../src/sim/ship';
import { meanMotion } from '../../src/sim/kepler';
import { v3 } from '../../src/sim/vec3';
import {
    FALLBACK_NODE_STEP_SECONDS,
    MIN_NODE_LEAD_SECONDS,
    formatNodeCountdown,
    maneuverOrbitPeriodSeconds,
    shiftedNodeTimeForOrbits,
} from '../../src/ui/maneuverTime';

const MU = 3.986e12;
const R = 6.371e5;

function makeWorldAndShip(eccentric = false): {
    world: ReturnType<typeof createWorld>;
    ship: ShipState;
} {
    const b: Body = {
        id: '1a',
        name: '1a',
        kind: 'planet',
        mu: MU,
        radius: R,
        parent: null,
        orbit: null,
        rotation: { axis: v3(0, 0, 1), omega: 0, phase0: 0 },
        atmosphere: null,
        position: v3(0, 0, 0),
    };
    const world = createWorld([b]);
    const rp = R + 200e3;
    const v = Math.sqrt((MU * (1 + (eccentric ? 0.5 : 0))) / rp);
    const ship: ShipState = {
        r: v3(rp, 0, 0),
        v: v3(0, v, 0),
        attitude: IDENTITY_QUAT,
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 50,
        mass: 1000,
        dragCoef: 0,
    };
    return { world, ship };
}

describe('formatNodeCountdown', () => {
    it('formats seconds, minutes and hours compactly', () => {
        expect(formatNodeCountdown(42)).toBe('42s');
        expect(formatNodeCountdown(65)).toBe('1m 05s');
        expect(formatNodeCountdown(18 * 60 + 30)).toBe('18m 30s');
        expect(formatNodeCountdown(2 * 3600 + 15 * 60)).toBe('2h 15m');
        expect(formatNodeCountdown(-10)).toBe('0s');
    });
});

describe('maneuver orbit period and time shift', () => {
    it('matches analytic circular orbital period', () => {
        const { world, ship } = makeWorldAndShip(false);
        const expected = (2 * Math.PI) / meanMotion(MU, R + 200e3);
        expect(maneuverOrbitPeriodSeconds(world, ship, '1a', 0)).toBeCloseTo(expected, 6);
    });

    it('steps forward by whole orbital periods', () => {
        const { world, ship } = makeWorldAndShip(false);
        const now = 100;
        const nodeTime = now + 1200;
        const period = maneuverOrbitPeriodSeconds(world, ship, '1a', now);
        const shifted = shiftedNodeTimeForOrbits(world, ship, '1a', nodeTime, now, 3);
        expect(shifted).toBeCloseTo(nodeTime + 3 * period, 6);
        expect(shifted).toBeGreaterThan(nodeTime);
    });

    it('clamps backwards shifts so the node stays ahead of current time', () => {
        const { world, ship } = makeWorldAndShip(false);
        const now = 5000;
        const nodeTime = now + 40; // less than one orbital period
        const shifted = shiftedNodeTimeForOrbits(world, ship, '1a', nodeTime, now, -3);
        expect(shifted).toBeCloseTo(now + MIN_NODE_LEAD_SECONDS, 9);
        expect(shifted).toBeGreaterThan(now);
    });

    it('uses fixed fallback step on hyperbolic trajectories and missing bodies', () => {
        const { world, ship } = makeWorldAndShip(false);
        const hyper: ShipState = { ...ship, v: v3(0, 2 * Math.sqrt(MU / (R + 200e3)), 0) };
        expect(maneuverOrbitPeriodSeconds(world, hyper, '1a', 0)).toBe(FALLBACK_NODE_STEP_SECONDS);
        expect(maneuverOrbitPeriodSeconds(world, ship, 'missing', 0)).toBe(
            FALLBACK_NODE_STEP_SECONDS
        );
    });
});
