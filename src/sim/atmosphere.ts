import { v3, scale, len, type Vec3 } from './vec3';
import type { Atmosphere } from './body';

export function density(atm: Atmosphere, altitude: number): number {
    if (altitude >= atm.top) return 0;
    const h = Math.max(altitude, 0);
    return atm.rho0 * Math.exp(-h / atm.H);
}

// dragCoef = Cd * A / m (ballistic coefficient). Acceleration opposes velocity.
export function dragAccel(
    atm: Atmosphere | null,
    altitude: number,
    v: Vec3,
    dragCoef: number
): Vec3 {
    if (!atm) return v3(0, 0, 0);
    const rho = density(atm, altitude);
    const speed = len(v);
    if (rho === 0 || speed === 0) return v3(0, 0, 0);
    return scale(v, -0.5 * rho * speed * dragCoef);
}
