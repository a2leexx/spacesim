import * as THREE from 'three';
import type { Body } from '../sim/body';
import { add, scale, sub, type Vec3 } from '../sim/vec3';
import { nodeDir, type QNode } from './planetQuadtree';
import { LEAF_GRID } from '../sim/planetGrid';
import { BIOME_GLSL, permutationTexture } from './planetSurfaceMaterial';

export const GRID = LEAF_GRID;
const BORDER = 1;
const SLOT_SIZE = GRID + 1 + 2 * BORDER;
const ATLAS_SIZE = 1024;
const SLOTS_PER_SIDE = Math.floor(ATLAS_SIZE / SLOT_SIZE);
const CAPACITY = SLOTS_PER_SIDE ** 2;
export type NeighborDepths = [number, number, number, number];
export interface TerrainLeaf {
    node: QNode;
    neighbors: NeighborDepths;
}

const keyOf = ({ face, depth, ix, iz }: QNode): string => `${face}/${depth}/${ix}/${iz}`;

export function terrainAnchor(node: QNode, radius: number, planetPos: Vec3, origin: Vec3): Vec3 {
    return add(sub(planetPos, origin), scale(nodeDir(node), radius));
}

export class TerrainSlots {
    private slots = new Map<string, number>();
    private free: number[];

    constructor(capacity: number) {
        this.free = Array.from({ length: capacity }, (_, i) => capacity - 1 - i);
    }

    slotOf(node: QNode): number | undefined {
        return this.slots.get(keyOf(node));
    }

    sync(nodes: readonly QNode[]): QNode[] | null {
        if (nodes.length > this.free.length + this.slots.size) return null;
        const active = new Set(nodes.map(keyOf));
        for (const [key, slot] of this.slots) {
            if (!active.has(key)) {
                this.slots.delete(key);
                this.free.push(slot);
            }
        }
        const added: QNode[] = [];
        for (const node of nodes) {
            const key = keyOf(node);
            if (this.slots.has(key)) continue;
            this.slots.set(key, this.free.pop()!);
            added.push(node);
        }
        return added;
    }
}

const CUBE_GLSL = /* glsl */ `
const int GRID_STEPS = ${GRID};
const int SLOT_BORDER = ${BORDER};
const int FACE_POS_X = 0, FACE_NEG_X = 1, FACE_POS_Y = 2;
const int FACE_NEG_Y = 3, FACE_POS_Z = 4;
vec3 faceAxes(int face, vec2 p) {
    if (face == FACE_POS_X) return vec3(0.0, p.y, -p.x);
    if (face == FACE_NEG_X) return vec3(0.0, p.y, p.x);
    if (face == FACE_POS_Y) return vec3(p.x, 0.0, -p.y);
    if (face == FACE_NEG_Y) return vec3(p.x, 0.0, p.y);
    if (face == FACE_POS_Z) return vec3(p.x, p.y, 0.0);
    return vec3(-p.x, p.y, 0.0);
}
vec3 faceNormal(int face) {
    if (face == FACE_POS_X) return vec3(1.0, 0.0, 0.0);
    if (face == FACE_NEG_X) return vec3(-1.0, 0.0, 0.0);
    if (face == FACE_POS_Y) return vec3(0.0, 1.0, 0.0);
    if (face == FACE_NEG_Y) return vec3(0.0, -1.0, 0.0);
    if (face == FACE_POS_Z) return vec3(0.0, 0.0, 1.0);
    return vec3(0.0, 0.0, -1.0);
}
vec3 cubePoint(int face, vec2 uv) {
    return faceNormal(face) + faceAxes(face, 2.0 * uv - 1.0);
}
`;

const VERTEX_GLSL = /* glsl */ `
${CUBE_GLSL}
attribute vec4 terrainTile;
attribute vec3 terrainSlot;
uniform sampler2D uTerrainHeight;
uniform float uTerrainRadius;
const int EDGE_LEFT = 1, EDGE_RIGHT = 2, EDGE_BOTTOM = 4, EDGE_TOP = 8;
const int BASE_LEVEL = 0;
const ivec2 STEP_U = ivec2(1, 0), STEP_V = ivec2(0, 1);

vec3 tileOffset(ivec2 ij) {
    int face = int(terrainTile.x);
    float size = terrainTile.w;
    vec3 q0 = cubePoint(face, terrainTile.yz + 0.5 * size);
    vec2 offset = vec2(ij) / float(GRID_STEPS) - 0.5;
    vec3 dq = faceAxes(face, 2.0 * size * offset);
    vec3 q = q0 + dq;
    float l0 = length(q0), l = length(q);
    // Rationalize the difference of lengths so small tiles retain local precision.
    vec3 dd = dq / l - q0 * (2.0 * dot(q0, dq) + dot(dq, dq)) / (l*l0*(l+l0));
    ivec2 texel = ivec2(terrainSlot.xy) + ivec2(SLOT_BORDER) + ij;
    float h = texelFetch(uTerrainHeight, texel, BASE_LEVEL).r;
    return uTerrainRadius * dd + h * (q / l);
}
vec3 terrainPosition(ivec2 ij) {
    int mask = int(terrainSlot.z);
    if (ij.y % 2 != 0 && ((ij.x == 0 && (mask & EDGE_LEFT) != 0) ||
                          (ij.x == GRID_STEPS && (mask & EDGE_RIGHT) != 0))) {
        return 0.5 * (tileOffset(ij - STEP_V) + tileOffset(ij + STEP_V));
    }
    if (ij.x % 2 != 0 && ((ij.y == 0 && (mask & EDGE_BOTTOM) != 0) ||
                          (ij.y == GRID_STEPS && (mask & EDGE_TOP) != 0))) {
        return 0.5 * (tileOffset(ij - STEP_U) + tileOffset(ij + STEP_U));
    }
    return tileOffset(ij);
}
vec3 terrainDirection(vec2 ij) {
    vec2 uv = terrainTile.yz + terrainTile.w * ij / float(GRID_STEPS);
    return normalize(cubePoint(int(terrainTile.x), uv));
}
vec3 terrainNormal(ivec2 ij) {
    vec3 du = tileOffset(ij + STEP_U) - tileOffset(ij - STEP_U);
    vec3 dv = tileOffset(ij + STEP_V) - tileOffset(ij - STEP_V);
    return normalize(cross(du, dv));
}
`;

function terrainHeightUniform(material: THREE.Material): THREE.IUniform<THREE.Texture | null> {
    return (material.userData.terrainHeight ??= { value: null });
}

export function applyGpuTerrainVertex(
    shader: { uniforms: Record<string, THREE.IUniform>; vertexShader: string },
    material: THREE.Material,
    radius: number
): void {
    shader.uniforms.uTerrainHeight = terrainHeightUniform(material);
    shader.uniforms.uTerrainRadius = { value: radius };
    shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_GLSL}`)
        .replace(
            '#include <begin_vertex>',
            'vec3 transformed = terrainPosition(ivec2(position.xy));'
        )
        .replace(
            '#include <beginnormal_vertex>',
            '#include <beginnormal_vertex>\nobjectNormal = terrainNormal(ivec2(position.xy));'
        );
}

class TerrainHeightAtlas {
    readonly target = new THREE.WebGLRenderTarget(ATLAS_SIZE, ATLAS_SIZE, {
        format: THREE.RedFormat,
        type: THREE.FloatType,
        internalFormat: 'R32F',
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
    });
    private slots = new TerrainSlots(CAPACITY);
    private scene = new THREE.Scene();
    private camera = new THREE.Camera();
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
                ${BIOME_GLSL}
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

    sync(nodes: readonly QNode[]): boolean {
        const added = this.slots.sync(nodes);
        if (!added) return false;
        if (!added.length) return true;
        const renderer = this.renderer;
        const previousTarget = renderer.getRenderTarget();
        const previousFace = renderer.getActiveCubeFace();
        const previousLevel = renderer.getActiveMipmapLevel();
        const autoClear = renderer.autoClear;
        renderer.autoClear = false;
        try {
            renderer.setRenderTarget(this.target);
            const gl = renderer.getContext();
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
            for (const node of added) {
                const [x, y] = this.originOf(node);
                const size = 2 ** -node.depth;
                this.target.viewport.set(x, y, SLOT_SIZE, SLOT_SIZE);
                renderer.setRenderTarget(this.target);
                this.material.uniforms.uFace.value = node.face;
                this.material.uniforms.uTile.value.set(node.ix * size, node.iz * size, size);
                this.material.uniforms.uSlot.value.set(x, y);
                renderer.render(this.scene, this.camera);
            }
            return true;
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

export class GpuTerrain {
    private atlas: TerrainHeightAtlas | undefined;
    private mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
    private body: Body | undefined;
    private leaves: readonly TerrainLeaf[] | undefined;
    private failed = false;
    private overflow = false;
    private translation = new THREE.Matrix4();

    constructor(
        private scene: THREE.Scene,
        private renderer: THREE.WebGLRenderer
    ) {}

    setVisible(visible: boolean): void {
        if (this.mesh) this.mesh.visible = visible;
    }

    update(
        body: Body,
        leaves: readonly TerrainLeaf[],
        planetPos: Vec3,
        origin: Vec3,
        material: THREE.MeshStandardMaterial
    ): void {
        if (body !== this.body) {
            this.dispose();
            this.body = body;
            this.failed =
                this.renderer.capabilities.maxTextureSize < ATLAS_SIZE ||
                !this.renderer.extensions.has('EXT_color_buffer_float');
            if (this.failed) console.error('GPU terrain requires a renderable R32F height atlas.');
        }
        if (this.failed) return;
        if (leaves.length > CAPACITY) {
            if (!this.overflow)
                console.error(
                    `GPU terrain atlas capacity exceeded: ${leaves.length} / ${CAPACITY} leaves.`
                );
            this.overflow = true;
            if (this.mesh) this.mesh.visible = false;
            return;
        }
        this.overflow = false;
        this.atlas ??= new TerrainHeightAtlas(this.renderer, body);
        if (!this.mesh) {
            terrainHeightUniform(material).value = this.atlas.target.texture;
            material.needsUpdate = true;
            this.mesh = new THREE.InstancedMesh(createTerrainGrid(), material, CAPACITY);
            this.mesh.frustumCulled = false;
            this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.mesh.name = 'GPU terrain';
            this.scene.add(this.mesh);
        }
        if (leaves !== this.leaves) {
            if (!this.atlas.sync(leaves.map(({ node }) => node))) {
                this.dispose();
                this.failed = true;
                console.error('GPU terrain height atlas framebuffer is incomplete.');
                return;
            }
            const tile = this.mesh.geometry.getAttribute('terrainTile');
            const slot = this.mesh.geometry.getAttribute('terrainSlot');
            leaves.forEach(({ node, neighbors }, i) => {
                const size = 2 ** -node.depth;
                const [x, y] = this.atlas!.originOf(node);
                const mask = neighbors.reduce(
                    (bits, depth, edge) => (depth === node.depth - 1 ? bits | (1 << edge) : bits),
                    0
                );
                tile.setXYZW(i, node.face, node.ix * size, node.iz * size, size);
                slot.setXYZ(i, x, y, mask);
            });
            tile.needsUpdate = true;
            slot.needsUpdate = true;
            this.mesh.count = leaves.length;
            this.leaves = leaves;
        }
        leaves.forEach(({ node }, i) => {
            const p = terrainAnchor(node, body.radius, planetPos, origin);
            this.mesh!.setMatrixAt(i, this.translation.makeTranslation(p.x, p.y, p.z));
        });
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.visible = true;
    }

    private dispose(): void {
        if (this.mesh) {
            this.scene.remove(this.mesh);
            this.mesh.geometry.dispose();
            this.mesh.dispose();
            terrainHeightUniform(this.mesh.material).value = null;
        }
        this.mesh = undefined;
        this.atlas?.dispose();
        this.atlas = undefined;
        this.leaves = undefined;
    }
}

function createTerrainGrid(): THREE.BufferGeometry {
    const grid = new THREE.PlaneGeometry(GRID, GRID, GRID, GRID);
    const position = grid.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
        position.setXYZ(i, position.getX(i) + GRID / 2, position.getY(i) + GRID / 2, 0);
    }
    grid.setAttribute(
        'terrainTile',
        new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4)
    );
    grid.setAttribute(
        'terrainSlot',
        new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3)
    );
    return grid;
}
