import { describe, it, expect } from 'vitest';
import { distantBodies } from '../../src/render/bodiesView';
import { createUniverseWorld } from '../../src/content/world';

const world = createUniverseWorld();

describe('distantBodies', () => {
    it('excludes stars and the central body', () => {
        const ids = distantBodies(world, '1a').map((b) => b.id);
        expect(ids).toContain('1b');
        expect(ids).toContain('1c');
        expect(ids).toContain('1a-1');
        expect(ids).toContain('2a');
        expect(ids).not.toContain('1a');
        expect(ids).not.toContain('star1');
        expect(ids).not.toContain('star2');
    });

    it('follows the central body when it changes', () => {
        const ids = distantBodies(world, '1b').map((b) => b.id);
        expect(ids).toContain('1a');
        expect(ids).not.toContain('1b');
    });
});
