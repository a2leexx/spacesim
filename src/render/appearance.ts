import type { Body, BodyKind } from '../sim/body';

const DEFAULT_COLORS: Record<BodyKind, number> = {
    star: 0xffdd66,
    planet: 0x7f9fc4,
    moon: 0x9a9a9a,
};

// Sun effective temperature, the reference for both colour and brightness.
export const SUN_TEMPERATURE = 5772;

export function bodyColor(body: Body): number {
    if (body.kind === 'star' && body.appearance?.temperature !== undefined) {
        return planckColor(body.appearance.temperature);
    }
    return body.appearance?.color ?? DEFAULT_COLORS[body.kind];
}

// Relative bolometric brightness of a star: (T / T_sun)^4. Multiplies the
// projected area (∝ R²) so flux ∝ R²T⁴. Independent of radius by design.
export function starBrightness(temperature: number): number {
    const r = temperature / SUN_TEMPERATURE;
    return r * r * r * r;
}

// Planck spectrum of a black-body at T -> CIE XYZ -> sRGB, normalised so the
// brightest channel is 255. Cached because the shader calls it per frame and
// only a handful of temperatures exist.
const colorCache = new Map<number, number>();

export function planckColor(temperature: number): number {
    const key = Math.round(temperature);
    const cached = colorCache.get(key);
    if (cached !== undefined) return cached;
    const color = blackbodySRGB(temperature);
    colorCache.set(key, color);
    return color;
}

function blackbodySRGB(temperature: number): number {
    let X = 0;
    let Y = 0;
    let Z = 0;
    // Sample the visible spectrum in 5 nm steps.
    for (let lambda = 380; lambda <= 780; lambda += 5) {
        const intensity = planck(lambda, temperature);
        const [x, y, z] = cie(lambda);
        X += intensity * x;
        Y += intensity * y;
        Z += intensity * z;
    }
    if (Y <= 0) return 0xffdd66;
    X /= Y;
    Z /= Y;
    // XYZ -> linear sRGB.
    let r = 3.2406 * X - 1.5372 - 0.4986 * Z;
    let g = -0.9689 * X + 1.8758 + 0.0415 * Z;
    let b = 0.0557 * X - 0.204 + 1.057 * Z;
    r = Math.max(0, r);
    g = Math.max(0, g);
    b = Math.max(0, b);
    // Normalise by the brightest channel, then gamma-encode.
    const m = Math.max(r, g, b);
    if (m <= 0) return 0xffffff;
    r /= m;
    g /= m;
    b /= m;
    const gamma = (v: number): number => Math.round(255 * Math.pow(v, 1 / 2.2));
    return (gamma(r) << 16) | (gamma(g) << 8) | gamma(b);
}

// Planck spectral radiance (arbitrary units), wavelength in nm.
function planck(wavelengthNm: number, temperature: number): number {
    const l = wavelengthNm * 1e-9;
    const h = 6.626e-34;
    const c = 2.998e8;
    const k = 1.381e-23;
    return (2 * h * c * c) / Math.pow(l, 5) / (Math.exp((h * c) / (l * k * temperature)) - 1);
}

// CIE 1931 colour-matching functions, multi-lobe Gaussian approximation.
function cie(wavelengthNm: number): [number, number, number] {
    const g = (x: number, mu: number, s1: number, s2: number): number => {
        const t = (x - mu) / (x < mu ? s1 : s2);
        return Math.exp(-0.5 * t * t);
    };
    const x =
        1.056 * g(wavelengthNm, 599.8, 37.9, 31.0) +
        0.362 * g(wavelengthNm, 442.0, 16.0, 26.7) -
        0.065 * g(wavelengthNm, 501.1, 20.4, 26.2);
    const y =
        0.821 * g(wavelengthNm, 568.8, 46.9, 40.5) +
        0.286 * g(wavelengthNm, 530.9, 16.3, 31.1);
    const z =
        1.217 * g(wavelengthNm, 437.0, 11.8, 36.0) +
        0.681 * g(wavelengthNm, 459.0, 26.0, 13.8);
    return [x, y, z];
}