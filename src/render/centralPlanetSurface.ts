import * as THREE from 'three';
import type { Body } from '../sim/body';
import { bodyColor } from './appearance';
import {
    BIOME_GLSL,
    createPlanetSurfaceMaterial,
    permutationTexture,
    surfaceDirection,
    type SurfaceGeometryKind,
} from './planetSurfaceMaterial';
import { applyGpuTerrainVertex } from './gpuTerrain';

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

interface SurfaceEntry {
    body: Body;
    materials: Record<SurfaceGeometryKind, THREE.MeshStandardMaterial>;
    target: THREE.WebGLCubeRenderTarget;
    permTexture: THREE.DataTexture;
    face: number;
}

export class CentralPlanetSurface {
    private entries = new Map<string, SurfaceEntry>();
    private bakeScene = new THREE.Scene();
    private bakeCamera = new THREE.Camera();
    private bakeMaterial: THREE.RawShaderMaterial;
    private bakeGeometry: THREE.BufferGeometry;

    constructor(
        private renderer: THREE.WebGLRenderer,
        private faceSize = 1024
    ) {
        this.bakeGeometry = new THREE.BufferGeometry();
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
                uBaseColor: { value: new THREE.Color() },
                uFace: { value: 0 },
                uResolution: { value: faceSize },
            },
            depthTest: false,
            depthWrite: false,
        });
        this.bakeScene.add(new THREE.Mesh(this.bakeGeometry, this.bakeMaterial));
    }

    material(body: Body, kind: SurfaceGeometryKind): THREE.MeshStandardMaterial {
        let entry = this.entries.get(body.id);
        if (!entry) {
            const target = new THREE.WebGLCubeRenderTarget(this.faceSize, {
                type: THREE.UnsignedByteType,
                generateMipmaps: true,
                minFilter: THREE.LinearMipmapLinearFilter,
                magFilter: THREE.LinearFilter,
            });
            entry = {
                body,
                materials: {
                    sphere: createPlanetSurfaceMaterial(body, 'sphere'),
                    gpuTerrain: createPlanetSurfaceMaterial(body, 'gpuTerrain'),
                },
                target,
                permTexture: permutationTexture(body),
                face: 0,
            };
            this.entries.set(body.id, entry);
        }
        return entry.materials[kind];
    }

    update(): void {
        const entry = [...this.entries.values()].find((candidate) => candidate.face < 6);
        if (!entry) return;
        const previousTarget = this.renderer.getRenderTarget();
        this.bakeMaterial.uniforms.uPerm.value = entry.permTexture;
        this.bakeMaterial.uniforms.uFace.value = entry.face;
        this.bakeMaterial.uniforms.uRadius.value = entry.body.radius;
        this.bakeMaterial.uniforms.uBaseColor.value.set(bodyColor(entry.body));
        try {
            this.renderer.setRenderTarget(entry.target, entry.face);
            this.renderer.render(this.bakeScene, this.bakeCamera);
        } finally {
            this.renderer.setRenderTarget(previousTarget);
        }
        entry.face++;
        if (entry.face === 6) {
            this.useBakedTexture(entry);
        }
    }

    private useBakedTexture(entry: SurfaceEntry): void {
        for (const [kind, material] of Object.entries(entry.materials) as [
            SurfaceGeometryKind,
            THREE.MeshStandardMaterial,
        ][]) {
            material.vertexColors = false;
            material.customProgramCacheKey = () => `planet-surface-cubemap-${kind}`;
            material.onBeforeCompile = (shader) => {
                shader.uniforms.uSurfaceMap = { value: entry.target.texture };
                if (kind === 'gpuTerrain')
                    applyGpuTerrainVertex(shader, material, entry.body.radius);
                const varying = 'varying vec3 vSurfaceDirection;';
                const direction = surfaceDirection(kind);
                shader.vertexShader = shader.vertexShader
                    .replace('#include <common>', `#include <common>\n${varying}`)
                    .replace(
                        '#include <color_vertex>',
                        `#include <color_vertex>\nvSurfaceDirection = ${direction};`
                    );
                shader.fragmentShader = shader.fragmentShader
                    .replace(
                        '#include <common>',
                        `#include <common>\n${varying}\nuniform samplerCube uSurfaceMap;`
                    )
                    .replace(
                        '#include <color_fragment>',
                        '#include <color_fragment>\ndiffuseColor.rgb = texture(uSurfaceMap, normalize(vSurfaceDirection)).rgb;'
                    );
            };
            material.needsUpdate = true;
        }
        entry.permTexture.dispose();
    }
}
