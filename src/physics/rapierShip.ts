import RAPIER from '@dimforge/rapier3d-compat';
import { v3, add, scale, norm, type Vec3 } from '../sim/vec3';
import { quatRotate, type Quat, type ShipState } from '../sim/ship';
import { surfaceHeight } from '../sim/noise';
import type { Body } from '../sim/body';
import {
    cubeToSphere,
    nodeDir,
    selectNodes,
    leafKey,
    MAX_DEPTH,
    SPLIT_K,
    LEAF_GRID,
    type QNode,
} from '../sim/planetGrid';

// A ground leaf: its own kinematic body (so frame motion is visible to CCD) plus
// the planet-centered anchor its trimesh vertices are baked relative to.
interface GroundLeaf {
    body: RAPIER.RigidBody;
    anchor: Vec3;
}

export const SHIP_HALF_HEIGHT = 4;
const RECENTER_DIST = 10000;
const RESET_SPEED = 300; // KSP-style: transfer local speed into the frame above this
// Max ground displacement per physics substep. Larger per-step kinematic moves let
// the contact solver slip the ship into the thin trimesh at high frame speed.
const MAX_SUBSTEP_DIST = 0.5;

// Terrain height above mean surface (metres) at local pad-relative coords (x, z).
// Samples the shared global field so physics ground and visual terrain agree.
export function heightAt(body: Body, x: number, z: number): number {
    return surfaceHeight(body, scale(norm(v3(x, body.radius, z)), body.radius));
}

export class RapierShip {
    private world: RAPIER.World;
    private body: RAPIER.RigidBody;
    private origin: Vec3 = v3(0, 0, 0);
    private frameVel: Vec3 = v3(0, 0, 0);
    private params: ShipState;
    private groundLeaves = new Map<string, GroundLeaf>();
    private groundBodyId: string | undefined;
    // Per-leaf 17×17 height scalars from surfaceHeight. Only the noise sampling is
    // memoised; vertices are always rebuilt in float64 relative to each leaf anchor.
    private heightCache = new Map<string, Float32Array>();
    readonly mass: number;

    constructor(mass = 1000) {
        this.mass = mass;
        this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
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
        if (body.id !== this.groundBodyId) {
            for (const key of [...this.groundLeaves.keys()]) this.removeLeaf(key);
            this.heightCache.clear();
            this.groundBodyId = body.id;
        }
        const leaves = selectNodes(shipLocal, body.radius, MAX_DEPTH, SPLIT_K);
        let maxDepth = 0;
        for (const leaf of leaves) maxDepth = Math.max(maxDepth, leaf.depth);
        const desired = new Set<string>();
        for (const leaf of leaves) {
            if (leaf.depth !== maxDepth) continue;
            const key = leafKey(leaf);
            desired.add(key);
            if (this.groundLeaves.has(key)) continue; // retained: never recreate
            this.createLeaf(body, leaf, key);
        }
        // Drop only the leaves that left the deepest set.
        for (const key of [...this.groundLeaves.keys()]) {
            if (!desired.has(key)) this.removeLeaf(key);
        }
    }

    private createLeaf(body: Body, leaf: QNode, key: string): void {
        const anchor = scale(nodeDir(leaf), body.radius); // planet-centered trimesh anchor
        const heights = this.leafHeights(body, leaf);
        const n = LEAF_GRID;
        const verts = new Float32Array((n + 1) * (n + 1) * 3);
        const s = 2 ** leaf.depth;
        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                const u = (leaf.ix + i / n) / s;
                const v = (leaf.iz + j / n) / s;
                const dir = cubeToSphere(leaf.face, u, v);
                const r = body.radius + heights[j * (n + 1) + i];
                // float64 world point minus the leaf anchor: the Float32Array handed
                // to Rapier holds only metres relative to this leaf's body.
                const k = (j * (n + 1) + i) * 3;
                verts[k] = dir.x * r - anchor.x;
                verts[k + 1] = dir.y * r - anchor.y;
                verts[k + 2] = dir.z * r - anchor.z;
            }
        }
        const leafBody = this.world.createRigidBody(
            RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
                anchor.x - this.origin.x,
                anchor.y - this.origin.y,
                anchor.z - this.origin.z
            )
        );
        const desc = RAPIER.ColliderDesc.trimesh(verts, gridIndices(n))
            .setFriction(0.8)
            .setRestitution(0);
        this.world.createCollider(desc, leafBody);
        this.groundLeaves.set(key, { body: leafBody, anchor });
    }

    private removeLeaf(key: string): void {
        const leaf = this.groundLeaves.get(key);
        if (!leaf) return;
        this.world.removeRigidBody(leaf.body); // frees the body and its collider
        this.groundLeaves.delete(key);
    }

    private leafHeights(body: Body, leaf: QNode): Float32Array {
        const key = leafKey(leaf);
        let heights = this.heightCache.get(key);
        if (heights) return heights;
        const n = LEAF_GRID;
        const s = 2 ** leaf.depth;
        heights = new Float32Array((n + 1) * (n + 1));
        for (let j = 0; j <= n; j++) {
            for (let i = 0; i <= n; i++) {
                const u = (leaf.ix + i / n) / s;
                const v = (leaf.iz + j / n) / s;
                const dir = cubeToSphere(leaf.face, u, v);
                heights[j * (n + 1) + i] = surfaceHeight(body, scale(dir, body.radius));
            }
        }
        this.heightCache.set(key, heights);
        return heights;
    }

    step(dt: number, accelWorld: Vec3, thrustAccel: number, torqueBody: Vec3): void {
        // The frame carries the accumulated velocity, so every step the whole ground
        // slides by frameVel*dt. At high frame speed a single large kinematic jump
        // makes the solver lose grip: the ship rides the ground but slips deeper each
        // frame and eventually wedges inside the thin trimesh. Split the frame into
        // enough substeps to keep each ground move small — CCD and the contact solver
        // then keep the ship on the surface.
        const lv = this.body.linvel();
        const relSpeed =
            Math.hypot(this.frameVel.x, this.frameVel.y, this.frameVel.z) +
            Math.hypot(lv.x, lv.y, lv.z);
        const subSteps = Math.min(64, Math.max(1, Math.ceil((relSpeed * dt) / MAX_SUBSTEP_DIST)));
        const subDt = dt / subSteps;
        this.world.timestep = subDt;

        for (let s = 0; s < subSteps; s++) {
            // The frame moves with the accumulated velocity: Rapier only integrates
            // the small local linvel, so origin must carry frameVel*dt or position
            // lags speed. Each leaf body is planet-fixed, so relative to the advancing
            // origin it slides back — driven as a kinematic target so CCD sees it.
            this.origin = add(this.origin, scale(this.frameVel, subDt));
            for (const leaf of this.groundLeaves.values()) {
                leaf.body.setNextKinematicTranslation({
                    x: leaf.anchor.x - this.origin.x,
                    y: leaf.anchor.y - this.origin.y,
                    z: leaf.anchor.z - this.origin.z,
                });
            }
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
        }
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
        // Leave every leaf body where it is in the world: re-target it relative to
        // the moved origin (no recreate).
        for (const leaf of this.groundLeaves.values()) {
            leaf.body.setTranslation(
                {
                    x: leaf.anchor.x - this.origin.x,
                    y: leaf.anchor.y - this.origin.y,
                    z: leaf.anchor.z - this.origin.z,
                },
                true
            );
        }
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
        if (this.groundLeaves.size === 0) return this.origin;
        let x = 0,
            y = 0,
            z = 0;
        for (const leaf of this.groundLeaves.values()) {
            x += leaf.anchor.x;
            y += leaf.anchor.y;
            z += leaf.anchor.z;
        }
        const n = this.groundLeaves.size;
        return v3(x / n, y / n, z / n);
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

// Triangle indices for an n×n quad grid of (n+1)² vertices in row-major order.
function gridIndices(n: number): Uint32Array {
    const indices = new Uint32Array(n * n * 6);
    let k = 0;
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            // vertex a=(i,j), b=(i+1,j), c=(i,j+1), d=(i+1,j+1); the (u,v) parametrisation
            // is right-handed outward on every cube face, so this winding faces up/outward.
            const a = j * (n + 1) + i;
            const b = a + 1;
            const c = a + (n + 1);
            const d = c + 1;
            indices[k++] = a;
            indices[k++] = b;
            indices[k++] = c;
            indices[k++] = b;
            indices[k++] = d;
            indices[k++] = c;
        }
    }
    return indices;
}
