import { describe, it, expect } from 'vitest';
import { v3, len } from '../../src/sim/vec3';
import { density, dragAccel } from '../../src/sim/atmosphere';
import type { Atmosphere } from '../../src/sim/body';

const atm: Atmosphere = { rho0: 1.2, H: 5000, top: 100000 };

describe('density', () => {
    it('is rho0 at sea level and decays exponentially', () => {
        expect(density(atm, 0)).toBeCloseTo(1.2, 12);
        expect(density(atm, atm.H)).toBeCloseTo(1.2 / Math.E, 12);
    });

    it('is zero at and above the top boundary', () => {
        expect(density(atm, atm.top)).toBe(0);
        expect(density(atm, atm.top + 1)).toBe(0);
    });
});

describe('dragAccel', () => {
    it('opposes velocity with magnitude 0.5*rho*v^2*coef', () => {
        const v = v3(100, 0, 0);
        const d = dragAccel(atm, 0, v, 0.01);
        expect(d.x).toBeCloseTo(-0.5 * 1.2 * 100 * 100 * 0.01, 9);
        expect(d.y).toBeCloseTo(0, 12);
        expect(d.z).toBeCloseTo(0, 12);
    });

    it('is zero above the atmosphere or with no atmosphere', () => {
        expect(len(dragAccel(atm, atm.top + 1, v3(100, 0, 0), 0.01))).toBe(0);
        expect(len(dragAccel(null, 0, v3(100, 0, 0), 0.01))).toBe(0);
    });
});
