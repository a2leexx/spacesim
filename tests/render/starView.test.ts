import { describe, it, expect } from 'vitest';
import { starSpriteScale, STAR_GLOW } from '../../src/render/starView';
import { createUniverseWorld } from '../../src/content/world';

describe('starSpriteScale', () => {
    it('sizes the sprite so the core disk subtends the true angular size', () => {
        const R = 6.96e7;
        const d = 1.496e10; // 1 game AU
        const scale = starSpriteScale(R);
        expect(scale).toBe(2 * R * STAR_GLOW);
        const core = scale / STAR_GLOW;
        const angular = 2 * Math.atan(core / 2 / d);
        expect(angular).toBeCloseTo(0.0093, 4); // ~0.53°, like the real Sun from Earth
    });

    it('home planet orbits at 1 game AU, so the star disk is Sun-like there', () => {
        const world = createUniverseWorld();
        const d = world.byId.get('1a')!.orbit!.a;
        expect(d).toBe(1.496e10);
        const starR = world.byId.get('star1')!.radius;
        const angular = 2 * Math.atan(starR / d);
        expect(angular).toBeGreaterThan(0.009); // ~0.53°, a visible disk, not a pixel
    });

    it('scales linearly with radius', () => {
        expect(starSpriteScale(6.0e7)).toBe(2 * 6.0e7 * STAR_GLOW);
    });
});
