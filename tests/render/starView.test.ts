import { describe, it, expect } from 'vitest';
import {
    starScreen,
    reinhard,
    EXPOSURE,
    MIN_CORE_PX,
    HALO,
} from '../../src/render/starView';
import { createUniverseWorld } from '../../src/content/world';
import { SUN_TEMPERATURE } from '../../src/render/appearance';

const AU = 1.496e10;
// Focal length in CSS px for a 60deg vertical fov and an 800px-tall canvas.
const PX_PER_RAD = 800 / 2 / Math.tan((30 * Math.PI) / 180);

const world = createUniverseWorld();
const star1 = world.byId.get('star1')!;

function at(au: number, radius = star1.radius, temperature = SUN_TEMPERATURE) {
    return starScreen(radius, au * AU, PX_PER_RAD, temperature);
}

describe('reinhard', () => {
    it('maps [0, inf) into [0, 1) with a soft shoulder', () => {
        expect(reinhard(0)).toBe(0);
        expect(reinhard(1)).toBeCloseTo(0.5, 9);
        expect(reinhard(1e6)).toBeGreaterThan(0.999);
        expect(reinhard(1e6)).toBeLessThan(1);
        expect(reinhard(1e6)).toBeGreaterThan(reinhard(1e3));
    });
});

describe('starScreen — resolved disk', () => {
    it('keeps the true angular size and saturates near the star', () => {
        for (const au of [0.5, 1, 2]) {
            const s = at(au);
            expect(s.coreRadiusPx).toBeCloseTo((star1.radius / (au * AU)) * PX_PER_RAD, 9);
            expect(s.coreRadiusPx).toBeGreaterThan(MIN_CORE_PX);
            expect(reinhard(s.flux)).toBeGreaterThan(0.99);
        }
    });

    it('the Sun disk at 1 AU subtends ~0.53 degrees', () => {
        const angular = 2 * Math.atan(star1.radius / AU);
        expect(angular).toBeCloseTo(0.00931, 4);
    });

    it('quad encloses the glare halo and is a multiple of the core', () => {
        const s = at(1);
        expect(s.quadRadiusPx).toBeGreaterThanOrEqual(s.coreRadiusPx * HALO);
        expect(s.quadRadiusPx).toBeGreaterThanOrEqual(s.glareRadiusPx);
    });

    it('a bright near sun grows a large glare halo and spikes', () => {
        const s = at(1);
        expect(s.glareRadiusPx).toBeGreaterThan(10);
        expect(s.spikeStrength).toBe(1);
    });
});

describe('starScreen — point source', () => {
    it('stays saturated at 8, 9 and 70 AU (no dimmer-than-skybox band)', () => {
        for (const au of [8, 9, 70]) {
            expect(reinhard(at(au).flux)).toBeGreaterThan(0.99);
        }
    });

    it('never shrinks the core below MIN_CORE_PX', () => {
        for (const au of [8, 100, 3000, 10000]) {
            expect(at(au).coreRadiusPx).toBe(MIN_CORE_PX);
        }
    });

    it('falls off as 1/d^2 once flux is packed in the pixel footprint', () => {
        const a = at(3000).flux;
        const b = at(6000).flux;
        expect(a / b).toBeCloseTo(4, 6);
    });

    it('keeps a 3000 AU neighbour visible (Reinhard near white)', () => {
        const s = at(3000);
        expect(reinhard(s.flux)).toBeGreaterThan(0.3);
        expect(EXPOSURE).toBeGreaterThan(1e5);
    });

});

describe('starScreen — glare is visual, not photometric', () => {
    it('glare halo shrinks with distance but far more slowly than 1/d²', () => {
        const near = at(8).glareRadiusPx;
        const mid = at(50).glareRadiusPx;
        const far = at(3000).glareRadiusPx;
        expect(near).toBeGreaterThan(mid);
        expect(mid).toBeGreaterThan(far);
        // Linear 1/d² would drop by a factor of ~40 between 8 and 50 AU;
        // the logarithmic glare barely moves.
        expect(mid).toBeGreaterThan(near * 0.4);
    });

    it('fades spikes in only for bright sources, clean points far away', () => {
        expect(at(1).spikeStrength).toBe(1);
        expect(at(50).spikeStrength).toBeGreaterThan(0.2);
        expect(at(3000).spikeStrength).toBe(0);
    });
});

describe('starScreen — temperature scales brightness, not size', () => {
    it('flux grows as T^4 at fixed radius and distance', () => {
        const cool = at(50, star1.radius, SUN_TEMPERATURE);
        const hot = at(50, star1.radius, 2 * SUN_TEMPERATURE);
        expect(hot.flux / cool.flux).toBeCloseTo(16, 6);
    });

    it('angular (core) size is independent of temperature', () => {
        const cool = at(2, star1.radius, 3000);
        const hot = at(2, star1.radius, 30000);
        expect(hot.coreRadiusPx).toBeCloseTo(cool.coreRadiusPx, 9);
    });

    it('a white dwarf is blue but dimmer than the Sun at equal distance', () => {
        // R = 0.013 R_sun, T = 15000 K.
        const wd = at(1, 0.013 * star1.radius, 15000);
        const sun = at(1, star1.radius, SUN_TEMPERATURE);
        expect(wd.flux).toBeLessThan(sun.flux);
    });

    it('default temperature (omitted) matches the Sun', () => {
        expect(at(50).flux).toBeCloseTo(at(50, star1.radius, SUN_TEMPERATURE).flux, 9);
    });
});