import { describe, it, expect } from 'vitest';
import { perlin3, fbm3, ridgedMultifractal3 } from '../../src/sim/noise';
import { surfaceHeight, PAD_RADIUS } from '../../src/sim/terrain/TerrainField';
import { v3 } from '../../src/sim/vec3';
import type { Body } from '../../src/sim/body';

const body = { id: '1a', radius: 6.371e5 } as Body;

describe('perlin3', () => {
    it('is deterministic and bounded', () => {
        expect(perlin3(1.5, 2.5, 3.5, 7)).toBe(perlin3(1.5, 2.5, 3.5, 7));
        for (let i = 0; i < 50; i++) {
            const v = perlin3(i * 0.37, i * 0.11, i * 0.53, 7);
            expect(Math.abs(v)).toBeLessThanOrEqual(1);
        }
    });
    it('is continuous (nearby samples close)', () => {
        const a = perlin3(1, 1, 1, 7);
        const b = perlin3(1.001, 1, 1, 7);
        expect(Math.abs(a - b)).toBeLessThan(0.05);
    });
});

describe('fbm3', () => {
    it('is bounded and deterministic', () => {
        const p = v3(1.1, 2.2, 3.3);
        expect(fbm3(p, 4, 7)).toBe(fbm3(p, 4, 7));
        expect(Math.abs(fbm3(p, 4, 7))).toBeLessThanOrEqual(1);
    });
});

describe('ridgedMultifractal3', () => {
    it('is deterministic, non-negative, and bounded', () => {
        const p = v3(1.1, 2.2, 3.3);
        expect(ridgedMultifractal3(p, 5, 7)).toBe(ridgedMultifractal3(p, 5, 7));
        for (let i = 0; i < 50; i++) {
            const value = ridgedMultifractal3(v3(i * 0.37, i * 0.11, i * 0.53), 5, 7);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
        }
    });

    it('adds higher-frequency detail', () => {
        const p = v3(1.1, 2.2, 3.3);
        expect(ridgedMultifractal3(p, 5, 7)).not.toBe(ridgedMultifractal3(p, 4, 7));
    });
});

describe('surfaceHeight', () => {
    it('is flat at the spawn pad point', () => {
        expect(surfaceHeight(body, v3(0, body.radius, 0))).toBeCloseTo(0, 9);
    });
    it('is deterministic', () => {
        const p = v3(12345, body.radius, 6789);
        expect(surfaceHeight(body, p)).toBe(surfaceHeight(body, p));
    });
    it('varies across tens of kilometres instead of every kilometre', () => {
        const p = v3(12345, body.radius, 6789);
        const base = surfaceHeight(body, p);
        const regional = surfaceHeight(body, v3(42345, body.radius, 6789));
        expect(Math.abs(regional - base)).toBeGreaterThan(10);
    });
    it('exports PAD_RADIUS', () => {
        expect(PAD_RADIUS).toBe(500);
    });

    it('spawn pad blends gently into terrain (no cliff ring)', () => {
        // 100 m from the pad center the height must stay small, not jump to full amplitude
        const h = surfaceHeight(body, v3(100, body.radius, 0));
        expect(Math.abs(h)).toBeLessThan(50);
    });
});
