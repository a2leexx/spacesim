import { add, type Vec3 } from './vec3';
import { propagate, type Elements } from './kepler';
import type { Rotation } from './rotation';

export interface Orbit {
    a: number;
    e: number;
    i: number;
    phase0: number; // true anomaly at epoch
}

export interface Atmosphere {
    rho0: number; // sea-level density
    H: number; // scale height
    top: number; // upper boundary (above this, density = 0)
    // Per-channel multipliers on Earth-like Rayleigh and Mie scattering.
    rayleighBetaScale?: [number, number, number];
    mieBetaScale?: [number, number, number];
    // Mie asymmetry parameter: lower values spread dust glow across the sky.
    mieG?: number;
}

export type BodyKind = 'star' | 'planet' | 'moon';

export interface Ocean {
    level: number;
    color: number;
}

export interface Body {
    id: string;
    name: string;
    kind: BodyKind;
    mu: number;
    radius: number;
    parent: string | null;
    orbit: Orbit | null;
    // Spin about `axis` (body frame) at `omega` rad/s from epoch angle `phase0`.
    rotation: Rotation;
    atmosphere: Atmosphere | null;
    ocean?: Ocean;
    // Stars: radius and temperature are independent (white dwarfs are hot but
    // tiny, red giants are cool but huge). Temperature drives colour and, via
    // T^4, brightness; radius drives angular size.
    appearance?: { color?: number; temperature?: number };
    position?: Vec3; // fixed position for root bodies (stars)
}

export function orbitPosition(orbit: Orbit, parentMu: number, t: number): Vec3 {
    const el: Elements = {
        a: orbit.a,
        e: orbit.e,
        i: orbit.i,
        Omega: 0,
        omega: 0,
        nu: orbit.phase0,
        mu: parentMu,
    };
    return propagate(el, t).r;
}

export function positionAt(body: Body, parentMu: number, parentPos: Vec3, t: number): Vec3 {
    if (!body.orbit) return parentPos;
    return add(parentPos, orbitPosition(body.orbit, parentMu, t));
}
