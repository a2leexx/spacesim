import { v3, add, sub, scale, len, type Vec3 } from './vec3';
import { bodyPosition, type World } from './world';

// Summed gravitational field of all bodies (restricted N-body; ship is massless).
export function accelerationAt(world: World, r: Vec3, t: number): Vec3 {
    let acc = v3(0, 0, 0);
    for (const b of world.bodies) {
        const dvec = sub(bodyPosition(world, b.id, t), r);
        const d = len(dvec);
        if (d < 1e-6) continue;
        acc = add(acc, scale(dvec, b.mu / (d * d * d)));
    }
    return acc;
}
