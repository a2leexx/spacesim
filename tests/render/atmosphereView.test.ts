import { describe, it, expect } from 'vitest';
import {
    systemStar,
    shellRadius,
    starFade,
    atmosphereVisible,
    atmosphereScatteringColors,
} from '../../src/render/atmosphereView';
import { createUniverseWorld } from '../../src/content/world';
import type { Atmosphere } from '../../src/sim/body';

const world = createUniverseWorld();
const atm: Atmosphere = { rho0: 1.2, H: 5000, top: 100000 };

describe('systemStar', () => {
    it('resolves the root star through the parent chain', () => {
        expect(systemStar(world, world.byId.get('1a')!).id).toBe('star1');
        expect(systemStar(world, world.byId.get('1a-1')!).id).toBe('star1');
        expect(systemStar(world, world.byId.get('2a')!).id).toBe('star2');
    });

    it('returns the star itself for a star body', () => {
        expect(systemStar(world, world.byId.get('star3')!).id).toBe('star3');
    });
});

describe('shellRadius', () => {
    it('is planet radius plus atmosphere top', () => {
        const b = world.byId.get('1a')!;
        expect(shellRadius(b)).toBeCloseTo(b.radius + b.atmosphere!.top, 6);
    });

    it('is just the radius for an airless body', () => {
        const b = world.byId.get('1c')!;
        expect(shellRadius(b)).toBe(b.radius);
    });
});

describe('starFade', () => {
    it('is 1 in space and with no atmosphere', () => {
        expect(starFade(null, 0)).toBe(1);
        expect(starFade(atm, atm.top)).toBe(1);
        expect(starFade(atm, atm.top + 1)).toBe(1);
    });

    it('is 0 at sea level', () => {
        expect(starFade(atm, 0)).toBe(0);
    });

    it('grows monotonically with altitude', () => {
        expect(starFade(atm, 10000)).toBeGreaterThan(starFade(atm, 5000));
        expect(starFade(atm, 20000)).toBeGreaterThan(0.9);
    });
});

describe('atmosphereVisible', () => {
    it('renders within 100 shell radii, skips beyond', () => {
        const r = shellRadius(world.byId.get('1a')!);
        expect(atmosphereVisible(1e7, r)).toBe(true);
        expect(atmosphereVisible(1e8, r)).toBe(false);
    });
});

describe('atmosphereScatteringColors', () => {
    it('keeps Earth-like defaults when scales are omitted', () => {
        const colors = atmosphereScatteringColors(atm);
        expect(colors.betaR[2]).toBeGreaterThan(colors.betaR[0]);
        expect(colors.betaM).toEqual([20e-6, 20e-6, 20e-6]);
        expect(colors.mieG).toBe(0.76);
    });

    it('gives 1b warm Rayleigh/Mie coefficients and resets them for other bodies', () => {
        const mars = atmosphereScatteringColors(world.byId.get('1b')!.atmosphere!);
        expect(mars.betaR[0]).toBeGreaterThan(mars.betaR[1]);
        expect(mars.betaR[1]).toBeGreaterThan(mars.betaR[2]);
        expect(mars.betaM[0]).toBeGreaterThan(mars.betaM[2]);
        expect(mars.mieG).toBe(0.6);

        const earth = atmosphereScatteringColors(world.byId.get('1a')!.atmosphere!);
        expect(earth).toEqual(atmosphereScatteringColors(atm));
    });
});
