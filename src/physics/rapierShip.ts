import RAPIER from '@dimforge/rapier3d-compat';
import { v3, add, sub, scale, norm, cross, type Vec3 } from '../sim/vec3';
import { quatRotate, type Quat, type ShipState } from '../sim/ship';
import { surfaceHeight } from '../sim/noise';
import type { Body } from '../sim/body';

export const SHIP_HALF_HEIGHT = 4;
const RECENTER_DIST = 10000;
const RESET_SPEED = 300; // KSP-style: transfer local speed into the frame above this

// Terrain height above mean surface (metres) at local pad-relative coords (x, z).
// Samples the shared global field so physics ground and visual terrain agree.
export function heightAt(body: Body, x: number, z: number): number {
    return surfaceHeight(body, scale(norm(v3(x, body.radius, z)), body.radius));
}

// Quaternion for a right-handed orthonormal basis given as column vectors.
function quatFromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
    const m00 = x.x,
        m01 = y.x,
        m02 = z.x;
    const m10 = x.y,
        m11 = y.y,
        m12 = z.y;
    const m20 = x.z,
        m21 = y.z,
        m22 = z.z;
    const tr = m00 + m11 + m22;
    let w: number, qx: number, qy: number, qz: number;
    if (tr > 0) {
        const s = Math.sqrt(tr + 1) * 2;
        w = 0.25 * s;
        qx = (m21 - m12) / s;
        qy = (m02 - m20) / s;
        qz = (m10 - m01) / s;
    } else if (m00 > m11 && m00 > m22) {
        const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
        w = (m21 - m12) / s;
        qx = 0.25 * s;
        qy = (m01 + m10) / s;
        qz = (m02 + m20) / s;
    } else if (m11 > m22) {
        const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
        w = (m02 - m20) / s;
        qx = (m01 + m10) / s;
        qy = 0.25 * s;
        qz = (m12 + m21) / s;
    } else {
        const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
        w = (m10 - m01) / s;
        qx = (m02 + m20) / s;
        qy = (m12 + m21) / s;
        qz = 0.25 * s;
    }
    return { w, x: qx, y: qy, z: qz };
}

export class RapierShip {
    private world: RAPIER.World;
    private body: RAPIER.RigidBody;
    private origin: Vec3 = v3(0, 0, 0);
    private frameVel: Vec3 = v3(0, 0, 0);
    private params: ShipState;
    private groundBody: RAPIER.RigidBody;
    private groundCollider: RAPIER.Collider | null = null;
    private groundLocal: Vec3 = v3(0, 0, 0);
    readonly mass: number;

    constructor(mass = 1000) {
        this.mass = mass;
        this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
        const desc = RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(0, 0, 0)
            .setGravityScale(0)
            .setCcdEnabled(true);
        this.body = this.world.createRigidBody(desc);
        // Ground is kinematic so its frame-motion velocity is visible to CCD; a
        // teleported static collider would tunnel through the thin heightfield.
        this.groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
        const volume = 2 * 1 * (2 * SHIP_HALF_HEIGHT) * (2 * 1);
        // long axis Z = thrust/visual axis, so the upright ship rests on its hull
        // bottom instead of burying the mesh half-depth into the ground
        const col = RAPIER.ColliderDesc.cuboid(1, 1, SHIP_HALF_HEIGHT)
            .setDensity(mass / volume)
            .setFriction(0.8)
            .setRestitution(0);
        this.world.createCollider(col, this.body);
        this.params = {
            r: v3(0, 0, 0),
            v: v3(0, 0, 0),
            attitude: { w: 1, x: 0, y: 0, z: 0 },
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: 30,
            mass,
            dragCoef: 0.01,
        };
    }

    seed(state: ShipState): void {
        this.origin = state.r;
        this.frameVel = state.v; // frame carries the inertial velocity; local velocity starts at 0
        this.params = { ...state };
        this.body.setTranslation({ x: 0, y: 0, z: 0 }, true);
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setRotation(
            { x: state.attitude.x, y: state.attitude.y, z: state.attitude.z, w: state.attitude.w },
            true
        );
        // ShipState.omega is body-frame; Rapier angvel is world-frame.
        const angvel = quatRotate(state.attitude, state.omega);
        this.body.setAngvel({ x: angvel.x, y: angvel.y, z: angvel.z }, true);
        this.groundBody.setTranslation(
            { x: this.groundLocal.x, y: this.groundLocal.y, z: this.groundLocal.z },
            true
        );
    }

    buildGround(body: Body, surfaceWorld: Vec3): void {
        if (this.groundCollider) {
            this.world.removeCollider(this.groundCollider, true);
            this.groundCollider = null;
        }
        this.groundLocal = sub(surfaceWorld, this.origin);
        const n = 32;
        const span = 200;
        const radial = norm(surfaceWorld);
        const ref = Math.abs(radial.y) < 0.9 ? v3(0, 1, 0) : v3(1, 0, 0);
        const tx = norm(cross(radial, ref));
        const tz = cross(tx, radial); // right-handed: tx x radial = tz
        const heights = new Float32Array((n + 1) * (n + 1));
        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                const x = (i / n - 0.5) * span;
                const z = (j / n - 0.5) * span;
                const p = scale(
                    norm(add(surfaceWorld, add(scale(tx, x), scale(tz, z)))),
                    body.radius
                );
                heights[j * (n + 1) + i] = surfaceHeight(body, p);
            }
        }
        // Orient the heightfield so local X->tx, Y->radial, Z->tz, matching the
        // tangent basis the heights were sampled in (otherwise ground is rotated
        // relative to the visible terrain away from the pad).
        const rot = quatFromBasis(tx, radial, tz);
        const desc = RAPIER.ColliderDesc.heightfield(n, n, heights, { x: span, y: 1, z: span })
            .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
            .setFriction(0.8)
            .setRestitution(0);
        this.groundCollider = this.world.createCollider(desc, this.groundBody);
        this.groundBody.setTranslation(
            { x: this.groundLocal.x, y: this.groundLocal.y, z: this.groundLocal.z },
            true
        );
    }

    step(dt: number, accelWorld: Vec3, thrustAccel: number, torqueBody: Vec3): void {
        this.world.timestep = dt;
        // The frame moves with the accumulated velocity: Rapier only integrates the
        // small local linvel, so origin must carry frameVel*dt or position lags speed.
        // The ground is fixed in the planet frame, so it shifts opposite the origin;
        // driving it as a kinematic target lets CCD see its velocity (no tunneling).
        const frameShift = scale(this.frameVel, dt);
        this.origin = add(this.origin, frameShift);
        this.groundLocal = sub(this.groundLocal, frameShift);
        this.groundBody.setNextKinematicTranslation({
            x: this.groundLocal.x,
            y: this.groundLocal.y,
            z: this.groundLocal.z,
        });
        this.body.resetForces(true);
        this.body.resetTorques(true);
        const rot = this.body.rotation();
        const q: Quat = { w: rot.w, x: rot.x, y: rot.y, z: rot.z };
        // thrust axis is body +Z, in world through the body's current rotation
        const thrustDir = quatRotate(q, v3(0, 0, 1));
        const force = scale(add(accelWorld, scale(thrustDir, thrustAccel)), this.mass);
        this.body.addForce({ x: force.x, y: force.y, z: force.z }, true);
        const torque = quatRotate(q, torqueBody);
        this.body.addTorque({ x: torque.x, y: torque.y, z: torque.z }, true);
        this.world.step();
        this.recenter();
        this.resetVelocityFrame();
    }

    // KSP-style velocity floating origin: keep the Rapier-local speed small so the
    // engine's velocity cap never bites; the accumulated speed lives in frameVel.
    private resetVelocityFrame(): void {
        const lv = this.body.linvel();
        if (Math.hypot(lv.x, lv.y, lv.z) <= RESET_SPEED) return;
        this.frameVel = add(this.frameVel, v3(lv.x, lv.y, lv.z));
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }

    private recenter(): void {
        const t = this.body.translation();
        if (Math.hypot(t.x, t.y, t.z) < RECENTER_DIST) return;
        const shift = v3(t.x, t.y, t.z);
        this.origin = add(this.origin, shift);
        this.body.setTranslation({ x: 0, y: 0, z: 0 }, true);
        this.groundLocal = sub(this.groundLocal, shift);
        this.groundBody.setTranslation(
            { x: this.groundLocal.x, y: this.groundLocal.y, z: this.groundLocal.z },
            true
        );
    }

    state(): ShipState {
        const t = this.body.translation();
        const lv = this.body.linvel();
        const rot = this.body.rotation();
        const av = this.body.angvel();
        const attitude: Quat = { w: rot.w, x: rot.x, y: rot.y, z: rot.z };
        // world angvel → body-frame omega (the ShipState convention)
        const omega = quatRotate(
            { w: attitude.w, x: -attitude.x, y: -attitude.y, z: -attitude.z },
            v3(av.x, av.y, av.z)
        );
        return {
            ...this.params,
            r: add(this.origin, v3(t.x, t.y, t.z)),
            v: add(this.frameVel, v3(lv.x, lv.y, lv.z)),
            attitude,
            omega,
        };
    }

    // Planet-centered point the ground patch is currently centered on.
    groundCenter(): Vec3 {
        return add(this.origin, this.groundLocal);
    }
}
