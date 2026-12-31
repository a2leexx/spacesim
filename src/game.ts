import { v3, add, sub, len, scale, norm, cross, dot, type Vec3 } from './sim/vec3';
import { createWorld, bodyPosition, bodyVelocity, dominantBody, type World } from './sim/world';
import { accelerationAt } from './sim/gravity';
import { dragAccel } from './sim/atmosphere';
import { integrate } from './sim/integrator';
import { clampWarp, WARP_STEPS } from './sim/timewarp';
import {
    integrateAttitude,
    integrateOmega,
    quatFromAxisAngle,
    quatMul,
    quatRotate,
    type Quat,
    type ShipState,
} from './sim/ship';
import { sasTorque, RCS_TORQUE, SHIP_INERTIA } from './sim/rcs';
import { orbitSasTarget, vectorSasTarget, type SasMode } from './sim/sas';
import {
    arrivalWarpStep,
    forecastManeuver,
    type ManeuverForecast,
    type ManeuverNode,
} from './sim/maneuver';
import type { Body } from './sim/body';
import { RapierShip, SHIP_HALF_HEIGHT } from './physics/rapierShip';
import { toRotating, toInertial, omegaVec, quatConjugate, rotationQuat } from './sim/rotation';
import { defaultCommand, type Command } from './ui/input';
import { computeHud, type HudValues } from './ui/hud';
import { surfaceHeight } from './sim/terrain/TerrainField';
import type { GameSave } from './save/gameSave';
import { ForecastWorkerClient, type ForecastWorkerLike } from './workers/forecastWorkerClient';
import type { ForecastResponse } from './workers/forecastWorkerCore';

// Rapier owns the ship at x1 within a body's vicinity (velocity floating origin
// keeps local speed small). Far cruise uses the float64 integrator (f32-safe).
const SURFACE_ALT = 1e6;
const FORECAST_INTERVAL = 1;
const ALIGN_DOT = 0.9998;
const ALIGN_OMEGA = 0.05;
const ZERO_DV = 1e-6;

// Ship design constants. Saves carry only the pose, so these are restored from
// code on load rather than persisted.
const SHIP_MASS = 1000;
const SHIP_THRUST_ACCEL = 90;
// Cd*A/m; higher values make the atmosphere a wall below orbit speed.
const SHIP_DRAG_COEF = 0.0005;

export type ManeuverPhase = 'planning' | 'warping' | 'aligning' | 'burning';

export interface ManeuverInfo {
    node: ManeuverNode;
    forecast: ManeuverForecast;
    executing: boolean;
    phase: ManeuverPhase;
    burnedDv: number;
    remainingDv: number;
    timeToNode: number;
    timeToBurnStart: number;
    predictedApoapsis: number;
    predictedPeriapsis: number;
}

interface ActiveBurn {
    direction: Vec3;
    reference: Vec3;
    dv: number;
    duration: number;
    burnStart: number;
    burnEnd: number;
    signature: string;
}

function nextWarpStep(current: number, dir: number): number {
    let i = WARP_STEPS.indexOf(current);
    if (i < 0) i = 0;
    i = Math.min(WARP_STEPS.length - 1, Math.max(0, i + dir));
    return WARP_STEPS[i];
}

// Ship state is stored in the inertial world frame. Near a surface at x1 the
// ship is handed to Rapier in a planet-centered co-moving local frame; in cruise
// (or on warp) it is propagated by Yoshida-6 in the summed field.
export class Game {
    readonly fullWorld: World;
    central: Body;
    private dynWorld: World;
    private rapier: RapierShip;
    private rapierActive = false;
    private rapierCentralId: string;
    ship: ShipState;
    time = 0;
    warp = 1;
    requestedWarp = 1;
    view: 'flight' | 'map' = 'flight';
    debugPhysics = false;
    command: Command = defaultCommand();
    target: Body | null = null;
    refBody: Body | null = null;
    sas = false;
    sasMode: SasMode | null = null;
    maneuver: ManeuverNode | null = null;
    maneuverExecuting = false;
    private sasTarget: Quat;
    private burnedDv = 0;
    private forecast: ManeuverForecast | null = null;
    private forecastSignature = '';
    private forecastAge = 0;
    private forecastHorizonDuration: number | null = null;
    private autopilotPhase: ManeuverPhase = 'planning';
    private activeBurn: ActiveBurn | null = null;
    private forecastClient: ForecastWorkerClient;
    private forecastIssueCounter = 0;
    private latestForecastTag = '';
    private pendingForecastTag: string | null = null;
    private pendingForecastSignature: string | null = null;

    constructor(world: World, save?: GameSave, createForecastWorker?: () => ForecastWorkerLike) {
        this.forecastClient = new ForecastWorkerClient(
            'maneuver',
            (response) => this.onManeuverForecast(response),
            createForecastWorker
        );
        this.fullWorld = world;
        this.central = world.byId.get('1a')!;
        this.rapierCentralId = this.central.id;
        this.dynWorld = this.makeDynWorld(this.central);
        this.rapier = new RapierShip(SHIP_MASS);

        if (save) {
            this.time = save.time;
            this.ship = {
                r: save.ship.r,
                v: save.ship.v,
                attitude: save.ship.attitude,
                omega: save.ship.omega,
                throttle: 0,
                thrustAccel: SHIP_THRUST_ACCEL,
                mass: SHIP_MASS,
                dragCoef: SHIP_DRAG_COEF,
            };
            this.sas = save.sas;
            this.sasMode = save.sasMode;
            this.sasTarget = save.ship.attitude;
            this.central = dominantBody(world, this.ship.r, this.time);
            this.rapierCentralId = this.central.id;
            this.dynWorld = this.makeDynWorld(this.central);
            // Rapier is seeded on the first update, once the loaded position's
            // dominant body and co-rotating frame are known.
            this.rapierActive = false;
            return;
        }

        const planetPos = bodyPosition(world, this.central.id, 0);
        const planetVel = bodyVelocity(world, this.central.id, 0);
        const padPoint = v3(0, this.central.radius, 0);
        const localR = v3(
            0,
            this.central.radius + surfaceHeight(this.central, padPoint) + SHIP_HALF_HEIGHT,
            0
        );
        // At rest on the spinning surface: local (co-rotating) velocity is zero,
        // inertial velocity already carries the surface motion ω×r.
        const restWorld = toInertial(localR, v3(0, 0, 0), this.central.rotation, 0);
        this.ship = {
            r: add(planetPos, restWorld.r),
            v: add(planetVel, restWorld.v),
            attitude: quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2), // thrust (+Z) up (+Y)
            omega: v3(0, 0, 0),
            throttle: 0,
            thrustAccel: SHIP_THRUST_ACCEL,
            mass: SHIP_MASS,
            dragCoef: SHIP_DRAG_COEF,
        };
        const localAttitude = quatMul(
            quatConjugate(rotationQuat(this.central.rotation, this.time)),
            this.ship.attitude
        );
        this.rapier.seed({ ...this.ship, attitude: localAttitude, r: localR, v: v3(0, 0, 0) });
        this.rapier.buildGround(this.central, localR);
        this.rapierActive = true;
        this.sasTarget = this.ship.attitude;
    }

    private makeDynWorld(b: Body): World {
        return createWorld([{ ...b, parent: null, orbit: null, position: v3(0, 0, 0) }]);
    }

    private nodeSignature(node: ManeuverNode): string {
        return `${node.refBodyId}|${node.time}|${node.prograde}|${node.normal}|${node.radial}`;
    }

    private currentForecastSignature(): string {
        return this.maneuver
            ? `${this.nodeSignature(this.maneuver)}|h:${this.forecastHorizonDuration ?? 'auto'}`
            : '';
    }

    private refreshForecast(force = false): void {
        if (!this.maneuver) {
            this.forecast = null;
            this.forecastSignature = '';
            this.pendingForecastTag = null;
            this.pendingForecastSignature = null;
            return;
        }
        if (this.maneuverExecuting && !force) return;
        const sig = this.currentForecastSignature();
        if (!force && this.pendingForecastTag !== null && this.pendingForecastSignature === sig) {
            return;
        }
        if (
            !force &&
            this.forecast &&
            sig === this.forecastSignature &&
            this.forecastAge < FORECAST_INTERVAL
        ) {
            return;
        }
        const tag = `${++this.forecastIssueCounter}:${sig}`;
        this.latestForecastTag = tag;
        this.pendingForecastTag = tag;
        this.pendingForecastSignature = sig;
        this.forecastAge = 0;
        this.forecastClient.request({
            tag,
            signature: sig,
            bodies: this.fullWorld.bodies,
            epoch: this.fullWorld.epoch,
            t0: this.time,
            ship: { ...this.ship },
            refBodyId: this.maneuver.refBodyId,
            horizonDuration: this.forecastHorizonDuration,
            node: { ...this.maneuver },
        });
    }

    private onManeuverForecast(response: ForecastResponse): void {
        if (
            response.kind !== 'maneuver' ||
            !this.maneuver ||
            response.tag !== this.latestForecastTag ||
            response.tag !== this.pendingForecastTag
        ) {
            return;
        }
        this.pendingForecastTag = null;
        this.pendingForecastSignature = null;
        if (this.maneuverExecuting) return;
        this.forecastSignature = response.signature;
        this.forecast = response.maneuver;
        this.forecastAge = 0;
    }

    setForecastHorizonDuration(duration: number | null): void {
        this.forecastHorizonDuration = duration;
        this.refreshForecast(true);
    }

    executeManeuver(): boolean {
        if (!this.maneuver || this.maneuverExecuting) return false;
        if (this.maneuver.refBodyId !== this.hudRef().id) {
            this.clearManeuver();
            return false;
        }
        this.latestForecastTag = '';
        this.pendingForecastTag = null;
        this.pendingForecastSignature = null;
        this.forecastIssueCounter++;
        this.forecast = forecastManeuver(
            this.fullWorld,
            this.ship,
            this.time,
            this.maneuver,
            this.forecastHorizonDuration
        );
        this.forecastSignature = this.currentForecastSignature();
        this.forecastAge = 0;
        const f = this.forecast;
        if (!f || !f.valid || !f.burnDirection || !(f.dv > ZERO_DV)) return false;
        this.activeBurn = {
            direction: f.burnDirection,
            reference: f.burnReference,
            dv: f.dv,
            duration: f.burnDuration,
            burnStart: f.burnStart,
            burnEnd: f.burnEnd,
            signature: this.nodeSignature(this.maneuver),
        };
        this.burnedDv = 0;
        this.maneuverExecuting = true;
        this.autopilotPhase = this.time < f.burnStart ? 'warping' : 'aligning';
        this.sas = true;
        this.sasMode = 'maneuver';
        this.ship.throttle = 0;
        this.requestedWarp = 1;
        return true;
    }

    cancelManeuver(): void {
        if (!this.maneuverExecuting) return;
        this.maneuverExecuting = false;
        this.activeBurn = null;
        this.burnedDv = 0;
        this.ship.throttle = 0;
        this.requestedWarp = 1;
        this.autopilotPhase = 'planning';
        this.forecastAge = FORECAST_INTERVAL;
    }

    clearManeuver(): void {
        const wasExecuting = this.maneuverExecuting;
        this.maneuver = null;
        this.maneuverExecuting = false;
        this.activeBurn = null;
        this.burnedDv = 0;
        this.forecast = null;
        this.forecastSignature = '';
        this.forecastAge = 0;
        this.pendingForecastTag = null;
        this.pendingForecastSignature = null;
        this.latestForecastTag = '';
        this.autopilotPhase = 'planning';
        if (wasExecuting) {
            this.ship.throttle = 0;
            this.requestedWarp = 1;
        }
        if (this.sas && this.sasMode === 'maneuver') {
            this.sasMode = 'hold';
            this.sasTarget = this.ship.attitude;
        }
    }

    private isAlignedForBurn(direction: Vec3): boolean {
        const nose = quatRotate(this.ship.attitude, v3(0, 0, 1));
        if (dot(nose, direction) <= ALIGN_DOT) return false;
        // omega is body-frame; body x/y rotate the thrust axis, z is roll.
        return Math.hypot(this.ship.omega.x, this.ship.omega.y) < ALIGN_OMEGA;
    }

    private finishManeuver(): void {
        this.maneuver = null;
        this.maneuverExecuting = false;
        this.activeBurn = null;
        this.burnedDv = 0;
        this.forecast = null;
        this.forecastSignature = '';
        this.forecastAge = 0;
        this.pendingForecastTag = null;
        this.pendingForecastSignature = null;
        this.latestForecastTag = '';
        this.autopilotPhase = 'planning';
        this.ship.throttle = 0;
        this.requestedWarp = 1;
        if (this.sas) {
            this.sasMode = 'hold';
            this.sasTarget = this.ship.attitude;
        } else {
            this.sasMode = null;
        }
    }

    maneuverInfo(): ManeuverInfo | null {
        if (!this.maneuver || !this.forecast || !this.forecast.valid) return null;
        const active = this.activeBurn;
        const ref = this.fullWorld.byId.get(this.forecast.refBodyId);
        const el = this.forecast.postElements;
        let predictedApoapsis = Infinity;
        let predictedPeriapsis = -Infinity;
        if (ref && el) {
            predictedApoapsis = el.e < 1 ? el.a * (1 + el.e) - ref.radius : Infinity;
            predictedPeriapsis = el.a * (1 - el.e) - ref.radius;
        }
        return {
            node: { ...this.maneuver },
            forecast: this.forecast,
            executing: this.maneuverExecuting,
            phase: this.autopilotPhase,
            burnedDv: this.burnedDv,
            remainingDv: active ? Math.max(0, active.dv - this.burnedDv) : this.forecast.dv,
            timeToNode: this.maneuver.time - this.time,
            timeToBurnStart: (active ? active.burnStart : this.forecast.burnStart) - this.time,
            predictedApoapsis,
            predictedPeriapsis,
        };
    }

    update(dtReal: number): void {
        const cmd = this.command;
        const manual = cmd.pitch !== 0 || cmd.yaw !== 0 || cmd.roll !== 0;
        const manualControl =
            manual ||
            cmd.throttleUp ||
            cmd.throttleDown ||
            cmd.fullThrottle ||
            cmd.cut ||
            cmd.warp !== 0 ||
            cmd.sasToggle ||
            cmd.sasMode !== null ||
            cmd.resetRef;
        if (this.maneuverExecuting && manualControl) this.cancelManeuver();

        if (cmd.throttleUp) this.ship.throttle = Math.min(1, this.ship.throttle + dtReal);
        if (cmd.throttleDown) this.ship.throttle = Math.max(0, this.ship.throttle - dtReal);
        if (cmd.fullThrottle) this.ship.throttle = 1;
        if (cmd.cut) this.ship.throttle = 0;
        if (cmd.warp > 0) this.requestedWarp = nextWarpStep(this.requestedWarp, 1);
        if (cmd.warp < 0) this.requestedWarp = nextWarpStep(this.requestedWarp, -1);
        if (cmd.map) this.view = this.view === 'flight' ? 'map' : 'flight';
        if (cmd.debugPhysics) this.debugPhysics = !this.debugPhysics;

        if (cmd.sasToggle) {
            this.sas = !this.sas;
            this.sasMode = this.sas ? 'hold' : null;
            this.sasTarget = this.ship.attitude;
        }
        if (cmd.sasMode) {
            if (this.sas && this.sasMode === cmd.sasMode) {
                this.sas = false;
                this.sasMode = null;
            } else {
                this.sas = true;
                this.sasMode = cmd.sasMode;
            }
        }
        if (cmd.resetRef) {
            this.refBody = null;
            this.target = null;
        }

        const dom = dominantBody(this.fullWorld, this.ship.r, this.time);
        this.central = dom;
        const planetPos = bodyPosition(this.fullWorld, dom.id, this.time);
        const planetVel = bodyVelocity(this.fullWorld, dom.id, this.time);
        const alt = len(sub(this.ship.r, planetPos)) - dom.radius;

        const hudRef = this.hudRef();
        if (this.maneuver) {
            if (this.maneuver.refBodyId !== hudRef.id) {
                this.clearManeuver();
            } else if (!this.maneuverExecuting && this.maneuver.time < this.time) {
                this.clearManeuver();
            } else if (
                this.maneuverExecuting &&
                this.activeBurn &&
                this.nodeSignature(this.maneuver) !== this.activeBurn.signature
            ) {
                this.cancelManeuver();
            }
        } else if (this.maneuverExecuting || this.forecast) {
            this.clearManeuver();
        }

        if (this.maneuver) {
            this.forecastAge += dtReal;
            this.refreshForecast();
            const completedForCurrent =
                this.pendingForecastTag === null &&
                this.pendingForecastSignature === null &&
                this.forecastSignature === this.currentForecastSignature();
            if (
                !this.maneuverExecuting &&
                completedForCurrent &&
                (!this.forecast || !this.forecast.valid)
            ) {
                this.clearManeuver();
            }
        }

        if (this.maneuverExecuting && this.activeBurn) {
            const a = this.activeBurn;
            this.sas = true;
            this.sasMode = 'maneuver';
            const aligned = this.isAlignedForBurn(a.direction);
            if (this.time < a.burnStart) {
                if (!aligned) {
                    // Attitude dynamics run on real time, so slewing during warp
                    // would not finish before the node; align before accelerating.
                    this.autopilotPhase = 'aligning';
                    this.ship.throttle = 0;
                    this.requestedWarp = 1;
                } else {
                    this.autopilotPhase = 'warping';
                    this.ship.throttle = 0;
                    this.requestedWarp = arrivalWarpStep(a.burnStart - this.time, dtReal, alt);
                }
            } else {
                this.requestedWarp = 1;
                const remaining = a.dv - this.burnedDv;
                if (remaining <= 0) {
                    this.finishManeuver();
                } else if (!aligned) {
                    this.autopilotPhase = 'aligning';
                    this.ship.throttle = 0;
                } else {
                    this.autopilotPhase = 'burning';
                    this.ship.throttle =
                        dtReal > 0 ? Math.min(1, remaining / (this.ship.thrustAccel * dtReal)) : 0;
                }
            }
        }

        if (this.sas && this.sasMode) {
            if (this.sasMode === 'maneuver') {
                const dir =
                    this.maneuverExecuting && this.activeBurn
                        ? this.activeBurn.direction
                        : (this.forecast?.burnDirection ?? null);
                const reference =
                    this.maneuverExecuting && this.activeBurn
                        ? this.activeBurn.reference
                        : (this.forecast?.burnReference ?? v3(0, 0, 1));
                if (dir) {
                    const target = vectorSasTarget(dir, reference);
                    if (target) this.sasTarget = target;
                }
            } else if (this.sasMode !== 'hold') {
                const sasRef = this.target ?? dom;
                const target = orbitSasTarget(
                    this.sasMode,
                    sub(this.ship.r, bodyPosition(this.fullWorld, sasRef.id, this.time)),
                    sub(this.ship.v, bodyVelocity(this.fullWorld, sasRef.id, this.time))
                );
                if (target) this.sasTarget = target;
            }
        }

        let torqueBody: Vec3;
        if (manual) {
            torqueBody = v3(
                cmd.pitch * RCS_TORQUE.x,
                cmd.yaw * RCS_TORQUE.y,
                cmd.roll * RCS_TORQUE.z
            );
            if (this.sas && this.sasMode === 'hold') this.sasTarget = this.ship.attitude; // SAS keeps the new attitude after release
        } else if (this.sas) {
            torqueBody = sasTorque(this.ship.attitude, this.ship.omega, this.sasTarget);
        } else {
            torqueBody = v3(0, 0, 0);
        }
        const burningNow =
            this.maneuverExecuting && this.autopilotPhase === 'burning' && this.ship.throttle > 0;
        const appliedThrottle = this.ship.throttle;
        const underThrust = this.ship.throttle > 0;
        const warp = clampWarp(this.requestedWarp, alt, underThrust);
        const useRapier = warp === 1 && dom.kind !== 'star' && alt < SURFACE_ALT;

        if (useRapier) {
            if (!this.rapierActive || this.rapierCentralId !== dom.id) {
                this.dynWorld = this.makeDynWorld(dom);
                // Enter the planet's co-rotating frame: local position is the body
                // frame, local velocity is relative to the spinning surface.
                const local = toRotating(
                    sub(this.ship.r, planetPos),
                    sub(this.ship.v, planetVel),
                    dom.rotation,
                    this.time
                );
                const localAttitude = quatMul(
                    quatConjugate(rotationQuat(dom.rotation, this.time)),
                    this.ship.attitude
                );
                this.rapier.seed({
                    ...this.ship,
                    attitude: localAttitude,
                    r: local.r,
                    v: local.v,
                });
                this.rapier.buildGround(dom, local.r);
                this.rapierActive = true;
                this.rapierCentralId = dom.id;
            }
            const cur = this.rapier.state();
            // Rebuild the leaf colliders when the deepest quadtree leaves under the
            // ship change. Incremental tree update is ~0.1 ms when nothing changes.
            this.rapier.buildGround(dom, cur.r);
            const localAlt = len(cur.r) - dom.radius;
            const g = accelerationAt(this.dynWorld, cur.r, this.time);
            const drag = dragAccel(dom.atmosphere, localAlt, cur.v, this.ship.dragCoef);
            // Fictitious forces in the planet's co-rotating frame: Coriolis
            // (−2ω×v_rel) and centrifugal (−ω×(ω×r)). Without these the frame
            // conversion alone would make the surface slide out from under a
            // resting ship. Thrust and gravity are applied as before.
            const w = omegaVec(dom.rotation);
            const coriolis = scale(cross(w, cur.v), -2);
            const centrifugal = scale(cross(w, cross(w, cur.r)), -1);
            const accelWorld = add(add(add(g, drag), coriolis), centrifugal);
            const thrustAccel = this.ship.throttle * this.ship.thrustAccel;
            const terrainHeight = surfaceHeight(dom, scale(norm(cur.r), dom.radius));
            const groundClearance = localAlt - terrainHeight;
            const water = dom.ocean
                ? { radius: dom.radius + dom.ocean.level, gravity: len(g) }
                : undefined;
            this.rapier.step(dtReal, accelWorld, thrustAccel, torqueBody, groundClearance, water);
            const st = this.rapier.state();
            this.time += dtReal;
            const ppNew = bodyPosition(this.fullWorld, dom.id, this.time);
            const pvNew = bodyVelocity(this.fullWorld, dom.id, this.time);
            // Leave the co-rotating frame at the new epoch: add the body spin back.
            const world = toInertial(st.r, st.v, dom.rotation, this.time);
            this.ship.r = add(ppNew, world.r);
            this.ship.v = add(pvNew, world.v);
            this.ship.attitude = quatMul(rotationQuat(dom.rotation, this.time), st.attitude);
            this.ship.omega = st.omega;
        } else {
            this.rapierActive = false;
            // Thrust is applied at any warp (capped by THRUST_WARP_CAP); the
            // integrator's thrust term handles it. Near-surface still uses Rapier.
            const res = integrate(
                this.fullWorld,
                { ...this.ship, throttle: this.ship.throttle },
                this.time,
                this.time + dtReal * warp
            );
            this.ship.r = res.r;
            this.ship.v = res.v;
            this.time = res.t;
            this.ship.omega = integrateOmega(this.ship.omega, torqueBody, SHIP_INERTIA, dtReal);
            this.ship.attitude = integrateAttitude(this.ship.attitude, this.ship.omega, dtReal);
        }

        if (burningNow && this.maneuverExecuting && this.activeBurn) {
            this.burnedDv += this.ship.thrustAccel * appliedThrottle * dtReal;
            if (this.burnedDv >= this.activeBurn.dv - ZERO_DV) this.finishManeuver();
        }
        if (this.maneuver && !this.maneuverExecuting && this.maneuver.time < this.time) {
            this.clearManeuver();
        }

        this.warp = warp;
        this.command.warp = 0;
        this.command.fullThrottle = false;
        this.command.cut = false;
        this.command.map = false;
        this.command.debugPhysics = false;
        this.command.sasToggle = false;
        this.command.sasMode = null;
        this.command.resetRef = false;
    }

    hudRef(): Body {
        return this.refBody ?? this.central;
    }

    // Rapier debug line buffers (planet-centered local frame), or null when none exist yet.
    debugLines(): { vertices: Float32Array; colors: Float32Array } | null {
        return this.rapierActive ? this.rapier.debugLines() : null;
    }

    // HUD elements are relative to the central body, not the inertial frame.
    hudValues(): HudValues {
        const ref = this.hudRef();
        const cPos = bodyPosition(this.fullWorld, ref.id, this.time);
        const cVel = bodyVelocity(this.fullWorld, ref.id, this.time);
        return computeHud(sub(this.ship.r, cPos), sub(this.ship.v, cVel), ref.mu, ref.radius);
    }
}
