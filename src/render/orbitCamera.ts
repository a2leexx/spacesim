import * as THREE from 'three';
import { type Vec3 } from '../sim/vec3';

// --- Pure math (unit-tested) -------------------------------------------------

export interface OrbitState {
    radius: number;
    theta: number; // azimuth around `up`
    phi: number; // polar angle from `up` (0 = straight above the target)
}

export interface Basis {
    right: THREE.Vector3;
    up: THREE.Vector3;
    forward: THREE.Vector3;
}

const EPS = 1e-6;

// Orthonormal basis whose Y is `up`. The reference axis for the horizontal
// plane is picked to stay stable when `up` is close to it.
export function basisFromUp(up: Vec3): Basis {
    const u = new THREE.Vector3(up.x, up.y, up.z);
    if (u.lengthSq() < EPS) u.set(0, 1, 0);
    u.normalize();
    // Choose a reference not parallel to `up` to derive the right axis.
    const ref = Math.abs(u.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const right = new THREE.Vector3().crossVectors(u, ref).normalize();
    if (right.lengthSq() < EPS) right.set(1, 0, 0);
    const forward = new THREE.Vector3().crossVectors(right, u).normalize();
    return { right, up: u, forward };
}

export function clampPhi(phi: number): number {
    // Keep the camera off the poles so lookAt never degenerates.
    const lo = 1e-3;
    const hi = Math.PI - 1e-3;
    return Math.min(hi, Math.max(lo, phi));
}

// Exponential damping toward zero for a velocity (frame-rate independent):
// v_next = v * exp(-lambda * dt).
export function damp(value: number, lambda: number, dt: number): number {
    return value * Math.exp(-lambda * dt);
}

export function sphericalToCartesian(state: OrbitState, basis: Basis): THREE.Vector3 {
    const s = Math.sin(state.phi);
    return new THREE.Vector3()
        .addScaledVector(basis.up, state.radius * Math.cos(state.phi))
        .addScaledVector(basis.right, state.radius * s * Math.cos(state.theta))
        .addScaledVector(basis.forward, state.radius * s * Math.sin(state.theta));
}

// --- Controller --------------------------------------------------------------

// Orbit camera around a moving target with a caller-supplied local "up", e.g.
// the planet's radial normal at the ship. Replaces OrbitControls for the flight
// view: the camera always has `up` = the local vertical, so the horizon stays
// level on the surface, and there is no cached rotation frame to go stale.
export class OrbitCameraController {
    enabled = true;
    minDistance = 5;
    maxDistance = 1e9;
    rotateSpeed = 0.005; // rad per px of drag
    zoomSpeed = 0.0015; // log-scale per wheel unit (deltaY)
    damping = 8; // velocity decay rate (1/s)

    private state: OrbitState = { radius: 40, theta: 0, phi: Math.PI / 2 - 0.3 };
    private velTheta = 0; // rad/s
    private velPhi = 0; // rad/s
    private velZoom = 0; // log-scale/s

    private dragging = false;
    private lastX = 0;
    private lastY = 0;
    private pointers = new Map<number, { x: number; y: number }>();
    private pinchDist = 0;
    // Accumulated pinch zoom as a log-scale factor on radius, consumed once per
    // update. Kept separate from the wheel's rate so a pinch responds directly.
    private pinchZoom = 0;

    // Optional post-step hook: given the computed camera position (local frame),
    // return a corrected one. Used to lift the camera above terrain. Identity by
    // default.
    clampPosition: (pos: THREE.Vector3) => THREE.Vector3 = (pos) => pos;

    constructor(
        private camera: THREE.PerspectiveCamera,
        private dom: HTMLElement
    ) {
        dom.addEventListener('pointerdown', this.onPointerDown);
        dom.addEventListener('pointermove', this.onPointerMove);
        dom.addEventListener('pointerup', this.onPointerUp);
        dom.addEventListener('pointercancel', this.onPointerUp);
        dom.addEventListener('wheel', this.onWheel, { passive: false });
    }

    setDistance(radius: number): void {
        this.state.radius = Math.min(this.maxDistance, Math.max(this.minDistance, radius));
    }

    update(dt: number, target: Vec3, up: Vec3): void {
        const basis = basisFromUp(up);
        const step = Math.min(dt, 0.1);

        // Integrate the current velocities, then damp them.
        this.state.theta += this.velTheta * step;
        this.state.phi = clampPhi(this.state.phi + this.velPhi * step);
        const pinch = Math.exp(this.pinchZoom);
        this.pinchZoom = 0;
        this.state.radius = Math.min(
            this.maxDistance,
            Math.max(
                this.minDistance,
                this.state.radius * pinch * Math.exp(this.velZoom * step)
            )
        );
        this.velTheta = damp(this.velTheta, this.damping, step);
        this.velPhi = damp(this.velPhi, this.damping, step);
        this.velZoom = damp(this.velZoom, this.damping, step);

        const targetV = new THREE.Vector3(target.x, target.y, target.z);
        const offset = sphericalToCartesian(this.state, basis);
        const pos = this.clampPosition(new THREE.Vector3().copy(targetV).add(offset));
        this.camera.position.copy(pos);
        this.camera.up.copy(basis.up);
        this.camera.lookAt(targetV);
    }

    dispose(): void {
        const d = this.dom;
        d.removeEventListener('pointerdown', this.onPointerDown);
        d.removeEventListener('pointermove', this.onPointerMove);
        d.removeEventListener('pointerup', this.onPointerUp);
        d.removeEventListener('pointercancel', this.onPointerUp);
        d.removeEventListener('wheel', this.onWheel);
    }

    private onPointerDown = (e: PointerEvent): void => {
        if (!this.enabled) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 1) {
            this.dragging = true;
            this.lastX = e.clientX;
            this.lastY = e.clientY;
            try {
                this.dom.setPointerCapture?.(e.pointerId);
            } catch {
                // ignore capture failures (synthetic/edge pointers)
            }
        } else if (this.pointers.size === 2) {
            this.dragging = false;
            this.pinchDist = this.pointerDistance();
        }
    };

    private onPointerMove = (e: PointerEvent): void => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this.pointers.size === 2) {
            const d = this.pointerDistance();
            if (this.pinchDist > 0 && d > 0) {
                // Spreading fingers apart (d grows) zooms out (radius grows): use
                // the log ratio so it is scale-independent.
                this.pinchZoom += Math.log(d / this.pinchDist);
            }
            this.pinchDist = d;
            return;
        }
        if (!this.dragging) return;
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        // Turn drag velocity into angular velocity (per second). Vertical drag is
        // inverted to match OrbitControls: dragging down raises the camera (phi
        // decreases), so the view pivots opposite to the pointer.
        this.velTheta += dx * this.rotateSpeed * 10;
        this.velPhi -= dy * this.rotateSpeed * 10;
    };

    private onPointerUp = (e: PointerEvent): void => {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) this.pinchDist = 0;
        if (this.pointers.size === 0) this.dragging = false;
        try {
            this.dom.releasePointerCapture?.(e.pointerId);
        } catch {
            // Pointer not captured (synthetic/edge case): ignore.
        }
    };

    private onWheel = (e: WheelEvent): void => {
        if (!this.enabled) return;
        e.preventDefault();
        this.velZoom += e.deltaY * this.zoomSpeed * 10;
    };

    private pointerDistance(): number {
        const [a, b] = [...this.pointers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
    }
}
