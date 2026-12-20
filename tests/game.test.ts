import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { v3, len, sub, add, norm, dot, cross } from '../src/sim/vec3';
import { mapKeys } from '../src/ui/input';
import { quatRotate } from '../src/sim/ship';
import { computeHud } from '../src/ui/hud';
import { Game } from '../src/game';
import { SHIP_HALF_HEIGHT } from '../src/physics/rapierShip';
import { createM1World } from '../src/content/world';
import { bodyPosition, bodyVelocity } from '../src/sim/world';
import { createGameSave } from '../src/save/gameSave';
import { dragAccel } from '../src/sim/atmosphere';
import { orbitSasTarget, type OrbitSasMode } from '../src/sim/sas';
import { omegaVec } from '../src/sim/rotation';
import { TERRAIN_DEFINITION } from '../src/sim/terrain/TerrainDefinition';

const MU = 3.986e12;
const R = 6.371e5;

beforeAll(async () => {
    await RAPIER.init();
});

describe('mapKeys', () => {
    it('maps WASD/QE to attitude rates and Shift/Ctrl to throttle', () => {
        const c = mapKeys(new Set(['KeyW', 'KeyD', 'KeyE', 'ShiftLeft']));
        expect(c.pitch).toBe(1);
        expect(c.yaw).toBe(1);
        expect(c.roll).toBe(1);
        expect(c.throttleUp).toBe(true);
        const d = mapKeys(new Set(['KeyS', 'KeyA', 'KeyQ', 'ControlLeft']));
        expect(d.pitch).toBe(-1);
        expect(d.yaw).toBe(-1);
        expect(d.roll).toBe(-1);
        expect(d.throttleDown).toBe(true);
    });
});

describe('computeHud', () => {
    it('circular orbit: altitude/apo/peri ≈ 200 km, finite period', () => {
        const r = R + 200e3;
        const vc = Math.sqrt(MU / r);
        const h = computeHud(v3(r, 0, 0), v3(0, vc, 0), MU, R);
        expect(h.altitude).toBeCloseTo(200e3, -2);
        expect(h.apoapsis).toBeCloseTo(200e3, -2);
        expect(h.periapsis).toBeCloseTo(200e3, -2);
        expect(h.speed).toBeCloseTo(vc, 3);
        expect(Number.isFinite(h.period)).toBe(true);
    });

    it('hyperbolic escape: apoapsis is Infinity', () => {
        const r = R + 200e3;
        const vEsc = Math.sqrt((2 * MU) / r) * 1.2;
        const h = computeHud(v3(r, 0, 0), v3(0, vEsc, 0), MU, R);
        expect(h.apoapsis).toBe(Infinity);
    });
});

describe('Game', () => {
    const altitude = (g: Game) =>
        len(sub(g.ship.r, bodyPosition(g.fullWorld, g.central.id, g.time))) - g.central.radius;

    const setOrbit = (g: Game, alt: number) => {
        const pp = bodyPosition(g.fullWorld, '1a', 0);
        const pv = bodyVelocity(g.fullWorld, '1a', 0);
        const r = R + alt;
        g.ship.r = add(pp, v3(r, 0, 0));
        g.ship.v = add(pv, v3(0, Math.sqrt(MU / r), 0));
    };

    it('spawns co-moving with the spinning surface on the pad', () => {
        const g = new Game(createM1World());
        expect(g.ship.r.y).toBeCloseTo(R + TERRAIN_DEFINITION.oceanPadHeight + SHIP_HALF_HEIGHT, 0);
        // co-moving: relative to the planet the ship only carries the surface
        // spin ω×r (the pad sits on the rotation equator), no extra drift.
        const pv = bodyVelocity(g.fullWorld, '1a', 0);
        const planet = g.fullWorld.byId.get('1a')!;
        const w = omegaVec(planet.rotation);
        const rLocal = sub(g.ship.r, bodyPosition(g.fullWorld, '1a', 0));
        const spin = cross(w, rLocal);
        const drift = sub(sub(g.ship.v, pv), spin);
        expect(len(drift)).toBeLessThan(1e-3);
        expect(g.warp).toBe(1);
        expect(g.view).toBe('flight');
    });

    it('launch: throttle raises altitude over the planet (engine auto)', () => {
        const g = new Game(createM1World());
        const alt0 = altitude(g);
        g.ship.throttle = 1;
        for (let i = 0; i < 20; i++) g.update(0.05);
        expect(altitude(g)).toBeGreaterThan(alt0);
    });

    it('throttle: Shift ramps up, X cuts to 0, Z sets full', () => {
        const g = new Game(createM1World());
        g.command.throttleUp = true;
        g.update(0.5);
        expect(g.ship.throttle).toBeCloseTo(0.5, 6);
        g.command.throttleUp = false;
        g.command.cut = true;
        g.update(0.05);
        expect(g.ship.throttle).toBe(0);
        g.command.cut = false;
        g.command.fullThrottle = true;
        g.update(0.05);
        expect(g.ship.throttle).toBe(1);
    });

    it('atmosphere does not wall orbital acceleration: drag < thrust at 20 km / 2000 m/s', () => {
        const g = new Game(createM1World());
        const drag = dragAccel(g.central.atmosphere, 20e3, v3(2000, 0, 0), g.ship.dragCoef);
        expect(len(drag)).toBeLessThan(g.ship.thrustAccel);
    });

    it('warp > 1 integrates and advances sim time by dtReal*warp', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.command.warp = 1; // warp up edge
        g.update(0.1);
        expect(g.warp).toBe(2);
        expect(g.time).toBeCloseTo(0.2, 6);
    });

    it('under thrust the warp is capped (not forced to 1)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.requestedWarp = 10000;
        g.ship.throttle = 1;
        g.update(0.1);
        expect(g.warp).toBe(500); // altitude cap at 200 km (500) is below THRUST_WARP_CAP (1000)
    });

    it('warp change keeps altitude continuous', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.command.warp = 1;
        g.update(0.1); // enter warp 2
        const altBefore = altitude(g);
        g.requestedWarp = 1;
        g.command.warp = 0;
        g.update(0.1); // back to warp 1
        expect(g.warp).toBe(1);
        expect(altitude(g)).toBeCloseTo(altBefore, -3);
    });

    it('HUD values are body-relative, not inertial', () => {
        const g = new Game(createM1World());
        expect(g.hudValues().altitude).toBeCloseTo(
            TERRAIN_DEFINITION.oceanPadHeight + SHIP_HALF_HEIGHT,
            0
        ); // on the elevated launch pad
        setOrbit(g, 200e3);
        expect(g.hudValues().altitude).toBeCloseTo(200e3, -2);
        expect(g.hudValues().apoapsis).toBeCloseTo(200e3, -2);
    });

    it('HUD values follow a pinned reference body', () => {
        const g = new Game(createM1World());
        const star = g.fullWorld.byId.get('star1')!;
        g.refBody = star;
        g.update(1 / 60);
        expect(g.hudRef()).toBe(star);
        expect(Number.isFinite(g.hudValues().apoapsis)).toBe(true);
        const auto = new Game(createM1World());
        auto.update(1 / 60);
        expect(auto.hudRef()).toBe(auto.central);
    });

    it('resetRef command returns HUD reference to auto', () => {
        const g = new Game(createM1World());
        g.refBody = g.fullWorld.byId.get('star1')!;
        g.target = g.fullWorld.byId.get('star1')!;
        g.command.resetRef = true;
        g.update(1 / 60);
        expect(g.refBody).toBeNull();
        expect(g.target).toBeNull();
        expect(g.hudRef()).toBe(g.central);
    });

    it('warp coast after a retro burn never raises apoapsis (50-100 km)', () => {
        const g = new Game(createM1World());
        const pp = bodyPosition(g.fullWorld, '1a', 0);
        const pv = bodyVelocity(g.fullWorld, '1a', 0);
        const r = R + 100e3;
        g.ship.r = add(pp, v3(r, 0, 0));
        g.ship.v = add(pv, v3(0, 2000, 0)); // sub-circular: descent into the atmosphere
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.update(0.05);
        const apo0 = g.hudValues().apoapsis;
        g.ship.throttle = 0.5;
        g.ship.attitude = { w: Math.SQRT1_2, x: -Math.SQRT1_2, y: 0, z: 0 }; // thrust retrograde
        for (let i = 0; i < 20; i++) g.update(0.05);
        g.ship.throttle = 0;
        g.requestedWarp = 10000;
        let maxApo = g.hudValues().apoapsis;
        for (let i = 0; i < 600; i++) {
            g.update(1 / 60);
            maxApo = Math.max(maxApo, g.hudValues().apoapsis);
        }
        expect(maxApo).toBeLessThanOrEqual(apo0 * 1.02);
    });

    it('T toggles SAS', () => {
        const g = new Game(createM1World());
        g.command.sasToggle = true;
        g.update(0.05);
        expect(g.sas).toBe(true);
        g.command.sasToggle = true;
        g.update(0.05);
        expect(g.sas).toBe(false);
    });

    it('manual input spins the ship up; SAS damps rotation near the surface (Rapier)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3); // in orbit: Rapier active, no ground contact
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.update(1 / 60);
        expect(g.ship.omega.x).toBeGreaterThan(0.1);
        g.command.pitch = 0;
        g.command.sasToggle = true;
        g.update(1 / 60);
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        expect(len(g.ship.omega)).toBeLessThan(0.05);
    });

    it('SAS holds attitude on warp (cruise integrator)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.ship.omega = v3(0.4, -0.2, 0.1);
        g.requestedWarp = 50;
        g.command.sasToggle = true;
        g.update(1 / 60);
        expect(g.warp).toBe(50);
        const target = g.ship.attitude;
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        expect(len(g.ship.omega)).toBeLessThan(0.05);
        const d = Math.abs(
            g.ship.attitude.w * target.w +
                g.ship.attitude.x * target.x +
                g.ship.attitude.y * target.y +
                g.ship.attitude.z * target.z
        );
        expect(2 * Math.acos(Math.min(1, d))).toBeLessThan(0.05);
    });

    it('manual input overrides SAS and SAS holds the new attitude after release', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        (g as unknown as { rapierActive: boolean }).rapierActive = false; // re-seed Rapier at the orbit
        g.command.sasToggle = true;
        g.update(1 / 60);
        const before = { ...g.ship.attitude };
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.update(1 / 60);
        expect(g.ship.omega.x).toBeGreaterThan(0.05);
        g.command.pitch = 0;
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        expect(len(g.ship.omega)).toBeLessThan(0.05);
        const d = Math.abs(
            g.ship.attitude.w * before.w +
                g.ship.attitude.x * before.x +
                g.ship.attitude.y * before.y +
                g.ship.attitude.z * before.z
        );
        expect(2 * Math.acos(Math.min(1, d))).toBeGreaterThan(0.1); // new attitude, not the old one
    });

    it('selects orbit SAS modes, toggles the active mode off, and T selects hold', () => {
        const g = new Game(createM1World());
        for (const mode of [
            'prograde',
            'retrograde',
            'normal',
            'antinormal',
            'radial-out',
            'radial-in',
        ] as const) {
            g.command.sasMode = mode;
            g.update(1 / 60);
            expect(g.sas).toBe(true);
            expect(g.sasMode).toBe(mode);
        }
        g.command.sasMode = 'radial-in';
        g.update(1 / 60);
        expect(g.sas).toBe(false);
        expect(g.sasMode).toBeNull();
        g.command.sasToggle = true;
        g.update(1 / 60);
        expect(g.sas).toBe(true);
        expect(g.sasMode).toBe('hold');
    });

    it('tracks prograde as orbital velocity changes', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.sasMode = 'prograde';
        g.update(1 / 60);
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        let velocity = norm(sub(g.ship.v, bodyVelocity(g.fullWorld, g.central.id, g.time)));
        expect(dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), velocity)).toBeGreaterThan(0.999);

        const planetVel = bodyVelocity(g.fullWorld, g.central.id, g.time);
        g.ship.v = add(planetVel, v3(0, 0, velocity.y * len(sub(g.ship.v, planetVel))));
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        velocity = norm(sub(g.ship.v, bodyVelocity(g.fullWorld, g.central.id, g.time)));
        expect(dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), velocity)).toBeGreaterThan(0.999);
    });

    it('returns to the orbit direction after manual input', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.sasMode = 'normal';
        g.update(1 / 60);
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.update(1 / 60);
        g.command.pitch = 0;
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        expect(g.sasMode).toBe('normal');
        expect(quatRotate(g.ship.attitude, v3(0, 0, 1)).z).toBeGreaterThan(0.999);
    });

    it('tracks all six SAS directions relative to the selected target', () => {
        const modes: OrbitSasMode[] = [
            'prograde',
            'retrograde',
            'normal',
            'antinormal',
            'radial-out',
            'radial-in',
        ];
        for (const mode of modes) {
            const g = new Game(createM1World());
            setOrbit(g, 200e3);
            (g as unknown as { rapierActive: boolean }).rapierActive = false;
            g.target = g.fullWorld.byId.get('star1')!;
            const expected = orbitSasTarget(
                mode,
                sub(g.ship.r, bodyPosition(g.fullWorld, g.target.id, g.time)),
                sub(g.ship.v, bodyVelocity(g.fullWorld, g.target.id, g.time))
            )!;
            g.command.sasMode = mode;
            g.update(1 / 60);
            const actual = (g as unknown as { sasTarget: typeof expected }).sasTarget;
            expect(actual).toEqual(expected);
        }
    });

    it('keeps the previous attitude target for a degenerate target-relative basis', () => {
        const g = new Game(createM1World());
        const initial = { ...g.ship.attitude };
        g.target = g.fullWorld.byId.get('star1')!;
        g.ship.v = bodyVelocity(g.fullWorld, g.target.id, g.time);
        g.command.sasMode = 'prograde';
        g.update(1 / 60);
        expect(Object.values(g.ship.attitude).every(Number.isFinite)).toBe(true);
        expect(Object.values(g.ship.omega).every(Number.isFinite)).toBe(true);
        expect(
            dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), quatRotate(initial, v3(0, 0, 1)))
        ).toBeGreaterThan(0.999);
    });

    it('keeps the previous attitude target for a degenerate orbit basis', () => {
        const g = new Game(createM1World());
        const initial = { ...g.ship.attitude };
        g.ship.v = bodyVelocity(g.fullWorld, g.central.id, g.time);
        g.command.sasMode = 'prograde';
        for (let i = 0; i < 300; i++) g.update(1 / 60);
        expect(Object.values(g.ship.attitude).every(Number.isFinite)).toBe(true);
        expect(Object.values(g.ship.omega).every(Number.isFinite)).toBe(true);
        expect(
            dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), quatRotate(initial, v3(0, 0, 1)))
        ).toBeGreaterThan(0.999);
    });

    it('predicts a maneuver node and aligns SAS to its burn vector', () => {
        const g = new Game(createM1World());
        setOrbit(g, 2e6);
        g.maneuver = { refBodyId: '1a', time: 120, prograde: 100, normal: 0, radial: 0 };
        g.command.sasMode = 'maneuver';
        g.update(1 / 60);
        const info = g.maneuverInfo();
        expect(info).not.toBeNull();
        expect(info!.forecast.valid).toBe(true);
        expect(info!.forecast.dv).toBeCloseTo(100, 3);
        const direction = info!.forecast.burnDirection!;
        expect(len(direction)).toBeCloseTo(1, 6);

        for (let i = 0; i < 180; i++) g.update(1 / 60);
        const nose = quatRotate(g.ship.attitude, v3(0, 0, 1));
        const current = g.maneuverInfo()!;
        expect(dot(nose, current.forecast.burnDirection!)).toBeGreaterThan(0.999);
        expect(g.sasMode).toBe('maneuver');
    });

    it('executes a maneuver with auto-warp, alignment and finite burn', () => {
        const g = new Game(createM1World());
        setOrbit(g, 2e6);
        g.update(1 / 60);
        const speedBefore = len(sub(g.ship.v, bodyVelocity(g.fullWorld, '1a', g.time)));
        g.maneuver = { refBodyId: '1a', time: g.time + 120, prograde: 100, normal: 0, radial: 0 };
        g.update(1 / 60);
        expect(g.maneuverInfo()).not.toBeNull();
        expect(g.executeManeuver()).toBe(true);
        expect(g.maneuverExecuting).toBe(true);
        expect(g.sas).toBe(true);
        expect(g.sasMode).toBe('maneuver');

        let sawWarping = false;
        let sawBurning = false;
        let maxBurned = 0;
        let completed = false;
        for (let i = 0; i < 2000; i++) {
            g.update(1 / 60);
            const info = g.maneuverInfo();
            if (info) {
                if (info.phase === 'warping') sawWarping = true;
                if (info.phase === 'burning') {
                    sawBurning = true;
                    maxBurned = Math.max(maxBurned, info.burnedDv);
                }
            } else if (!g.maneuverExecuting) {
                completed = true;
                break;
            }
        }
        expect(completed).toBe(true);
        expect(sawWarping).toBe(true);
        expect(sawBurning).toBe(true);
        expect(maxBurned).toBeGreaterThan(50);
        expect(g.maneuver).toBeNull();
        expect(g.maneuverExecuting).toBe(false);
        expect(g.ship.throttle).toBe(0);
        expect(g.requestedWarp).toBe(1);
        expect(g.sasMode).toBe('hold');
        const planetVel = bodyVelocity(g.fullWorld, '1a', g.time);
        const speedAfter = len(sub(g.ship.v, planetVel));
        expect(speedAfter - speedBefore).toBeGreaterThan(50);
        expect(speedAfter - speedBefore).toBeLessThan(160);
    });

    it('cancels execution on manual input and clears the node on reference change', () => {
        const g = new Game(createM1World());
        setOrbit(g, 2e6);
        g.maneuver = { refBodyId: '1a', time: 120, prograde: 100, normal: 0, radial: 0 };
        g.update(1 / 60);
        expect(g.executeManeuver()).toBe(true);
        g.command.pitch = 1;
        g.update(1 / 60);
        expect(g.maneuverExecuting).toBe(false);
        expect(g.maneuver).not.toBeNull();
        expect(g.ship.throttle).toBe(0);
        expect(g.requestedWarp).toBe(1);
        g.command.pitch = 0;

        expect(g.executeManeuver()).toBe(true);
        g.refBody = g.fullWorld.byId.get('star1')!;
        g.update(1 / 60);
        expect(g.maneuver).toBeNull();
        expect(g.maneuverExecuting).toBe(false);
        expect(g.sasMode).toBe('hold');
    });

    it('drops a maneuver node once its time passes without execution', () => {
        const g = new Game(createM1World());
        setOrbit(g, 2e6);
        g.maneuver = { refBodyId: '1a', time: 0.01, prograde: 10, normal: 0, radial: 0 };
        g.update(0.1);
        expect(g.maneuver).toBeNull();
    });

    it('retrograde SAS brakes in the Rapier frame after planet rotation', () => {
        const g = new Game(createM1World());
        g.time = 813004.7836002416;
        const r = R + 200e3;
        const planetPos = bodyPosition(g.fullWorld, '1a', g.time);
        const planetVel = bodyVelocity(g.fullWorld, '1a', g.time);
        g.ship.r = add(planetPos, v3(r, 0, 0));
        g.ship.v = add(planetVel, v3(0, Math.sqrt(MU / r), 0));
        g.ship.attitude = orbitSasTarget('prograde', v3(r, 0, 0), v3(0, Math.sqrt(MU / r), 0))!;
        g.ship.omega = v3(0, 0, 0);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;

        g.command.sasMode = 'retrograde';
        for (let i = 0; i < 600; i++) g.update(1 / 60);
        let relV = sub(g.ship.v, bodyVelocity(g.fullWorld, '1a', g.time));
        const nose = quatRotate(g.ship.attitude, v3(0, 0, 1));
        expect(dot(nose, norm(relV))).toBeLessThan(-0.999);
        const speedBefore = len(relV);

        g.command.fullThrottle = true;
        for (let i = 0; i < 60; i++) g.update(1 / 60);
        relV = sub(g.ship.v, bodyVelocity(g.fullWorld, '1a', g.time));
        expect(len(relV)).toBeLessThan(speedBefore - 50);
    });

    it('executes a maneuver in the Rapier regime after planet rotation', () => {
        const g = new Game(createM1World());
        g.time = 813004.7836002416;
        const r = R + 200e3;
        const planetPos = bodyPosition(g.fullWorld, '1a', g.time);
        const planetVel = bodyVelocity(g.fullWorld, '1a', g.time);
        g.ship.r = add(planetPos, v3(r, 0, 0));
        g.ship.v = add(planetVel, v3(0, Math.sqrt(MU / r), 0));
        g.ship.attitude = orbitSasTarget('prograde', v3(r, 0, 0), v3(0, Math.sqrt(MU / r), 0))!;
        g.ship.omega = v3(0, 0, 0);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.update(1 / 60);
        const speedBefore = len(sub(g.ship.v, bodyVelocity(g.fullWorld, '1a', g.time)));

        g.maneuver = { refBodyId: '1a', time: g.time + 30, prograde: 50, normal: 0, radial: 0 };
        g.update(1 / 60);
        expect(g.executeManeuver()).toBe(true);
        let completed = false;
        for (let i = 0; i < 1200; i++) {
            g.update(1 / 60);
            if (!g.maneuverExecuting && g.maneuver === null) {
                completed = true;
                break;
            }
        }
        expect(completed).toBe(true);
        const speedAfter = len(sub(g.ship.v, bodyVelocity(g.fullWorld, '1a', g.time)));
        expect(speedAfter - speedBefore).toBeGreaterThan(40);
        expect(speedAfter - speedBefore).toBeLessThan(120);
    });
});

describe('Game save/load', () => {
    it('restores the ship pose, epoch and SAS state', () => {
        const g = new Game(createM1World());
        g.time = 4321;
        const r = R + 200e3;
        g.ship.r = add(bodyPosition(g.fullWorld, '1a', g.time), v3(r, 0, 0));
        g.ship.v = add(bodyVelocity(g.fullWorld, '1a', g.time), v3(0, Math.sqrt(MU / r), 0));
        g.sas = true;
        g.sasMode = 'prograde';
        const save = createGameSave('universe', g.time, g.ship, g.sas, g.sasMode);

        const loaded = new Game(createM1World(), save);
        expect(loaded.time).toBe(4321);
        expect(loaded.ship.r).toEqual(g.ship.r);
        expect(loaded.ship.v).toEqual(g.ship.v);
        expect(loaded.ship.attitude).toEqual(g.ship.attitude);
        expect(loaded.ship.omega).toEqual(g.ship.omega);
        expect(loaded.sas).toBe(true);
        expect(loaded.sasMode).toBe('prograde');
        expect(loaded.central.id).toBe('1a');
    });

    it('continues from a loaded pad save without falling through the surface', () => {
        const g = new Game(createM1World());
        const save = createGameSave('universe', g.time, g.ship, g.sas, g.sasMode);
        const loaded = new Game(createM1World(), save);
        const alt0 = len(sub(loaded.ship.r, bodyPosition(loaded.fullWorld, '1a', loaded.time))) - R;
        for (let i = 0; i < 20; i++) loaded.update(0.05);
        const alt1 = len(sub(loaded.ship.r, bodyPosition(loaded.fullWorld, '1a', loaded.time))) - R;
        expect(Math.abs(alt1 - alt0)).toBeLessThan(1);
    });
});
