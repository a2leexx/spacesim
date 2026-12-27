import { v3, sub, scale, dot, cross, len, type Vec3 } from './vec3';

export interface Elements {
    a: number; // semi-major axis (negative for hyperbola)
    e: number; // eccentricity
    i: number; // inclination
    Omega: number; // longitude of ascending node
    omega: number; // argument of periapsis
    nu: number; // true anomaly at epoch
    mu: number; // gravitational parameter of the central body
}

export interface StateVector {
    r: Vec3;
    v: Vec3;
}

const EPS = 1e-10;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export const meanMotion = (mu: number, a: number): number => Math.sqrt(mu / Math.abs(a) ** 3);

// Returns eccentric anomaly E for e<1, hyperbolic anomaly H for e>1.
export function solveKepler(M: number, e: number): number {
    if (e < 1) {
        let E = e < 0.8 ? M : Math.PI;
        for (let k = 0; k < 60; k++) {
            const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
            E -= dE;
            if (Math.abs(dE) < 1e-13) break;
        }
        return E;
    }
    let H = Math.asinh(M / e);
    for (let k = 0; k < 100; k++) {
        const dH = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
        H -= dH;
        if (Math.abs(dH) < 1e-13) break;
    }
    return H;
}

export function elementsFromState(r: Vec3, v: Vec3, mu: number): Elements {
    const rmag = len(r);
    const vmag = len(v);
    const h = cross(r, v);
    const hmag = len(h);
    const n = cross(v3(0, 0, 1), h);
    const nmag = len(n);
    const rdotv = dot(r, v);

    const evec = scale(sub(scale(r, vmag * vmag - mu / rmag), scale(v, rdotv)), 1 / mu);
    const e = len(evec);
    const energy = (vmag * vmag) / 2 - mu / rmag;
    const a = -mu / (2 * energy);
    const i = Math.acos(clamp(h.z / hmag, -1, 1));

    let Omega = 0;
    if (nmag > EPS) {
        Omega = Math.atan2(n.y, n.x);
        if (Omega < 0) Omega += 2 * Math.PI;
    }

    let omega = 0;
    if (nmag > EPS && e > EPS) {
        omega = Math.acos(clamp(dot(n, evec) / (nmag * e), -1, 1));
        if (evec.z < 0) omega = 2 * Math.PI - omega;
    }

    let nu: number;

    if (e > EPS) {
        nu = Math.acos(clamp(dot(evec, r) / (e * rmag), -1, 1));
        if (rdotv < 0) nu = 2 * Math.PI - nu;
    } else if (nmag > EPS) {
        nu = Math.acos(clamp(dot(n, r) / (nmag * rmag), -1, 1));
        if (r.z < 0) nu = 2 * Math.PI - nu;
    } else {
        nu = Math.atan2(r.y, r.x);
        if (nu < 0) nu += 2 * Math.PI;
    }

    return { a, e, i, Omega, omega, nu, mu };
}

function rotate(pf: Vec3, Omega: number, i: number, omega: number): Vec3 {
    const co = Math.cos(omega);
    const so = Math.sin(omega);
    const x1 = co * pf.x - so * pf.y;
    const y1 = so * pf.x + co * pf.y;
    const z1 = pf.z;

    const ci = Math.cos(i);
    const si = Math.sin(i);
    const y2 = ci * y1 - si * z1;
    const z2 = si * y1 + ci * z1;

    const cO = Math.cos(Omega);
    const sO = Math.sin(Omega);
    return v3(cO * x1 - sO * y2, sO * x1 + cO * y2, z2);
}

export function stateFromElements(el: Elements): StateVector {
    const { a, e, i, Omega, omega, nu, mu } = el;
    const p = a * (1 - e * e);
    const rmag = p / (1 + e * Math.cos(nu));
    const cosNu = Math.cos(nu);
    const sinNu = Math.sin(nu);
    const rPf = v3(rmag * cosNu, rmag * sinNu, 0);
    const k = Math.sqrt(mu / p);
    const vPf = v3(-k * sinNu, k * (e + cosNu), 0);
    return { r: rotate(rPf, Omega, i, omega), v: rotate(vPf, Omega, i, omega) };
}

const eccToTrue = (E: number, e: number) =>
    2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));

const trueToEcc = (nu: number, e: number) =>
    2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));

const hypToTrue = (H: number, e: number) =>
    2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(H / 2), Math.sqrt(e - 1) * Math.cosh(H / 2));

const trueToHyp = (nu: number, e: number) =>
    2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));

// Position-only Kepler for body ephemerides (Omega = omega = 0): skips velocity
// rotation and true-anomaly conversions performed by full state propagation.
export function positionFromOrbit(
    orbit: { a: number; e: number; i: number; phase0: number },
    mu: number,
    t: number
): Vec3 {
    const { a, e, i, phase0 } = orbit;
    if (e >= 1 || a <= 0) {
        return propagate({ a, e, i, Omega: 0, omega: 0, nu: phase0, mu }, t).r;
    }
    const n = meanMotion(mu, a);
    const E0 = trueToEcc(phase0, e);
    const M = E0 - e * Math.sin(E0) + n * t;
    const E = solveKepler(M, e);
    const rPf = v3(a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E), 0);
    return rotate(rPf, 0, i, 0);
}

export function propagate(el: Elements, t: number): StateVector {
    const n = meanMotion(el.mu, el.a);
    if (el.e < 1) {
        const E0 = trueToEcc(el.nu, el.e);
        const M = E0 - el.e * Math.sin(E0) + n * t;
        const nu = eccToTrue(solveKepler(M, el.e), el.e);
        return stateFromElements({ ...el, nu });
    }
    const H0 = trueToHyp(el.nu, el.e);
    const M = el.e * Math.sinh(H0) - H0 + n * t;
    const nu = hypToTrue(solveKepler(M, el.e), el.e);
    return stateFromElements({ ...el, nu });
}
