import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SurfaceTextureBaker } from '../../src/render/SurfaceTextureBaker';
import type { SurfaceEntry } from '../../src/render/SurfaceEntry';

describe('SurfaceTextureBaker', () => {
    it('draws one complete fullscreen triangle', () => {
        const renderer = {
            getRenderTarget: vi.fn(() => null),
            setRenderTarget: vi.fn(),
            render: vi.fn(),
        };
        const baker = new SurfaceTextureBaker(renderer as never, 8);
        baker.enqueue({
            body: { id: '1a', radius: 1000 },
            target: null,
            permTexture: null,
            face: 0,
        } as unknown as SurfaceEntry);

        baker.update();

        const scene = renderer.render.mock.calls[0][0] as THREE.Scene;
        const mesh = scene.children[0] as THREE.Mesh;
        const position = mesh.geometry.getAttribute('position');
        const material = mesh.material as THREE.RawShaderMaterial;
        expect(material.fragmentShader).toContain(
            'outColor = vec4(height - oceanLevel, mountainMask'
        );
        expect(position.count).toBe(3);
        mesh.geometry.computeBoundingSphere();
        expect(Number.isFinite(mesh.geometry.boundingSphere?.radius)).toBe(true);
        baker.dispose();
    });
});
