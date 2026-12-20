import { z } from 'zod';
import type { ShipState } from '../sim/ship';
import type { SasMode } from '../sim/sas';

// Bump when the saved shape changes incompatibly; older saves then fail
// validation instead of being loaded with missing/garbage fields.
export const SAVE_VERSION = 1;

// Worlds that a save can refer to. The world itself (bodies, orbits) is rebuilt
// from code, so a save only names which content to recreate.
export const WORLD_IDS = ['universe'] as const;
export type WorldId = (typeof WORLD_IDS)[number];

const Vec3Schema = z.strictObject({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
});

const QuatSchema = z
    .strictObject({
        w: z.number().finite(),
        x: z.number().finite(),
        y: z.number().finite(),
        z: z.number().finite(),
    })
    .refine((q) => q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z > 0, 'zero quaternion');

const OrbitSasModeSchema = z.enum([
    'prograde',
    'retrograde',
    'normal',
    'antinormal',
    'radial-out',
    'radial-in',
]);

const SasModeSchema = z.union([z.literal('hold'), OrbitSasModeSchema]).nullable();

// A ship's pose plus the epoch it was valid at. Restoring `time` together with
// the inertial pose keeps the ship in the same place relative to the moving
// bodies; omitting any of these would drop an orbiting ship or move it in time.
const ShipPoseSchema = z.strictObject({
    r: Vec3Schema,
    v: Vec3Schema,
    attitude: QuatSchema,
    omega: Vec3Schema,
});

export const GameSaveSchema = z.strictObject({
    version: z.literal(SAVE_VERSION),
    world: z.enum(WORLD_IDS),
    time: z.number().finite().nonnegative(),
    ship: ShipPoseSchema,
    sas: z.boolean(),
    sasMode: SasModeSchema,
});

export type GameSave = z.infer<typeof GameSaveSchema>;

export function createGameSave(
    world: WorldId,
    time: number,
    ship: ShipState,
    sas: boolean,
    sasMode: SasMode | null
): GameSave {
    const savedSasMode = sasMode === 'maneuver' ? (sas ? 'hold' : null) : sasMode;
    return {
        version: SAVE_VERSION,
        world,
        time,
        ship: {
            r: { ...ship.r },
            v: { ...ship.v },
            attitude: { ...ship.attitude },
            omega: { ...ship.omega },
        },
        sas,
        sasMode: savedSasMode,
    };
}
