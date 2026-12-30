import { describe, it, expect } from 'vitest';
import {
    DEFAULT_RENDER_SETTINGS,
    RENDER_SETTINGS_KEY,
    effectivePixelRatio,
    loadRenderSettings,
    normalizeRenderSettings,
    saveRenderSettings,
} from '../../src/render/renderSettings';

function memoryStorage(initial?: string) {
    let value: string | undefined = initial;
    return {
        getItem: (k: string) => (k === RENDER_SETTINGS_KEY ? (value ?? null) : null),
        setItem: (k: string, v: string) => {
            if (k === RENDER_SETTINGS_KEY) value = v;
        },
    };
}

describe('renderSettings', () => {
    it('defaults to 100% render scale and 4x MSAA when storage is empty or broken', () => {
        expect(loadRenderSettings(memoryStorage())).toEqual(DEFAULT_RENDER_SETTINGS);
        expect(loadRenderSettings(memoryStorage('{not json'))).toEqual(DEFAULT_RENDER_SETTINGS);
        expect(DEFAULT_RENDER_SETTINGS).toEqual({ renderScale: 1, msaa: 4 });
    });

    it('falls back per field when one stored value is invalid', () => {
        expect(normalizeRenderSettings({ renderScale: 0.33, msaa: 2 })).toEqual({
            renderScale: 1,
            msaa: 2,
        });
        expect(normalizeRenderSettings({ renderScale: 0.75, msaa: 8 })).toEqual({
            renderScale: 0.75,
            msaa: 4,
        });
        expect(normalizeRenderSettings(null)).toEqual(DEFAULT_RENDER_SETTINGS);
    });

    it('round-trips saved settings through storage', () => {
        const s = { renderScale: 0.5 as const, msaa: 0 as const };
        const store = memoryStorage();
        saveRenderSettings(store, s);
        expect(loadRenderSettings(store)).toEqual(s);
    });

    it('computes pixelRatio from capped base ratio times render scale', () => {
        expect(effectivePixelRatio({ renderScale: 1, msaa: 4 }, 2)).toBe(2);
        expect(effectivePixelRatio({ renderScale: 0.75, msaa: 4 }, 2)).toBe(1.5);
        expect(effectivePixelRatio({ renderScale: 0.5, msaa: 4 }, 2)).toBe(1);
        // dpr=3 phones are capped at base 2 before scaling.
        expect(effectivePixelRatio({ renderScale: 1, msaa: 4 }, 3)).toBe(2);
        expect(effectivePixelRatio({ renderScale: 0.75, msaa: 4 }, 3)).toBe(1.5);
        expect(effectivePixelRatio({ renderScale: 1, msaa: 4 }, 1)).toBe(1);
    });
});
