import type { Body, BodyKind } from '../sim/body';

const DEFAULT_COLORS: Record<BodyKind, number> = {
    star: 0xffdd66,
    planet: 0x7f9fc4,
    moon: 0x9a9a9a,
};

export function bodyColor(body: Body): number {
    return body.appearance?.color ?? DEFAULT_COLORS[body.kind];
}
