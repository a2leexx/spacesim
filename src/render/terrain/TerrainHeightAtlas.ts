import * as THREE from 'three';
import type { Body } from '../../sim/body';
import type { QNode } from '../../sim/planetGrid';
import { permutationTexture, TERRAIN_FIELD_GLSL } from './GpuTerrainField';
import { CUBE_GLSL, SLOT_SIZE } from './TerrainVertexShader';
import { TerrainSlots } from './TerrainSlots';
import { terrainTileKey } from './TerrainTypes';

const ATLAS_SIZE = 1024;
const SLOTS_PER_SIDE = Math.floor(ATLAS_SIZE / SLOT_SIZE);
export const TERRAIN_ATLAS_CAPACITY = SLOTS_PER_SIDE ** 2;

export class TerrainHeightAtlas {
    readonly target = new THREE.WebGLRenderTarget(ATLAS_SIZE, ATLAS_SIZE, {
        format: THREE.RedFormat,
        type: THREE.FloatType,
        internalFormat: 'R32F',
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
    });
    private slots = new TerrainSlots(TERRAIN_ATLAS_CAPACITY);
    private framebufferChecked = false;
    private framebufferOk = false;
    private scene = new THREE.Scene();
    // Vertex shader outputs clip coordinates directly; OrthographicCamera supplies
    // the updateProjectionMatrix() that three's reversed-depth render loop calls.
    private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    private geometry = new THREE.PlaneGeometry(2, 2);
    private material: THREE.RawShaderMaterial;

    constructor(
        private renderer: THREE.WebGLRenderer,
        body: Body
    ) {
        this.material = new THREE.RawShaderMaterial({
            glslVersion: THREE.GLSL3,
            depthTest: false,
            depthWrite: false,
            uniforms: {
                uPerm: { value: permutationTexture(body) },
                uRadius: { value: body.radius },
                uOceanEnabled: { value: body.ocean ? 1 : 0 },
                uOceanLevel: { value: body.ocean?.level ?? 0 },
                uFace: { value: 0 },
                uTile: { value: new THREE.Vector3() },
                uSlot: { value: new THREE.Vector2() },
            },
            vertexShader: /* glsl */ `
                in vec3 position;
                void main() { gl_Position = vec4(position, 1.0); }
            `,
            fragmentShader: /* glsl */ `
                precision highp float;
                precision highp int;
                ${CUBE_GLSL}
                ${TERRAIN_FIELD_GLSL}
                uniform int uFace;
                uniform vec3 uTile;
                uniform vec2 uSlot;
                out float height;
                void main() {
                    vec2 ij = floor(gl_FragCoord.xy) - uSlot - float(SLOT_BORDER);
                    vec2 uv = uTile.xy + uTile.z * ij / float(GRID_STEPS);
                    float mountainMask;
                    terrainFields(normalize(cubePoint(uFace, uv)) * uRadius, height, mountainMask);
                }
            `,
        });
        const mesh = new THREE.Mesh(this.geometry, this.material);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
    }

    originOf(node: QNode): [number, number] {
        const slot = this.slots.slotOf(node)!;
        return [(slot % SLOTS_PER_SIDE) * SLOT_SIZE, Math.floor(slot / SLOTS_PER_SIDE) * SLOT_SIZE];
    }

    has(node: QNode): boolean {
        return this.slots.has(node);
    }

    reserve(nodes: readonly QNode[]): boolean {
        return this.slots.ensure(nodes);
    }

    release(keys: Iterable<string>): void {
        this.slots.release(keys);
    }

    keys(): Iterable<string> {
        return this.slots.keys();
    }

    bake(batch: readonly QNode[], budget: number): string[] | null {
        const renderer = this.renderer;
        const gl = renderer.getContext();
        if (!this.framebufferChecked) {
            renderer.setRenderTarget(this.target);
            this.framebufferOk =
                gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
            renderer.setRenderTarget(null);
            this.framebufferChecked = true;
        }
        if (!this.framebufferOk) return null;
        if (batch.length === 0) return [];

        const previousTarget = renderer.getRenderTarget();
        const previousFace = renderer.getActiveCubeFace();
        const previousLevel = renderer.getActiveMipmapLevel();
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        const baked: string[] = [];
        try {
            const count = Math.min(budget, batch.length);
            for (let i = 0; i < count; i++) {
                const node = batch[i];
                const slot = this.slots.slotOf(node);
                if (slot === undefined) continue;
                const x = (slot % SLOTS_PER_SIDE) * SLOT_SIZE;
                const y = Math.floor(slot / SLOTS_PER_SIDE) * SLOT_SIZE;
                const size = 2 ** -node.depth;
                this.target.viewport.set(x, y, SLOT_SIZE, SLOT_SIZE);
                renderer.setRenderTarget(this.target);
                this.material.uniforms.uFace.value = node.face;
                this.material.uniforms.uTile.value.set(node.ix * size, node.iz * size, size);
                this.material.uniforms.uSlot.value.set(x, y);
                renderer.render(this.scene, this.camera);
                baked.push(terrainTileKey(node));
            }
            return baked;
        } finally {
            renderer.autoClear = autoClear;
            renderer.setRenderTarget(previousTarget, previousFace, previousLevel);
        }
    }

    dispose(): void {
        this.target.dispose();
        this.geometry.dispose();
        this.material.uniforms.uPerm.value.dispose();
        this.material.dispose();
    }
}
