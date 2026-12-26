import { describe, expect, it } from 'vitest';
import { len, sub, v3 } from '../../src/sim/vec3';
import {
    YOSHIDA6_DRIFTS,
    YOSHIDA6_KICKS,
    YOSHIDA6_FORCE_EVALUATIONS,
    yoshida6Step,
} from '../../src/sim/yoshida6';

describe('yoshida6', () => {
    it('builds a palindromic KDK composition whose weights sum to 1', () => {
        expect(YOSHIDA6_DRIFTS).toHaveLength(9);
        expect(YOSHIDA6_KICKS).toHaveLength(YOSHIDA6_FORCE_EVALUATIONS);
        expect(YOSHIDA6_DRIFTS.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 14);
        expect(YOSHIDA6_KICKS.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 14);
        for (let i = 0; i < YOSHIDA6_DRIFTS.length; i++) {
            expect(YOSHIDA6_DRIFTS[i]).toBeCloseTo(
                YOSHIDA6_DRIFTS[YOSHIDA6_DRIFTS.length - 1 - i],
                14
            );
        }
        for (let i = 0; i < YOSHIDA6_KICKS.length; i++) {
            expect(YOSHIDA6_KICKS[i]).toBeCloseTo(
                YOSHIDA6_KICKS[YOSHIDA6_KICKS.length - 1 - i],
                14
            );
        }
    });

    it('converges at 6th order (~64x error drop per step halving) in Kepler gravity', () => {
        const accel = (r: ReturnType<typeof v3>) => {
            const m = len(r);
            return v3(-r.x / m ** 3, -r.y / m ** 3, -r.z / m ** 3);
        };
        const integrate = (n: number, duration: number) => {
            let r = v3(1, 0, 0);
            let v = v3(0, 1, 0);
            const dt = duration / n;
            for (let i = 0; i < n; i++) {
                ({ r, v } = yoshida6Step(r, v, i * dt, dt, accel));
            }
            return len(sub(r, v3(Math.cos(duration), Math.sin(duration), 0)));
        };

        const duration = 1;
        const e40 = integrate(40, duration);
        const e80 = integrate(80, duration);
        const ratio = e40 / e80;
        expect(ratio).toBeGreaterThan(60);
        expect(ratio).toBeLessThan(68);
    });

    it('evaluates explicit-time accelerations at consistent stage times and leaves inputs intact', () => {
        const r0 = v3(0, 0, 0);
        const v0 = v3(0, 0, 0);
        const h = 0.25;
        const res = yoshida6Step(r0, v0, 1, h, (_r, tt) => v3(tt, 0, 0));
        // With s = t - 1, a = 1 + s: integrate v(s) = s + s^2/2 -> r(h) = h^2/2 + h^3/6.
        const expectedX = (h * h) / 2 + h ** 3 / 6;
        expect(res.r.x).toBeCloseTo(expectedX, 13);
        expect(r0.x).toBe(0);
        expect(v0.x).toBe(0);
    });
});
