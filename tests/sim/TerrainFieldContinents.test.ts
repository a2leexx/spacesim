import { describe, expect, it } from 'vitest';
import type { Body } from '../../src/sim/body';
import { surfaceHeight } from '../../src/sim/terrain/TerrainField';
import { scale, v3 } from '../../src/sim/vec3';

const body = {
    id: '1a',
    radius: 6.371e5,
    ocean: { level: 0, color: 0x164a78 },
} as Body;

describe('continental terrain', () => {
    it('keeps the ocean launch pad above sea level', () => {
        expect(surfaceHeight(body, v3(0, body.radius, 0))).toBe(150);
    });

    it('forms distinct ocean-floor and continental elevation populations', () => {
        const heights: number[] = [];
        const samples = 512;
        for (let i = 0; i < samples; i++) {
            const y = 1 - (2 * (i + 0.5)) / samples;
            const radius = Math.sqrt(1 - y * y);
            const angle = i * Math.PI * (3 - Math.sqrt(5));
            const direction = v3(radius * Math.cos(angle), y, radius * Math.sin(angle));
            heights.push(surfaceHeight(body, scale(direction, body.radius)));
        }
        const oceanFloor = heights.filter((height) => height < -2500);
        const continentalPlateau = heights.filter((height) => height > 300);
        const continentalSlopes = heights.filter((height) => height >= -2500 && height <= 300);
        expect(oceanFloor.length).toBeGreaterThan(samples * 0.2);
        expect(continentalPlateau.length).toBeGreaterThan(samples * 0.2);
        expect(continentalSlopes.length).toBeLessThan(samples * 0.45);
    });
});
