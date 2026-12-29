import { len, type Vec3 } from '../sim/vec3';
import { elementsFromState, meanMotion } from '../sim/kepler';

export interface HudValues {
    altitude: number;
    speed: number;
    apoapsis: number;
    periapsis: number;
    period: number;
}

export function computeHud(r: Vec3, v: Vec3, mu: number, bodyRadius: number): HudValues {
    const el = elementsFromState(r, v, mu);
    const altitude = len(r) - bodyRadius;
    const periapsis = el.a * (1 - el.e) - bodyRadius;
    const apoapsis = el.e < 1 ? el.a * (1 + el.e) - bodyRadius : Infinity;
    const period = el.e < 1 ? (2 * Math.PI) / meanMotion(mu, el.a) : Infinity;
    return { altitude, speed: len(v), apoapsis, periapsis, period };
}

export const fmt = (m: number): string => {
    if (!Number.isFinite(m)) return '∞';
    if (Math.abs(m) >= 1e6) return `${(m / 1e6).toFixed(2)} Mm`;
    if (Math.abs(m) >= 1e3) return `${(m / 1e3).toFixed(2)} km`;
    return `${m.toFixed(1)} m`;
};

export const fmtTime = (s: number): string => {
    if (!Number.isFinite(s)) return '∞';
    if (s >= 86400) return `${(s / 86400).toFixed(2)} d`;
    if (s >= 3600) return `${(s / 3600).toFixed(2)} h`;
    if (s >= 60) return `${(s / 60).toFixed(1)} min`;
    return `${s.toFixed(0)} s`;
};

export class Hud {
    constructor(private el: HTMLElement) {}

    update(
        h: HudValues,
        warp: number,
        bodyName: string,
        throttle: number,
        sasMode: string | null,
        sasRefName: string | null = null,
        targetLine = '',
        maneuverLine = '',
        gpuLine = ''
    ): void {
        const sasLabel = sasMode
            ? `   SAS ${sasMode.replaceAll('-', ' ').toUpperCase()}${
                  sasRefName ? ` @ ${sasRefName}` : ''
              }`
            : '';
        const warpLabel = warp >= 1000 ? `x${warp / 1000}k` : `x${warp}`;
        this.el.textContent =
            `body: ${bodyName}   warp: ${warpLabel}   thr: ${(throttle * 100).toFixed(0)}%${sasLabel}\n` +
            `alt: ${fmt(h.altitude)}   spd: ${fmt(h.speed)}\n` +
            `apo: ${fmt(h.apoapsis)}   peri: ${fmt(h.periapsis)}   T: ${fmtTime(h.period)}` +
            (maneuverLine ? `\n${maneuverLine}` : '') +
            (targetLine ? `\n${targetLine}` : '') +
            (gpuLine ? `\n${gpuLine}` : '');
    }
}
