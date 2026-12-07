import { norm, scale, add, sub, cross, type Vec3 } from './vec3';
import type { Quat } from './ship';

// A body's spin: axis (unit, body frame) and angular rate (rad/s) with an
// epoch angle. Each body carries its own so axes can be tilted per body.
export interface Rotation {
    axis: Vec3;
    omega: number;
    phase0: number;
}

export function angleAt(rot: Rotation, t: number): number {
    return rot.phase0 + rot.omega * t;
}

// Angular velocity vector: axis (normalised) scaled by rate.
export function omegaVec(rot: Rotation): Vec3 {
    return scale(norm(rot.axis), rot.omega);
}

// Rotation about `axis` by `angle` as a unit quaternion (axis, angle).
export function axisAngle(axis: Vec3, angle: number): Quat {
    const a = norm(axis);
    const h = angle / 2;
    const s = Math.sin(h);
    return { w: Math.cos(h), x: a.x * s, y: a.y * s, z: a.z * s };
}

export function rotationQuat(rot: Rotation, t: number): Quat {
    return axisAngle(rot.axis, angleAt(rot, t));
}

export function quatConjugate(q: Quat): Quat {
    return { w: q.w, x: -q.x, y: -q.y, z: -q.z };
}

// Rotate a vector by a quaternion (v' = q v q⁻¹).
export function quatRotateVec(q: Quat, v: Vec3): Vec3 {
    const u = { x: q.x, y: q.y, z: q.z };
    const s = q.w;
    const uv = cross(u, v);
    const uuv = cross(u, uv);
    return add(add(v, scale(uv, 2 * s)), scale(uuv, 2));
}

// Inertial (world, planet-centred) → rotating co-moving frame.
// v_rel = R⁻¹·v_inertial − ω×(R⁻¹·r_inertial); r_rel = R⁻¹·r_inertial.
export function toRotating(
    rWorld: Vec3,
    vWorld: Vec3,
    rot: Rotation,
    t: number
): { r: Vec3; v: Vec3 } {
    const inv = quatConjugate(rotationQuat(rot, t));
    const r = quatRotateVec(inv, rWorld);
    const vFrame = quatRotateVec(inv, vWorld);
    const v = sub(vFrame, cross(omegaVec(rot), r));
    return { r, v };
}

// Rotating co-moving frame → inertial (world, planet-centred). Inverse of
// toRotating: r = R·r_rel, v = R·v_rel + ω×(R·r_rel).
export function toInertial(rRel: Vec3, vRel: Vec3, rot: Rotation, t: number): { r: Vec3; v: Vec3 } {
    const q = rotationQuat(rot, t);
    const r = quatRotateVec(q, rRel);
    const v = add(quatRotateVec(q, vRel), cross(omegaVec(rot), r));
    return { r, v };
}
