import { describe, it, expect } from 'vitest';
import { bodyColor } from '../../src/render/appearance';
import type { Body } from '../../src/sim/body';

const mk = (kind: Body['kind'], color?: number): Body => ({
    id: 'x',
    name: 'X',
    kind,
    mu: 1,
    radius: 1,
    parent: null,
    orbit: null,
    spin: 0,
    atmosphere: null,
    appearance: color === undefined ? undefined : { color },
});

describe('bodyColor', () => {
    it('explicit appearance wins', () => {
        expect(bodyColor(mk('planet', 0x6b8f3a))).toBe(0x6b8f3a);
    });
    it('defaults by kind', () => {
        expect(bodyColor(mk('star'))).toBe(0xffdd66);
        expect(bodyColor(mk('planet'))).toBe(0x7f9fc4);
        expect(bodyColor(mk('moon'))).toBe(0x9a9a9a);
    });
});
