import { describe, expect, it } from 'vitest';
import { Input } from '../../src/ui/input';

const keyEvent = (code: string, shiftKey = false, repeat = false): KeyboardEvent => {
    const event = new Event('keydown');
    Object.defineProperties(event, {
        code: { value: code },
        shiftKey: { value: shiftKey },
        repeat: { value: repeat },
    });
    return event as KeyboardEvent;
};

describe('Input orbit SAS keys', () => {
    it('maps G/H, N/B, and R/F directly to the six directions without throttle', () => {
        const input = new Input();
        const target = new EventTarget();
        input.attach(target as unknown as Window);
        const cases = [
            ['KeyG', 'prograde'],
            ['KeyH', 'retrograde'],
            ['KeyN', 'normal'],
            ['KeyB', 'antinormal'],
            ['KeyR', 'radial-out'],
            ['KeyF', 'radial-in'],
        ] as const;
        for (const [code, mode] of cases) {
            target.dispatchEvent(keyEvent(code));
            const command = input.consume();
            expect(command.sasMode).toBe(mode);
            expect(command.throttleUp).toBe(false);
        }
    });

    it('ignores repeated keydown events for orbit modes', () => {
        const input = new Input();
        const target = new EventTarget();
        input.attach(target as unknown as Window);
        target.dispatchEvent(keyEvent('KeyG'));
        expect(input.consume().sasMode).toBe('prograde');
        target.dispatchEvent(keyEvent('KeyG', false, true));
        expect(input.consume().sasMode).toBeNull();
    });

    it('maps V to the maneuver vector SAS mode without throttle', () => {
        const input = new Input();
        const target = new EventTarget();
        input.attach(target as unknown as Window);
        target.dispatchEvent(keyEvent('KeyV'));
        const command = input.consume();
        expect(command.sasMode).toBe('maneuver');
        expect(command.throttleUp).toBe(false);
    });
});
