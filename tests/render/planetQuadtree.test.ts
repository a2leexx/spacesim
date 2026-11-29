import { describe, it, expect } from 'vitest';
import {
    cubeToSphere,
    nodeDir,
    selectNodes,
    neighborDepths,
} from '../../src/render/planetQuadtree';
import { len, sub, scale } from '../../src/sim/vec3';

const R = 6.371e5;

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
