export const RENDER_SCALES = [0.5, 0.75, 1] as const;
export const MSAA_OPTIONS = [0, 2, 4] as const;

export type RenderScale = (typeof RENDER_SCALES)[number];
export type MsaaOption = (typeof MSAA_OPTIONS)[number];

export interface RenderSettings {
    renderScale: RenderScale;
    msaa: MsaaOption;
}

export const DEFAULT_RENDER_SETTINGS: RenderSettings = { renderScale: 1, msaa: 4 };
export const RENDER_SETTINGS_KEY = 'spacesim.renderSettings';
export const MAX_BASE_PIXEL_RATIO = 2;

const isRenderScale = (v: unknown): v is RenderScale =>
    typeof v === 'number' && (RENDER_SCALES as readonly number[]).includes(v);

const isMsaaOption = (v: unknown): v is MsaaOption =>
    typeof v === 'number' && (MSAA_OPTIONS as readonly number[]).includes(v);

export function normalizeRenderSettings(input: unknown): RenderSettings {
    const obj = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    return {
        renderScale: isRenderScale(obj.renderScale)
            ? obj.renderScale
            : DEFAULT_RENDER_SETTINGS.renderScale,
        msaa: isMsaaOption(obj.msaa) ? obj.msaa : DEFAULT_RENDER_SETTINGS.msaa,
    };
}

export function loadRenderSettings(storage: Pick<Storage, 'getItem'>): RenderSettings {
    try {
        const raw = storage.getItem(RENDER_SETTINGS_KEY);
        if (!raw) return { ...DEFAULT_RENDER_SETTINGS };
        return normalizeRenderSettings(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_RENDER_SETTINGS };
    }
}

export function saveRenderSettings(
    storage: Pick<Storage, 'setItem'>,
    settings: RenderSettings
): void {
    try {
        storage.setItem(RENDER_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
        // Private-mode or full storage must never break rendering.
    }
}

export function effectivePixelRatio(settings: RenderSettings, devicePixelRatio: number): number {
    return Math.min(devicePixelRatio, MAX_BASE_PIXEL_RATIO) * settings.renderScale;
}
