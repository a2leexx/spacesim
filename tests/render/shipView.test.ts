import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ShipView } from '../../src/render/shipView';
import { SHIP_HALF_HEIGHT } from '../../src/physics/rapierShip';

describe('ShipView', () => {
    it('visual hull spans [-SHIP_HALF_HEIGHT, +SHIP_HALF_HEIGHT] along the thrust axis', () => {
        const view = new ShipView(new THREE.Scene());
        const group = (view as unknown as { group: THREE.Group }).group;
        const box = new THREE.Box3().setFromObject(group);
        expect(box.min.z).toBeCloseTo(-SHIP_HALF_HEIGHT, 6);
        expect(box.max.z).toBeCloseTo(SHIP_HALF_HEIGHT, 6);
    });
});
