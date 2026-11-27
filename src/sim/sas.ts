import type { Quat } from './ship';
import { cross, dot, len, norm, scale, sub, type Vec3 } from './vec3';

export type OrbitSasMode =
    'prograde' | 'retrograde' | 'normal' | 'antinormal' | 'radial-out' | 'radial-in';

function quatFromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
    const trace = x.x + y.y + z.z;
    if (trace > 0) {
        const s = Math.sqrt(trace + 1) * 2;
        return { w: s / 4, x: (y.z - z.y) / s, y: (z.x - x.z) / s, z: (x.y - y.x) / s };
    }
    if (x.x > y.y && x.x > z.z) {
        const s = Math.sqrt(1 + x.x - y.y - z.z) * 2;
        return { w: (y.z - z.y) / s, x: s / 4, y: (y.x + x.y) / s, z: (z.x + x.z) / s };
    }
    if (y.y > z.z) {
        const s = Math.sqrt(1 + y.y - x.x - z.z) * 2;
        return { w: (z.x - x.z) / s, x: (y.x + x.y) / s, y: s / 4, z: (z.y + y.z) / s };
    }
    const s = Math.sqrt(1 + z.z - x.x - y.y) * 2;
    return { w: (x.y - y.x) / s, x: (z.x + x.z) / s, y: (z.y + y.z) / s, z: s / 4 };
}

export function orbitSasTarget(mode: OrbitSasMode, r: Vec3, v: Vec3): Quat | null {
    if (len(r) === 0 || len(v) === 0 || len(cross(r, v)) === 0) return null;

    const radial = norm(r);
    const prograde = norm(v);
    const normal = norm(cross(r, v));
    const directions: Record<OrbitSasMode, Vec3> = {
        prograde,
        retrograde: scale(prograde, -1),
        normal,
        antinormal: scale(normal, -1),
        'radial-out': radial,
        'radial-in': scale(radial, -1),
    };
    const z = directions[mode];
    const reference = mode === 'radial-out' || mode === 'radial-in' ? prograde : radial;
    const x = norm(sub(reference, scale(z, dot(reference, z))));
    const y = cross(z, x);
    return quatFromBasis(x, y, z);
}
