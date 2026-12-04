import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { v3, len, sub, add, norm, scale, dot } from '../src/sim/vec3';
import { mapKeys } from '../src/ui/input';
import { quatRotate } from '../src/sim/ship';
import { computeHud } from '../src/ui/hud';
import { Game } from '../src/game';
import { SHIP_HALF_HEIGHT } from '../src/physics/rapierShip';
import { createM1World } from '../src/content/world';
import { bodyPosition, bodyVelocity } from '../src/sim/world';
import { dragAccel } from '../src/sim/atmosphere';
import { orbitSasTarget, type OrbitSasMode } from '../src/sim/sas';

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

    it('spawns co-moving with the planet on the pad', () => {
        const g = new Game(createM1World());
        expect(g.ship.r.y).toBeCloseTo(R + SHIP_HALF_HEIGHT, 0);
        // co-moving: ship velocity equals the planet's orbital velocity
        const pv = bodyVelocity(g.fullWorld, '1a', 0);
        expect(len(sub(g.ship.v, pv))).toBeLessThan(1);
        expect(g.warp).toBe(1);
        expect(g.view).toBe('flight');
    });

    it('launch: throttle raises altitude over the planet (engine auto)', () => {
        const g = new Game(createM1World());
        const alt0 = altitude(g);
        g.ship.throttle = 1;
        for (let i = 0; i < 20; i++) g.frame(0.05);
        expect(altitude(g)).toBeGreaterThan(alt0);
    });

    it('throttle: Shift ramps up, X cuts to 0, Z sets full', () => {
        const g = new Game(createM1World());
        g.command.throttleUp = true;
        g.frame(0.5);
        expect(g.ship.throttle).toBeCloseTo(0.5, 6);
        g.command.throttleUp = false;
        g.command.cut = true;
        g.frame(0.05);
        expect(g.ship.throttle).toBe(0);
        g.command.cut = false;
        g.command.fullThrottle = true;
        g.frame(0.05);
        expect(g.ship.throttle).toBe(1);
    });

    it('ground colliders follow the ship laterally', () => {
        const g = new Game(createM1World());
        const pp = bodyPosition(g.fullWorld, '1a', 0);
        const pv = bodyVelocity(g.fullWorld, '1a', 0);
        g.ship.r = add(pp, v3(0, R + 50, 0));
        g.ship.v = add(pv, v3(100, 0, 0)); // drifting sideways
        g.ship.throttle = 9.8 / 30; // ~hover
        (g as unknown as { rapierActive: boolean }).rapierActive = false; // force re-seed so v enters Rapier
        for (let i = 0; i < 200; i++) g.frame(0.05);
        const pp2 = bodyPosition(g.fullWorld, g.central.id, g.time);
        const surf = scale(norm(sub(g.ship.r, pp2)), g.central.radius);
        // The patch anchor is rebuilt from the deepest leaves under the ship, so it
        // tracks the ship instead of being left behind. It lags by at most one
        // deepest-leaf span (coarser at altitude), not the ~1000 m the ship drifts.
        const rapier = g as unknown as {
            rapier: { groundCenter(): { x: number; y: number; z: number } };
        };
        const lateral = len(sub(surf, rapier.rapier.groundCenter()));
        expect(lateral).toBeLessThan(200);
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
        g.frame(0.1);
        expect(g.warp).toBe(2);
        expect(g.time).toBeCloseTo(0.2, 6);
    });

    it('under thrust the warp is capped (not forced to 1)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.requestedWarp = 10000;
        g.ship.throttle = 1;
        g.frame(0.1);
        expect(g.warp).toBe(100); // THRUST_WARP_CAP, below the 200 km altitude cap of 500
    });

    it('warp change keeps altitude continuous', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.command.warp = 1;
        g.frame(0.1); // enter warp 2
        const altBefore = altitude(g);
        g.requestedWarp = 1;
        g.command.warp = 0;
        g.frame(0.1); // back to warp 1
        expect(g.warp).toBe(1);
        expect(altitude(g)).toBeCloseTo(altBefore, -3);
    });

    it('HUD values are body-relative, not inertial', () => {
        const g = new Game(createM1World());
        expect(g.hudValues().altitude).toBeCloseTo(SHIP_HALF_HEIGHT, 0); // on the pad
        setOrbit(g, 200e3);
        expect(g.hudValues().altitude).toBeCloseTo(200e3, -2);
        expect(g.hudValues().apoapsis).toBeCloseTo(200e3, -2);
    });

    it('HUD values follow a pinned reference body', () => {
        const g = new Game(createM1World());
        const star = g.fullWorld.byId.get('star1')!;
        g.refBody = star;
        g.frame(1 / 60);
        expect(g.hudRef()).toBe(star);
        expect(Number.isFinite(g.hudValues().apoapsis)).toBe(true);
        const auto = new Game(createM1World());
        auto.frame(1 / 60);
        expect(auto.hudRef()).toBe(auto.central);
    });

    it('resetRef command returns HUD reference to auto', () => {
        const g = new Game(createM1World());
        g.refBody = g.fullWorld.byId.get('star1')!;
        g.command.resetRef = true;
        g.frame(1 / 60);
        expect(g.refBody).toBeNull();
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
        g.frame(0.05);
        const apo0 = g.hudValues().apoapsis;
        g.ship.throttle = 0.5;
        g.ship.attitude = { w: Math.SQRT1_2, x: -Math.SQRT1_2, y: 0, z: 0 }; // thrust retrograde
        for (let i = 0; i < 20; i++) g.frame(0.05);
        g.ship.throttle = 0;
        g.requestedWarp = 10000;
        let maxApo = g.hudValues().apoapsis;
        for (let i = 0; i < 600; i++) {
            g.frame(1 / 60);
            maxApo = Math.max(maxApo, g.hudValues().apoapsis);
        }
        expect(maxApo).toBeLessThanOrEqual(apo0 * 1.02);
    });

    it('T toggles SAS', () => {
        const g = new Game(createM1World());
        g.command.sasToggle = true;
        g.frame(0.05);
        expect(g.sas).toBe(true);
        g.command.sasToggle = true;
        g.frame(0.05);
        expect(g.sas).toBe(false);
    });

    it('manual input spins the ship up; SAS damps rotation near the surface (Rapier)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3); // in orbit: Rapier active, no ground contact
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.frame(1 / 60);
        expect(g.ship.omega.x).toBeGreaterThan(0.1);
        g.command.pitch = 0;
        g.command.sasToggle = true;
        g.frame(1 / 60);
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
        expect(len(g.ship.omega)).toBeLessThan(0.05);
    });

    it('SAS holds attitude on warp (cruise integrator)', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        g.ship.omega = v3(0.4, -0.2, 0.1);
        g.requestedWarp = 50;
        g.command.sasToggle = true;
        g.frame(1 / 60);
        expect(g.warp).toBe(50);
        const target = g.ship.attitude;
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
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
        g.frame(1 / 60);
        const before = { ...g.ship.attitude };
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.frame(1 / 60);
        expect(g.ship.omega.x).toBeGreaterThan(0.05);
        g.command.pitch = 0;
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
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
            g.frame(1 / 60);
            expect(g.sas).toBe(true);
            expect(g.sasMode).toBe(mode);
        }
        g.command.sasMode = 'radial-in';
        g.frame(1 / 60);
        expect(g.sas).toBe(false);
        expect(g.sasMode).toBeNull();
        g.command.sasToggle = true;
        g.frame(1 / 60);
        expect(g.sas).toBe(true);
        expect(g.sasMode).toBe('hold');
    });

    it('tracks prograde as orbital velocity changes', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.sasMode = 'prograde';
        g.frame(1 / 60);
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
        let velocity = norm(sub(g.ship.v, bodyVelocity(g.fullWorld, g.central.id, g.time)));
        expect(dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), velocity)).toBeGreaterThan(0.999);

        const planetVel = bodyVelocity(g.fullWorld, g.central.id, g.time);
        g.ship.v = add(planetVel, v3(0, 0, velocity.y * len(sub(g.ship.v, planetVel))));
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
        velocity = norm(sub(g.ship.v, bodyVelocity(g.fullWorld, g.central.id, g.time)));
        expect(dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), velocity)).toBeGreaterThan(0.999);
    });

    it('returns to the orbit direction after manual input', () => {
        const g = new Game(createM1World());
        setOrbit(g, 200e3);
        (g as unknown as { rapierActive: boolean }).rapierActive = false;
        g.command.sasMode = 'normal';
        g.frame(1 / 60);
        g.command.pitch = 1;
        for (let i = 0; i < 30; i++) g.frame(1 / 60);
        g.command.pitch = 0;
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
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
            g.frame(1 / 60);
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
        g.frame(1 / 60);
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
        for (let i = 0; i < 300; i++) g.frame(1 / 60);
        expect(Object.values(g.ship.attitude).every(Number.isFinite)).toBe(true);
        expect(Object.values(g.ship.omega).every(Number.isFinite)).toBe(true);
        expect(
            dot(quatRotate(g.ship.attitude, v3(0, 0, 1)), quatRotate(initial, v3(0, 0, 1)))
        ).toBeGreaterThan(0.999);
    });
});
