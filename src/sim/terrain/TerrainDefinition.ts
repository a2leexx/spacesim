export const TERRAIN_DEFINITION = {
    padRadius: 500,
    oceanPadHeight: 150,
    plains: {
        amplitude: 150,
        octaves: 4,
        seedOffset: 1009,
    },
    mountains: {
        amplitude: 6000,
        octaves: 5,
        seedOffset: 2017,
        ridgeBase: 0.08,
        plainAttenuation: 0.6,
    },
    biome: {
        frequency: 1 / 300000,
        octaves: 3,
        maskLow: 0.45,
        maskHigh: 0.8,
    },
    continents: {
        frequency: 1 / 900000,
        octaves: 4,
        seedOffset: 3019,
        maskLow: 0.48,
        maskHigh: 0.56,
        oceanFloor: -3500,
        continentalPlateau: 600,
    },
    warp: {
        frequency: 1 / 300000,
        amplitude: 300000,
        octaves: 3,
        seedOffsets: [11, 23, 37],
    },
    terrainFrequency: 1 / 8000,
    octaveSeedStep: 101,
} as const;

export const PERMUTATION_ROWS = {
    biome: 0,
    warp: [3, 6, 9],
    plains: 12,
    mountains: 16,
    continents: 21,
} as const;

export const PERMUTATION_ROW_SEEDS = [
    ...Array.from(
        { length: TERRAIN_DEFINITION.biome.octaves },
        (_, i) => i * TERRAIN_DEFINITION.octaveSeedStep
    ),
    ...TERRAIN_DEFINITION.warp.seedOffsets.flatMap((base) =>
        Array.from(
            { length: TERRAIN_DEFINITION.warp.octaves },
            (_, i) => base + i * TERRAIN_DEFINITION.octaveSeedStep
        )
    ),
    ...Array.from(
        { length: TERRAIN_DEFINITION.plains.octaves },
        (_, i) => TERRAIN_DEFINITION.plains.seedOffset + i * TERRAIN_DEFINITION.octaveSeedStep
    ),
    ...Array.from(
        { length: TERRAIN_DEFINITION.mountains.octaves },
        (_, i) => TERRAIN_DEFINITION.mountains.seedOffset + i * TERRAIN_DEFINITION.octaveSeedStep
    ),
    ...Array.from(
        { length: TERRAIN_DEFINITION.continents.octaves },
        (_, i) => TERRAIN_DEFINITION.continents.seedOffset + i * TERRAIN_DEFINITION.octaveSeedStep
    ),
] as const;
