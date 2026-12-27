import { add, scale, len, sub, type Vec3 } from './vec3';
import { bodyPosition, bodyVelocity, dominantBody, hillRadius, GAME_AU, type World } from './world';
import { elementsFromState, type Elements } from './kepler';
import type { TrajectorySample } from './integrator';
import { propagateForecast } from './forecastTrajectory';
import type { Body } from './body';
import { orbitBasis, type OrbitBasis } from './sas';
import { maxWarp, WARP_STEPS } from './timewarp';
import type { ShipState } from './ship';

export interface ManeuverNode {
    refBodyId: string;
    time: number;
    prograde: number;
    normal: number;
    radial: number;
}

export interface CoastForecast {
    samples: TrajectorySample[];
    elements: Elements | null;
    t1: number;
    truncated: boolean;
}

export interface ManeuverForecast {
    valid: boolean;
    refBodyId: string;
    dv: number;
    burnDirection: Vec3 | null;
    burnReference: Vec3;
    burnDuration: number;
    burnStart: number;
    burnEnd: number;
    nodeWorld: Vec3;
    coastNodeWorld: Vec3;
    nodeRel: Vec3;
    basis: OrbitBasis;
    samples: TrajectorySample[];
    postElements: Elements | null;
    truncated: boolean;
}

const FORECAST_MAX_SUBSTEPS_PER_BLOCK = 64;
const HYPERBOLIC_HILL_MAX_DISTANCE_AU = 1000;
const HYPERBOLIC_AUTO_TECH_SPAN = 30 * 86400; // safety ceiling; horizonStop ends Auto earlier
const ZERO_DV = 1e-9;
const ZERO_TIME = 1e-9;

function finiteElements(el: Elements): Elements | null {
    return Object.values(el).every(Number.isFinite) ? el : null;
}

function relativeElements(
    world: World,
    refBodyId: string,
    rWorld: Vec3,
    vWorld: Vec3,
    t: number
): Elements | null {
    const ref = world.byId.get(refBodyId);
    if (!ref || !(ref.mu > 0)) return null;
    const rRel = sub(rWorld, bodyPosition(world, refBodyId, t));
    const vRel = sub(vWorld, bodyVelocity(world, refBodyId, t));
    if (!(len(rRel) > 0) || !(len(vRel) > 0)) return null;
    return finiteElements(elementsFromState(rRel, vRel, ref.mu));
}

function horizonTime(el: Elements | null, rRel: Vec3, mu: number, t: number): number {
    let duration = NaN;
    if (el && el.e < 1 && Number.isFinite(el.a) && el.a > 0) {
        duration = 2 * Math.PI * Math.sqrt(el.a ** 3 / mu);
    }
    if (!Number.isFinite(duration) || duration <= 0) {
        const r = len(rRel);
        duration = r > 0 && mu > 0 ? 2 * Math.PI * Math.sqrt(r ** 3 / mu) : 3600;
    }
    if (!Number.isFinite(duration) || duration <= 0 || duration > 1e15) duration = 3600;
    return t + duration;
}

// Integration steps run in the dominant body's frame, so the forecast horizon
// must come from that body's local orbit rather than from the display reference.
function dominantHorizonEnd(world: World, rWorld: Vec3, vWorld: Vec3, t: number): number {
    const dom = dominantBody(world, rWorld, t);
    const rRel = sub(rWorld, bodyPosition(world, dom.id, t));
    const vRel = sub(vWorld, bodyVelocity(world, dom.id, t));
    const el =
        len(rRel) > 0 && len(vRel) > 0 && dom.mu > 0
            ? finiteElements(elementsFromState(rRel, vRel, dom.mu))
            : null;
    return horizonTime(el, rRel, dom.mu, t);
}

function pushSamples(samples: TrajectorySample[], incoming: TrajectorySample[]): void {
    for (const sample of incoming) {
        const last = samples[samples.length - 1];
        if (last && sample.t <= last.t + ZERO_TIME) continue;
        samples.push(sample);
    }
}

function withState(ship: ShipState, r: Vec3, v: Vec3): ShipState {
    return { ...ship, r, v };
}

// Shared coast horizon policy used by COAST and by the post-burn leg of
// MANEUVER so both end at the same Hill-sphere exit on hyperbolic Auto.
function propagateCoastToHorizon(
    world: World,
    ship: ShipState,
    tStart: number,
    ref: Body,
    horizonDuration?: number | null
) {
    const rRel = sub(ship.r, bodyPosition(world, ref.id, tStart));
    const vRel = sub(ship.v, bodyVelocity(world, ref.id, tStart));
    const el =
        len(rRel) > 0 && len(vRel) > 0
            ? finiteElements(elementsFromState(rRel, vRel, ref.mu))
            : null;
    const isHyperbolic = el !== null && el.e >= 1;

    if (horizonDuration && horizonDuration > 0) {
        return propagateForecast(world, ship, tStart, tStart + horizonDuration, {
            collect: true,
            maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
        });
    }

    const parent = ref.parent ? world.byId.get(ref.parent) : undefined;
    const rHill = parent && ref.orbit ? hillRadius(ref, parent) : 0;
    // A child-moon orbit is formally hyperbolic relative to the planet when
    // osculated two-body; only treat as escape when ref owns the ship's Hill
    // frame or the ship approaches from outside ref's Hill sphere.
    const refOwnsFrame = len(rRel) >= rHill || dominantBody(world, ship.r, tStart).id === ref.id;
    if (isHyperbolic && rHill > 0 && refOwnsFrame) {
        return propagateForecast(world, ship, tStart, tStart + HYPERBOLIC_AUTO_TECH_SPAN, {
            collect: true,
            maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
            horizonStop: {
                refBodyId: ref.id,
                hillExitRadius: rHill,
                maxDistance: HYPERBOLIC_HILL_MAX_DISTANCE_AU * GAME_AU,
            },
        });
    }

    return propagateForecast(
        world,
        ship,
        tStart,
        dominantHorizonEnd(world, ship.r, ship.v, tStart),
        {
            collect: true,
            maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
        }
    );
}

// Coast forecast relative to refBodyId: the same trajectory line the map draws
// for the ship and the timestamps used when the player clicks it.
export function forecastCoast(
    world: World,
    ship: ShipState,
    t0: number,
    refBodyId: string,
    horizonDuration?: number | null
): CoastForecast | null {
    const ref = world.byId.get(refBodyId);
    if (!ref || !(ref.mu > 0)) return null;
    const rRel = sub(ship.r, bodyPosition(world, refBodyId, t0));
    const vRel = sub(ship.v, bodyVelocity(world, refBodyId, t0));
    const el =
        len(rRel) > 0 && len(vRel) > 0
            ? finiteElements(elementsFromState(rRel, vRel, ref.mu))
            : null;
    const res = propagateCoastToHorizon(world, ship, t0, ref, horizonDuration);
    return { samples: res.samples, elements: el, t1: res.t, truncated: res.truncated };
}

// Predicts the ship trajectory with a finite burn centered around the node.
// Burn direction and duration come from the coast state at node.time; steps are
// split at burn boundaries and the burn phase uses a finer step than coast.
export function forecastManeuver(
    world: World,
    ship: ShipState,
    t0: number,
    node: ManeuverNode,
    horizonDuration?: number | null
): ManeuverForecast | null {
    const ref = world.byId.get(node.refBodyId);
    if (!ref || !(ref.mu > 0)) return null;
    if (
        !Number.isFinite(node.time) ||
        node.time < t0 - ZERO_TIME ||
        !Number.isFinite(node.prograde) ||
        !Number.isFinite(node.normal) ||
        !Number.isFinite(node.radial)
    ) {
        return null;
    }
    if (!(ship.thrustAccel > 0)) return null;

    // Coast state at the node defines the orbital basis for the burn vector.
    const coastToNode =
        node.time > t0
            ? propagateForecast(world, ship, t0, node.time, {
                  maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
              })
            : { r: ship.r, v: ship.v, t: t0, truncated: false };
    if (coastToNode.truncated) return null;
    const coastNodeWorld = coastToNode.r;
    const coastNodeVel = coastToNode.v;

    const refPosAtNode = bodyPosition(world, node.refBodyId, node.time);
    const refVelAtNode = bodyVelocity(world, node.refBodyId, node.time);
    const rRel = sub(coastNodeWorld, refPosAtNode);
    const vRel = sub(coastNodeVel, refVelAtNode);
    const basis = orbitBasis(rRel, vRel);
    if (!basis) return null;

    const dvVec = add(
        add(scale(basis.prograde, node.prograde), scale(basis.normal, node.normal)),
        scale(basis.radial, node.radial)
    );
    if (!Number.isFinite(len(dvVec))) return null;
    const dv = len(dvVec);
    const burnDirection = dv > ZERO_DV ? scale(dvVec, 1 / dv) : null;
    const burnReference = basis.radial;

    if (!burnDirection) {
        const coast = forecastCoast(world, ship, t0, node.refBodyId, horizonDuration);
        if (!coast) return null;
        const postElements = relativeElements(
            world,
            node.refBodyId,
            coastNodeWorld,
            coastNodeVel,
            node.time
        );
        return {
            valid: true,
            refBodyId: node.refBodyId,
            dv: 0,
            burnDirection: null,
            burnReference,
            burnDuration: 0,
            burnStart: node.time,
            burnEnd: node.time,
            nodeWorld: coastNodeWorld,
            coastNodeWorld,
            nodeRel: rRel,
            basis,
            samples: coast.samples,
            postElements,
            truncated: coast.truncated,
        };
    }

    const burnDuration = dv / ship.thrustAccel;
    const rawStart = node.time - burnDuration / 2;
    const burnStart = Math.max(t0, rawStart);
    const burnEnd = burnStart + burnDuration;

    const samples: TrajectorySample[] = [];
    let truncated = false;

    // 1. Coast from now to burn start.
    let stateR = ship.r;
    let stateV = ship.v;
    if (burnStart > t0) {
        const coast = propagateForecast(world, ship, t0, burnStart, {
            collect: true,
            maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
        });
        pushSamples(samples, coast.samples);
        stateR = coast.r;
        stateV = coast.v;
        truncated = truncated || coast.truncated;
    } else {
        pushSamples(samples, [{ t: t0, r: ship.r, v: ship.v }]);
    }

    // 2. Burn split at node.time so the node marker lies on the burn arc.
    const burnThrust = (): Vec3 => scale(burnDirection, ship.thrustAccel);
    const burnShip = withState(ship, stateR, stateV);
    const burnStartState = { r: stateR, v: stateV };
    const splitAtNode = node.time > burnStart + ZERO_TIME && node.time < burnEnd - ZERO_TIME;
    const burnPieces: { start: number; end: number }[] = [];
    if (splitAtNode) {
        burnPieces.push({ start: burnStart, end: node.time });
        burnPieces.push({ start: node.time, end: burnEnd });
    } else {
        burnPieces.push({ start: burnStart, end: burnEnd });
    }

    let burnState = burnStartState;
    let nodeWorld: Vec3 | null = null;
    if (node.time <= burnStart + ZERO_TIME) nodeWorld = burnStartState.r;
    for (const piece of burnPieces) {
        if (piece.end <= piece.start + ZERO_TIME) {
            if (Math.abs(piece.end - node.time) <= ZERO_TIME) nodeWorld = burnState.r;
            continue;
        }
        const pieceShip = withState(burnShip, burnState.r, burnState.v);
        const pieceRes = propagateForecast(world, pieceShip, piece.start, piece.end, {
            thrustAccel: burnThrust,
            maxStep: Math.max(burnDuration / 40, 1e-6),
            collect: true,
            maxSubstepsPerBlock: FORECAST_MAX_SUBSTEPS_PER_BLOCK,
        });
        pushSamples(samples, pieceRes.samples);
        burnState = { r: pieceRes.r, v: pieceRes.v };
        truncated = truncated || pieceRes.truncated;
        if (Math.abs(piece.end - node.time) <= ZERO_TIME) nodeWorld = burnState.r;
    }
    if (!nodeWorld) nodeWorld = burnState.r;

    // 3. Coast after the burn to the display horizon.
    const postElements = relativeElements(world, node.refBodyId, burnState.r, burnState.v, burnEnd);
    const post = propagateCoastToHorizon(
        world,
        withState(burnShip, burnState.r, burnState.v),
        burnEnd,
        ref,
        horizonDuration
    );
    pushSamples(samples, post.samples);
    truncated = truncated || post.truncated;

    return {
        valid: true,
        refBodyId: node.refBodyId,
        dv,
        burnDirection,
        burnReference,
        burnDuration,
        burnStart,
        burnEnd,
        nodeWorld,
        coastNodeWorld,
        nodeRel: rRel,
        basis,
        samples,
        postElements,
        truncated,
    };
}

// Largest warp step that still leaves several frames before the target time,
// so auto-warp does not jump across the burn window.
export function arrivalWarpStep(
    remainingSeconds: number,
    dtReal: number,
    altitude: number
): number {
    if (!(remainingSeconds > 0) || !(dtReal > 0)) return 1;
    const cap = Math.min(remainingSeconds / (dtReal * 4), maxWarp(altitude, false));
    if (!(cap >= 1)) return 1;
    let best = 1;
    for (const s of WARP_STEPS) {
        if (s <= cap) best = s;
    }
    return best;
}
