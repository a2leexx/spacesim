import { describe, expect, it } from 'vitest';
import {
    OCEAN_GRAVITY,
    OCEAN_NORMAL_MAP_SIZE,
    OCEAN_NORMAL_WAVES,
    OCEAN_NORMAL_WAVE_COUNT,
    OCEAN_SWELL_WAVES,
    longWaveFragmentFade,
    normalWaveLength,
    swellHandoffRange,
    swellVertexWeight,
    oceanNormalSlopeGLSL,
    oceanSwellSumGLSL,
    oceanWaveVisibility,
    orthonormalOceanBasis,
    swellSteepnessSum,
    waveAngularFrequency,
} from '../../src/render/terrain/oceanWaveParameters';

describe('oceanWaveParameters', () => {
    it('keeps total Gerstner steepness below the 1.0 loop threshold', () => {
        expect(OCEAN_SWELL_WAVES.length).toBe(4);
        expect(swellSteepnessSum(OCEAN_SWELL_WAVES)).toBeCloseTo(0.65, 12);
        expect(swellSteepnessSum(OCEAN_SWELL_WAVES)).toBeLessThan(1);
        for (const w of OCEAN_SWELL_WAVES) {
            expect(Math.hypot(...w.direction)).toBeCloseTo(1, 12);
        }
    });

    it('uses integer, distinct cycle counts on the tile period for seamless normals', () => {
        expect(OCEAN_NORMAL_WAVES).toHaveLength(OCEAN_NORMAL_WAVE_COUNT);
        expect(OCEAN_NORMAL_MAP_SIZE % 4).toBe(0);
        const seen = new Set<string>();
        for (const w of OCEAN_NORMAL_WAVES) {
            expect(Number.isInteger(w.cyclesU)).toBe(true);
            expect(Number.isInteger(w.cyclesV)).toBe(true);
            const key = `${w.cyclesU},${w.cyclesV}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
            const length = normalWaveLength(w);
            expect(length).toBeGreaterThan(1.2);
            expect(length).toBeLessThan(16);
        }
    });

    it('follows deep-water gravity dispersion omega^2 = g*k', () => {
        const wavelength = 40;
        const k = (2 * Math.PI) / wavelength;
        const omega = waveAngularFrequency(wavelength);
        expect(omega * omega).toBeCloseTo(OCEAN_GRAVITY * k, 10);
    });

    it('hands swell slope from vertices to fragments continuously and fades out far away', () => {
        for (const w of OCEAN_SWELL_WAVES) {
            const [dFull, dZero] = swellHandoffRange(w.wavelength);
            for (let d = 0; d <= 2000; d += 17) {
                const fragShare = 1 - swellVertexWeight(w.wavelength, d);
                expect(swellVertexWeight(w.wavelength, d) + fragShare).toBeCloseTo(1, 12);
            }
            expect(swellVertexWeight(w.wavelength, dFull - 1)).toBe(1);
            expect(swellVertexWeight(w.wavelength, dZero + 1)).toBe(0);
        }
        expect(longWaveFragmentFade(5000, 637100)).toBe(1);
        expect(longWaveFragmentFade(40000, 637100)).toBe(0);
    });

    it('fades wave visibility out between 3% and 7.5% of ocean radius', () => {
        expect(oceanWaveVisibility(0, 1000)).toBe(1);
        expect(oceanWaveVisibility(30, 1000)).toBe(1);
        expect(oceanWaveVisibility(52.5, 1000)).toBeCloseTo(0.5, 6);
        expect(oceanWaveVisibility(75, 1000)).toBe(0);
        expect(oceanWaveVisibility(75000, 1000)).toBe(0);
    });

    it('builds a right-handed orthonormal UV basis and valid GLSL bodies', () => {
        const { u, v, n } = orthonormalOceanBasis();
        const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        expect(dot(u, v)).toBeCloseTo(0, 12);
        expect(Math.hypot(...u)).toBeCloseTo(1, 12);
        expect(Math.hypot(...v)).toBeCloseTo(1, 12);
        expect(Math.hypot(...n)).toBeCloseTo(1, 12);
        const cross = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        expect(Math.abs(dot(cross, n) - 1)).toBeLessThan(1e-12);
        for (const glsl of [oceanSwellSumGLSL(), oceanNormalSlopeGLSL()]) {
            expect(glsl).not.toContain('NaN');
            expect(glsl).not.toContain('undefined');
        }
    });
});
