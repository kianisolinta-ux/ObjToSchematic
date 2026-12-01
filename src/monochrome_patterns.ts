export type TColourToneMode = 'normal' | 'grayscale' | 'monochrome';

export type TMonochromePatternId =
    | 'circles'
    | 'dots'
    | 'stripes'
    | 'hstripes'
    | 'vstripes'
    | 'crosshatch'
    | 'waves'
    | 'diamonds'
    | 'squares'
    | 'hexagons'
    | 'checker'
    | 'bricks'
    | 'chevron'
    | 'rings'
    | 'plus'
    | 'noise';

export interface IMonochromePatternSpec {
    id: TMonochromePatternId;
    size: number;
    nearest: boolean;
    defaultTilePx: number;
}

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

const STAGGERED_CENTERS: readonly [number, number][] = [
    [0.0, 0.0],
    [1.0, 0.0],
    [0.0, 1.0],
    [1.0, 1.0],
    [0.5, 0.5],
];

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

function wrappedDelta(a: number, b: number): number {
    let d = a - b;
    if (d > 0.5) d -= 1.0;
    if (d < -0.5) d += 1.0;
    return d;
}

export function getMonochromePatternSpec(id: TMonochromePatternId): IMonochromePatternSpec {
    return MONOCHROME_PATTERN_SPECS.find((spec) => spec.id === id) ?? MONOCHROME_PATTERN_SPECS[0];
}

export function generateMonochromePatternData(id: TMonochromePatternId): Uint8Array {
    const spec = getMonochromePatternSpec(id);
    const size = spec.size;
    const data = new Uint8Array(size * size);

    if (id === 'dots') {
        for (let y = 0; y < size; ++y) {
            for (let x = 0; x < size; ++x) {
                const rank = BAYER_8X8[y * 8 + x];
                data[y * size + x] = toThresholdByte((rank + 0.5) / 64);
            }
        }
        return data;
    }

    if (id === 'noise') {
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

    for (let y = 0; y < size; ++y) {
        const v = (y + 0.5) / size;
        for (let x = 0; x < size; ++x) {
            const u = (x + 0.5) / size;
            let thresh = 0.5;

            switch (id) {
                case 'circles': {
                    let minDist = 1.0;
                    for (let c = 0; c < STAGGERED_CENTERS.length; ++c) {
                        const dx = u - STAGGERED_CENTERS[c][0];
                        const dy = v - STAGGERED_CENTERS[c][1];
                        const d = Math.hypot(dx, dy);
                        if (d < minDist) {
                            minDist = d;
                        }
                    }
                    const normDist = clamp01(minDist / 0.5);
                    thresh = Math.pow(normDist, 1.3);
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
                    // Rotating 45-degree square cells around staggered centers or axis-aligned tile squares
                    const d = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2.0;
                    thresh = Math.pow(clamp01(d), 1.15);
                    break;
                }
                case 'hexagons': {
                    // Seamless staggered honeycomb hex lattice on [0,1)^2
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
                    // 2x2 sub-cell checkerboard where bright tones swell light squares & shrink dark ones smoothly
                    const cx = frac(u * 2.0);
                    const cy = frac(v * 2.0);
                    const cellParity = (Math.floor(u * 2.0) + Math.floor(v * 2.0)) & 1;
                    const cellDist = Math.max(Math.abs(cx - 0.5), Math.abs(cy - 0.5)) * 2.0; // [0..1]
                    thresh = cellParity === 0 ? 0.5 * cellDist : 1.0 - 0.5 * cellDist;
                    break;
                }
                case 'bricks': {
                    // Offset two-row running bond brick threshold field
                    const row = Math.floor(v * 2.0);
                    const ly = frac(v * 2.0);
                    const lx = frac(u + (row === 1 ? 0.5 : 0.0));
                    const dCenter = Math.max(Math.abs(lx - 0.5) * 1.0, Math.abs(ly - 0.5) * 1.45);
                    thresh = clamp01(dCenter / 0.725);
                    break;
                }
                case 'chevron': {
                    // Crisp periodic zigzag / chevron waves
                    const triU = Math.abs(frac(u) - 0.5) * 2.0;
                    const phase = frac(v + 0.35 * triU);
                    thresh = Math.abs(phase - 0.5) * 2.0;
                    break;
                }
                case 'rings': {
                    // Seamless concentric ring ripples blended smoothly over tonal ramp
                    const dx = wrappedDelta(u, 0.5);
                    const dy = wrappedDelta(v, 0.5);
                    const r = Math.min(1.0, Math.hypot(dx, dy) / 0.5);
                    const wave = 0.5 + 0.5 * Math.cos(r * Math.PI * 4.0);
                    thresh = clamp01(0.38 * r + 0.62 * wave);
                    break;
                }
                case 'plus': {
                    // Seamless cross / plus-sign lattice balanced across full [0..1] tonal range
                    const dx = Math.abs(wrappedDelta(u, 0.5));
                    const dy = Math.abs(wrappedDelta(v, 0.5));
                    const armH = Math.max(dx * 1.75, dy * 3.0);
                    const armV = Math.max(dy * 1.75, dx * 3.0);
                    const crossDist = Math.min(armH, armV);
                    thresh = clamp01(crossDist);
                    break;
                }
            }

            data[y * size + x] = toThresholdByte(thresh);
        }
    }

    return data;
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
): Uint8ClampedArray {
    const spec = getMonochromePatternSpec(id);
    const bytes = generateMonochromePatternData(id);
    const out = new Uint8ClampedArray(width * height * 4);
    const tilePx = id === 'dots' ? 12 : id === 'noise' ? 48 : (id === 'rings' || id === 'bricks' || id === 'hexagons' ? 13 : 11);

    for (let py = 0; py < height; ++py) {
        const ty = Math.floor(frac(py / tilePx) * spec.size) % spec.size;
        for (let px = 0; px < width; ++px) {
            const tx = Math.floor(frac(px / tilePx) * spec.size) % spec.size;
            const luma = width > 1 ? px / (width - 1) : 0.5;
            const thresh = bytes[ty * spec.size + tx] / 255;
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
 * Deterministic 3D hash matching the GLSL voxel/block noise hash for unit verification.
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

export type TMonochromeProjection = 'auto' | 'xy' | 'xz' | 'zy';

export interface IMonochromeSettings {
    patternId: TMonochromePatternId;
    scale: number;
    rotationDeg: number;
    contrast: number;
    brightness: number;
    projection: TMonochromeProjection;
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

export function computeMonoTileSize(patternId: TMonochromePatternId, scale: number): number {
    const spec = getMonochromePatternSpec(patternId);
    const clampedScale = clampMonoScale(scale);
    return 0.045 * (spec.defaultTilePx / 18.0) * clampedScale;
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
        // 3D oblique projection purely from voxel center coordinates (normal-independent -> whole cube uniform)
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

