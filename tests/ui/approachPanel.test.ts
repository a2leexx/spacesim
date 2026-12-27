import { describe, expect, it } from 'vitest';
import {
    approachPanelVerticalLayout,
    approachStructureSignature,
    formatApproachRow,
    formatRelativeSpeed,
    parseHorizonInput,
} from '../../src/ui/approachPanel';

describe('approach row formatting', () => {
    it('formats relative speed in m/s and km/s', () => {
        expect(formatRelativeSpeed(450)).toBe('450 m/s');
        expect(formatRelativeSpeed(4200)).toBe('4.20 km/s');
    });

    it('includes altitude, positive T+ and relative speed, clamping past epochs', () => {
        expect(
            formatApproachRow({
                key: 'coast:europa',
                name: 'Europa',
                altitude: 118600,
                timeUntil: 4.87 * 86400,
                relativeSpeed: 4200,
            })
        ).toBe('Europa · alt 118.60 km · T+ 4.87 d · 4.20 km/s');

        expect(
            formatApproachRow({
                key: 'coast:x',
                name: 'X',
                altitude: -250,
                timeUntil: -10,
                relativeSpeed: 800,
            })
        ).toContain('alt -250.0 m · T+ 0 s');
    });
});

describe('parseHorizonInput', () => {
    it('parses auto, units and compound durations', () => {
        expect(parseHorizonInput('')).toEqual({ ok: true, duration: null });
        expect(parseHorizonInput(' Auto ')).toEqual({ ok: true, duration: null });
        expect(parseHorizonInput('30d')).toEqual({ ok: true, duration: 30 * 86400 });
        expect(parseHorizonInput('1y 2w')).toEqual({
            ok: true,
            duration: 365 * 86400 + 14 * 86400,
        });
    });

    it('rejects malformed, non-positive and extreme values', () => {
        for (const value of ['abc', '30', '0d', '-5d', '1x', '101y']) {
            expect(parseHorizonInput(value).ok).toBe(false);
        }
    });
});

describe('approachPanelVerticalLayout', () => {
    it('keeps desktop placement below anchor and leaves CSS max-height in charge', () => {
        expect(approachPanelVerticalLayout(200, true, false, false, 800)).toEqual({
            top: 208,
            maxHeight: null,
        });
        expect(approachPanelVerticalLayout(12, false, false, false, 800).top).toBe(12);
    });

    it('clears the top touch bar on coarse portrait and reserves space above map help', () => {
        const closed = approachPanelVerticalLayout(12, false, true, false, 719);
        expect(closed.top).toBe(58);
        expect(closed.maxHeight).not.toBeNull();
        expect(closed.top + closed.maxHeight!).toBe(719 - 48);

        const belowAnchor = approachPanelVerticalLayout(310, true, true, false, 719);
        expect(belowAnchor.top).toBe(316);
        expect(belowAnchor.top + belowAnchor.maxHeight!).toBe(719 - 48);
    });

    it('places cards independently below the top bar in coarse landscape', () => {
        const layout = approachPanelVerticalLayout(300, true, true, true, 390);
        expect(layout.top).toBe(58);
        expect(layout.top + layout.maxHeight!).toBe(390 - 48);
        expect(layout.maxHeight).toBeGreaterThanOrEqual(100);
    });
});

describe('approachStructureSignature', () => {
    it('ignores numeric row updates and changes only with row keys or order', () => {
        const base = [{ kind: 'coast', lines: [{ key: 'coast:a' }, { key: 'coast:b' }] }];
        const reordered = [{ kind: 'coast', lines: [{ key: 'coast:b' }, { key: 'coast:a' }] }];
        const fewer = [{ kind: 'coast', lines: [{ key: 'coast:a' }] }];
        expect(approachStructureSignature(base)).toBe(approachStructureSignature(base));
        expect(approachStructureSignature(base)).not.toBe(approachStructureSignature(reordered));
        expect(approachStructureSignature(base)).not.toBe(approachStructureSignature(fewer));
    });
});
