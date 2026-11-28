import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
    cubeToSphere,
    nodeDir,
    selectNodes,
    neighborDepths,
    edgePoint,
    buildNodeGeometry,
    PlanetQuadtree,
    GRID,
    type QNode,
} from '../../src/render/planetQuadtree';
import { v3, len, sub, scale, add } from '../../src/sim/vec3';
import type { Body } from '../../src/sim/body';

const R = 6.371e5;
const body = { id: '1a', radius: R, kind: 'planet' } as Body;

describe('cubeToSphere', () => {
    it('returns unit vectors for all faces', () => {
        for (let f = 0; f < 6; f++)
            for (const [u, v] of [
                [0, 0],
                [0.5, 0.5],
                [1, 1],
                [0.2, 0.8],
            ])
                expect(len(cubeToSphere(f, u, v))).toBeCloseTo(1, 9);
    });
});

describe('selectNodes', () => {
    it('splits near the ship, stays coarse far away', () => {
        const shipDir = cubeToSphere(0, 0.5, 0.5);
        const leaves = selectNodes(scale(shipDir, R), R, 18, 2.5);
        const near = leaves.filter((n) => len(sub(nodeDir(n), shipDir)) * R < 2000);
        const far = leaves.filter((n) => len(sub(nodeDir(n), shipDir)) * R > R);
        expect(Math.max(...near.map((n) => n.depth))).toBeGreaterThan(
            Math.max(...far.map((n) => n.depth))
        );
    });

    it('is 2:1 balanced (neighbour depth diff <= 1)', () => {
        const leaves = selectNodes(scale(cubeToSphere(0, 0.5, 0.5), R), R, 18, 2.5);
        for (const n of leaves)
            for (const d of neighborDepths(n, leaves))
                expect(Math.abs(d - n.depth)).toBeLessThanOrEqual(1);
    });

    it('covers the globe with bounded node count', () => {
        const leaves = selectNodes(scale(cubeToSphere(0, 0.5, 0.5), R), R, 18, 2.5);
        expect(leaves.length).toBeGreaterThan(6);
        expect(leaves.length).toBeLessThan(2000);
    });

    it('indexes leaves instead of rescanning them for every neighbour lookup', () => {
        const leaves = selectNodes(scale(cubeToSphere(0, 0.5, 0.5), R), R, 18, 2.5);
        let reads = 0;
        const counted = new Proxy(leaves, {
            get(target, property, receiver) {
                if (typeof property === 'string' && /^\d+$/.test(property)) reads++;
                return Reflect.get(target, property, receiver);
            },
        });
        neighborDepths(leaves[leaves.length - 1], counted);
        expect(reads).toBeLessThanOrEqual(leaves.length);
    });

    it('coarsens with altitude: fewer leaves and lower max depth when climbing', () => {
        const dir = cubeToSphere(0, 0.5, 0.5);
        const ground = selectNodes(scale(dir, R), R, 18, 2.5);
        const orbit = selectNodes(scale(dir, R + 500e3), R, 18, 2.5);
        expect(orbit.length).toBeLessThan(ground.length);
        expect(Math.max(...orbit.map((n) => n.depth))).toBeLessThan(
            Math.max(...ground.map((n) => n.depth))
        );
    });
});

describe('stitching', () => {
    it('shared edge points coincide across a coarse/fine boundary', () => {
        const C: QNode = { face: 0, depth: 1, ix: 0, iz: 0 };
        const F: QNode = { face: 0, depth: 2, ix: 0, iz: 0 };
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
            const pf = edgePoint(body, F, 0, t, R);
            const pc = edgePoint(body, C, 0, t / 2, R);
            expect(len(sub(pf, pc))).toBeLessThan(1e-6);
        }
    });

    it('buildNodeGeometry produces positions, normals and indices', () => {
        const n: QNode = { face: 0, depth: 2, ix: 1, iz: 1 };
        const { geometry: g } = buildNodeGeometry(body, n, [2, 2, 2, 2], R);
        expect(g.attributes.position.count).toBe((GRID + 1) * (GRID + 1));
        expect(g.attributes.normal.count).toBe(g.attributes.position.count);
        expect(g.index!.count).toBe(GRID * GRID * 6);
    });

    it('vertices are node-local so f32 storage keeps sub-mm precision', () => {
        // Planet-centered vertices (~6.4e5 m) quantize to 6.25 cm in the f32
        // vertex buffer — visible as the surface "boiling" near the camera.
        // Node-local vertices keep every component below the node size.
        const n: QNode = { face: 0, depth: 10, ix: 512, iz: 512 };
        const { geometry: g } = buildNodeGeometry(body, n, [10, 10, 10, 10], R);
        const bound =
            2 * (len(sub(edgePoint(body, n, 1, 0, R), edgePoint(body, n, 0, 0, R))) + 600);
        const pos = g.attributes.position;
        for (let k = 0; k < pos.count; k++) {
            const m = Math.hypot(pos.getX(k), pos.getY(k), pos.getZ(k));
            expect(m).toBeLessThan(bound);
        }
    });

    it('collapses odd border vertices onto the coarse neighbour chord', () => {
        const n: QNode = { face: 0, depth: 2, ix: 0, iz: 0 };
        // edges 0 (-u) and 2 (-v) have a coarser (depth 1) neighbour
        const { geometry: g } = buildNodeGeometry(body, n, [1, 2, 1, 2], R);
        const pos = g.attributes.position;
        const idx = (i: number, j: number) => j * (GRID + 1) + i;
        const get = (k: number) => ({ x: pos.getX(k), y: pos.getY(k), z: pos.getZ(k) });
        // left edge (-u, i=0), odd j=1 must be midpoint of j=0 and j=2
        // (tolerance covers f32 vertex storage at planet radius, ~0.03 m)
        const midL = scale(add(get(idx(0, 0)), get(idx(0, 2))), 0.5);
        expect(len(sub(get(idx(0, 1)), midL))).toBeLessThan(0.1);
        // bottom edge (-v, j=0), odd i=1 must be midpoint of i=0 and i=2
        const midB = scale(add(get(idx(0, 0)), get(idx(2, 0))), 0.5);
        expect(len(sub(get(idx(1, 0)), midB))).toBeLessThan(0.1);
    });
});

describe('PlanetQuadtree', () => {
    it('update yields bounded meshes positioned near the origin', () => {
        const scene = new THREE.Scene();
        const qt = new PlanetQuadtree(scene);
        const dir = cubeToSphere(0, 0.5, 0.5);
        const planetPos = v3(0, 0, 0);
        const origin = scale(dir, R + 1000);
        const game = { central: body, ship: { r: scale(dir, R + 1000) } } as never;
        qt.update(game, planetPos, origin);
        const meshes = scene.children.filter((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh[];
        expect(meshes.length).toBeGreaterThan(6);
        expect(meshes.length).toBeLessThan(2000);
        // meshes are anchored at nodeCenter - origin: nodes near the ship sit at
        // small offsets, so the f32 transform keeps sub-mm precision
        const near = meshes.filter((m) => m.position.length() < 2000);
        expect(near.length).toBeGreaterThan(0);
    });
});
