import { describe, expect, it } from 'vitest';
import { findClosestApproaches } from '../../src/sim/closestApproach';
import type { Body } from '../../src/sim/body';
import type { TrajectorySample } from '../../src/sim/integrator';
import { dist, len, sub, v3 } from '../../src/sim/vec3';
import { bodyPosition, bodyVelocity, createWorld } from '../../src/sim/world';

function makeBody(
    id: string,
    radius: number,
    parent: string | null = null,
    orbit: Body['orbit'] = null
): Body {
    return {
        id,
        name: id.toUpperCase(),
        kind: parent === null ? 'star' : 'planet',
        mu: parent === null ? 1e12 : 1e8,
        radius,
        parent,
        orbit,
        rotation: { axis: v3(0, 1, 0), omega: 0, phase0: 0 },
        atmosphere: null,
        position: parent === null ? v3(0, 0, 0) : undefined,
    };
}

function sample(t: number, x: number, y: number, vx = 0, vy = 0): TrajectorySample {
    return { t, r: v3(x, y, 0), v: v3(vx, vy, 0) };
}

describe('findClosestApproaches', () => {
    it('finds a minimum between two coarse samples with altitude and epoch', () => {
        const world = createWorld([makeBody('body', 100)]);
        const approaches = findClosestApproaches(world, [
            sample(0, -100, 200),
            sample(10, 100, 200),
        ]);
        expect(approaches).toHaveLength(1);
        expect(approaches[0].time).toBeCloseTo(5, 9);
        expect(approaches[0].position.x).toBeCloseTo(0, 9);
        expect(approaches[0].centerDistance).toBeCloseTo(200, 9);
        expect(approaches[0].altitude).toBeCloseTo(100, 9);
    });

    it('accounts for body motion at the epoch of closest approach', () => {
        const star = makeBody('star', 10);
        star.mu = 1e7;
        const planet = makeBody('planet', 100, 'star', {
            a: 1e6,
            e: 0,
            i: 0,
            phase0: 0,
        });
        const world = createWorld([star, planet]);
        const center = bodyPosition(world, 'planet', 3000);
        const samples: TrajectorySample[] = [];
        for (let t = 0; t <= 6000; t += 1200) {
            samples.push(
                sample(t, center.x + (t - 3000) * 1.5, center.y + (t - 3000) * -0.4, 1.5, -0.4)
            );
        }

        let refT = 0;
        let refD = Infinity;
        for (let t = 0; t <= 6000; t += 1) {
            const k = Math.min(samples.length - 2, Math.floor(t / 1200));
            const f = (t - samples[k].t) / 1200;
            const sx = samples[k].r.x + (samples[k + 1].r.x - samples[k].r.x) * f;
            const sy = samples[k].r.y + (samples[k + 1].r.y - samples[k].r.y) * f;
            const d = dist(v3(sx, sy, 0), bodyPosition(world, 'planet', t));
            if (d < refD) {
                refD = d;
                refT = t;
            }
        }

        const result = findClosestApproaches(world, samples, { bodyId: 'planet' })[0];
        expect(result).toBeDefined();
        expect(result.time).toBeGreaterThan(0);
        expect(result.time).toBeLessThan(6000);
        expect(Math.abs(result.time - refT)).toBeLessThan(2);
        expect(result.centerDistance).toBeCloseTo(refD, -2);

        const bv = bodyVelocity(world, 'planet', result.time);
        const relSpeed = len(sub(v3(1.5, -0.4, 0), bv));
        expect(result.relativeSpeed).toBeCloseTo(relSpeed, 3);
    });

    it('returns one global minimum per body and honors the body filter', () => {
        const a = makeBody('a', 50);
        const b = makeBody('b', 50);
        const world = createWorld([a, b]);
        const samples = [
            sample(0, -100, 50),
            sample(10, 100, 50),
            sample(20, -100, 80),
            sample(30, 100, 80),
        ];
        const all = findClosestApproaches(world, samples);
        expect(all.map((r) => r.bodyId)).toEqual(['a', 'b']);
        expect(all[0].altitude).toBeCloseTo(0, 9);

        const filtered = findClosestApproaches(world, samples, { bodyId: 'b' });
        expect(filtered).toHaveLength(1);
        expect(filtered[0].bodyId).toBe('b');
        expect(findClosestApproaches(world, samples, { bodyId: 'missing' })).toEqual([]);
    });

    it('sorts results by time and handles fewer than two samples', () => {
        const a = makeBody('a', 10);
        const b = makeBody('b', 10);
        b.position = v3(500, 0, 0);
        const world = createWorld([a, b]);
        expect(findClosestApproaches(world, [sample(0, 10, 10)])).toEqual([]);
        const res = findClosestApproaches(world, [sample(0, 0, 0), sample(10, 1000, 0)]);
        expect(res.map((r) => r.bodyId)).toEqual(['a', 'b']);
        expect(res[0].time).toBeCloseTo(0, 9);
        expect(res[1].time).toBeCloseTo(5, 9);
    });
});
