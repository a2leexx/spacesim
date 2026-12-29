import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { v3, scale, norm } from '../../src/sim/vec3';
import {
    FREE_FLIGHT_SUBSTEPS,
    heightAt,
    RapierShip,
    SHIP_HALF_HEIGHT,
} from '../../src/physics/rapierShip';
import { surfaceHeight } from '../../src/sim/terrain/TerrainField';
import { quatRotate, quatFromAxisAngle } from '../../src/sim/ship';
import { elementsFromState, propagate } from '../../src/sim/kepler';
import { toRotating, toInertial, omegaVec } from '../../src/sim/rotation';
import { cross, add } from '../../src/sim/vec3';
import type { Body } from '../../src/sim/body';
import type { ShipState } from '../../src/sim/ship';

const body: Body = {
    id: '1a',
    name: '1a',
    kind: 'planet',
    mu: 3.986e12,
    radius: 6.371e5,
    parent: null,
    orbit: null,
    rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
    atmosphere: null,
    position: v3(0, 0, 0),
};

const IDENTITY = { w: 1, x: 0, y: 0, z: 0 };
// flight attitude as in game spawn: thrust (+Z) points up (+Y)
const UPRIGHT = quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2);

function shipState(r: ShipState['r'], v: ShipState['v'], attitude = IDENTITY): ShipState {
    return {
        r,
        v,
        attitude,
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 30,
        mass: 1000,
        dragCoef: 0.01,
    };
}

beforeAll(async () => {
    await RAPIER.init();
});

describe('heightAt', () => {
    it('is flat (0) at the spawn pad center', () => {
        expect(heightAt(body, 0, 0)).toBeCloseTo(0, 12);
    });

    it('is deterministic', () => {
        expect(heightAt(body, 123, 456)).toBe(heightAt(body, 123, 456));
        expect(heightAt(body, -900, 250)).toBe(heightAt(body, -900, 250));
    });

    it('matches the global field at the same surface point', () => {
        const x = 50;
        const z = -30;
        const local = heightAt(body, x, z);
        const p = scale(norm(v3(x, body.radius, z)), body.radius);
        expect(local).toBeCloseTo(surfaceHeight(body, p), 6);
    });
});

describe('RapierShip', () => {
    it('free fall: velocity gain ≈ g·dt (no ground)', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)));
        rs.step(0.1, v3(0, -9.8, 0), 0, v3(0, 0, 0));
        const st = rs.state();
        expect(st.v.y).toBeCloseTo(-0.98, 1);
    });

    it('handoff: seed(r,v) → state() preserves r,v (<1% jump)', () => {
        const rs = new RapierShip(1000);
        const r = v3(1e7, 2e7, 3e7);
        const v = v3(100, 200, 300);
        const st0 = shipState(r, v);
        st0.omega = v3(0.3, 0, 0);
        rs.seed(st0);
        const st = rs.state();
        expect(Math.abs(st.r.x - r.x) / r.x).toBeLessThan(0.01);
        expect(Math.abs(st.r.y - r.y) / r.y).toBeLessThan(0.01);
        expect(Math.abs(st.r.z - r.z) / r.z).toBeLessThan(0.01);
        expect(st.v.x).toBeCloseTo(100, 3);
        expect(st.v.y).toBeCloseTo(200, 3);
        expect(st.v.z).toBeCloseTo(300, 3);
        expect(st.omega.x).toBeCloseTo(0.3, 6);
    });

    it('omega is body-frame: roll about the long axis keeps the thrust axis fixed', () => {
        const rs = new RapierShip(1000);
        const st0 = shipState(v3(0, 1000, 0), v3(0, 0, 0), UPRIGHT);
        st0.omega = v3(0, 0, 1); // body-frame roll about the thrust axis
        rs.seed(st0);
        // roll about the long axis: the world-frame thrust axis (+Y at UPRIGHT)
        // must not move. If omega were fed to Rapier as a world vector, the ship
        // would tumble about world Z and the thrust axis would swing toward -X.
        for (let i = 0; i < 10; i++) rs.step(1 / 60, v3(0, 0, 0), 0, v3(0, 0, 0));
        const st = rs.state();
        const thrust = quatRotate(st.attitude, v3(0, 0, 1));
        expect(Math.abs(thrust.x)).toBeLessThan(0.05);
        expect(thrust.y).toBeGreaterThan(0.99);
    });

    it('torque spins the ship up', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)));
        for (let i = 0; i < 100; i++) {
            rs.step(1 / 60, v3(0, 0, 0), 0, v3(5667, 0, 0)); // I ≈ 5667 → ~1 rad/s²
        }
        const st = rs.state();
        // α = τ/I ≈ 1 rad/s² over 5/3 s → ~1.67 rad/s
        expect(st.omega.x).toBeGreaterThan(1.5);
        expect(st.omega.x).toBeLessThan(1.85);
        expect(st.attitude.x).not.toBeCloseTo(0, 3); // attitude tilted away from seed
    });

    it('contact: ship rests on the ground, does not fall through', () => {
        const rs = new RapierShip(1000);
        const local = v3(0, body.radius + 20, 0); // spawn pad (flat)
        rs.seed(shipState(local, v3(0, 0, 0), UPRIGHT));
        for (let i = 0; i < 240; i++) {
            rs.buildGround(body, rs.state().r);
            rs.step(1 / 60, v3(0, -9.8, 0), 0, v3(0, 0, 0));
        }
        const st = rs.state();
        // visual hull bottom (center - SHIP_HALF_HEIGHT) must sit ON the surface,
        // not buried: collider long axis must agree with the thrust/visual axis.
        // Tolerance covers trimesh faceting between sampled height vertices.
        const bottom = st.r.y - SHIP_HALF_HEIGHT;
        expect(bottom).toBeGreaterThanOrEqual(body.radius - 0.1);
        expect(bottom).toBeLessThanOrEqual(body.radius + 0.5);
        expect(Math.abs(st.v.y)).toBeLessThan(0.5);
    });

    it('slow fall with a moving frame rests on ground (no CCD tunneling)', () => {
        const rs = new RapierShip(1000);
        const local = v3(0, body.radius + 200, 0);
        rs.seed(shipState(local, v3(0, -5, 0), UPRIGHT));
        for (let i = 0; i < 600; i++) {
            rs.buildGround(body, rs.state().r);
            rs.step(0.05, v3(0, -9.8, 0), 0, v3(0, 0, 0));
        }
        const st = rs.state();
        // Gravity accelerates the 200 m drop to ~62 m/s; the impact may topple the
        // free-rotating ship (intended rigid-body behavior). What must hold: it
        // never tunnels below the surface and it comes to rest.
        expect(st.r.y).toBeGreaterThan(body.radius + 0.5);
        expect(st.r.y).toBeLessThan(body.radius + 5);
        expect(Math.abs(st.v.y)).toBeLessThan(0.5);
        expect(Math.abs(st.omega.x) + Math.abs(st.omega.y) + Math.abs(st.omega.z)).toBeLessThan(
            0.1
        );
    });

    const leavesOf = (rs: RapierShip): Map<string, unknown> =>
        (rs as unknown as { ground: { groundLeaves: Map<string, unknown> } }).ground.groundLeaves;

    it('builds one trimesh body per deepest leaf and rests on the side of the planet', () => {
        const rs = new RapierShip(1000);
        const start = v3(body.radius + 300, 0, 0); // side of planet: radial = +X
        rs.seed(shipState(start, v3(0, 0, 0), UPRIGHT));
        rs.buildGround(body, start);
        expect(leavesOf(rs).size).toBeGreaterThan(0);

        for (let i = 0; i < 600; i++) {
            rs.buildGround(body, rs.state().r);
            rs.step(1 / 60, v3(-9.8, 0, 0), 0, v3(0, 0, 0));
        }
        const st = rs.state();
        // rests on whatever terrain is here (+X has a hill, ~32 m), never sinks below it
        const alt = Math.hypot(st.r.x, st.r.y, st.r.z) - body.radius;
        expect(alt).toBeGreaterThanOrEqual(-1);
        expect(Math.abs(st.v.x)).toBeLessThan(0.5);
    });

    it('ground trimesh triangles are wound outward (normals face away from the planet)', () => {
        const rs = new RapierShip(1000);
        const start = v3(0, body.radius + 20, 0);
        rs.seed(shipState(start, v3(0, 0, 0), UPRIGHT));
        rs.buildGround(body, start);
        const leaves = (
            rs as unknown as {
                ground: {
                    groundLeaves: Map<
                        string,
                        { body: RAPIER.RigidBody; anchor: { x: number; y: number; z: number } }
                    >;
                };
            }
        ).ground.groundLeaves;
        let checked = 0;
        for (const { body: leafBody, anchor } of leaves.values()) {
            const shape = leafBody.collider(0)?.shape as unknown as {
                vertices?: Float32Array;
                indices?: Uint32Array;
            };
            if (!shape?.vertices || !shape.indices) continue;
            const V = shape.vertices;
            const I = shape.indices;
            const pt = (k: number) => [
                V[I[k] * 3] + anchor.x,
                V[I[k] * 3 + 1] + anchor.y,
                V[I[k] * 3 + 2] + anchor.z,
            ];
            for (let t = 0; t < I.length; t += 3) {
                const [ax, ay, az] = pt(t);
                const [bx, by, bz] = pt(t + 1);
                const [cx, cy, cz] = pt(t + 2);
                const e1 = [bx - ax, by - ay, bz - az];
                const e2 = [cx - ax, cy - ay, cz - az];
                const nx = e1[1] * e2[2] - e1[2] * e2[1];
                const ny = e1[2] * e2[0] - e1[0] * e2[2];
                const nz = e1[0] * e2[1] - e1[1] * e2[0];
                const cxg = (ax + bx + cx) / 3;
                const cyg = (ay + by + cy) / 3;
                const czg = (az + bz + cz) / 3;
                expect(nx * cxg + ny * cyg + nz * czg).toBeGreaterThan(0); // outward
                checked++;
            }
        }
        expect(checked).toBeGreaterThan(0);
    });

    it('keeps retained leaves (never recreates them) and only adds/removes the diff', () => {
        const rs = new RapierShip(1000);
        const local = v3(0, body.radius + 20, 0);
        rs.seed(shipState(local, v3(0, 0, 0), UPRIGHT));
        rs.buildGround(body, local);
        const first = new Map(leavesOf(rs));

        rs.buildGround(body, v3(0, body.radius + 21, 0)); // same deepest leaves
        const second = leavesOf(rs);
        // every previously-built leaf body object is reused verbatim
        for (const [key, leaf] of first) expect(second.get(key)).toBe(leaf);

        rs.buildGround(body, v3(20, body.radius + 20, 0)); // small lateral move → partial swap
        const third = leavesOf(rs);
        // most leaves stay put and keep their identity across the rebuild
        let reused = 0;
        for (const [key, leaf] of first) if (third.get(key) === leaf) reused++;
        expect(reused).toBeGreaterThan(0);
        expect(third.size).toBeGreaterThan(0);
    });

    it('velocity floating origin: sustained thrust exceeds the engine velocity cap', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)));
        for (let i = 0; i < 1000; i++) {
            rs.step(0.05, v3(0, 20, 0), 0, v3(0, 0, 0)); // 50 s * 20 m/s^2 ≈ 1000 m/s
        }
        expect(rs.state().v.y).toBeGreaterThan(400);
        expect(rs.state().v.y).toBeCloseTo(1000, -2);
    });

    it('velocity floating origin: position advances at true speed, not residual', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, 1000, 0), v3(0, 0, 0)));
        for (let i = 0; i < 1000; i++) {
            rs.step(0.05, v3(0, 20, 0), 0, v3(0, 0, 0)); // 50 s * 20 m/s^2
        }
        // distance = 0.5*a*t^2 = 25000 m; position must track true speed (~26000),
        // not the local-speed residual sawtooth it had before the frame fix.
        expect(rs.state().r.y).toBeCloseTo(26000, -3);
    });

    it(
        'tight floating origin keeps low-orbit periapsis steady with per-frame accel vs Kepler',
        { timeout: 30000 },
        () => {
            const mu = body.mu;
            const rP = body.radius + 104e3;
            const rA = body.radius + 6.93e6;
            const e = (rA - rP) / (rA + rP);
            const vP = Math.sqrt((mu * (1 + e)) / rP);
            const rot = body.rotation;
            const w = omegaVec(rot);
            const loc = toRotating(v3(rP, 0, 0), v3(0, vP, 0), rot, 0);
            const el0 = elementsFromState(v3(rP, 0, 0), v3(0, vP, 0), mu);
            const rs = new RapierShip(1000);
            rs.seed(shipState(loc.r, loc.v, IDENTITY));

            const perKm: number[] = [];
            const posErr: number[] = [];
            for (let i = 0; i < 60 * 60; i++) {
                const pre = rs.state();
                const rl = Math.hypot(pre.r.x, pre.r.y, pre.r.z);
                // Same once-per-frame external acceleration as Game's Rapier branch.
                const accelWorld = add(
                    scale(pre.r, -mu / (rl * rl * rl)),
                    add(scale(cross(w, pre.v), -2), scale(cross(w, cross(w, pre.r)), -1))
                );
                rs.step(1 / 60, accelWorld, 0, v3(0, 0, 0));
                const t = (i + 1) / 60;
                const st = rs.state();
                const wl = toInertial(st.r, st.v, rot, t);
                const ex = propagate(el0, t);
                const elS = elementsFromState(wl.r, wl.v, mu);
                perKm.push((elS.a * (1 - elS.e) - body.radius) / 1000);
                posErr.push(Math.hypot(wl.r.x - ex.r.x, wl.r.y - ex.r.y, wl.r.z - ex.r.z));
            }

            expect(Math.max(...posErr)).toBeLessThan(1); // metres, vs ~30 m before threshold fix
            for (let s = 0; s < 60; s += 10) {
                const w10 = perKm.slice(s * 60, (s + 10) * 60);
                expect(Math.max(...w10) - Math.min(...w10)).toBeLessThan(0.001); // <1 m vs 0.01 km HUD step
            }
        }
    );

    it('clear of ground at high speed steps a small fixed count instead of saturating substeps', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, body.radius + 25_000, 0), v3(0, 0, 0)));
        const world = (rs as unknown as { world: { step: () => void } }).world;
        const origStep = world.step.bind(world);
        let calls = 0;
        world.step = () => {
            calls++;
            origStep();
        };
        const prevFrameVel = rs as unknown as { frameVel: { x: number; y: number; z: number } };
        prevFrameVel.frameVel = { x: 1500, y: 0, z: 0 };
        rs.step(0.07, v3(0, -9, 0), 0, v3(0, 0, 0), 25_000);
        expect(calls).toBe(FREE_FLIGHT_SUBSTEPS);
    });

    it('keeps contact micro-substeps when close to ground or clearance is omitted', () => {
        const rs = new RapierShip(1000);
        rs.seed(shipState(v3(0, body.radius + 40, 0), v3(0, 0, 0)));
        const world = (rs as unknown as { world: { step: () => void } }).world;
        const origStep = world.step.bind(world);
        let calls = 0;
        world.step = () => {
            calls++;
            origStep();
        };
        (rs as unknown as { frameVel: { x: number; y: number; z: number } }).frameVel = {
            x: 1500,
            y: 0,
            z: 0,
        };
        rs.step(0.07, v3(0, -9, 0), 0, v3(0, 0, 0), 40);
        expect(calls).toBeGreaterThan(FREE_FLIGHT_SUBSTEPS);

        calls = 0;
        rs.step(0.07, v3(0, -9, 0), 0, v3(0, 0, 0));
        expect(calls).toBeGreaterThan(FREE_FLIGHT_SUBSTEPS);
    });
});
