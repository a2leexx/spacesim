import { GameSaveSchema, type GameSave } from './gameSave';

export const SAVE_KEY = 'spacesim.save';

// A save is trusted only after it parses through the schema: corrupt JSON,
// an old version, or a tampered object all yield null instead of a half-valid
// state that would corrupt the simulation.
export function readSave(storage: Storage): GameSave | null {
    const raw = storage.getItem(SAVE_KEY);
    if (raw === null) return null;
    try {
        const parsed = GameSaveSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

export function writeSave(storage: Storage, save: GameSave): void {
    storage.setItem(SAVE_KEY, JSON.stringify(save));
}

export function clearSave(storage: Storage): void {
    storage.removeItem(SAVE_KEY);
}
