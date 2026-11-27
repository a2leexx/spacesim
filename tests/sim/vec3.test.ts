import { describe, it, expect } from 'vitest';
import { v3, add, sub, scale, dot, cross, len, norm, dist } from '../../src/sim/vec3';

describe('vec3', () => {
    it('add sums components', () => {
        expect(add(v3(1, 2, 3), v3(4, 5, 6))).toEqual({ x: 5, y: 7, z: 9 });
    });

    it('sub subtracts components', () => {
        expect(sub(v3(5, 7, 9), v3(4, 5, 6))).toEqual({ x: 1, y: 2, z: 3 });
    });

    it('scale multiplies by scalar', () => {
        expect(scale(v3(1, 2, 3), 2)).toEqual({ x: 2, y: 4, z: 6 });
    });

    it('dot computes scalar product', () => {
        expect(dot(v3(1, 2, 3), v3(4, 5, 6))).toBe(32);
    });

    it('cross computes vector product', () => {
        expect(cross(v3(1, 0, 0), v3(0, 1, 0))).toEqual({ x: 0, y: 0, z: 1 });
    });

    it('len computes magnitude', () => {
        expect(len(v3(3, 4, 0))).toBe(5);
    });

    it('norm returns unit vector', () => {
        const n = norm(v3(3, 4, 0));
        expect(len(n)).toBeCloseTo(1, 12);
        expect(n.x).toBeCloseTo(0.6, 12);
        expect(n.y).toBeCloseTo(0.8, 12);
        expect(n.z).toBe(0);
    });

    it('dist computes distance between points', () => {
        expect(dist(v3(0, 0, 0), v3(3, 4, 0))).toBe(5);
    });
});
