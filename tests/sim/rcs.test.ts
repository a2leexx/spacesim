import { describe, it, expect } from 'vitest';
import { SHIP_INERTIA, RCS_TORQUE, sasTorque } from '../../src/sim/rcs';
import { v3, len } from '../../src/sim/vec3';
import { quatFromAxisAngle, integrateAttitude, IDENTITY_QUAT, type Quat } from '../../src/sim/ship';

const angleTo = (a: Quat, b: Quat): number => {
    // |a⁻¹b| → rotation angle between the two attitudes
    const d = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
    return 2 * Math.acos(Math.min(1, Math.abs(d)));
};

describe('sasTorque', () => {
    it('returns zero torque at target with zero omega', () => {
        const t = sasTorque(IDENTITY_QUAT, v3(0, 0, 0), IDENTITY_QUAT);
        expect(len(t)).toBeLessThan(1e-9);
    });

    it('opposes angular velocity', () => {
        const t = sasTorque(IDENTITY_QUAT, v3(0.5, 0, 0), IDENTITY_QUAT);
        expect(t.x).toBeLessThan(0);
    });

    it('rotates toward the target and stays within RCS_TORQUE', () => {
        const target = quatFromAxisAngle(v3(1, 0, 0), 0.3);
        const t = sasTorque(IDENTITY_QUAT, v3(0, 0, 0), target);
        expect(t.x).toBeGreaterThan(0);

        const far = quatFromAxisAngle(v3(1, 0, 0), 3);
        const big = sasTorque(IDENTITY_QUAT, v3(0, 0, 0), far);
        expect(Math.abs(big.x)).toBeLessThanOrEqual(RCS_TORQUE.x);
        expect(Math.abs(big.y)).toBeLessThanOrEqual(RCS_TORQUE.y);
        expect(Math.abs(big.z)).toBeLessThanOrEqual(RCS_TORQUE.z);
    });

    it('takes the shortest path', () => {
        const target = quatFromAxisAngle(v3(1, 0, 0), (350 * Math.PI) / 180);
        const t = sasTorque(IDENTITY_QUAT, v3(0, 0, 0), target);
        expect(t.x).toBeLessThan(0); // 10° back, not 350° forward
    });

    const runLoop = (dt: number, seconds: number) => {
        let attitude = IDENTITY_QUAT;
        let omega = v3(1, 0.5, -0.3);
        const target = IDENTITY_QUAT;
        const omegas: number[] = [];
        for (let i = 0; i < seconds / dt; i++) {
            const t = sasTorque(attitude, omega, target);
            omega = v3(
                omega.x + (t.x / SHIP_INERTIA.x) * dt,
                omega.y + (t.y / SHIP_INERTIA.y) * dt,
                omega.z + (t.z / SHIP_INERTIA.z) * dt
            );
            attitude = integrateAttitude(attitude, omega, dt);
            omegas.push(len(omega));
        }
        return { attitude, omega, omegas };
    };

    it('closed loop settles without oscillation', () => {
        const { attitude, omega, omegas } = runLoop(1 / 60, 5);
        expect(len(omega)).toBeLessThan(0.02);
        expect(angleTo(attitude, IDENTITY_QUAT)).toBeLessThan(0.02);
        // no oscillation: after 2 s the envelope never grows
        const tail = omegas.slice(Math.round(2 * 60));
        for (let i = 1; i < tail.length; i++) {
            expect(tail[i]).toBeLessThanOrEqual(tail[i - 1] + 1e-6);
        }
    });

    it('stable at dt=0.1', () => {
        const { omega } = runLoop(0.1, 5);
        expect(Number.isFinite(len(omega))).toBe(true);
        expect(len(omega)).toBeLessThan(0.05);
    });
});
