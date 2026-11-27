import * as THREE from 'three';
import { sub, type Vec3 } from '../sim/vec3';
import type { ShipState } from '../sim/ship';

export class ShipView {
    private group: THREE.Group;

    constructor(private scene: THREE.Scene) {
        this.group = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({
            color: 0xcccccc,
            metalness: 0.3,
            roughness: 0.6,
        });
        const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 6, 16), mat);
        body.geometry.rotateX(Math.PI / 2); // align along Z (thrust axis)
        body.position.set(0, 0, -1);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(1, 2, 16), mat);
        nose.geometry.rotateX(Math.PI / 2);
        nose.position.set(0, 0, 3);
        // hull spans z ∈ [-4, 4], centered on the body origin to match the collider
        this.group.add(body, nose);
        this.scene.add(this.group);
    }

    update(ship: ShipState, shipWorld: Vec3, origin: Vec3): void {
        const local = sub(shipWorld, origin);
        this.group.position.set(local.x, local.y, local.z);
        const q = ship.attitude;
        this.group.quaternion.set(q.x, q.y, q.z, q.w);
    }
}
