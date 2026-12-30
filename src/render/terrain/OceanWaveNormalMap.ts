import * as THREE from 'three';
import { OCEAN_NORMAL_MAP_SIZE, oceanNormalSlopeGLSL } from './oceanWaveParameters';

// Dynamic tiling slope map (GPU Gems 1.2.4): stores raw surface slopes (dh/du,
// dh/dv) in RG so linear filtering and mipmaps average slopes physically.
export class OceanWaveNormalMap {
    readonly target: THREE.WebGLRenderTarget;
    private scene = new THREE.Scene();
    // OrthographicCamera supplies updateProjectionMatrix() for reversed-depth passes.
    private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    private geometry = new THREE.PlaneGeometry(2, 2);
    private material: THREE.ShaderMaterial;

    constructor() {
        this.target = new THREE.WebGLRenderTarget(OCEAN_NORMAL_MAP_SIZE, OCEAN_NORMAL_MAP_SIZE, {
            type: THREE.HalfFloatType,
            format: THREE.RGBAFormat,
            minFilter: THREE.LinearMipmapLinearFilter,
            magFilter: THREE.LinearFilter,
            wrapS: THREE.RepeatWrapping,
            wrapT: THREE.RepeatWrapping,
            generateMipmaps: true,
            depthBuffer: false,
            stencilBuffer: false,
        });
        this.material = new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 } },
            vertexShader: /* glsl */ `
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: /* glsl */ `
                uniform float uTime;
                varying vec2 vUv;
                void main() {
                    vec2 uv = vUv;
                    vec2 slope = vec2(0.0);
                    ${oceanNormalSlopeGLSL()}
                    gl_FragColor = vec4(slope, 0.0, 1.0);
                }
            `,
            depthTest: false,
            depthWrite: false,
        });
        const mesh = new THREE.Mesh(this.geometry, this.material);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
    }

    get texture(): THREE.Texture {
        return this.target.texture;
    }

    update(renderer: THREE.WebGLRenderer, timeSeconds: number): void {
        const previousTarget = renderer.getRenderTarget();
        this.material.uniforms.uTime.value = timeSeconds;
        renderer.setRenderTarget(this.target);
        renderer.render(this.scene, this.camera);
        renderer.setRenderTarget(previousTarget);
    }

    dispose(): void {
        this.target.dispose();
        this.geometry.dispose();
        this.material.dispose();
    }
}
