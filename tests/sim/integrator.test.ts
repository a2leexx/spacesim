import { describe, it, expect } from 'vitest';
import { v3, len } from '../../src/sim/vec3';
import { elementsFromState } from '../../src/sim/kepler';
import { createWorld, bodyPosition, dominantBody } from '../../src/sim/world';
import { createUniverseWorld } from '../../src/content/world';
import { meanMotion } from '../../src/sim/kepler';
import { sub } from '../../src/sim/vec3';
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

describe('integrate (Yoshida-6)', () => {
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

    it(
        'warp trajectory at 1-4 game AU around star is independent of frame time jitter',
        { timeout: 30000 },
        () => {
            const world = createUniverseWorld();
            const star = world.byId.get('star1')!;
            const AU = 1.496e10;
            const rp = AU;
            const e = 0.5;
            const a = rp / (1 - e);
            const period = (2 * Math.PI) / meanMotion(star.mu, a);
            const vp = Math.sqrt((star.mu * (1 + e)) / rp);
            const sp = bodyPosition(world, star.id, 0);
            const dirX = -0.5;
            const dirY = Math.sqrt(3) / 2;

            const runWarp = (warp: number) => {
                let ship = {
                    ...circularShip(),
                    r: { x: sp.x + dirX * rp, y: sp.y + dirY * rp, z: sp.z },
                    v: { x: -dirY * vp, y: dirX * vp, z: 0 },
                    dragCoef: 0,
                };
                const target = 5 * period;
                let t = 0;
                let frames = 0;
                while (t < target - 1e-6 && frames < 300000) {
                    const dtReal = (1 / 60) * (1 + 0.3 * Math.sin(frames * 1.7));
                    const span = Math.min(dtReal * warp, target - t);
                    const res = integrate(world, ship, t, t + span);
                    ship = { ...ship, r: res.r, v: res.v };
                    t = res.t;
                    frames++;
                }
                return { ship, t };
            };

            const slow = runWarp(20000);
            const fast = runWarp(100000);
            expect(Math.abs(slow.t - 5 * period)).toBeLessThan(1e-6);
            expect(Math.abs(fast.t - 5 * period)).toBeLessThan(1e-6);
            expect(dominantBody(world, slow.ship.r, slow.t).id).toBe(star.id);
            expect(len(sub(slow.ship.r, fast.ship.r)) / a).toBeLessThan(1e-7);
        }
    );
});
