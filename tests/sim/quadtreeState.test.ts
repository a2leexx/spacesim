import { describe, expect, it } from 'vitest';
import { cubeToSphere, selectNodes } from '../../src/sim/planetGrid';
import { QuadtreeState } from '../../src/sim/quadtreeState';
import { scale, v3 } from '../../src/sim/vec3';

const R = 6.371e5;
const MAX_DEPTH = 18;
const SPLIT_K = 2.5;

describe('QuadtreeState', () => {
    it('does not rebuild or rebalance an unchanged tree', () => {
        const state = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        const position = scale(cubeToSphere(0, 0.5, 0.5), R);
        const first = state.update(position, R);
        expect(first.changed).toBe(true);
        const second = state.update(position, R);
        expect(second.changed).toBe(false);
        expect(second.leaves).toBe(first.leaves);
    });

    it('matches full reconstruction while splitting, moving and merging', () => {
        const state = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        const positions = [
            scale(cubeToSphere(0, 0.5, 0.5), R),
            scale(cubeToSphere(1, 0.2, 0.8), R + 1000),
            v3(0, R + 500e3, 0),
            scale(cubeToSphere(4, 0.7, 0.3), R + 100),
            v3(0, R + 500e3, 0),
        ];
        for (const position of positions) {
            const incremental = state.update(position, R).leaves;
            const rebuilt = selectNodes(position, R, MAX_DEPTH, SPLIT_K);
            expect(incremental).toEqual(rebuilt);
        }
    });
});
