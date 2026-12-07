import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ShipView } from '../../src/render/shipView';

describe('ShipView', () => {
    it('adds a group to the scene and tracks the ship transform', () => {
        const scene = new THREE.Scene();
        const view = new ShipView(scene);
        const group = (view as unknown as { group: THREE.Group }).group;
        expect(scene.children).toContain(group);

        view.update(
            { attitude: { w: 1, x: 0, y: 0, z: 0 } } as never,
            { x: 10, y: 20, z: 30 },
            { x: 10, y: 20, z: 30 }
        );
        expect(group.position.length()).toBeCloseTo(0, 6);
    });
});
