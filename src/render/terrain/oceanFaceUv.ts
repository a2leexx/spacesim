export type Vec3Tuple = readonly [number, number, number];

// Half-width (in dominant/secondary component gap of the unit direction) of the
// two-face blend band along cube edges. Weight at the edge itself is 0.5 so both
// adjacent leaves compute the identical blended value on the boundary.
export const OCEAN_FACE_SEAM_SPAN = 0.015;

// Mirrors faceNormal() and faceAxes() in CUBE_GLSL; t x b = n holds on all 6 faces.
export const OCEAN_FACE_BASES: readonly {
    n: Vec3Tuple;
    t: Vec3Tuple;
    b: Vec3Tuple;
}[] = [
    { n: [1, 0, 0], t: [0, 0, -1], b: [0, 1, 0] },
    { n: [-1, 0, 0], t: [0, 0, 1], b: [0, 1, 0] },
    { n: [0, 1, 0], t: [1, 0, 0], b: [0, 0, -1] },
    { n: [0, -1, 0], t: [1, 0, 0], b: [0, 0, 1] },
    { n: [0, 0, 1], t: [1, 0, 0], b: [0, 1, 0] },
    { n: [0, 0, -1], t: [-1, 0, 0], b: [0, 1, 0] },
];

const dot3 = (a: Vec3Tuple, b: Vec3Tuple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function faceMappingLocal(
    dUnit: Vec3Tuple,
    face: number,
    oceanRadius: number,
    tileMeters: number
): { uv: [number, number]; uVec: [number, number, number]; vVec: [number, number, number] } {
    const { n, t, b } = OCEAN_FACE_BASES[face];
    const c = Math.max(dot3(dUnit, n), 0.2);
    const su = dot3(dUnit, t) / c;
    const sv = dot3(dUnit, b) / c;
    const tu: [number, number, number] = [
        t[0] - dUnit[0] * dot3(dUnit, t),
        t[1] - dUnit[1] * dot3(dUnit, t),
        t[2] - dUnit[2] * dot3(dUnit, t),
    ];
    const tv: [number, number, number] = [
        b[0] - dUnit[0] * dot3(dUnit, b),
        b[1] - dUnit[1] * dot3(dUnit, b),
        b[2] - dUnit[2] * dot3(dUnit, b),
    ];
    const scale = tileMeters * c;
    return {
        uv: [(su * oceanRadius) / tileMeters, (sv * oceanRadius) / tileMeters],
        uVec: [scale * tu[0], scale * tu[1], scale * tu[2]],
        vVec: [scale * tv[0], scale * tv[1], scale * tv[2]],
    };
}

// View/local space surface gradient for a normal-map slope (rise over run) sampled
// in UV space, mapped through the dual of the per-tile metric vectors.
export function faceSlopeGradientLocal(
    slopeUV: readonly [number, number],
    uVec: Vec3Tuple,
    vVec: Vec3Tuple,
    tileMeters: number
): [number, number, number] {
    const g00 = dot3(uVec, uVec);
    const g01 = dot3(uVec, vVec);
    const g11 = dot3(vVec, vVec);
    const det = Math.max(g00 * g11 - g01 * g01, 1e-6);
    const kU = (tileMeters * slopeUV[0]) / det;
    const kV = (tileMeters * slopeUV[1]) / det;
    return [
        kU * (g11 * uVec[0] - g01 * vVec[0]) + kV * (-g01 * uVec[0] + g00 * vVec[0]),
        kU * (g11 * uVec[1] - g01 * vVec[1]) + kV * (-g01 * uVec[1] + g00 * vVec[1]),
        kU * (g11 * uVec[2] - g01 * vVec[2]) + kV * (-g01 * uVec[2] + g00 * vVec[2]),
    ];
}

const vec3Lit = (v: Vec3Tuple): string =>
    `vec3(${v[0].toFixed(6)}, ${v[1].toFixed(6)}, ${v[2].toFixed(6)})`;

export function oceanFaceUvGLSL(tileMeters: number): string {
    const branchVec = (getter: (b: (typeof OCEAN_FACE_BASES)[number]) => Vec3Tuple) =>
        OCEAN_FACE_BASES.map((b, i) => `    if (face == ${i}) return ${vec3Lit(getter(b))};`).join(
            '\n'
        );
    return /* glsl */ `
vec3 oceanFaceNormalF(int face) {
${branchVec((b) => b.n)}
    return vec3(0.0, 0.0, -1.0);
}
vec3 oceanFaceTangentTF(int face) {
${branchVec((b) => b.t)}
    return vec3(-1.0, 0.0, 0.0);
}
vec3 oceanFaceTangentBF(int face) {
${branchVec((b) => b.b)}
    return vec3(0.0, 1.0, 0.0);
}
int oceanDominantFaceF(vec3 d) {
    vec3 a = abs(d);
    if (a.x >= a.y && a.x >= a.z) return d.x >= 0.0 ? 0 : 1;
    if (a.y >= a.x && a.y >= a.z) return d.y >= 0.0 ? 2 : 3;
    return d.z >= 0.0 ? 4 : 5;
}
int oceanFaceForAxisF(vec3 d, int axis) {
    if (axis == 0) return d.x >= 0.0 ? 0 : 1;
    if (axis == 1) return d.y >= 0.0 ? 2 : 3;
    return d.z >= 0.0 ? 4 : 5;
}
void oceanFaceMappingF(vec3 d, float oceanRadius, int face, mat3 localToView, out vec2 uv, out vec3 uView, out vec3 vView) {
    vec3 nf = oceanFaceNormalF(face);
    vec3 tf = oceanFaceTangentTF(face);
    vec3 bf = oceanFaceTangentBF(face);
    float c = max(dot(d, nf), 0.2);
    float su = dot(d, tf) / c;
    float sv = dot(d, bf) / c;
    uv = vec2(su, sv) * (oceanRadius / ${tileMeters.toFixed(4)});
    vec3 tu = tf - d * dot(d, tf);
    vec3 tv = bf - d * dot(d, bf);
    float scale = ${tileMeters.toFixed(4)} * c;
    uView = localToView * (scale * tu);
    vView = localToView * (scale * tv);
}
vec3 oceanFaceSlopeGradF(vec2 slopeUV, vec3 uView, vec3 vView) {
    float g00 = dot(uView, uView);
    float g01 = dot(uView, vView);
    float g11 = dot(vView, vView);
    float det = max(g00 * g11 - g01 * g01, 1e-6);
    vec3 uStar = (g11 * uView - g01 * vView) / det;
    vec3 vStar = (-g01 * uView + g00 * vView) / det;
    return ${tileMeters.toFixed(4)} * (slopeUV.x * uStar + slopeUV.y * vStar);
}
`;
}
