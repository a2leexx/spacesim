import * as THREE from 'three';

export class Skybox {
    private points: THREE.Points;

    constructor(private scene: THREE.Scene) {
        const n = 2000;
        const positions = new Float32Array(n * 3);
        const colors = new Float32Array(n * 3);
        const radius = 1e14;
        for (let i = 0; i < n; i++) {
            // uniform-ish directions on a sphere
            const u = Math.random() * 2 - 1;
            const theta = Math.random() * Math.PI * 2;
            const s = Math.sqrt(1 - u * u);
            positions[i * 3] = radius * s * Math.cos(theta);
            positions[i * 3 + 1] = radius * u;
            positions[i * 3 + 2] = radius * s * Math.sin(theta);

            // magnitude spread so the decorative background stays dimmer than
            // the real star sprites: brightest ~0.55, typical ~0.2.
            const brightness = 0.08 + Math.pow(Math.random(), 2) * 0.47;
            const tint = 0.9 + Math.random() * 0.1;
            colors[i * 3] = brightness * tint;
            colors[i * 3 + 1] = brightness * tint;
            colors[i * 3 + 2] = brightness;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const mat = new THREE.PointsMaterial({
            color: 0xffffff,
            vertexColors: true,
            size: 1.5,
            sizeAttenuation: false,
            transparent: true,
            depthWrite: false,
        });
        this.points = new THREE.Points(geo, mat);
        this.scene.add(this.points);
    }

    update(starOpacity: number): void {
        // stars stay centered on the floating origin (effectively at infinity);
        // fade out under a dense atmosphere
        this.points.position.set(0, 0, 0);
        (this.points.material as THREE.PointsMaterial).opacity = starOpacity;
    }
}
