export interface OceanSwellWave {
    wavelength: number;
    amplitude: number;
    steepness: number;
    direction: readonly [number, number, number];
    phase0: number;
}

export interface OceanNormalWave {
    cyclesU: number;
    cyclesV: number;
    slopeAmplitude: number;
}

// Water waves use gravity of the local surface so phase speeds follow the
// dispersion relation c = sqrt(g/k); planet 1a surface gravity is mu / r^2.
export const OCEAN_GRAVITY = 9.82;
export const OCEAN_NORMAL_TILE_METERS = 48;
export const OCEAN_NORMAL_MAP_SIZE = 512;
export const OCEAN_NORMAL_WAVE_COUNT = 15;

function norm3(v: readonly [number, number, number]): [number, number, number] {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
}

const SWELL_LENGTHS = [92, 61, 41, 27] as const;
const SWELL_DIRECTIONS = [
    norm3([0.98, 0.3, 0.18]),
    norm3([0.82, -0.16, 0.55]),
    norm3([0.66, 0.24, 0.72]),
    norm3([0.5, -0.1, 0.86]),
];
const SWELL_AMPLITUDE_OVER_LENGTH = 0.01;
const SWELL_TOTAL_STEEPNESS = 0.65;

export const OCEAN_SWELL_WAVES: readonly OceanSwellWave[] = SWELL_LENGTHS.map((wavelength, i) => {
    const k = (2 * Math.PI) / wavelength;
    const amplitude = wavelength * SWELL_AMPLITUDE_OVER_LENGTH;
    const steepness = SWELL_TOTAL_STEEPNESS / (SWELL_LENGTHS.length * k * amplitude);
    return {
        wavelength,
        amplitude,
        steepness,
        direction: SWELL_DIRECTIONS[i],
        phase0: i * 1.93,
    };
});

// Integer cycle counts over the tile period guarantee seamless RepeatWrapping.
export const OCEAN_NORMAL_WAVES: readonly OceanNormalWave[] = [
    [3, 2],
    [5, -1],
    [4, -5],
    [8, 2],
    [9, -6],
    [7, 9],
    [13, 3],
    [11, -11],
    [14, -8],
    [10, 16],
    [19, 5],
    [17, -13],
    [22, 9],
    [15, -25],
    [29, -7],
].map(([cyclesU, cyclesV]) => ({ cyclesU, cyclesV, slopeAmplitude: 0.055 }));

export function swellSteepnessSum(waves: readonly OceanSwellWave[]): number {
    return waves.reduce(
        (sum, w) => sum + (w.steepness * 2 * Math.PI * w.amplitude) / w.wavelength,
        0
    );
}

export function normalWaveLength(wave: OceanNormalWave): number {
    return OCEAN_NORMAL_TILE_METERS / Math.hypot(wave.cyclesU, wave.cyclesV);
}

// Angular frequency omega = sqrt(g*k) for deep-water gravity waves.
export function waveAngularFrequency(wavelength: number, gravity = OCEAN_GRAVITY): number {
    return Math.sqrt((gravity * 2 * Math.PI) / wavelength);
}

// Radius-derived visibility fade (fraction of ocean radius altitude): waves are
// fully visible up to 3% of R and gone by 7.5% of R (~47.8 km on planet 1a).
export function oceanWaveVisibility(altitude: number, oceanRadius: number): number {
    const t = Math.min(1, Math.max(0, (altitude - oceanRadius * 0.03) / (oceanRadius * 0.045)));
    return 1 - t * t * (3 - 2 * t);
}

export function orthonormalOceanBasis(): {
    u: [number, number, number];
    v: [number, number, number];
    n: [number, number, number];
} {
    const u = norm3([0.86, 0.18, -0.47]);
    const refN = norm3([-0.12, 0.96, 0.21]);
    // Gram-Schmidt so u and v are exact orthogonal unit vectors and u x v = n.
    const d = u[0] * refN[0] + u[1] * refN[1] + u[2] * refN[2];
    const n = norm3([refN[0] - u[0] * d, refN[1] - u[1] * d, refN[2] - u[2] * d]);
    const v: [number, number, number] = [
        n[1] * u[2] - n[2] * u[1],
        n[2] * u[0] - n[0] * u[2],
        n[0] * u[1] - n[1] * u[0],
    ];
    return { u, v, n };
}

const f = (x: number): string => x.toFixed(6);

const smooth = (edge0: number, edge1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

// Distance handoff bounds per swell wavelength. Pure camera-distance weights
// are identical at shared vertices of any two quadtree leaves, avoiding LOD seams.
export function swellHandoffRange(wavelength: number): [number, number] {
    return [wavelength * 4.2, wavelength * 8.5];
}

export function swellVertexWeight(wavelength: number, camDist: number): number {
    const [dFull, dZero] = swellHandoffRange(wavelength);
    return 1 - smooth(dFull, dZero, camDist);
}

// Long-wave fragment slopes reach out to ~10 km and fade to zero by ~27 km on 1a
// (covering the geometric sea horizon at few-hundred-metre altitudes).
export function longWaveFragmentFade(camDist: number, oceanRadius: number): number {
    return 1 - smooth(0.016 * oceanRadius, 0.042 * oceanRadius, camDist);
}

export function oceanSwellSumGLSL(): string {
    return OCEAN_SWELL_WAVES.map((w) => {
        const k = (2 * Math.PI) / w.wavelength;
        const omega = waveAngularFrequency(w.wavelength);
        const [dFull, dZero] = swellHandoffRange(w.wavelength);
        const [dx, dy, dz] = w.direction;
        return `
    {
        vec3 dirW = vec3(${f(dx)}, ${f(dy)}, ${f(dz)});
        vec3 tanW = normalize(dirW - up * dot(up, dirW));
        float wV = 1.0 - smoothstep(${f(dFull)}, ${f(dZero)}, camDist);
        float phase = ${f(k)} * dot(pLocal, dirW) - ${f(omega)} * uOceanTime + ${f(w.phase0)};
        float amp = ${f(w.amplitude)} * wV * envFade;
        float horiz = ${f(w.steepness)} * amp * cos(phase) * horizMask;
        disp += up * (amp * sin(phase)) + tanW * horiz;
    }`;
    }).join('\n');
}

export function oceanFragmentSwellSlopeGLSL(): string {
    return OCEAN_SWELL_WAVES.map((w) => {
        const k = (2 * Math.PI) / w.wavelength;
        const kA = k * w.amplitude;
        const omega = waveAngularFrequency(w.wavelength);
        const [dFull, dZero] = swellHandoffRange(w.wavelength);
        const [dx, dy, dz] = w.direction;
        return `
        {
            vec3 dirW = vec3(${f(dx)}, ${f(dy)}, ${f(dz)});
            vec3 tanW = normalize(dirW - upL * dot(upL, dirW));
            float wF = smoothstep(${f(dFull)}, ${f(dZero)}, camDist);
            float phase = ${f(k)} * dot(pLoc, dirW) - ${f(omega)} * uOceanTime + ${f(w.phase0)};
            float s = ${f(kA)} * cos(phase) * (wF * longFade);
            slopeUV += vec2(dot(tanW, tLoc), dot(tanW, bLoc)) * s;
        }`;
    }).join('\n');
}

export function oceanNormalSlopeGLSL(): string {
    return OCEAN_NORMAL_WAVES.map((w) => {
        const length = normalWaveLength(w);
        const omega = waveAngularFrequency(length);
        const len = Math.hypot(w.cyclesU, w.cyclesV);
        const du = w.cyclesU / len;
        const dv = w.cyclesV / len;
        // slopeAmplitude is the peak surface slope k*a of this component.
        return `slope += vec2(${f(du)}, ${f(dv)}) * (${f(w.slopeAmplitude)} * cos(6.2831853 * (${w.cyclesU.toFixed(
            1
        )} * uv.x + ${w.cyclesV.toFixed(1)} * uv.y) - ${f(omega)} * uTime));`;
    }).join('\n        ');
}
