import * as THREE from 'three';
import { sub, type Vec3 } from '../sim/vec3';
import { bodyPosition, type World } from '../sim/world';
import type { Body } from '../sim/body';
import type { Game } from '../game';
import { rotationQuat } from '../sim/rotation';

export interface SurfaceMaterialProvider {
    material(body: Body, kind: 'sphere'): THREE.MeshStandardMaterial;
}

// Non-star bodies other than the central one (the quadtree renders that).
export function distantBodies(world: World, centralId: string): Body[] {
    return world.bodies.filter((b) => b.kind !== 'star' && b.id !== centralId);
}

// Distant planets/moons as plain spheres at their true positions, so flying
// to another body shows a target instead of empty space. The central body is
// hidden here — its quadtree globe takes over seamlessly.
export class BodiesView {
    private meshes = new Map<string, THREE.Mesh>();

    constructor(
        private scene: THREE.Scene,
        private surfaces: SurfaceMaterialProvider
    ) {}

    update(game: Game, origin: Vec3): void {
        for (const b of distantBodies(game.fullWorld, game.central.id)) {
            let mesh = this.meshes.get(b.id);
            if (!mesh) {
                const mat = this.surfaces.material(b, 'sphere');
                mesh = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 64, 32), mat);
                this.meshes.set(b.id, mesh);
                this.scene.add(mesh);
            }
            mesh.material = this.surfaces.material(b, 'sphere');
            mesh.visible = true;
            const p = sub(bodyPosition(game.fullWorld, b.id, game.time), origin);
            mesh.position.set(p.x, p.y, p.z);
            // Spin the visual sphere with the body's rotation so surface features
            // turn under the stars (rendering is inertial).
            const q = rotationQuat(b.rotation, game.time);
            mesh.quaternion.set(q.x, q.y, q.z, q.w);
        }
        for (const [id, mesh] of this.meshes) {
            if (id === game.central.id) mesh.visible = false;
        }
    }
}
