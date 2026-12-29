import * as THREE from 'three';
import { bodyColor } from './appearance';
import type { SurfaceEntry } from './SurfaceEntry';
import { BIOME_GLSL } from './terrain/SurfaceColorShader';

const BAKE_VERTEX_SHADER = /* glsl */ `
in vec3 position;
void main() {
    gl_Position = vec4(position, 1.0);
}
`;

const BAKE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
precision highp int;
${BIOME_GLSL}
uniform int uFace;
uniform float uResolution;
out vec4 outColor;

vec3 faceDirection(int face, vec2 uv) {
    float a = 2.0 * uv.x - 1.0;
    float b = 1.0 - 2.0 * uv.y;
    if (face == 0) return normalize(vec3(1.0, b, -a));
    if (face == 1) return normalize(vec3(-1.0, b, a));
    if (face == 2) return normalize(vec3(a, 1.0, -b));
    if (face == 3) return normalize(vec3(a, -1.0, b));
    if (face == 4) return normalize(vec3(a, b, 1.0));
    return normalize(vec3(-a, b, -1.0));
}

void main() {
    vec3 direction = faceDirection(uFace, gl_FragCoord.xy / uResolution);
    outColor = vec4(biomeColor(direction), 1.0);
}
`;

export class SurfaceTextureBaker {
    private queue: SurfaceEntry[] = [];
    private bakeScene = new THREE.Scene();
    // Vertex shader outputs clip coordinates directly; OrthographicCamera supplies
    // the updateProjectionMatrix() that three's reversed-depth render loop calls.
    private bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    private bakeMaterial: THREE.RawShaderMaterial;
    private bakeGeometry = new THREE.BufferGeometry();

    constructor(
        private renderer: THREE.WebGLRenderer,
        faceSize: number
    ) {
        this.bakeGeometry.setAttribute(
            'position',
            new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)
        );
        this.bakeMaterial = new THREE.RawShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: BAKE_VERTEX_SHADER,
            fragmentShader: BAKE_FRAGMENT_SHADER,
            uniforms: {
                uPerm: { value: null },
                uRadius: { value: 0 },
                uOceanEnabled: { value: 0 },
                uOceanLevel: { value: 0 },
                uOceanColor: { value: new THREE.Color() },
                uBaseColor: { value: new THREE.Color() },
                uFace: { value: 0 },
                uResolution: { value: faceSize },
            },
            depthTest: false,
            depthWrite: false,
        });
        this.bakeScene.add(new THREE.Mesh(this.bakeGeometry, this.bakeMaterial));
    }

    enqueue(entry: SurfaceEntry): void {
        this.queue.push(entry);
    }

    update(): void {
        const entry = this.queue[0];
        if (!entry) return;
        const previousTarget = this.renderer.getRenderTarget();
        this.bakeMaterial.uniforms.uPerm.value = entry.permTexture;
        this.bakeMaterial.uniforms.uFace.value = entry.face;
        this.bakeMaterial.uniforms.uRadius.value = entry.body.radius;
        this.bakeMaterial.uniforms.uOceanEnabled.value = entry.body.ocean ? 1 : 0;
        this.bakeMaterial.uniforms.uOceanLevel.value = entry.body.ocean?.level ?? 0;
        this.bakeMaterial.uniforms.uOceanColor.value.set(entry.body.ocean?.color ?? 0x164a78);
        this.bakeMaterial.uniforms.uBaseColor.value.set(bodyColor(entry.body));
        try {
            this.renderer.setRenderTarget(entry.target, entry.face);
            this.renderer.render(this.bakeScene, this.bakeCamera);
        } finally {
            this.renderer.setRenderTarget(previousTarget);
        }
        entry.face++;
        if (entry.face !== 6) return;
        entry.ready = true;
        entry.permTexture?.dispose();
        entry.permTexture = null;
        this.bakeMaterial.uniforms.uPerm.value = null;
        this.queue.shift();
    }

    remove(bodyId: string): void {
        this.queue = this.queue.filter((entry) => entry.body.id !== bodyId);
    }

    dispose(): void {
        this.queue = [];
        this.bakeGeometry.dispose();
        this.bakeMaterial.dispose();
    }
}
