import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { v3, add } from '../../src/sim/vec3';
import { bodyPosition, bodyVelocity } from '../../src/sim/world';
import { createM1World } from '../../src/content/world';
import { forecastCoast, forecastManeuver } from '../../src/sim/maneuver';
import type { ShipState } from '../../src/sim/ship';
import { IDENTITY_QUAT } from '../../src/sim/ship';
import { Game } from '../../src/game';
import {
    executeForecastRequest,
    type ForecastRequest,
    type ForecastResponse,
} from '../../src/workers/forecastWorkerCore';
import {
    ForecastWorkerClient,
    type ForecastWorkerLike,
} from '../../src/workers/forecastWorkerClient';

beforeAll(async () => {
    await RAPIER.init();
});

function testInput() {
    const world = createM1World();
    const p = world.byId.get('1a')!;
    const bp = bodyPosition(world, p.id, 0);
    const bv = bodyVelocity(world, p.id, 0);
    const r = p.radius + 200e3;
    const ship: ShipState = {
        r: { x: bp.x + r, y: bp.y, z: bp.z },
        v: { x: bv.x, y: bv.y + Math.sqrt((p.mu * 1.2) / r), z: bv.z },
        attitude: IDENTITY_QUAT,
        omega: v3(0, 0, 0),
        throttle: 0,
        thrustAccel: 50,
        mass: 1000,
        dragCoef: 0,
    };
    const bodies = JSON.parse(JSON.stringify(world.bodies)) as typeof world.bodies;
    return { world, ship, bodies, epoch: world.epoch };
}

function orbitAround1a(g: Game): void {
    const world = g.fullWorld;
    const p = world.byId.get('1a')!;
    const bp = bodyPosition(world, p.id, 0);
    const bv = bodyVelocity(world, p.id, 0);
    const r = p.radius + 2e6; // far above Rapier handoff altitude (1e6 m)
    g.ship.r = add(bp, v3(r, 0, 0));
    g.ship.v = add(bv, v3(0, Math.sqrt(p.mu / r), 0));
    g.refBody = p;
}

interface FakeWorker extends ForecastWorkerLike {
    sent: ForecastRequest[];
    reply(request: ForecastRequest): void;
}

function makeFakeWorker(): FakeWorker {
    const fake: FakeWorker = {
        onmessage: null,
        onerror: null,
        sent: [],
        postMessage(request) {
            fake.sent.push(structuredClone(request)); // real Worker structured-clones messages
        },
        terminate() {},
        reply(request) {
            const response = executeForecastRequest(request);
            fake.onmessage?.({ data: response } as MessageEvent<ForecastResponse>);
        },
    };
    return fake;
}

describe('forecast worker core', () => {
    it('computes identical coast and maneuver results from plain cloned world data', () => {
        const { world, ship, bodies, epoch } = testInput();
        const node = { refBodyId: '1a', time: 300, prograde: 120, normal: 10, radial: 0 };

        const coastRes = executeForecastRequest({
            kind: 'coast',
            seq: 1,
            tag: 'c1',
            signature: 's',
            bodies,
            epoch,
            t0: 0,
            ship,
            refBodyId: '1a',
            horizonDuration: 1800,
        });
        const directCoast = forecastCoast(world, ship, 0, '1a', 1800);
        expect(coastRes.kind === 'coast' && coastRes.coast?.samples.length).toBe(
            directCoast?.samples.length
        );
        expect(coastRes.kind === 'coast' && coastRes.coast?.t1).toBeCloseTo(directCoast!.t1, 6);

        const maneuverRes = executeForecastRequest({
            kind: 'maneuver',
            seq: 2,
            tag: 'm1',
            signature: 's',
            bodies,
            epoch,
            t0: 0,
            ship,
            refBodyId: '1a',
            horizonDuration: 1800,
            node,
        });
        const directManeuver = forecastManeuver(world, ship, 0, node, 1800);
        expect(maneuverRes.kind === 'maneuver' && maneuverRes.maneuver?.dv).toBeCloseTo(
            directManeuver!.dv,
            9
        );
        expect(maneuverRes.kind === 'maneuver' && maneuverRes.maneuver?.samples.length).toBe(
            directManeuver!.samples.length
        );
    });
});

describe('ForecastWorkerClient', () => {
    it('keeps at most one pending latest request and drops superseded replies', () => {
        const { ship, bodies, epoch } = testInput();
        const fake = makeFakeWorker();
        const received: string[] = [];
        const client = new ForecastWorkerClient(
            'coast',
            (res) => received.push(res.tag),
            () => fake
        );
        const base = {
            signature: 's',
            bodies,
            epoch,
            t0: 0,
            ship,
            refBodyId: '1a',
            horizonDuration: 1800,
        };
        client.request({ ...base, tag: 'A' });
        client.request({ ...base, tag: 'B' });
        client.request({ ...base, tag: 'C' });

        expect(fake.sent.map((r) => r.tag)).toEqual(['A']);
        fake.reply(fake.sent[0]); // superseded by pending C -> dropped, C dispatched

        expect(received).toEqual([]);
        expect(fake.sent.map((r) => r.tag)).toEqual(['A', 'C']);
        fake.reply(fake.sent[1]);

        expect(received).toEqual(['C']);
        client.dispose();
    });

    it('falls back to synchronous computation when Worker is unavailable', () => {
        const { ship, bodies, epoch } = testInput();
        const received: ForecastResponse[] = [];
        const client = new ForecastWorkerClient('coast', (res) => received.push(res));
        client.request({
            tag: 'sync',
            signature: 's',
            bodies,
            epoch,
            t0: 0,
            ship,
            refBodyId: '1a',
            horizonDuration: 600,
        });
        expect(received).toHaveLength(1);
        expect(received[0].kind === 'coast' && received[0].coast !== null).toBe(true);
        client.dispose();
    });
});

describe('Game with asynchronous maneuver forecast client', () => {
    it('keeps maneuver node while preview is pending and ignores stale worker replies', () => {
        const fake = makeFakeWorker();
        const g = new Game(createM1World(), undefined, () => fake);
        orbitAround1a(g);
        g.maneuver = { refBodyId: '1a', time: g.time + 300, prograde: 100, normal: 0, radial: 0 };
        g.update(1 / 60);

        expect(fake.sent).toHaveLength(1);
        expect(g.maneuver).not.toBeNull();
        expect(g.maneuverInfo()).toBeNull();

        // Edit node while first request is still in flight.
        g.maneuver.prograde = 150;
        g.update(1 / 60);
        expect(g.maneuver).not.toBeNull();
        fake.reply(fake.sent[0]); // superseded response is dropped by client

        expect(g.maneuver).not.toBeNull();
        expect(g.maneuverInfo()).toBeNull();
        expect(fake.sent).toHaveLength(2);

        const latestRequest = fake.sent[1];
        fake.reply(latestRequest);
        const info = g.maneuverInfo();
        expect(info).not.toBeNull();
        expect(info!.forecast.valid).toBe(true);

        const expected = forecastManeuver(
            g.fullWorld,
            g.ship,
            latestRequest.t0,
            latestRequest.kind === 'maneuver' ? latestRequest.node! : g.maneuver!,
            latestRequest.horizonDuration
        );
        expect(info!.forecast.dv).toBeCloseTo(expected!.dv, 6);
    });

    it('computes Execute synchronously even while preview worker has not replied', () => {
        const fake = makeFakeWorker();
        const g = new Game(createM1World(), undefined, () => fake);
        orbitAround1a(g);
        g.maneuver = {
            refBodyId: '1a',
            time: g.time + 300,
            prograde: 100,
            normal: 0,
            radial: 0,
        };
        g.update(1 / 60);
        expect(g.maneuverInfo()).toBeNull(); // worker preview still pending

        expect(g.executeManeuver()).toBe(true);
        expect(g.maneuverExecuting).toBe(true);
    });
});
