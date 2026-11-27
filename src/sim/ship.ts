import { v3, add, scale, cross, dist, len, type Vec3 } from './vec3';
import { accelerationAt } from './gravity';
import { dominantBody, bodyPosition, type World } from './world';
import { dragAccel } from './atmosphere';

export interface Quat {
    w: number;
    x: number;
    y: number;
    z: number;
}

export interface ShipState {
    r: Vec3;
    v: Vec3;
    attitude: Quat;
    omega: Vec3;
    throttle: number; // 0..1
    thrustAccel: number; // max acceleration at full throttle (m/s^2)
    mass: number;
    dragCoef: number; // Cd * A / m
}

export const IDENTITY_QUAT: Quat = { w: 1, x: 0, y: 0, z: 0 };

export function quatMul(a: Quat, b: Quat): Quat {
    return {
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
        x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    };
}

export function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
    const s = Math.sin(angle / 2);
    return { w: Math.cos(angle / 2), x: axis.x * s, y: axis.y * s, z: axis.z * s };
}

function quatNormalize(q: Quat): Quat {
    const n = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z) || 1;
    return { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

// Integrate body-frame angular velocity omega over dt.
export function integrateAttitude(q: Quat, omega: Vec3, dt: number): Quat {
    const rate = len(omega);
    if (rate === 0) return q;
    const dq = quatFromAxisAngle(scale(omega, 1 / rate), rate * dt);
    return quatNormalize(quatMul(q, dq));
}

// Explicit Euler step for angular velocity under a body-frame torque.
export function integrateOmega(omega: Vec3, torqueBody: Vec3, inertia: Vec3, dt: number): Vec3 {
    return v3(
        omega.x + (torqueBody.x / inertia.x) * dt,
        omega.y + (torqueBody.y / inertia.y) * dt,
        omega.z + (torqueBody.z / inertia.z) * dt
    );
}

// Ship thrust axis is local +Z.
export function quatRotate(q: Quat, v: Vec3): Vec3 {
    const qv = v3(q.x, q.y, q.z);
    const t = scale(cross(qv, v), 2);
    return add(add(v, scale(t, q.w)), cross(qv, t));
}

export function shipAccel(world: World, ship: ShipState, t: number): Vec3 {
    const g = accelerationAt(world, ship.r, t);
    const thrust = scale(quatRotate(ship.attitude, v3(0, 0, 1)), ship.throttle * ship.thrustAccel);
    const dom = dominantBody(world, ship.r, t);
    const alt = dist(ship.r, bodyPosition(world, dom.id, t)) - dom.radius;
    const drag = dragAccel(dom.atmosphere, alt, ship.v, ship.dragCoef);
    return add(add(g, thrust), drag);
}
