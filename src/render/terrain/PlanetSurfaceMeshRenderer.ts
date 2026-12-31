import * as THREE from 'three';
import type { Body } from '../../sim/body';
import { nodeDir } from '../../sim/planetGrid';
import { rotationQuat } from '../../sim/rotation';
import { scale, sub, len, type Vec3 } from '../../sim/vec3';
import type { TerrainHeightAtlas } from './TerrainHeightAtlas';
import type { TerrainLeaf } from './TerrainTypes';
import { applySkyFill, type SkyFillLight } from '../SkyFillLight';
import { applyPlanetHorizonOcclusion, type PlanetHorizonOcclusion } from '../PlanetHorizon';
import { applyAerialPerspective, type AerialPerspective } from '../AerialPerspective';
import {
    applyOceanVertex,
    createOceanWaveShaderUniforms,
    createTerrainGrid,
    terrainHeightUniform,
    terrainOceanFloorUniform,
} from './TerrainVertexShader';
import { OceanWaveNormalMap } from './OceanWaveNormalMap';
import { createFoamTexture } from './oceanFoamTexture';
import { oceanWaveVisibility } from './oceanWaveParameters';

const NEUTRAL_SLOPE = new THREE.DataTexture(
    new Float32Array([0, 0, 0, 0]),
    1,
    1,
    THREE.RGBAFormat,
    THREE.FloatType
);
NEUTRAL_SLOPE.needsUpdate = true;

const OCEAN_FADE_START_RADIUS_FACTOR = 0.08;
const OCEAN_FADE_END_RADIUS_FACTOR = 0.32;

export function oceanOpacity(altitude: number, oceanRadius: number): number {
    const t = Math.max(
        0,
        Math.min(
            1,
            (altitude - oceanRadius * OCEAN_FADE_START_RADIUS_FACTOR) /
                (oceanRadius * (OCEAN_FADE_END_RADIUS_FACTOR - OCEAN_FADE_START_RADIUS_FACTOR))
        )
    );
    return 1 - t * t * (3 - 2 * t);
}

export class PlanetSurfaceMeshRenderer {
    private mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
    private ocean:
        THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
    private translation = new THREE.Matrix4();
    private rotationMatrix = new THREE.Matrix4();
    private quat3 = new THREE.Quaternion();
    private readonly waveUniforms = createOceanWaveShaderUniforms();
    private waveNormalMap: OceanWaveNormalMap | undefined;
    private foamTexture: THREE.DataTexture | undefined;
    private waveTimeSec = 0;
    private lastWaveUpdateMs = 0;

    constructor(
        private scene: THREE.Scene,
        private capacity: number,
        private skyFill?: SkyFillLight,
        private horizon?: PlanetHorizonOcclusion,
        private aerial?: AerialPerspective,
        private renderer?: THREE.WebGLRenderer
    ) {}

    setVisible(visible: boolean): void {
        if (this.mesh) this.mesh.visible = visible;
        if (this.ocean) this.ocean.visible = visible;
    }

    ensure(material: THREE.MeshStandardMaterial, height: THREE.Texture, body: Body): void {
        if (this.mesh?.material === material) return;
        this.dispose();
        terrainHeightUniform(material).value = height;
        terrainOceanFloorUniform(material).value = body.ocean ? body.ocean.level - 50 : -Infinity;
        material.needsUpdate = true;
        const geometry = createTerrainGrid(this.capacity);
        this.mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
        this.mesh.frustumCulled = false;
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.name = 'GPU terrain';
        this.scene.add(this.mesh);
        if (body.ocean) {
            if (this.renderer && !this.waveNormalMap) {
                this.waveNormalMap = new OceanWaveNormalMap();
            }
            this.foamTexture ??= createFoamTexture();
            this.waveUniforms.uOceanNormalMap.value = this.waveNormalMap?.texture ?? NEUTRAL_SLOPE;
            this.waveUniforms.uFoamTex.value = this.foamTexture;
            const oceanMaterial = new THREE.MeshStandardMaterial({
                color: body.ocean.color,
                roughness: 0.28,
                metalness: 0.05,
                transparent: true,
                depthWrite: true,
                premultipliedAlpha: true,
            });
            oceanMaterial.onBeforeCompile = (shader) =>
                applyOceanVertex(shader, height, body.radius, body.ocean!.level, this.waveUniforms);
            if (this.skyFill) applySkyFill(oceanMaterial, this.skyFill);
            if (this.horizon) applyPlanetHorizonOcclusion(oceanMaterial, this.horizon);
            if (this.aerial && body.atmosphere) applyAerialPerspective(oceanMaterial, this.aerial);
            this.ocean = new THREE.InstancedMesh(geometry, oceanMaterial, this.capacity);
            this.ocean.instanceMatrix = this.mesh.instanceMatrix;
            this.ocean.frustumCulled = false;
            this.ocean.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.ocean.name = 'Ocean';
            this.scene.add(this.ocean);
        }
    }

    draw(
        leaves: readonly TerrainLeaf[],
        body: Body,
        atlas: TerrainHeightAtlas,
        planetPos: Vec3,
        origin: Vec3,
        t: number
    ): void {
        const mesh = this.mesh!;
        const tile = mesh.geometry.getAttribute('terrainTile');
        const slot = mesh.geometry.getAttribute('terrainSlot');
        const q = rotationQuat(body.rotation, t);
        const quat = this.quat3.set(q.x, q.y, q.z, q.w);
        this.rotationMatrix.makeRotationFromQuaternion(quat);
        const e = this.rotationMatrix.elements;
        const center = sub(planetPos, origin);
        for (let i = 0; i < leaves.length; i++) {
            const { node, neighbors } = leaves[i];
            const size = 2 ** -node.depth;
            const [x, y] = atlas.originOf(node);
            const mask = neighbors.reduce(
                (bits, depth, edge) => (depth === node.depth - 1 ? bits | (1 << edge) : bits),
                0
            );
            tile.setXYZW(i, node.face, node.ix * size, node.iz * size, size);
            slot.setXYZ(i, x, y, mask);
            const off = scale(nodeDir(node), body.radius);
            const rx = e[0] * off.x + e[4] * off.y + e[8] * off.z + center.x;
            const ry = e[1] * off.x + e[5] * off.y + e[9] * off.z + center.y;
            const rz = e[2] * off.x + e[6] * off.y + e[10] * off.z + center.z;
            this.translation.makeRotationFromQuaternion(quat).setPosition(rx, ry, rz);
            mesh.setMatrixAt(i, this.translation);
        }
        tile.needsUpdate = true;
        slot.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.count = leaves.length;
        mesh.visible = true;
        if (this.ocean) {
            const oceanRadius = body.radius + body.ocean!.level;
            const opacity = oceanOpacity(len(center) - oceanRadius, oceanRadius);
            const material = this.ocean.material;
            material.transparent = true;
            material.depthWrite = true;
            material.opacity = opacity;
            this.ocean.count = leaves.length;
            this.ocean.visible = opacity > 0;
            const nowMs = performance.now();
            const dt = this.lastWaveUpdateMs
                ? Math.min((nowMs - this.lastWaveUpdateMs) / 1000, 0.1)
                : 1 / 60;
            this.lastWaveUpdateMs = nowMs;
            this.waveTimeSec += dt;
            this.waveUniforms.uOceanTime.value = this.waveTimeSec;
            this.waveUniforms.uOceanPlanetRot.value.setFromMatrix4(this.rotationMatrix);
            this.waveUniforms.uWaveVisibility.value = oceanWaveVisibility(
                len(center) - oceanRadius,
                oceanRadius
            );
            if (this.ocean.visible && this.waveNormalMap && this.renderer) {
                this.waveNormalMap.update(this.renderer, this.waveTimeSec);
            }
        }
    }

    dispose(): void {
        this.waveNormalMap?.dispose();
        this.waveNormalMap = undefined;
        this.foamTexture?.dispose();
        this.foamTexture = undefined;
        this.waveUniforms.uFoamTex.value = null;
        if (this.ocean) {
            this.scene.remove(this.ocean);
            this.ocean.material.dispose();
            this.ocean.dispose();
            this.ocean = undefined;
        }
        if (!this.mesh) return;
        this.scene.remove(this.mesh);
        this.mesh.geometry.dispose();
        terrainHeightUniform(this.mesh.material).value = null;
        this.mesh.dispose();
        this.mesh = undefined;
    }
}
