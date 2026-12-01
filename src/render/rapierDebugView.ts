import * as THREE from 'three';
import type { Game } from '../game';
import { bodyPosition } from '../sim/world';
import { sub, type Vec3 } from '../sim/vec3';

// Renders Rapier's own debug wireframes (collider shapes, contact points) as a
// line soup. Rapier produces planet-centered local coordinates; we shift them to
// the camera's floating origin like every other view.
export class RapierDebugView {
    private geometry = new THREE.BufferGeometry();
    private lines: THREE.LineSegments;
    private positions = new THREE.BufferAttribute(new Float32Array(0), 3);
    private colors = new THREE.BufferAttribute(new Float32Array(0), 3);

    constructor(scene: THREE.Scene) {
        this.geometry.setAttribute('position', this.positions);
        this.geometry.setAttribute('color', this.colors);
        this.lines = new THREE.LineSegments(
            this.geometry,
            new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false })
        );
        this.lines.frustumCulled = false;
        this.lines.renderOrder = 999;
        this.lines.visible = false;
        scene.add(this.lines);
    }

    update(game: Game, origin: Vec3): void {
        if (!game.debugPhysics) {
            this.lines.visible = false;
            return;
        }
        const buffers = game.debugLines();
        if (!buffers || buffers.vertices.length === 0) {
            this.lines.visible = false;
            return;
        }
        // Rapier debug vertices are relative to the central body's planet-centered
        // frame; lift them to inertial and subtract the camera origin.
        const base = sub(bodyPosition(game.fullWorld, game.central.id, game.time), origin);
        const src = buffers.vertices;
        const count = src.length / 3;
        const position = this.positions.array as Float32Array;
        const needed = count * 3;
        if (position.length !== needed) {
            this.positions = new THREE.BufferAttribute(new Float32Array(needed), 3);
            this.colors = new THREE.BufferAttribute(new Float32Array(needed), 3);
            this.geometry.setAttribute('position', this.positions);
            this.geometry.setAttribute('color', this.colors);
        }
        const dst = this.positions.array as Float32Array;
        for (let i = 0; i < count; i++) {
            dst[i * 3] = src[i * 3] + base.x;
            dst[i * 3 + 1] = src[i * 3 + 1] + base.y;
            dst[i * 3 + 2] = src[i * 3 + 2] + base.z;
        }
        const colorDst = this.colors.array as Float32Array;
        const colorSrc = buffers.colors;
        for (let i = 0; i < count; i++) {
            colorDst[i * 3] = colorSrc[i * 4];
            colorDst[i * 3 + 1] = colorSrc[i * 4 + 1];
            colorDst[i * 3 + 2] = colorSrc[i * 4 + 2];
        }
        this.positions.needsUpdate = true;
        this.colors.needsUpdate = true;
        this.lines.visible = true;
    }
}
