import { RGBA, RGBAUtil } from '../colour';

export interface SimpleVec3 {
    x: number;
    y: number;
    z: number;
}

export interface TriSatData {
    ax: number; ay: number; az: number;
    bx: number; by: number; bz: number;
    cx: number; cy: number; cz: number;
    // Edges f0 = b - a, f1 = c - b, f2 = a - c
    f0x: number; f0y: number; f0z: number;
    f1x: number; f1y: number; f1z: number;
    f2x: number; f2y: number; f2z: number;
    // Precomputed edge vectors from a: ab = b - a (=f0), ac = c - a (=-f2), bc = c - b (=f1)
    abx: number; aby: number; abz: number;
    acx: number; acy: number; acz: number;
    // Triangle normal f0 x f1 and abs sum for box-plane SAT
    nx: number; ny: number; nz: number;
    nAbsSum: number;
    // Unit normal for distance-to-plane early rejection
    unx: number; uny: number; unz: number;
    hasUnitNormal: boolean;
    // Absolute edge component sums for the 9 edge cross-product axes:
    // For axis e x X = (0, ez, -ey), abs sum = |ey| + |ez|
    a0yz: number; a0xz: number; a0xy: number;
    a1yz: number; a1xz: number; a1xy: number;
    a2yz: number; a2xz: number; a2xy: number;
}

export function prepareTriSat(a: SimpleVec3, b: SimpleVec3, c: SimpleVec3): TriSatData {
    const ax = a.x; const ay = a.y; const az = a.z;
    const bx = b.x; const by = b.y; const bz = b.z;
    const cx = c.x; const cy = c.y; const cz = c.z;

    const f0x = bx - ax; const f0y = by - ay; const f0z = bz - az;
    const f1x = cx - bx; const f1y = cy - by; const f1z = cz - bz;
    const f2x = ax - cx; const f2y = ay - cy; const f2z = az - cz;

    const nx = f0y * f1z - f0z * f1y;
    const ny = f0z * f1x - f0x * f1z;
    const nz = f0x * f1y - f0y * f1x;
    const nAbsSum = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);

    const nLenSq = nx * nx + ny * ny + nz * nz;
    let unx = 0; let uny = 0; let unz = 0;
    let hasUnitNormal = false;
    if (nLenSq > 1e-12) {
        const invLen = 1.0 / Math.sqrt(nLenSq);
        unx = nx * invLen;
        uny = ny * invLen;
        unz = nz * invLen;
        hasUnitNormal = true;
    }

    const absF0x = Math.abs(f0x); const absF0y = Math.abs(f0y); const absF0z = Math.abs(f0z);
    const absF1x = Math.abs(f1x); const absF1y = Math.abs(f1y); const absF1z = Math.abs(f1z);
    const absF2x = Math.abs(f2x); const absF2y = Math.abs(f2y); const absF2z = Math.abs(f2z);

    return {
        ax, ay, az,
        bx, by, bz,
        cx, cy, cz,
        f0x, f0y, f0z,
        f1x, f1y, f1z,
        f2x, f2y, f2z,
        abx: f0x, aby: f0y, abz: f0z,
        acx: cx - ax, acy: cy - ay, acz: cz - az,
        nx, ny, nz,
        nAbsSum,
        unx, uny, unz,
        hasUnitNormal,
        a0yz: absF0y + absF0z, a0xz: absF0x + absF0z, a0xy: absF0x + absF0y,
        a1yz: absF1y + absF1z, a1xz: absF1x + absF1z, a1xy: absF1x + absF1y,
        a2yz: absF2y + absF2z, a2xz: absF2x + absF2z, a2xy: absF2x + absF2y,
    };
}

function testEdgeCrossAxes(
    v0x: number, v0y: number, v0z: number,
    v1x: number, v1y: number, v1z: number,
    v2x: number, v2y: number, v2z: number,
    ex: number, ey: number, ez: number,
    aYZ: number, aXZ: number, aXY: number,
    rEps: number,
    halfSize: number,
): boolean {
    // Axis = e x (1,0,0) = (0, ez, -ey)
    let p0 = v0y * ez - v0z * ey;
    let p1 = v1y * ez - v1z * ey;
    let p2 = v2y * ez - v2z * ey;
    let r = halfSize * aYZ + 1e-6;
    if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;

    // Axis = e x (0,1,0) = (-ez, 0, ex)
    p0 = -v0x * ez + v0z * ex;
    p1 = -v1x * ez + v1z * ex;
    p2 = -v2x * ez + v2z * ex;
    r = halfSize * aXZ + 1e-6;
    if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;

    // Axis = e x (0,0,1) = (ey, -ex, 0)
    p0 = v0x * ey - v0y * ex;
    p1 = v1x * ey - v1y * ex;
    p2 = v2x * ey - v2y * ex;
    r = halfSize * aXY + rEps;
    if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;

    return true;
}

/**
 * Zero-allocation Akenine-Möller Triangle-AABB SAT check using precomputed triangle data.
 */
export function triSatIntersectsBoxPrecomputed(
    sat: TriSatData,
    cx: number,
    cy: number,
    cz: number,
    halfSize = 0.5,
): boolean {
    const v0x = sat.ax - cx; const v0y = sat.ay - cy; const v0z = sat.az - cz;
    const v1x = sat.bx - cx; const v1y = sat.by - cy; const v1z = sat.bz - cz;
    const v2x = sat.cx - cx; const v2y = sat.cy - cy; const v2z = sat.cz - cz;

    const bound = halfSize + 1e-6;

    // 1. AABB face normals
    if (Math.min(v0x, v1x, v2x) > bound || Math.max(v0x, v1x, v2x) < -bound) return false;
    if (Math.min(v0y, v1y, v2y) > bound || Math.max(v0y, v1y, v2y) < -bound) return false;
    if (Math.min(v0z, v1z, v2z) > bound || Math.max(v0z, v1z, v2z) < -bound) return false;

    // 2. Triangle plane normal
    const p0 = v0x * sat.nx + v0y * sat.ny + v0z * sat.nz;
    const p1 = v1x * sat.nx + v1y * sat.ny + v1z * sat.nz;
    const p2 = v2x * sat.nx + v2y * sat.ny + v2z * sat.nz;
    const rPlane = halfSize * sat.nAbsSum + 1e-6;
    if (Math.min(p0, p1, p2) > rPlane || Math.max(p0, p1, p2) < -rPlane) return false;

    // 3. 9 edge cross-product separating axes
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, sat.f0x, sat.f0y, sat.f0z, sat.a0yz, sat.a0xz, sat.a0xy, 1e-6, halfSize)) return false;
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, sat.f1x, sat.f1y, sat.f1z, sat.a1yz, sat.a1xz, sat.a1xy, 1e-6, halfSize)) return false;
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, sat.f2x, sat.f2y, sat.f2z, sat.a2yz, sat.a2xz, sat.a2xy, 1e-6, halfSize)) return false;

    return true;
}

/**
 * Zero-allocation Akenine-Möller Triangle-AABB SAT check for standalone calls.
 */
export function triangleIntersectsAabbCoords(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    boxX: number, boxY: number, boxZ: number,
    halfSize = 0.5,
): boolean {
    const v0x = ax - boxX; const v0y = ay - boxY; const v0z = az - boxZ;
    const v1x = bx - boxX; const v1y = by - boxY; const v1z = bz - boxZ;
    const v2x = cx - boxX; const v2y = cy - boxY; const v2z = cz - boxZ;

    const bound = halfSize + 1e-6;
    if (Math.min(v0x, v1x, v2x) > bound || Math.max(v0x, v1x, v2x) < -bound) return false;
    if (Math.min(v0y, v1y, v2y) > bound || Math.max(v0y, v1y, v2y) < -bound) return false;
    if (Math.min(v0z, v1z, v2z) > bound || Math.max(v0z, v1z, v2z) < -bound) return false;

    const f0x = v1x - v0x; const f0y = v1y - v0y; const f0z = v1z - v0z;
    const f1x = v2x - v1x; const f1y = v2y - v1y; const f1z = v2z - v1z;

    const nx = f0y * f1z - f0z * f1y;
    const ny = f0z * f1x - f0x * f1z;
    const nz = f0x * f1y - f0y * f1x;
    const np0 = v0x * nx + v0y * ny + v0z * nz;
    const np1 = v1x * nx + v1y * ny + v1z * nz;
    const np2 = v2x * nx + v2y * ny + v2z * nz;
    const rPlane = halfSize * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz)) + 1e-6;
    if (Math.min(np0, np1, np2) > rPlane || Math.max(np0, np1, np2) < -rPlane) return false;

    const f2x = v0x - v2x; const f2y = v0y - v2y; const f2z = v0z - v2z;
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, f0x, f0y, f0z, Math.abs(f0y) + Math.abs(f0z), Math.abs(f0x) + Math.abs(f0z), Math.abs(f0x) + Math.abs(f0y), 1e-6, halfSize)) return false;
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, f1x, f1y, f1z, Math.abs(f1y) + Math.abs(f1z), Math.abs(f1x) + Math.abs(f1z), Math.abs(f1x) + Math.abs(f1y), 1e-6, halfSize)) return false;
    if (!testEdgeCrossAxes(v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z, f2x, f2y, f2z, Math.abs(f2y) + Math.abs(f2z), Math.abs(f2x) + Math.abs(f2z), Math.abs(f2x) + Math.abs(f2y), 1e-6, halfSize)) return false;

    return true;
}

/**
 * Exact Akenine-Möller Triangle-AABB Separating Axis Theorem intersection test.
 * Guarantees thin walls, sharp spikes, and grazing triangles never drop voxels.
 */
export function triangleIntersectsAabb(
    a: SimpleVec3,
    b: SimpleVec3,
    c: SimpleVec3,
    boxCenter: SimpleVec3,
    halfSize = 0.5,
): boolean {
    return triangleIntersectsAabbCoords(
        a.x, a.y, a.z,
        b.x, b.y, b.z,
        c.x, c.y, c.z,
        boxCenter.x, boxCenter.y, boxCenter.z,
        halfSize,
    );
}

/**
 * Zero-allocation Voronoi-region closest point on triangle (a, b, c) to query point (px, py, pz).
 * Writes result into `out`.
 */
export function closestPointOnTriangleCoords(
    px: number, py: number, pz: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    out: SimpleVec3,
): void {
    const abx = bx - ax; const aby = by - ay; const abz = bz - az;
    const acx = cx - ax; const acy = cy - ay; const acz = cz - az;
    const apx = px - ax; const apy = py - ay; const apz = pz - az;

    const d1 = abx * apx + aby * apy + abz * apz;
    const d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) {
        out.x = ax; out.y = ay; out.z = az;
        return;
    }

    const bpx = px - bx; const bpy = py - by; const bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) {
        out.x = bx; out.y = by; out.z = bz;
        return;
    }

    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3);
        out.x = ax + v * abx;
        out.y = ay + v * aby;
        out.z = az + v * abz;
        return;
    }

    const cpx = px - cx; const cpy = py - cy; const cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) {
        out.x = cx; out.y = cy; out.z = cz;
        return;
    }

    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
        const w = d2 / (d2 - d6);
        out.x = ax + w * acx;
        out.y = ay + w * acy;
        out.z = az + w * acz;
        return;
    }

    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        out.x = bx + w * (cx - bx);
        out.y = by + w * (cy - by);
        out.z = bz + w * (cz - bz);
        return;
    }

    const denom = 1.0 / (va + vb + vc);
    const v = vb * denom;
    const w = vc * denom;
    out.x = ax + abx * v + acx * w;
    out.y = ay + aby * v + acy * w;
    out.z = az + abz * v + acz * w;
}

/**
 * Exact Voronoi-region closest point on triangle (a, b, c) to query point p.
 */
export function closestPointOnTriangle(p: SimpleVec3, a: SimpleVec3, b: SimpleVec3, c: SimpleVec3): SimpleVec3 {
    const out: SimpleVec3 = { x: 0, y: 0, z: 0 };
    closestPointOnTriangleCoords(
        p.x, p.y, p.z,
        a.x, a.y, a.z,
        b.x, b.y, b.z,
        c.x, c.y, c.z,
        out,
    );
    return out;
}

export interface ScanlineCrossing {
    coord: number;
    colour: RGBA;
}

/**
 * Given sorted/unsorted ray crossings along a single scanline axis, deduplicates
 * near-coincident seams and extracts interior [enter, exit] spans.
 */
export function buildSolidIntervalsFromCrossings(crossings: ScanlineCrossing[]): Array<{
    start: number;
    end: number;
    entryColour: RGBA;
    exitColour: RGBA;
}> {
    if (crossings.length < 2) {
        return [];
    }

    const sorted = crossings.slice().sort((a, b) => a.coord - b.coord);
    const merged: ScanlineCrossing[] = [];
    for (let i = 0; i < sorted.length; ++i) {
        const cur = sorted[i];
        if (merged.length > 0 && Math.abs(cur.coord - merged[merged.length - 1].coord) < 1e-3) {
            continue;
        }
        merged.push(cur);
    }

    const pairLimit = merged.length - (merged.length % 2);
    const intervals: Array<{ start: number; end: number; entryColour: RGBA; exitColour: RGBA }> = [];
    for (let i = 0; i + 1 < pairLimit; i += 2) {
        const a = merged[i];
        const b = merged[i + 1];
        const start = Math.round(a.coord);
        const end = Math.round(b.coord);
        if (end >= start) {
            intervals.push({
                start,
                end,
                entryColour: a.colour,
                exitColour: b.colour,
            });
        }
    }
    return intervals;
}

export function interpolateSpanColour(entry: RGBA, exit: RGBA, t: number): RGBA {
    return RGBAUtil.lerpLinear(entry, exit, Math.max(0, Math.min(1, t)));
}

/**
 * Computes squared Euclidean distance from (px, py, pz) to closest point on triangle (a, b, c)
 * and writes closest point to `outClosest` without allocations.
 */
export function distanceSquaredToTriangleCoords(
    px: number, py: number, pz: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    outClosest: SimpleVec3,
): number {
    closestPointOnTriangleCoords(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, outClosest);
    const dx = outClosest.x - px;
    const dy = outClosest.y - py;
    const dz = outClosest.z - pz;
    return dx * dx + dy * dy + dz * dz;
}

/**
 * Computes the closest point on triangle (a, b, c) and squared Euclidean distance from query point p.
 */
export function distanceSquaredToTriangle(
    p: SimpleVec3,
    a: SimpleVec3,
    b: SimpleVec3,
    c: SimpleVec3,
): { distSq: number; closest: SimpleVec3 } {
    const closest: SimpleVec3 = { x: 0, y: 0, z: 0 };
    const distSq = distanceSquaredToTriangleCoords(
        p.x, p.y, p.z,
        a.x, a.y, a.z,
        b.x, b.y, b.z,
        c.x, c.y, c.z,
        closest,
    );
    return { distSq, closest };
}

const SUB_VOXEL_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
    [-0.25, -0.25, -0.25],
    [0.25, -0.25, -0.25],
    [-0.25, 0.25, -0.25],
    [0.25, 0.25, -0.25],
    [-0.25, -0.25, 0.25],
    [0.25, -0.25, 0.25],
    [-0.25, 0.25, 0.25],
    [0.25, 0.25, 0.25],
];

/**
 * Evaluates 2x2x2 sub-voxel occupancy of precomputed triangle inside unit voxel cell centered at `(gx, gy, gz)`.
 * Zero allocations.
 */
export function evaluateSubVoxelCoveragePrecomputed(
    sat: TriSatData,
    gx: number,
    gy: number,
    gz: number,
): number {
    let mask = 0;
    for (let i = 0; i < 8; ++i) {
        const off = SUB_VOXEL_OFFSETS[i];
        if (triSatIntersectsBoxPrecomputed(sat, gx + off[0], gy + off[1], gz + off[2], 0.25)) {
            mask |= (1 << i);
        }
    }
    return mask;
}

/**
 * Evaluates 2x2x2 sub-voxel occupancy of triangle (a, b, c) inside unit voxel cell centered at `boxCenter`.
 * Returns an 8-bit bitmask (bits 0..7) indicating which sub-voxels intersect the triangle.
 */
export function evaluateSubVoxelCoverage(
    a: SimpleVec3,
    b: SimpleVec3,
    c: SimpleVec3,
    boxCenter: SimpleVec3,
): number {
    let mask = 0;
    for (let i = 0; i < 8; ++i) {
        const off = SUB_VOXEL_OFFSETS[i];
        if (triangleIntersectsAabbCoords(
            a.x, a.y, a.z,
            b.x, b.y, b.z,
            c.x, c.y, c.z,
            boxCenter.x + off[0],
            boxCenter.y + off[1],
            boxCenter.z + off[2],
            0.25,
        )) {
            mask |= (1 << i);
        }
    }
    return mask;
}

const POPCOUNT_8 = new Uint8Array(256);
for (let i = 0; i < 256; ++i) {
    let v = i;
    let c = 0;
    while (v !== 0) {
        v &= v - 1;
        ++c;
    }
    POPCOUNT_8[i] = c;
}

export function countMaskBits8(mask: number): number {
    return POPCOUNT_8[mask & 0xff];
}
