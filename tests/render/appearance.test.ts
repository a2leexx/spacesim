import { describe, it, expect } from 'vitest';
import {
    bodyColor,
    planckColor,
    starBrightness,
    SUN_TEMPERATURE,
} from '../../src/render/appearance';
import type { Body } from '../../src/sim/body';
import { v3 } from '../../src/sim/vec3';

const mk = (
    kind: Body['kind'],
    appearance?: { color?: number; temperature?: number }
): Body => ({
    id: 'x',
    name: 'X',
    kind,
    mu: 1,
    radius: 1,
    parent: null,
    orbit: null,
    rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
    atmosphere: null,
    appearance,
});

const red = (c: number): number => (c >> 16) & 0xff;
const green = (c: number): number => (c >> 8) & 0xff;
const blue = (c: number): number => c & 0xff;

describe('bodyColor', () => {
    it('explicit appearance.color wins', () => {
        expect(bodyColor(mk('planet', { color: 0x6b8f3a }))).toBe(0x6b8f3a);
    });

    it('defaults by kind', () => {
        expect(bodyColor(mk('star'))).toBe(0xffdd66);
        expect(bodyColor(mk('planet'))).toBe(0x7f9fc4);
        expect(bodyColor(mk('moon'))).toBe(0x9a9a9a);
    });

    it('a star with temperature uses the Planck colour', () => {
        const cool = bodyColor(mk('star', { temperature: 3000 }));
        const hot = bodyColor(mk('star', { temperature: 20000 }));
        expect(cool).toBe(planckColor(3000));
        expect(hot).toBe(planckColor(20000));
    });
});

describe('planckColor', () => {
    it('cool stars are redder, hot stars are bluer', () => {
        const cool = planckColor(3000);
        const sun = planckColor(SUN_TEMPERATURE);
        const hot = planckColor(30000);
        // Cool: red dominates over blue.
        expect(red(cool)).toBeGreaterThan(blue(cool));
        // Hot: blue is at least as strong as red.
        expect(blue(hot)).toBeGreaterThanOrEqual(red(hot));
        // Sun sits between them on the blue channel.
        expect(blue(cool)).toBeLessThan(blue(sun));
        expect(blue(sun)).toBeLessThan(blue(hot));
    });

    it('is cached (same object value for repeated calls)', () => {
        expect(planckColor(5772)).toBe(planckColor(5772.4));
    });

    it('the Sun reads as a near-white colour', () => {
        const sun = planckColor(SUN_TEMPERATURE);
        expect(red(sun)).toBeGreaterThan(200);
        expect(green(sun)).toBeGreaterThan(200);
        expect(blue(sun)).toBeGreaterThan(200);
    });
});

describe('starBrightness', () => {
    it('is 1 at the Sun temperature', () => {
        expect(starBrightness(SUN_TEMPERATURE)).toBeCloseTo(1, 9);
    });

    it('scales as T^4', () => {
        expect(starBrightness(2 * SUN_TEMPERATURE)).toBeCloseTo(16, 6);
        expect(starBrightness(SUN_TEMPERATURE / 2)).toBeCloseTo(1 / 16, 6);
    });
});
