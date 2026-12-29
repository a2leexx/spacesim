import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { v3 } from '../../src/sim/vec3';
import { MAX_DEPTH, SPLIT_K } from '../../src/sim/planetGrid';
import { QuadtreeState } from '../../src/sim/quadtreeState';
import { RapierGround, overlapQNodes, type GroundLeaf } from '../../src/physics/RapierGround';
import type { Body } from '../../src/sim/body';

const body: Body = {
    id: '1a',
    name: '1a',
    kind: 'planet',
    mu: 3.986e12,
    radius: 6.371e5,
    parent: null,
    orbit: null,
    rotation: { axis: v3(0, 1, 0), omega: 7.272e-5, phase0: 0 },
    atmosphere: null,
    position: v3(0, 0, 0),
};

const referenceDeepest = (pos: { x: number; y: number; z: number }, tree: QuadtreeState) => {
    const leaves = tree.update(pos, body.radius).leaves;
    let maxDepth = 0;
    for (const leaf of leaves) maxDepth = Math.max(maxDepth, leaf.depth);
    return leaves.filter((l) => l.depth === maxDepth);
};

beforeAll(async () => {
    await RAPIER.init();
});

describe('overlapQNodes', () => {
    it('detects parent-child containment but not shared edges or other faces', () => {
        const parent = { face: 0, depth: 2, ix: 1, iz: 1 };
        const child = { face: 0, depth: 4, ix: 4, iz: 4 };
        expect(overlapQNodes(parent, child)).toBe(true);
        expect(overlapQNodes(child, parent)).toBe(true);
        const sibling = { face: 0, depth: 2, ix: 2, iz: 1 };
        expect(overlapQNodes(parent, sibling)).toBe(false);
        const otherFace = { face: 1, depth: 2, ix: 1, iz: 1 };
        expect(overlapQNodes(parent, otherFace)).toBe(false);
    });
});

describe('RapierGround budgeted collider staging', () => {
    it('preserves covered ground, keeps active non-overlapping and catches up on settle', () => {
        const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
        const ground = new RapierGround(world);
        const refTree = new QuadtreeState(MAX_DEPTH, SPLIT_K);
        let maxAddsPerFrame = 0;
        let maxActiveCount = 0;
        let prevActive: GroundLeaf[] = [];

        for (let frame = 0; frame < 600; frame++) {
            const settling = frame >= 380;
            const alt = 150 + ((frame * 37) % 14000) * (frame % 120 < 80 ? 1 : -0.6);
            const pos = settling
                ? { x: body.radius + 900, y: 0, z: 800 }
                : { x: body.radius + Math.max(120, alt), y: frame * 3, z: frame * 25 };
            const targets = referenceDeepest(pos, refTree);
            const prevCoveredTargets = targets.filter((t) =>
                prevActive.some((a) => overlapQNodes(a.node, t))
            );
            const before = new Set(
                (ground as unknown as { groundLeaves: Map<string, GroundLeaf> }).groundLeaves.keys()
            );
            ground.rebuild(body, pos, { x: 0, y: 0, z: 0 });
            const map = (ground as unknown as { groundLeaves: Map<string, GroundLeaf> })
                .groundLeaves;

            let adds = 0;
            for (const k of map.keys()) if (!before.has(k)) adds++;
            maxAddsPerFrame = Math.max(maxAddsPerFrame, adds);
            if (frame === 0) expect(adds).toBeGreaterThan(0);
            else expect(adds).toBeLessThanOrEqual(1);

            const active: GroundLeaf[] = [];
            for (const e of map.values()) {
                expect(e.collider.isEnabled()).toBe(e.enabled);
                if (e.enabled) active.push(e);
            }
            maxActiveCount = Math.max(maxActiveCount, active.length);
            for (let i = 0; i < active.length; i++) {
                for (let j = i + 1; j < active.length; j++) {
                    expect(overlapQNodes(active[i].node, active[j].node)).toBe(false);
                }
            }
            for (const t of prevCoveredTargets) {
                expect(active.some((a) => overlapQNodes(a.node, t))).toBe(true);
            }
            prevActive = active;
        }
        const uncoveredAfterSettle = referenceDeepest(
            { x: body.radius + 900, y: 0, z: 800 },
            refTree
        ).filter((t) => !prevActive.some((a) => overlapQNodes(a.node, t))).length;
        expect(uncoveredAfterSettle).toBe(0);
        expect(maxActiveCount).toBeLessThan(300);
        world.free();
    }, 30000);
});
