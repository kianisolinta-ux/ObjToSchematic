import { clampDelightBrightness, delightRgb } from './scene_lights';

export type TDelightAlgorithm = 'fast';

export interface IDelightOptions {
    algorithm: TDelightAlgorithm;
    /** 0..1 overall delight tone-curve strength (default 0.85) */
    strength?: number;
    /** 0..1 highlight / glare compression strength (default 0.75) */
    specularRemoval?: number;
    /** 0..1 shadow / AO lifting strength (default 0.75) */
    shadowLift?: number;
    /** Optional post brightness offset in [-0.75, 0.75] */
    brightnessOffset?: number;
    /** Progress callback in [0, 1] */
    onProgress?: (ratio: number) => void;
}

export interface IDelightResult {
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    algorithm: TDelightAlgorithm;
    specularPixelsFixed: number;
    meanIlluminationGain: number;
    durationMs: number;
}

function clamp01(v: number): number {
    return v <= 0 ? 0 : (v >= 1 ? 1 : v);
}

/**
 * Applies the fast tone-curve Delighting pass to an RGBA Uint8/Uint8ClampedArray texture.
 * Non-mutating: returns a fresh buffer so the caller always preserves the original texture.
 */
export function delightTextureRgba(
    srcRgba: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    options: IDelightOptions,
): IDelightResult {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const strength = clamp01(options.strength ?? 0.85);
    const specularRemoval = clamp01(options.specularRemoval ?? 0.75);
    const shadowLift = clamp01(options.shadowLift ?? 0.75);
    const brightnessOffset = clampDelightBrightness(options.brightnessOffset ?? 0);
    const count = width * height;
    const out = new Uint8ClampedArray(srcRgba.length);

    let specularPixelsFixed = 0;
    let gainSum = 0;
    let gainCount = 0;

    for (let i = 0; i < count; ++i) {
        const o = i * 4;
        const sr = srcRgba[o] / 255;
        const sg = srcRgba[o + 1] / 255;
        const sb = srcRgba[o + 2] / 255;
        const [r, g, b] = delightRgb(
            sr,
            sg,
            sb,
            brightnessOffset,
            strength,
            specularRemoval,
            shadowLift,
        );
        const or = Math.round(clamp01(r) * 255);
        const og = Math.round(clamp01(g) * 255);
        const ob = Math.round(clamp01(b) * 255);
        out[o] = or;
        out[o + 1] = og;
        out[o + 2] = ob;
        out[o + 3] = srcRgba[o + 3];

        const srcLuma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        const outLuma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (srcLuma > 0.62 && srcLuma - outLuma > 0.04) {
            ++specularPixelsFixed;
        }
        if (srcLuma > 0.02) {
            gainSum += outLuma / srcLuma;
            ++gainCount;
        }
    }

    options.onProgress?.(1);
    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
        rgba: out,
        width,
        height,
        algorithm: 'fast',
        specularPixelsFixed,
        meanIlluminationGain: gainCount > 0 ? gainSum / gainCount : 1.0,
        durationMs: Math.max(0, endMs - startMs),
    };
}
