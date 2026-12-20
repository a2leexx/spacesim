import { describe, it, expect } from 'vitest';
import { GameSaveSchema, createGameSave } from '../../src/save/gameSave';
import { readSave, writeSave, clearSave, SAVE_KEY } from '../../src/save/saveStore';
import { v3 } from '../../src/sim/vec3';
import type { ShipState } from '../../src/sim/ship';

const ship: ShipState = {
    r: v3(1.2e6, -3.4e5, 5.6e4),
    v: v3(0, 7123, 12),
    attitude: { w: 0.5, x: -0.5, y: 0.5, z: -0.5 },
    omega: v3(0.01, 0, -0.02),
    throttle: 0,
    thrustAccel: 90,
    mass: 1000,
    dragCoef: 0.0005,
};

class MemoryStorage implements Storage {
    private data = new Map<string, string>();
    get length(): number {
        return this.data.size;
    }
    clear(): void {
        this.data.clear();
    }
    getItem(key: string): string | null {
        return this.data.get(key) ?? null;
    }
    key(index: number): string | null {
        return [...this.data.keys()][index] ?? null;
    }
    removeItem(key: string): void {
        this.data.delete(key);
    }
    setItem(key: string, value: string): void {
        this.data.set(key, value);
    }
}

describe('createGameSave', () => {
    it('captures the ship pose, epoch and SAS state', () => {
        const save = createGameSave('universe', 12345, ship, true, 'prograde');
        expect(save.version).toBe(1);
        expect(save.world).toBe('universe');
        expect(save.time).toBe(12345);
        expect(save.ship.r).toEqual(ship.r);
        expect(save.ship.v).toEqual(ship.v);
        expect(save.ship.attitude).toEqual(ship.attitude);
        expect(save.ship.omega).toEqual(ship.omega);
        expect(save.sas).toBe(true);
        expect(save.sasMode).toBe('prograde');
    });

    it('survives a JSON round-trip through the schema', () => {
        const save = createGameSave('universe', 999, ship, false, null);
        const parsed = GameSaveSchema.safeParse(JSON.parse(JSON.stringify(save)));
        expect(parsed.success).toBe(true);
        expect(parsed.data).toEqual(save);
    });

    it('normalizes the session-only maneuver SAS mode', () => {
        const withSas = createGameSave('universe', 123, ship, true, 'maneuver');
        expect(withSas.sasMode).toBe('hold');
        expect(GameSaveSchema.safeParse(withSas).success).toBe(true);
        const withoutSas = createGameSave('universe', 123, ship, false, 'maneuver');
        expect(withoutSas.sasMode).toBeNull();
    });
});

describe('GameSaveSchema', () => {
    const base = () => createGameSave('universe', 100, ship, true, 'hold');

    it('rejects a wrong version', () => {
        expect(GameSaveSchema.safeParse({ ...base(), version: 2 }).success).toBe(false);
    });

    it('rejects an unknown world', () => {
        expect(GameSaveSchema.safeParse({ ...base(), world: 'galaxy' }).success).toBe(false);
    });

    it('rejects non-finite numbers', () => {
        const save = base();
        save.ship.r.x = Infinity;
        expect(GameSaveSchema.safeParse(save).success).toBe(false);
    });

    it('rejects a zero quaternion', () => {
        const save = base();
        save.ship.attitude = { w: 0, x: 0, y: 0, z: 0 };
        expect(GameSaveSchema.safeParse(save).success).toBe(false);
    });

    it('rejects an unknown SAS mode', () => {
        expect(GameSaveSchema.safeParse({ ...base(), sasMode: 'sideways' }).success).toBe(false);
    });

    it('rejects extra fields', () => {
        expect(GameSaveSchema.safeParse({ ...base(), cheat: true }).success).toBe(false);
    });

    it('rejects a negative epoch', () => {
        expect(GameSaveSchema.safeParse({ ...base(), time: -1 }).success).toBe(false);
    });
});

describe('saveStore', () => {
    it('writes and reads back a valid save', () => {
        const storage = new MemoryStorage();
        const save = createGameSave('universe', 100, ship, true, 'retrograde');
        writeSave(storage, save);
        expect(readSave(storage)).toEqual(save);
    });

    it('returns null when no save exists', () => {
        expect(readSave(new MemoryStorage())).toBeNull();
    });

    it('returns null for corrupt JSON', () => {
        const storage = new MemoryStorage();
        storage.setItem(SAVE_KEY, '{not json');
        expect(readSave(storage)).toBeNull();
    });

    it('returns null for a structurally invalid save', () => {
        const storage = new MemoryStorage();
        storage.setItem(SAVE_KEY, JSON.stringify({ version: 1, world: 'universe' }));
        expect(readSave(storage)).toBeNull();
    });

    it('clears the save', () => {
        const storage = new MemoryStorage();
        writeSave(storage, createGameSave('universe', 100, ship, false, null));
        clearSave(storage);
        expect(readSave(storage)).toBeNull();
    });
});
