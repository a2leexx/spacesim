import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { RapierShip, SHIP_HALF_HEIGHT } from '../../src/physics/rapierShip';
import {
    DEFAULT_HULL_SAMPLES,
    buildHullSamples,
    submergenceFraction,
    type WaterSurface,
} from '../../src/physics/waterBuoyancy';
import { v3, scale, len, norm, dot } from '../../src/sim/vec3';
import { quatFromAxisAngle, quatRotate, type Quat } from '../../src/sim/ship';
import type { ShipState } from '../../src/sim/ship';

const IDENTITY: Quat = { w: 1, x: 0, y: 0, z: 0 };
const WATER_R = 6.371e5;
const GRAVITY = 9.82;
const WATER: WaterSurface = { radius: WATER_R, gravity: GRAVITY };
// Body +Z (thrust axis) aligned with local +Y up.
const UPRIGHT = quatFromAxisAngle(v3(1, 0, 0), -Math.PI / 2);

function shipState(
    r: ReturnType<typeof v3>,
    v: ReturnType<typeof v3>,
    attitude = UPRIGHT
): ShipState {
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

function simulateDrop(
    startHeightAboveWater: number,
    startSpeedDown: number,
    attitude: Quat,
    seconds: number
): { altSeries: number[]; tiltCosSeries: number[] } {
    const ship = new RapierShip(1000);
    ship.seed(
        shipState(
            v3(0, WATER_R + startHeightAboveWater + SHIP_HALF_HEIGHT, 0),
            v3(0, -startSpeedDown, 0),
            attitude
        )
    );
    const dt = 1 / 60;
    const steps = Math.round(seconds / dt);
    const altSeries: number[] = [];
    const tiltCosSeries: number[] = [];
    for (let i = 0; i < steps; i++) {
        const cur = ship.state();
        const up = norm(cur.r);
        const accel = scale(up, -GRAVITY);
        ship.step(dt, accel, 0, v3(0, 0, 0), 1e6, WATER);
        const next = ship.state();
        if (i % 6 === 0) {
            const rNow = len(next.r);
            const bodyUp = quatRotate(next.attitude, v3(0, 0, 1));
            altSeries.push(rNow - WATER_R);
            tiltCosSeries.push(dot(norm(bodyUp), norm(next.r)));
        }
    }
    return { altSeries, tiltCosSeries };
}

beforeAll(async () => {
    await RAPIER.init();
});

describe('water buoyancy pure helpers', () => {
    it('sample volumes tile the full hull box volume', () => {
        const total = buildHullSamples(1, 1, 4).reduce((acc, s) => acc + s.volume, 0);
        expect(total).toBeCloseTo(2 * 2 * 8, 12);
        expect(DEFAULT_HULL_SAMPLES).toHaveLength(32);
    });

    it('gives exact displaced prism volume across waterline transitions', () => {
        const samples = DEFAULT_HULL_SAMPLES;
        for (const comHeight of [3.4, 3.75, 4.1, 6.5]) {
            const sumVol = samples.reduce((acc, s) => {
                const r = WATER_R + comHeight + s.local.z;
                return acc + s.volume * submergenceFraction(r, WATER_R, s.height);
            }, 0);
            const keelDepth = Math.max(0, Math.min(8, WATER_R - (WATER_R + comHeight - 4)));
            expect(sumVol).toBeCloseTo(keelDepth * 4, 10);
        }
    });
});

describe('RapierShip ocean buoyancy', () => {
    it('catches a vertically dropped ship at the water surface instead of sinking', () => {
        const { altSeries } = simulateDrop(30, 0, UPRIGHT, 25);
        const tail = altSeries.slice(-10);
        const meanTail = tail.reduce((a, b) => a + b, 0) / tail.length;
        expect(Number.isFinite(meanTail)).toBe(true);
        expect(meanTail).toBeGreaterThan(0.4);
        expect(meanTail).toBeLessThan(4.5);
        expect(Math.min(...altSeries)).toBeGreaterThan(-2.0);
        expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.4);
    });

    it('settles a tilted ship floating horizontally on its side', () => {
        const tilted = quatFromAxisAngle(v3(0, 0, 1), 1.1);
        const { altSeries, tiltCosSeries } = simulateDrop(15, 0, tilted, 25);
        const tail = altSeries.slice(-10);
        const meanTail = tail.reduce((a, b) => a + b, 0) / tail.length;
        expect(meanTail).toBeGreaterThan(0.5);
        expect(meanTail).toBeLessThan(1.5);
        expect(Math.abs(tiltCosSeries.at(-1)!)).toBeLessThan(0.05);
        expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.4);
    });

    it('absorbs a 60 m/s water impact and returns the hull to the surface', () => {
        const { altSeries } = simulateDrop(2, 60, UPRIGHT, 20);
        expect(Math.min(...altSeries)).toBeGreaterThan(-5);
        const meanTail = altSeries.slice(-10).reduce((a, b) => a + b, 0) / 10;
        expect(meanTail).toBeGreaterThan(0.4);
        expect(meanTail).toBeLessThan(4.5);
    });

    it('leaves a hull flying high above the sea unaffected', () => {
        const ship = new RapierShip(1000);
        ship.seed(shipState(v3(0, WATER_R + 500, 0), v3(0, 0, 0), IDENTITY));
        for (let i = 0; i < 60; i++)
            ship.step(1 / 60, v3(0, -GRAVITY, 0), 0, v3(0, 0, 0), 1e6, WATER);
        expect(ship.state().r.y).toBeLessThan(WATER_R + 505);
    });
});
