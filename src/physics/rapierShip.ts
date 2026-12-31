import RAPIER from '@dimforge/rapier3d-compat';
import { v3, add, scale, cross, type Vec3 } from '../sim/vec3';
import { quatRotate, type Quat, type ShipState } from '../sim/ship';
import type { Body } from '../sim/body';
import { RapierGround } from './RapierGround';
import {
    DEFAULT_HULL_SAMPLES,
    WATER_ANGULAR_DRAG,
    WATER_DENSITY,
    WATER_LINEAR_DRAG,
    submergenceFraction,
    type WaterSurface,
} from './waterBuoyancy';

export { heightAt } from './RapierGround';

export const SHIP_HALF_HEIGHT = 4;

// Keep Rapier's float32 local position/velocity small relative to the micro-step:
// larger residual u and t lose precision against a ~0.26 ms subDt and inject
// spurious radial velocity noise (tens of metres of orbit drift per minute).
const WATER_SAMPLES = DEFAULT_HULL_SAMPLES;
const WATER_TOTAL_VOLUME = WATER_SAMPLES.reduce((acc, s) => acc + s.volume, 0);
const RECENTER_DIST = 500;
const RESET_SPEED = 5; // transfer local speed into the frame above this
// Max ground displacement per physics substep. Larger per-step kinematic moves let
// the contact solver slip the ship into the thin trimesh at high frame speed.
const MAX_SUBSTEP_DIST = 0.5;
// Ground-contact micro-substeps only matter near trimeshes; well above the surface
// a small fixed count integrates forces without dozens of costly world.step() calls.
export const FREE_FLIGHT_SUBSTEPS = 4;
export const FREE_FLIGHT_MIN_CLEARANCE = 500;

export class RapierShip {
    private world: RAPIER.World;
    private body: RAPIER.RigidBody;
    private origin: Vec3 = v3(0, 0, 0);
    private frameVel: Vec3 = v3(0, 0, 0);
    private params: ShipState;
    private ground: RapierGround;
    readonly mass: number;

    constructor(mass = 1000) {
        this.mass = mass;
        this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
        this.ground = new RapierGround(this.world);
        const desc = RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(0, 0, 0)
            .setGravityScale(0)
            .setCcdEnabled(true);
        this.body = this.world.createRigidBody(desc);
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
    }

    buildGround(body: Body, shipLocal: Vec3): void {
        this.ground.rebuild(body, shipLocal, this.origin);
    }

    step(
        dt: number,
        accelWorld: Vec3,
        thrustAccel: number,
        torqueBody: Vec3,
        groundClearance?: number,
        water?: WaterSurface
    ): void {
        // Near the ground, kinematic ground jumps per step must stay below
        // MAX_SUBSTEP_DIST so the contact solver keeps grip on the trimesh. Far above
        // the terrain contacts cannot happen this frame; stepping 50–64 times there
        // only burns CPU on world.step() and can lock a slow device into a feedback
        // loop (slow frame → larger dt → more requested substeps).
        const lv = this.body.linvel();
        const relSpeed =
            Math.hypot(this.frameVel.x, this.frameVel.y, this.frameVel.z) +
            Math.hypot(lv.x, lv.y, lv.z);
        const contactReach = Math.max(FREE_FLIGHT_MIN_CLEARANCE, relSpeed * dt * 2 + 100);
        const clearOfGround = groundClearance !== undefined && groundClearance > contactReach;
        const subSteps = clearOfGround
            ? FREE_FLIGHT_SUBSTEPS
            : Math.min(64, Math.max(1, Math.ceil((relSpeed * dt) / MAX_SUBSTEP_DIST)));
        const subDt = dt / subSteps;
        this.world.timestep = subDt;

        for (let s = 0; s < subSteps; s++) {
            // The frame moves with the accumulated velocity: Rapier only integrates
            // the small local linvel, so origin must carry frameVel*dt or position
            // lags speed. Each leaf body is planet-fixed, so relative to the advancing
            // origin it slides back — driven as a kinematic target so CCD sees it.
            this.origin = add(this.origin, scale(this.frameVel, subDt));
            this.ground.setNextOrigin(this.origin);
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
            if (water) this.applyWaterForces(water, q);
            this.world.step();
        }
        this.recenter();
        this.resetVelocityFrame();
    }

    // Per-substep Archimedes and water drag on hull sample volumes, using total
    // position/velocity including the floating frame so transfers do not jump depth.
    private applyWaterForces(water: WaterSurface, q: Quat): void {
        const t = this.body.translation();
        const posLocal = v3(t.x, t.y, t.z);
        const center = add(this.origin, posLocal);
        const centerR = Math.hypot(center.x, center.y, center.z);
        if (Math.abs(centerR - water.radius) > 20) return;

        const lv = this.body.linvel();
        const av = this.body.angvel();
        const lvVec = v3(lv.x, lv.y, lv.z);
        const avVec = v3(av.x, av.y, av.z);
        let displacedVol = 0;

        for (const s of WATER_SAMPLES) {
            const rotOff = quatRotate(q, s.local);
            const p = add(center, rotOff);
            const rLen = Math.hypot(p.x, p.y, p.z);
            const w = submergenceFraction(rLen, water.radius, s.height);
            if (w <= 0) continue;

            const up = scale(p, 1 / rLen);
            const buoy = scale(up, WATER_DENSITY * s.volume * water.gravity * w);
            const pointVel = add(this.frameVel, add(lvVec, cross(avVec, rotOff)));
            const drag = scale(pointVel, -WATER_LINEAR_DRAG * w);
            const f = add(buoy, drag);
            this.body.addForceAtPoint(f, add(posLocal, rotOff), true);
            displacedVol += s.volume * w;
        }

        const subFrac = displacedVol / WATER_TOTAL_VOLUME;
        if (subFrac > 0) {
            const damp = scale(avVec, -WATER_ANGULAR_DRAG * subFrac);
            this.body.addTorque({ x: damp.x, y: damp.y, z: damp.z }, true);
        }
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
        this.ground.setOrigin(this.origin);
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

    // Planet-centered centroid of the current ground leaf anchors.
    groundCenter(): Vec3 {
        return this.ground.center(this.origin);
    }

    // Rapier's debug lines for the current physics state, translated into the
    // planet-centered local frame that matches state().r and groundCenter().
    debugLines(): RAPIER.DebugRenderBuffers {
        const buffers = this.world.debugRender();
        const v = buffers.vertices;
        for (let i = 0; i < v.length; i += 3) {
            v[i] += this.origin.x;
            v[i + 1] += this.origin.y;
            v[i + 2] += this.origin.z;
        }
        return buffers;
    }
}
