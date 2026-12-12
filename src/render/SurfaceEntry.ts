import type * as THREE from 'three';
import type { Body } from '../sim/body';
import type { SurfaceGeometryKind, SurfaceMaterialVariants } from './SurfaceMaterialFactory';

export interface SurfaceEntry {
    body: Body;
    materials: Record<SurfaceGeometryKind, SurfaceMaterialVariants>;
    target: THREE.WebGLCubeRenderTarget;
    permTexture: THREE.DataTexture | null;
    face: number;
    ready: boolean;
}
