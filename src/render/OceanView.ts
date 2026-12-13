import * as THREE from 'three';
import type { Body } from '../sim/body';
import { sub, type Vec3 } from '../sim/vec3';

export class OceanView {
    private mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;

    constructor(scene: THREE.Scene) {
        this.mesh = new THREE.Mesh(
            new THREE.SphereGeometry(1, 96, 48),
            new THREE.MeshStandardMaterial({
                color: 0xffffff,
                roughness: 0.28,
                metalness: 0.05,
            })
        );
        this.mesh.name = 'Ocean';
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    update(body: Body, planetPos: Vec3, origin: Vec3): void {
        if (!body.ocean) {
            this.mesh.visible = false;
            return;
        }
        const center = sub(planetPos, origin);
        const radius = body.radius + body.ocean.level;
        this.mesh.visible = true;
        this.mesh.position.set(center.x, center.y, center.z);
        this.mesh.scale.setScalar(radius);
        this.mesh.material.color.set(body.ocean.color);
    }
}
