import { v3, type Vec3 } from './vec3';
import { quatMul, type Quat } from './ship';

// Diagonal inertia of the ship collider (cuboid 2×2×8 m, 1000 kg), matching
// what Rapier derives from the collider. Rapier is the source of truth; keep
// these in sync with the collider dimensions.
export const SHIP_INERTIA: Vec3 = { x: 5667, y: 5667, z: 667 };

// Max RCS torque per body axis (~1 rad/s² at full deflection).
export const RCS_TORQUE: Vec3 = { x: 5667, y: 5667, z: 667 };

const KP = 11334; // ωn = sqrt(KP/I) ≈ 1.4 rad/s: settles < 0.02 rad/s in 5 s
// ~critical damping per axis: kd = 2·sqrt(KP·I). A single scalar would be
// heavily overdamped on z (I=667) and settle too slowly.
const KD: Vec3 = { x: 16028, y: 16028, z: 5500 };

const clamp = (x: number, lim: number) => Math.min(lim, Math.max(-lim, x));

// PD attitude controller. Returns the body-frame torque that drives attitude
// to target and damps omega. Shortest path: quaternion sign fixed by w.
export function sasTorque(attitude: Quat, omega: Vec3, target: Quat): Vec3 {
    const conj: Quat = { w: attitude.w, x: -attitude.x, y: -attitude.y, z: -attitude.z };
    let qe = quatMul(conj, target);
    if (qe.w < 0) qe = { w: -qe.w, x: -qe.x, y: -qe.y, z: -qe.z };
    return v3(
        clamp(KP * 2 * qe.x - KD.x * omega.x, RCS_TORQUE.x),
        clamp(KP * 2 * qe.y - KD.y * omega.y, RCS_TORQUE.y),
        clamp(KP * 2 * qe.z - KD.z * omega.z, RCS_TORQUE.z)
    );
}
