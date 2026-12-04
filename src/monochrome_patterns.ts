import { getDefaultStorage, IStorageLike } from './palette_presets';
import { encodeVoxelKey } from './voxel_edit_engine';

export type TColourToneMode = 'normal' | 'grayscale' | 'monochrome';

export const BUILTIN_MONOCHROME_PATTERN_IDS = [
    'circles',
    'dots',
    'stripes',
    'hstripes',
    'vstripes',
    'crosshatch',
    'waves',
    'diamonds',
    'squares',
    'hexagons',
    'checker',
    'bricks',
    'chevron',
    'rings',
    'plus',
    'noise',
    'bayer4',
    'spiral',
    'weave',
    'scales',
    'triangles',
    'starburst',
    'plaid',
    'woodgrain',
    'stipple',
    'zigzag_v',
    'concentric_sq',
    'radial_rays',
    'polka_inv',
    'ripple_xy',
    'truchet',
    'halftone_soft',
] as const;

export type TBuiltinMonochromePatternId = (typeof BUILTIN_MONOCHROME_PATTERN_IDS)[number];
export type TMonochromePatternId = TBuiltinMonochromePatternId | string;
export type TMonochromeProjection = 'auto' | 'xy' | 'xz' | 'zy';

export interface IMonochromePatternSpec {
    id: TBuiltinMonochromePatternId;
    size: number;
    nearest: boolean;
    defaultTilePx: number;
}

export interface ICustomMonochromePattern {
    id: string;
    name: string;
    sourceBuiltinId?: TBuiltinMonochromePatternId;
    customGrid?: number[];
    size: number;
    nearest: boolean;
    defaultTilePx: number;
    inverted?: boolean;
    scale?: number;
    rotationDeg?: number;
    contrast?: number;
    brightness?: number;
    projection?: TMonochromeProjection;
}

export interface IMonochromeSettings {
    patternId: TMonochromePatternId;
    scale: number;
    rotationDeg: number;
    contrast: number;
    brightness: number;
    projection: TMonochromeProjection;
}

export interface IMonochromeAssignSnapshot extends IMonochromeSettings {
    patternBytes?: number[];
    patternSize: number;
    patternNearest: boolean;
    patternDefaultTilePx: number;
    use3DNoise: boolean;
}

export interface IVoxelBoundsLike {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

export const CUSTOM_MONO_PATTERN_PREFIX = 'custom_mono:';
export const CUSTOM_MONO_PATTERNS_STORAGE_KEY = 'ots_custom_mono_patterns_v1';

export const MONOCHROME_PATTERN_SPECS: readonly IMonochromePatternSpec[] = [
    { id: 'circles', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'dots', size: 8, nearest: true, defaultTilePx: 16 },
    { id: 'stripes', size: 128, nearest: false, defaultTilePx: 14 },
    { id: 'hstripes', size: 128, nearest: false, defaultTilePx: 14 },
    { id: 'vstripes', size: 128, nearest: false, defaultTilePx: 14 },
    { id: 'crosshatch', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'waves', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'diamonds', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'squares', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'hexagons', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'checker', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'bricks', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'chevron', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'rings', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'plus', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'noise', size: 64, nearest: true, defaultTilePx: 96 },
    { id: 'bayer4', size: 4, nearest: true, defaultTilePx: 14 },
    { id: 'spiral', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'weave', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'scales', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'triangles', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'starburst', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'plaid', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'woodgrain', size: 128, nearest: false, defaultTilePx: 24 },
    { id: 'stipple', size: 64, nearest: true, defaultTilePx: 48 },
    { id: 'zigzag_v', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'concentric_sq', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'radial_rays', size: 128, nearest: false, defaultTilePx: 20 },
    { id: 'polka_inv', size: 128, nearest: false, defaultTilePx: 18 },
    { id: 'ripple_xy', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'truchet', size: 128, nearest: false, defaultTilePx: 22 },
    { id: 'halftone_soft', size: 128, nearest: false, defaultTilePx: 18 },
];

const BAYER_8X8: readonly number[] = [
    0, 32, 8, 40, 2, 34, 10, 42,
    48, 16, 56, 24, 50, 18, 58, 26,
    12, 44, 4, 36, 14, 46, 6, 38,
    60, 28, 52, 20, 62, 30, 54, 22,
    3, 35, 11, 43, 1, 33, 9, 41,
    51, 19, 59, 27, 49, 17, 57, 25,
    15, 47, 7, 39, 13, 45, 5, 37,
    63, 31, 55, 23, 61, 29, 53, 21,
];

const BAYER_4X4: readonly number[] = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
];

const STAGGERED_CENTERS: readonly [number, number][] = [
    [0.0, 0.0],
    [1.0, 0.0],
    [0.0, 1.0],
    [1.0, 1.0],
    [0.5, 0.5],
];

const BUILTIN_SPEC_MAP = new Map<string, IMonochromePatternSpec>(
    MONOCHROME_PATTERN_SPECS.map((s) => [s.id, s]),
);

function clamp01(v: number): number {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function frac(v: number): number {
    return v - Math.floor(v);
}

function toThresholdByte(t01: number): number {
    // Keep strictly within [2..253] so pure black stays black and pure white stays white.
    return Math.round(2 + clamp01(t01) * 251);
}

export function clampThresholdByte(v: number): number {
    if (!Number.isFinite(v)) return 128;
    return Math.max(2, Math.min(253, Math.round(v)));
}

function wrappedDelta(a: number, b: number): number {
    let d = a - b;
    if (d > 0.5) d -= 1.0;
    if (d < -0.5) d += 1.0;
    return d;
}

export function isBuiltinMonochromePatternId(id: string): id is TBuiltinMonochromePatternId {
    return BUILTIN_SPEC_MAP.has(id);
}

export function getMonochromePatternSpec(id: TMonochromePatternId): IMonochromePatternSpec {
    return BUILTIN_SPEC_MAP.get(id) ?? MONOCHROME_PATTERN_SPECS[0];
}

function computeCirclesField(u: number, v: number): number {
    let minDist = 1.0;
    for (let c = 0; c < STAGGERED_CENTERS.length; ++c) {
        const dx = u - STAGGERED_CENTERS[c][0];
        const dy = v - STAGGERED_CENTERS[c][1];
        const d = Math.hypot(dx, dy);
        if (d < minDist) {
            minDist = d;
        }
    }
    return Math.pow(clamp01(minDist / 0.5), 1.3);
}

export function generateMonochromePatternData(id: TMonochromePatternId): Uint8Array {
    const spec = getMonochromePatternSpec(id);
    const resolvedId = spec.id;
    const size = spec.size;
    const data = new Uint8Array(size * size);

    if (resolvedId === 'dots') {
        for (let y = 0; y < size; ++y) {
            for (let x = 0; x < size; ++x) {
                const rank = BAYER_8X8[y * 8 + x];
                data[y * size + x] = toThresholdByte((rank + 0.5) / 64);
            }
        }
        return data;
    }

    if (resolvedId === 'bayer4') {
        for (let y = 0; y < size; ++y) {
            for (let x = 0; x < size; ++x) {
                const rank = BAYER_4X4[y * 4 + x];
                data[y * size + x] = toThresholdByte((rank + 0.5) / 16);
            }
        }
        return data;
    }

    if (resolvedId === 'noise') {
        let state = 0x9e3779b9;
        for (let i = 0; i < data.length; ++i) {
            state = (state + 0x6d2b79f5) | 0;
            let t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            const r01 = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            data[i] = toThresholdByte(r01);
        }
        return data;
    }

    if (resolvedId === 'stipple') {
        // Uniformly jittered 8x8 cell Voronoi stipple field (smooth organic Poisson-like dither)
        const cells = 8;
        const pts: Array<[number, number, number]> = [];
        let state = 0x517cc1b7;
        const nextRand = () => {
            state = (state + 0x6d2b79f5) | 0;
            let t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        for (let cy = 0; cy < cells; ++cy) {
            for (let cx = 0; cx < cells; ++cx) {
                pts.push([
                    (cx + 0.15 + 0.7 * nextRand()) / cells,
                    (cy + 0.15 + 0.7 * nextRand()) / cells,
                    nextRand(),
                ]);
            }
        }
        for (let y = 0; y < size; ++y) {
            const v = (y + 0.5) / size;
            for (let x = 0; x < size; ++x) {
                const u = (x + 0.5) / size;
                let bestDist = 10.0;
                let bestBias = 0.5;
                for (let i = 0; i < pts.length; ++i) {
                    const dx = wrappedDelta(u, pts[i][0]);
                    const dy = wrappedDelta(v, pts[i][1]);
                    const d = Math.hypot(dx, dy);
                    if (d < bestDist) {
                        bestDist = d;
                        bestBias = pts[i][2];
                    }
                }
                const local = clamp01(bestDist * cells * 1.15);
                const rank = clamp01(0.62 * local + 0.38 * bestBias);
                data[y * size + x] = toThresholdByte(rank);
            }
        }
        return data;
    }

    for (let y = 0; y < size; ++y) {
        const v = (y + 0.5) / size;
        for (let x = 0; x < size; ++x) {
            const u = (x + 0.5) / size;
            let thresh = 0.5;

            switch (resolvedId) {
                case 'circles': {
                    thresh = computeCirclesField(u, v);
                    break;
                }
                case 'stripes': {
                    const phase = frac(u + v);
                    thresh = Math.abs(phase - 0.5) * 2.0;
                    break;
                }
                case 'hstripes': {
                    thresh = Math.abs(v - 0.5) * 2.0;
                    break;
                }
                case 'vstripes': {
                    thresh = Math.abs(u - 0.5) * 2.0;
                    break;
                }
                case 'crosshatch': {
                    const diagA = Math.abs(frac(u + v) - 0.5) * 2.0;
                    const diagB = Math.abs(frac(u - v) - 0.5) * 2.0;
                    thresh = Math.min(diagA, 0.35 + 0.65 * diagB);
                    break;
                }
                case 'waves': {
                    const phase = frac(v + 0.18 * Math.sin(2.0 * Math.PI * u));
                    thresh = Math.abs(phase - 0.5) * 2.0;
                    break;
                }
                case 'diamonds': {
                    let minManhattan = 1.0;
                    for (let c = 0; c < STAGGERED_CENTERS.length; ++c) {
                        const d = Math.abs(u - STAGGERED_CENTERS[c][0]) + Math.abs(v - STAGGERED_CENTERS[c][1]);
                        if (d < minManhattan) {
                            minManhattan = d;
                        }
                    }
                    thresh = clamp01(minManhattan / 0.5);
                    break;
                }
                case 'squares': {
                    const d = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2.0;
                    thresh = Math.pow(clamp01(d), 1.15);
                    break;
                }
                case 'hexagons': {
                    let minHex = 10.0;
                    for (let c = 0; c < STAGGERED_CENTERS.length; ++c) {
                        const dx = Math.abs(u - STAGGERED_CENTERS[c][0]);
                        const dy = Math.abs(v - STAGGERED_CENTERS[c][1]);
                        const hexD = Math.max(dx, dx * 0.5 + dy * 0.8660254);
                        if (hexD < minHex) {
                            minHex = hexD;
                        }
                    }
                    thresh = clamp01(minHex / 0.5);
                    break;
                }
                case 'checker': {
                    const cx = frac(u * 2.0);
                    const cy = frac(v * 2.0);
                    const cellParity = (Math.floor(u * 2.0) + Math.floor(v * 2.0)) & 1;
                    const cellDist = Math.max(Math.abs(cx - 0.5), Math.abs(cy - 0.5)) * 2.0;
                    thresh = cellParity === 0 ? 0.5 * cellDist : 1.0 - 0.5 * cellDist;
                    break;
                }
                case 'bricks': {
                    const row = Math.floor(v * 2.0);
                    const ly = frac(v * 2.0);
                    const lx = frac(u + (row === 1 ? 0.5 : 0.0));
                    const dCenter = Math.max(Math.abs(lx - 0.5) * 1.0, Math.abs(ly - 0.5) * 1.45);
                    thresh = clamp01(dCenter / 0.725);
                    break;
                }
                case 'chevron': {
                    const triU = Math.abs(frac(u) - 0.5) * 2.0;
                    const phase = frac(v + 0.35 * triU);
                    thresh = Math.abs(phase - 0.5) * 2.0;
                    break;
                }
                case 'rings': {
                    const dx = wrappedDelta(u, 0.5);
                    const dy = wrappedDelta(v, 0.5);
                    const r = Math.min(1.0, Math.hypot(dx, dy) / 0.5);
                    const wave = 0.5 + 0.5 * Math.cos(r * Math.PI * 4.0);
                    thresh = clamp01(0.38 * r + 0.62 * wave);
                    break;
                }
                case 'plus': {
                    const dx = Math.abs(wrappedDelta(u, 0.5));
                    const dy = Math.abs(wrappedDelta(v, 0.5));
                    const armH = Math.max(dx * 1.75, dy * 3.0);
                    const armV = Math.max(dy * 1.75, dx * 3.0);
                    thresh = clamp01(Math.min(armH, armV));
                    break;
                }
                case 'spiral': {
                    const dx = wrappedDelta(u, 0.5);
                    const dy = wrappedDelta(v, 0.5);
                    const r = Math.min(1.0, Math.hypot(dx, dy) / 0.5);
                    const theta = Math.atan2(dy, dx) / (2.0 * Math.PI);
                    const armPhase = Math.abs(frac(theta + r * 1.8) - 0.5) * 2.0;
                    thresh = clamp01(0.28 * r + 0.72 * armPhase);
                    break;
                }
                case 'weave': {
                    const qx = Math.floor(u * 2.0);
                    const qy = Math.floor(v * 2.0);
                    const lx = frac(u * 2.0);
                    const ly = frac(v * 2.0);
                    const horizontalTop = ((qx + qy) & 1) === 0;
                    const primary = horizontalTop ? Math.abs(ly - 0.5) * 2.0 : Math.abs(lx - 0.5) * 2.0;
                    const secondary = horizontalTop ? Math.abs(lx - 0.5) * 2.0 : Math.abs(ly - 0.5) * 2.0;
                    thresh = clamp01(0.76 * primary + 0.24 * secondary);
                    break;
                }
                case 'scales': {
                    const row = Math.floor(v * 2.0);
                    const ly = frac(v * 2.0);
                    const lx = frac(u * 2.0 + (row === 1 ? 0.5 : 0.0));
                    const dCurr = Math.hypot(lx - 0.5, ly - 0.2);
                    const dNext = Math.hypot(wrappedDelta(lx, 0.0), ly - 1.2);
                    const dMin = Math.min(dCurr, dNext);
                    thresh = clamp01(dMin / 0.65);
                    break;
                }
                case 'triangles': {
                    const gx = u * 2.0;
                    const gy = v * 2.0;
                    const fx = frac(gx);
                    const fy = frac(gy);
                    const cellParity = (Math.floor(gx) + Math.floor(gy)) & 1;
                    const a = cellParity === 0 ? fx : 1.0 - fx;
                    const b = fy;
                    const distFromEdge = b >= a ?
                        Math.min(a, 1.0 - b, (b - a) * Math.SQRT1_2) :
                        Math.min(b, 1.0 - a, (a - b) * Math.SQRT1_2);
                    const maxInradius = 1.0 / (2.0 + Math.SQRT2);
                    const uInner = clamp01(distFromEdge / maxInradius);
                    const fromCenter = 1.0 - uInner;
                    thresh = clamp01(fromCenter * fromCenter);
                    break;
                }
                case 'starburst': {
                    const dx = Math.abs(wrappedDelta(u, 0.5));
                    const dy = Math.abs(wrappedDelta(v, 0.5));
                    const dAxis = Math.min(Math.max(dx * 1.45, dy * 3.6), Math.max(dy * 1.45, dx * 3.6));
                    const dDiag = Math.max(dx + dy, Math.abs(dx - dy) * 2.4) * 0.95;
                    thresh = clamp01(Math.min(dAxis, dDiag) * 1.35);
                    break;
                }
                case 'plaid': {
                    const bandA = Math.abs(frac(u * 2.0) - 0.5) * 2.0;
                    const bandB = Math.abs(frac(v * 2.0) - 0.5) * 2.0;
                    const fine = Math.abs(frac(u * 4.0 + v * 4.0) - 0.5) * 2.0;
                    thresh = clamp01(0.42 * bandA + 0.42 * bandB + 0.16 * fine);
                    break;
                }
                case 'woodgrain': {
                    const warp = 0.14 * Math.sin(2.0 * Math.PI * v) + 0.06 * Math.cos(4.0 * Math.PI * v);
                    const ring = Math.abs(frac((u + warp) * 3.0) - 0.5) * 2.0;
                    const fiber = Math.abs(frac(u * 6.0 + v) - 0.5) * 2.0;
                    thresh = clamp01(0.8 * ring + 0.2 * fiber);
                    break;
                }
                case 'zigzag_v': {
                    const triV = Math.abs(frac(v) - 0.5) * 2.0;
                    const phase = frac(u + 0.35 * triV);
                    thresh = Math.abs(phase - 0.5) * 2.0;
                    break;
                }
                case 'concentric_sq': {
                    const dx = Math.abs(wrappedDelta(u, 0.5));
                    const dy = Math.abs(wrappedDelta(v, 0.5));
                    const sqR = Math.min(1.0, Math.max(dx, dy) / 0.5);
                    const pulse = 0.5 + 0.5 * Math.cos(sqR * Math.PI * 4.0);
                    thresh = clamp01(0.38 * sqR + 0.62 * pulse);
                    break;
                }
                case 'radial_rays': {
                    const dx = wrappedDelta(u, 0.5);
                    const dy = wrappedDelta(v, 0.5);
                    const r = Math.min(1.0, Math.hypot(dx, dy) / 0.5);
                    const theta = Math.atan2(dy, dx) / (2.0 * Math.PI);
                    const spoke = Math.abs(frac(theta * 8.0) - 0.5) * 2.0;
                    thresh = clamp01(0.68 * spoke + 0.32 * r);
                    break;
                }
                case 'polka_inv': {
                    thresh = 1.0 - computeCirclesField(u, v);
                    break;
                }
                case 'ripple_xy': {
                    const wave = 0.5 + 0.5 * Math.cos(2.0 * Math.PI * u) * Math.cos(2.0 * Math.PI * v);
                    thresh = clamp01(wave);
                    break;
                }
                case 'truchet': {
                    const gx = Math.floor(u * 2.0);
                    const gy = Math.floor(v * 2.0);
                    const lx = frac(u * 2.0);
                    const ly = frac(v * 2.0);
                    const flip = ((gx + gy) & 1) === 1;
                    const ax = flip ? 1.0 - lx : lx;
                    const d0 = Math.abs(Math.hypot(ax, ly) - 0.5);
                    const d1 = Math.abs(Math.hypot(ax - 1.0, ly - 1.0) - 0.5);
                    const band = Math.min(d0, d1) / 0.36;
                    thresh = clamp01(band);
                    break;
                }
                case 'halftone_soft': {
                    let minEl = 10.0;
                    const cos45 = 0.70710678;
                    for (let c = 0; c < STAGGERED_CENTERS.length; ++c) {
                        const dx = u - STAGGERED_CENTERS[c][0];
                        const dy = v - STAGGERED_CENTERS[c][1];
                        const rx = cos45 * (dx - dy);
                        const ry = cos45 * (dx + dy);
                        const d = Math.hypot(rx * 1.18, ry * 0.78);
                        if (d < minEl) {
                            minEl = d;
                        }
                    }
                    thresh = clamp01(minEl / 0.46);
                    break;
                }
            }

            data[y * size + x] = toThresholdByte(thresh);
        }
    }

    return data;
}

function makeMonoSlug(name: string): string {
    const ascii = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9\u0400-\u04ff_-]+/gi, '_')
        .replace(/^_+|_+$/g, '');
    return ascii.length > 0 ? ascii : `pattern_${Date.now()}`;
}

export function normalizeCustomMonochromePattern(raw: unknown): ICustomMonochromePattern | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const obj = raw as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    if (name.length === 0) {
        return null;
    }

    const sourceBuiltinId =
        typeof obj.sourceBuiltinId === 'string' && isBuiltinMonochromePatternId(obj.sourceBuiltinId) ?
            obj.sourceBuiltinId :
            undefined;

    const rawGrid = Array.isArray(obj.customGrid) ?
        obj.customGrid.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) :
        undefined;

    let size = typeof obj.size === 'number' && Number.isFinite(obj.size) ? Math.max(2, Math.min(128, Math.round(obj.size))) : 8;
    let customGrid: number[] | undefined;

    if (rawGrid && rawGrid.length >= 4) {
        const expected = size * size;
        if (rawGrid.length === expected) {
            customGrid = rawGrid.map((v) => clampThresholdByte(v));
        } else {
            const sqrt = Math.round(Math.sqrt(rawGrid.length));
            if (sqrt * sqrt === rawGrid.length && sqrt >= 2) {
                size = sqrt;
                customGrid = rawGrid.map((v) => clampThresholdByte(v));
            }
        }
    }

    if (!customGrid && !sourceBuiltinId) {
        return null;
    }

    if (sourceBuiltinId && !customGrid) {
        size = getMonochromePatternSpec(sourceBuiltinId).size;
    }

    const nearest = typeof obj.nearest === 'boolean' ? obj.nearest : Boolean(customGrid && size <= 32);
    const defaultTilePx = typeof obj.defaultTilePx === 'number' && Number.isFinite(obj.defaultTilePx) ?
        Math.max(4, Math.min(128, Math.round(obj.defaultTilePx))) :
        (sourceBuiltinId ? getMonochromePatternSpec(sourceBuiltinId).defaultTilePx : 18);

    const id = rawId.startsWith(CUSTOM_MONO_PATTERN_PREFIX) ?
        rawId :
        `${CUSTOM_MONO_PATTERN_PREFIX}${makeMonoSlug(name)}`;

    const out: ICustomMonochromePattern = {
        id,
        name,
        size,
        nearest,
        defaultTilePx,
        inverted: typeof obj.inverted === 'boolean' ? obj.inverted : false,
    };

    if (sourceBuiltinId) {
        out.sourceBuiltinId = sourceBuiltinId;
    }
    if (customGrid) {
        out.customGrid = customGrid;
    }
    if (typeof obj.scale === 'number' && Number.isFinite(obj.scale)) {
        out.scale = clampMonoScale(obj.scale);
    }
    if (typeof obj.rotationDeg === 'number' && Number.isFinite(obj.rotationDeg)) {
        out.rotationDeg = clampMonoRotationDeg(obj.rotationDeg);
    }
    if (typeof obj.contrast === 'number' && Number.isFinite(obj.contrast)) {
        out.contrast = clampMonoContrast(obj.contrast);
    }
    if (typeof obj.brightness === 'number' && Number.isFinite(obj.brightness)) {
        out.brightness = clampMonoBrightness(obj.brightness);
    }
    if (obj.projection === 'auto' || obj.projection === 'xy' || obj.projection === 'xz' || obj.projection === 'zy') {
        out.projection = obj.projection;
    }

    return out;
}

export function loadCustomMonochromePatterns(
    storage: IStorageLike | null = getDefaultStorage(),
): ICustomMonochromePattern[] {
    if (!storage) {
        return [];
    }
    try {
        const raw = storage.getItem(CUSTOM_MONO_PATTERNS_STORAGE_KEY);
        if (!raw) {
            return [];
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return [];
        }
        const out: ICustomMonochromePattern[] = [];
        const seenIds = new Set<string>();
        for (const item of parsed) {
            const norm = normalizeCustomMonochromePattern(item);
            if (!norm || seenIds.has(norm.id)) {
                continue;
            }
            seenIds.add(norm.id);
            out.push(norm);
        }
        return out;
    } catch {
        return [];
    }
}

export type TSaveCustomMonochromeResult =
    | { ok: true; pattern: ICustomMonochromePattern; patterns: ICustomMonochromePattern[] }
    | { ok: false; reason: 'empty_name' | 'invalid_grid' | 'storage_unavailable' };

export function saveCustomMonochromePattern(
    input: {
        id?: string;
        name: string;
        sourceBuiltinId?: TBuiltinMonochromePatternId;
        customGrid?: number[];
        size: number;
        nearest: boolean;
        defaultTilePx: number;
        inverted?: boolean;
        scale?: number;
        rotationDeg?: number;
        contrast?: number;
        brightness?: number;
        projection?: TMonochromeProjection;
    },
    storage: IStorageLike | null = getDefaultStorage(),
): TSaveCustomMonochromeResult {
    const trimmedName = input.name.trim();
    if (trimmedName.length === 0) {
        return { ok: false, reason: 'empty_name' };
    }
    if (!storage) {
        return { ok: false, reason: 'storage_unavailable' };
    }

    const existing = loadCustomMonochromePatterns(storage);
    let candidateId = input.id && input.id.startsWith(CUSTOM_MONO_PATTERN_PREFIX) ?
        input.id :
        `${CUSTOM_MONO_PATTERN_PREFIX}${makeMonoSlug(trimmedName)}`;

    const matchByIdIndex = input.id ? existing.findIndex((p) => p.id === input.id) : -1;
    const matchByNameIndex = existing.findIndex((p) => p.name.toLowerCase() === trimmedName.toLowerCase());

    if (matchByIdIndex < 0 && matchByNameIndex < 0 && existing.some((p) => p.id === candidateId)) {
        candidateId = `${candidateId}_${Date.now().toString(36)}`;
    } else if (matchByIdIndex < 0 && matchByNameIndex >= 0) {
        candidateId = existing[matchByNameIndex].id;
    }

    const normalized = normalizeCustomMonochromePattern({
        ...input,
        id: candidateId,
        name: trimmedName,
    });
    if (!normalized) {
        return { ok: false, reason: 'invalid_grid' };
    }

    const next = [...existing];
    const replaceIdx = matchByIdIndex >= 0 ? matchByIdIndex : matchByNameIndex;
    if (replaceIdx >= 0) {
        next[replaceIdx] = normalized;
    } else {
        next.push(normalized);
    }

    try {
        storage.setItem(CUSTOM_MONO_PATTERNS_STORAGE_KEY, JSON.stringify(next));
        return { ok: true, pattern: normalized, patterns: next };
    } catch {
        return { ok: false, reason: 'storage_unavailable' };
    }
}

export function deleteCustomMonochromePattern(
    patternId: string,
    storage: IStorageLike | null = getDefaultStorage(),
): ICustomMonochromePattern[] {
    const existing = loadCustomMonochromePatterns(storage);
    const next = existing.filter((p) => p.id !== patternId);
    if (storage) {
        try {
            storage.setItem(CUSTOM_MONO_PATTERNS_STORAGE_KEY, JSON.stringify(next));
        } catch {
            return existing;
        }
    }
    return next;
}

export function getCustomMonochromePatternById(
    patternId: string,
    customPatterns?: readonly ICustomMonochromePattern[],
): ICustomMonochromePattern | undefined {
    const list = customPatterns ?? loadCustomMonochromePatterns();
    return list.find((p) => p.id === patternId);
}

export function getMonochromePatternDescriptor(
    patternId: TMonochromePatternId,
    customPatterns?: readonly ICustomMonochromePattern[],
): {
    id: string;
    size: number;
    nearest: boolean;
    defaultTilePx: number;
    use3DNoise: boolean;
    bytes: Uint8Array;
} {
    if (isBuiltinMonochromePatternId(patternId)) {
        const spec = getMonochromePatternSpec(patternId);
        return {
            id: spec.id,
            size: spec.size,
            nearest: spec.nearest,
            defaultTilePx: spec.defaultTilePx,
            use3DNoise: spec.id === 'noise',
            bytes: generateMonochromePatternData(spec.id),
        };
    }

    const custom = getCustomMonochromePatternById(patternId, customPatterns);
    if (!custom) {
        const fallback = getMonochromePatternSpec('circles');
        return {
            id: fallback.id,
            size: fallback.size,
            nearest: fallback.nearest,
            defaultTilePx: fallback.defaultTilePx,
            use3DNoise: false,
            bytes: generateMonochromePatternData(fallback.id),
        };
    }

    let bytes: Uint8Array;
    if (custom.customGrid && custom.customGrid.length === custom.size * custom.size) {
        bytes = new Uint8Array(custom.customGrid.length);
        for (let i = 0; i < custom.customGrid.length; ++i) {
            const v = clampThresholdByte(custom.customGrid[i]);
            bytes[i] = custom.inverted ? clampThresholdByte(255 - v) : v;
        }
        return {
            id: custom.id,
            size: custom.size,
            nearest: custom.nearest,
            defaultTilePx: custom.defaultTilePx,
            use3DNoise: false,
            bytes,
        };
    }

    const sourceId = custom.sourceBuiltinId ?? 'circles';
    const baseSpec = getMonochromePatternSpec(sourceId);
    const rawBytes = generateMonochromePatternData(baseSpec.id);
    if (custom.inverted) {
        bytes = new Uint8Array(rawBytes.length);
        for (let i = 0; i < rawBytes.length; ++i) {
            bytes[i] = clampThresholdByte(255 - rawBytes[i]);
        }
    } else {
        bytes = rawBytes;
    }

    return {
        id: custom.id,
        size: baseSpec.size,
        nearest: custom.nearest,
        defaultTilePx: custom.defaultTilePx,
        use3DNoise: baseSpec.id === 'noise' && !custom.inverted,
        bytes,
    };
}

export function resamplePatternToGrid(
    patternId: TMonochromePatternId,
    targetSize: number,
    customPatterns?: readonly ICustomMonochromePattern[],
    inverted = false,
): number[] {
    const desc = getMonochromePatternDescriptor(patternId, customPatterns);
    const size = Math.max(2, Math.min(32, Math.round(targetSize)));
    const out = new Array<number>(size * size);
    for (let y = 0; y < size; ++y) {
        const sy = Math.min(desc.size - 1, Math.floor(((y + 0.5) / size) * desc.size));
        for (let x = 0; x < size; ++x) {
            const sx = Math.min(desc.size - 1, Math.floor(((x + 0.5) / size) * desc.size));
            const raw = desc.bytes[sy * desc.size + sx];
            out[y * size + x] = inverted ? clampThresholdByte(255 - raw) : raw;
        }
    }
    return out;
}

export function generatePresetCustomGrid(
    kind: 'checker' | 'gradient' | 'bayer' | 'dots' | 'stripes' | 'noise',
    size: number,
    seed = 1,
): number[] {
    const n = Math.max(2, Math.min(32, Math.round(size)));
    const out = new Array<number>(n * n);
    let state = (0x9e3779b9 ^ Math.imul(seed | 0, 0x85ebca6b)) | 0;

    for (let y = 0; y < n; ++y) {
        const v = (y + 0.5) / n;
        for (let x = 0; x < n; ++x) {
            const u = (x + 0.5) / n;
            let t = 0.5;
            switch (kind) {
                case 'checker': {
                    const cx = frac(u * 2.0);
                    const cy = frac(v * 2.0);
                    const p = (Math.floor(u * 2.0) + Math.floor(v * 2.0)) & 1;
                    const d = Math.max(Math.abs(cx - 0.5), Math.abs(cy - 0.5)) * 2.0;
                    t = p === 0 ? 0.45 * d : 1.0 - 0.45 * d;
                    break;
                }
                case 'gradient': {
                    t = clamp01(0.5 * u + 0.5 * v);
                    break;
                }
                case 'bayer': {
                    const bx = x & 7;
                    const by = y & 7;
                    t = (BAYER_8X8[by * 8 + bx] + 0.5) / 64;
                    break;
                }
                case 'dots': {
                    t = computeCirclesField(u, v);
                    break;
                }
                case 'stripes': {
                    t = Math.abs(frac(u + v) - 0.5) * 2.0;
                    break;
                }
                case 'noise': {
                    state = (state + 0x6d2b79f5) | 0;
                    let q = Math.imul(state ^ (state >>> 15), 1 | state);
                    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
                    t = ((q ^ (q >>> 14)) >>> 0) / 4294967296;
                    break;
                }
            }
            out[y * n + x] = toThresholdByte(t);
        }
    }
    return out;
}

export function patternBytesToRGBA(bytes: Uint8Array): Uint8Array {
    const rgba = new Uint8Array(bytes.length * 4);
    for (let i = 0; i < bytes.length; ++i) {
        const v = bytes[i];
        const o = i * 4;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
    }
    return rgba;
}

/**
 * Generates an RGBA black-and-white gradient preview showing how tones from dark (left)
 * to bright (right) transition using the selected halftone/dither texture.
 */
export function renderPatternPreviewPixels(
    id: TMonochromePatternId,
    width: number,
    height: number,
    customPatterns?: readonly ICustomMonochromePattern[],
): Uint8ClampedArray {
    const desc = getMonochromePatternDescriptor(id, customPatterns);
    const out = new Uint8ClampedArray(width * height * 4);
    const tilePx = id === 'dots' || id === 'bayer4' ?
        12 :
        id === 'noise' || id === 'stipple' ?
            40 :
            Math.max(9, Math.min(20, Math.round(desc.defaultTilePx * 0.65)));

    for (let py = 0; py < height; ++py) {
        const ty = Math.floor(frac(py / tilePx) * desc.size) % desc.size;
        for (let px = 0; px < width; ++px) {
            const tx = Math.floor(frac(px / tilePx) * desc.size) % desc.size;
            const luma = width > 1 ? px / (width - 1) : 0.5;
            const thresh = desc.bytes[ty * desc.size + tx] / 255;
            const bw = luma <= 0.01 ? 0 : (luma >= 0.99 ? 255 : (luma > thresh ? 255 : 0));
            const o = (py * width + px) * 4;
            out[o] = bw;
            out[o + 1] = bw;
            out[o + 2] = bw;
            out[o + 3] = 255;
        }
    }

    return out;
}

/**
 * Deterministic 3D hash matching the GLSL voxel/block noise hash (`voxelHash3(voxelCoord + vec3(17, 31, 53))`).
 */
export function hashVoxelCoord3D(x: number, y: number, z: number): number {
    const px = x + 17.0;
    const py = y + 31.0;
    const pz = z + 53.0;
    let qx = frac(px * 0.1031);
    let qy = frac(py * 0.1030);
    let qz = frac(pz * 0.0973);
    const d = qx * (qy + 33.33) + qy * (qz + 33.33) + qz * (qx + 33.33);
    qx += d;
    qy += d;
    qz += d;
    return frac((qx + qy) * qz);
}

export const MONOCHROME_PARAM_RANGES = {
    scale: { min: 0.25, max: 4.0, step: 0.05, defaultValue: 1.0 },
    rotationDeg: { min: 0, max: 360, step: 5, defaultValue: 0 },
    contrast: { min: 0.4, max: 2.5, step: 0.05, defaultValue: 1.0 },
    brightness: { min: -0.5, max: 0.5, step: 0.02, defaultValue: 0.0 },
} as const;

export const DEFAULT_MONOCHROME_SETTINGS: IMonochromeSettings = {
    patternId: 'circles',
    scale: MONOCHROME_PARAM_RANGES.scale.defaultValue,
    rotationDeg: MONOCHROME_PARAM_RANGES.rotationDeg.defaultValue,
    contrast: MONOCHROME_PARAM_RANGES.contrast.defaultValue,
    brightness: MONOCHROME_PARAM_RANGES.brightness.defaultValue,
    projection: 'auto',
};

export function clampMonoScale(scale: number): number {
    if (!Number.isFinite(scale)) return MONOCHROME_PARAM_RANGES.scale.defaultValue;
    return Math.max(MONOCHROME_PARAM_RANGES.scale.min, Math.min(MONOCHROME_PARAM_RANGES.scale.max, scale));
}

export function clampMonoRotationDeg(deg: number): number {
    if (!Number.isFinite(deg)) return MONOCHROME_PARAM_RANGES.rotationDeg.defaultValue;
    const wrapped = ((deg % 360) + 360) % 360;
    return deg === 360 ? 360 : wrapped;
}

export function clampMonoContrast(contrast: number): number {
    if (!Number.isFinite(contrast)) return MONOCHROME_PARAM_RANGES.contrast.defaultValue;
    return Math.max(MONOCHROME_PARAM_RANGES.contrast.min, Math.min(MONOCHROME_PARAM_RANGES.contrast.max, contrast));
}

export function clampMonoBrightness(brightness: number): number {
    if (!Number.isFinite(brightness)) return MONOCHROME_PARAM_RANGES.brightness.defaultValue;
    return Math.max(MONOCHROME_PARAM_RANGES.brightness.min, Math.min(MONOCHROME_PARAM_RANGES.brightness.max, brightness));
}

export function projectionToInt(projection: TMonochromeProjection): number {
    switch (projection) {
        case 'xy': return 1;
        case 'xz': return 2;
        case 'zy': return 3;
        default: return 0;
    }
}

export function computeMonoTileSizeFromDefaultPx(defaultTilePx: number, scale: number): number {
    const clampedScale = clampMonoScale(scale);
    return 0.045 * (defaultTilePx / 18.0) * clampedScale;
}

export function computeMonoTileSize(
    patternId: TMonochromePatternId,
    scale: number,
    customPatterns?: readonly ICustomMonochromePattern[],
): number {
    const desc = getMonochromePatternDescriptor(patternId, customPatterns);
    return computeMonoTileSizeFromDefaultPx(desc.defaultTilePx, scale);
}

export function applyMonochromeToneCurve(luma: number, contrast: number, brightness: number): number {
    return clamp01((clamp01(luma) - 0.5) * clampMonoContrast(contrast) + 0.5 + clampMonoBrightness(brightness));
}

/**
 * Pure model-space 2D projection matching the GLSL shaders.
 * For voxels, `isVoxelMode=true` ignores surface normals so all 6 faces of one cube
 * always resolve to the exact same UV coordinates and therefore one solid colour.
 */
export function projectModelPoint2D(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    projection: TMonochromeProjection,
    isVoxelMode: boolean,
): [number, number] {
    if (projection === 'xy') return [px, py];
    if (projection === 'xz') return [px, pz];
    if (projection === 'zy') return [pz, py];

    if (isVoxelMode) {
        return [0.70710678 * (px - pz), py + 0.40824829 * (px + pz)];
    }

    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    if (ax >= ay && ax >= az) {
        return [pz, py];
    }
    if (ay >= ax && ay >= az) {
        return [px, pz];
    }
    return [px, py];
}

export function samplePatternThresholdNormalized(
    bytes: ArrayLike<number>,
    size: number,
    nearest: boolean,
    u: number,
    v: number,
): number {
    const n = Math.max(1, Math.floor(size));
    const fu = frac(u);
    const fv = frac(v);

    if (nearest) {
        const ix = Math.floor(fu * n) % n;
        const iy = Math.floor(fv * n) % n;
        return (bytes[iy * n + ix] ?? 128) / 255.0;
    }

    const tx = fu * n - 0.5;
    const ty = fv * n - 0.5;
    const x0Floor = Math.floor(tx);
    const y0Floor = Math.floor(ty);
    const fx = tx - x0Floor;
    const fy = ty - y0Floor;
    const ix0 = ((x0Floor % n) + n) % n;
    const iy0 = ((y0Floor % n) + n) % n;
    const ix1 = (ix0 + 1) % n;
    const iy1 = (iy0 + 1) % n;

    const c00 = bytes[iy0 * n + ix0] ?? 128;
    const c10 = bytes[iy0 * n + ix1] ?? 128;
    const c01 = bytes[iy1 * n + ix0] ?? 128;
    const c11 = bytes[iy1 * n + ix1] ?? 128;

    const top = c00 + (c10 - c00) * fx;
    const bottom = c01 + (c11 - c01) * fx;
    return (top + (bottom - top) * fy) / 255.0;
}

/**
 * Evaluates strict Black (`false`) vs White (`true`) for a single voxel,
 * matching `res/shaders/voxel_fragment.fs` 1:1.
 */
export function evaluateVoxelMonochromeWhite(
    voxelX: number,
    voxelY: number,
    voxelZ: number,
    r: number,
    g: number,
    b: number,
    bounds: IVoxelBoundsLike,
    snapshot: IMonochromeAssignSnapshot,
): boolean {
    const vx = Math.floor(voxelX + 0.5);
    const vy = Math.floor(voxelY + 0.5);
    const vz = Math.floor(voxelZ + 0.5);

    const rawLuma = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const luma = applyMonochromeToneCurve(rawLuma, snapshot.contrast, snapshot.brightness);

    let thresh = 0.5;
    if (snapshot.use3DNoise) {
        thresh = 0.02 + 0.96 * hashVoxelCoord3D(vx, vy, vz);
    } else {
        const cx = (bounds.minX + bounds.maxX) * 0.5;
        const cy = (bounds.minY + bounds.maxY) * 0.5;
        const cz = (bounds.minZ + bounds.maxZ) * 0.5;
        const modelScale = Math.max(
            1.0,
            bounds.maxX - bounds.minX,
            bounds.maxY - bounds.minY,
            bounds.maxZ - bounds.minZ,
        );
        const px = (vx - cx) / modelScale;
        const py = (vy - cy) / modelScale;
        const pz = (vz - cz) / modelScale;

        const [ux, uy] = projectModelPoint2D(px, py, pz, 0, 1, 0, snapshot.projection, true);
        const rad = (clampMonoRotationDeg(snapshot.rotationDeg) * Math.PI) / 180.0;
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        const rotX = ux * cosA - uy * sinA;
        const rotY = ux * sinA + uy * cosA;
        const tileSize = Math.max(
            computeMonoTileSizeFromDefaultPx(snapshot.patternDefaultTilePx, snapshot.scale),
            0.002,
        );
        const pu = frac(rotX / tileSize + 0.5);
        const pv = frac(rotY / tileSize + 0.5);

        const bytes = snapshot.patternBytes && snapshot.patternBytes.length > 0 ?
            snapshot.patternBytes :
            generateMonochromePatternData('circles');
        thresh = samplePatternThresholdNormalized(
            bytes,
            snapshot.patternSize,
            snapshot.patternNearest,
            pu,
            pv,
        );
    }

    if (luma <= 0.002) {
        return false;
    }
    if (luma >= 0.998) {
        return true;
    }
    return luma > thresh;
}

export function buildMonochromeSnapshotSignature(snapshot: IMonochromeAssignSnapshot): string {
    let checksum = 0;
    const bytes = snapshot.patternBytes;
    if (bytes && bytes.length > 0) {
        for (let i = 0; i < bytes.length; ++i) {
            checksum = (checksum * 31 + (bytes[i] & 0xff)) >>> 0;
        }
    }
    return [
        snapshot.patternId,
        snapshot.scale.toFixed(4),
        snapshot.rotationDeg.toFixed(2),
        snapshot.contrast.toFixed(4),
        snapshot.brightness.toFixed(4),
        snapshot.projection,
        snapshot.patternSize,
        snapshot.patternNearest ? 1 : 0,
        snapshot.patternDefaultTilePx,
        snapshot.use3DNoise ? 1 : 0,
        checksum,
    ].join('|');
}

export interface IVoxelMonochromeInputCell {
    x: number;
    y: number;
    z: number;
    colour: { r: number; g: number; b: number };
}

export interface IComputedMonochromeStateGrid {
    valuesByKey: Map<number, 0 | 1>;
    coords: Int32Array;
    states: Uint8Array;
}

export type TVoxelMonochromeSource =
    | readonly IVoxelMonochromeInputCell[]
    | { forEachVoxel(cb: (cell: IVoxelMonochromeInputCell) => void): void };

/**
 * Evaluates strict 0 (black) / 1 (white) once per voxel so both View Voxel Mesh
 * and View Block Mesh (Dichrome Monochrome) consume the exact same precomputed grid.
 */
export function computeMonochromeStateGrid(
    voxels: TVoxelMonochromeSource,
    bounds: IVoxelBoundsLike,
    snapshot: IMonochromeAssignSnapshot,
): IComputedMonochromeStateGrid {
    const valuesByKey = new Map<number, 0 | 1>();
    const coordList: number[] = [];
    const stateList: number[] = [];

    const contrast = clampMonoContrast(snapshot.contrast);
    const brightness = clampMonoBrightness(snapshot.brightness);
    const use3DNoise = snapshot.use3DNoise;
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const cz = (bounds.minZ + bounds.maxZ) * 0.5;
    const modelScale = Math.max(
        1.0,
        bounds.maxX - bounds.minX,
        bounds.maxY - bounds.minY,
        bounds.maxZ - bounds.minZ,
    );
    const rad = (clampMonoRotationDeg(snapshot.rotationDeg) * Math.PI) / 180.0;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const tileSize = Math.max(
        computeMonoTileSizeFromDefaultPx(snapshot.patternDefaultTilePx, snapshot.scale),
        0.002,
    );
    const bytes = snapshot.patternBytes && snapshot.patternBytes.length > 0 ?
        snapshot.patternBytes :
        generateMonochromePatternData('circles');
    const patternSize = snapshot.patternSize;
    const patternNearest = snapshot.patternNearest;
    const projection = snapshot.projection;

    const visit = (cell: IVoxelMonochromeInputCell) => {
        const vx = Math.round(cell.x);
        const vy = Math.round(cell.y);
        const vz = Math.round(cell.z);

        const rawLuma = clamp01(0.2126 * cell.colour.r + 0.7152 * cell.colour.g + 0.0722 * cell.colour.b);
        const luma = clamp01((rawLuma - 0.5) * contrast + 0.5 + brightness);

        let isWhite: boolean;
        if (luma <= 0.002) {
            isWhite = false;
        } else if (luma >= 0.998) {
            isWhite = true;
        } else {
            let thresh = 0.5;
            if (use3DNoise) {
                thresh = 0.02 + 0.96 * hashVoxelCoord3D(vx, vy, vz);
            } else {
                const px = (vx - cx) / modelScale;
                const py = (vy - cy) / modelScale;
                const pz = (vz - cz) / modelScale;
                const [ux, uy] = projectModelPoint2D(px, py, pz, 0, 1, 0, projection, true);
                const rotX = ux * cosA - uy * sinA;
                const rotY = ux * sinA + uy * cosA;
                const pu = frac(rotX / tileSize + 0.5);
                const pv = frac(rotY / tileSize + 0.5);
                thresh = samplePatternThresholdNormalized(bytes, patternSize, patternNearest, pu, pv);
            }
            isWhite = luma > thresh;
        }

        const state: 0 | 1 = isWhite ? 1 : 0;
        const key = encodeVoxelKey(vx, vy, vz);
        valuesByKey.set(key, state);
        coordList.push(vx, vy, vz);
        stateList.push(state);
    };

    if (Array.isArray(voxels)) {
        for (let i = 0; i < voxels.length; ++i) {
            visit(voxels[i]);
        }
    } else {
        (voxels as { forEachVoxel(cb: (cell: IVoxelMonochromeInputCell) => void): void }).forEachVoxel(visit);
    }

    return {
        valuesByKey,
        coords: Int32Array.from(coordList),
        states: Uint8Array.from(stateList),
    };
}

export function buildMonochromeStateLookup(
    coords: ArrayLike<number>,
    states: ArrayLike<number>,
): Map<number, 0 | 1> {
    const map = new Map<number, 0 | 1>();
    const count = Math.min(Math.floor(coords.length / 3), states.length);
    for (let i = 0; i < count; ++i) {
        const base = i * 3;
        const key = encodeVoxelKey(coords[base], coords[base + 1], coords[base + 2]);
        map.set(key, states[i] ? 1 : 0);
    }
    return map;
}

export function isColourToneSupportedForMesh(activeMeshType: number): boolean {
    // Supported only for MeshType.TriangleMesh (1) and MeshType.VoxelMesh (2); excluded from BlockMesh (3).
    return activeMeshType === 1 || activeMeshType === 2;
}

export function computeColourToneControlState(
    activeMeshType: number,
    toneMode: TColourToneMode,
): {
    enabled: boolean;
    grayscaleActive: boolean;
    monochromeActive: boolean;
    effectiveMode: TColourToneMode;
} {
    const enabled = isColourToneSupportedForMesh(activeMeshType);
    const effectiveMode: TColourToneMode = enabled ? toneMode : 'normal';
    return {
        enabled,
        grayscaleActive: effectiveMode === 'grayscale',
        monochromeActive: effectiveMode === 'monochrome',
        effectiveMode,
    };
}
