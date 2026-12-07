import { defineConfig } from 'vitest/config';

export default defineConfig({
    // GitHub Pages serves this repo from https://a2leexx.github.io/spacesim/, so
    // assets must be referenced under that sub-path.
    base: '/spacesim/',
    test: {
        environment: 'node',
        include: ['tests/**/*.test.ts'],
    },
});
