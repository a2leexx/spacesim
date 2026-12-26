import { describe, expect, it } from 'vitest';
import {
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
