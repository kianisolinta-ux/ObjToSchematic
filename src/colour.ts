import { AppConfig } from './config';
import { TBrand } from './util/type_util';

const hsv_rgb = require('hsv-rgb');

export type RGBA = {
    r: number,
    g: number,
    b: number,
    a: number
}

export type RGBA_255 = TBrand<RGBA, '255'>;

export namespace RGBAUtil {
    export function toString(a: RGBA) {
        return `(${a.r}, ${a.g}, ${a.b}, ${a.a})`;
    }

    export function randomPretty(): RGBA {
        const hue = Math.random() * 360;
        const sat = 65;
        const val = 85;

        const rgb: number[] = hsv_rgb(hue, sat, val);

        return {
            r: rgb[0] / 255,
            g: rgb[1] / 255,
            b: rgb[2] / 255,
            a: 1.0,
        };
    }

    export function random(): RGBA {
        return {
            r: Math.random(),
            g: Math.random(),
            b: Math.random(),
            a: 1.0,
        };
    }

    export function toHexString(a: RGBA) {
        const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
        const r = Math.round(255 * clamp01(a.r)).toString(16).padStart(2, '0');
        const g = Math.round(255 * clamp01(a.g)).toString(16).padStart(2, '0');
        const b = Math.round(255 * clamp01(a.b)).toString(16).padStart(2, '0');
        return `#${r}${g}${b}`;
    }

    export function fromHexString(str: string) {
        return {
            r: parseInt(str.substring(1, 3), 16) / 255,
            g: parseInt(str.substring(3, 5), 16) / 255,
            b: parseInt(str.substring(5, 7), 16) / 255,
            a: 1.0,
        };
    }

    export function toUint8String(a: RGBA) {
        return `(${Math.floor(255 * a.r)}, ${Math.floor(255 * a.g)}, ${Math.floor(255 * a.b)}, ${Math.floor(255 * a.a)})`;
    }

    export function toRGBA255(c: RGBA): RGBA_255 {
        const out: RGBA = {
            r: Math.round(c.r * 255),
            g: Math.round(c.g * 255),
            b: Math.round(c.b * 255),
            a: Math.round(c.a * 255),
        };
        return out as RGBA_255;
    }

    export function fromRGBA255(c: RGBA_255): RGBA {
        const out: RGBA = {
            r: c.r / 255,
            g: c.g / 255,
            b: c.b / 255,
            a: c.a / 255,
        };
        return out;
    }

    export function add(a: RGBA, b: RGBA) {
        a.r += b.r;
        a.g += b.g;
        a.b += b.b;
        a.a += b.a;
    }

    export function lerp(a: RGBA, b: RGBA, alpha: number) {
        return {
            r: a.r * (1 - alpha) + b.r * alpha,
            g: a.g * (1 - alpha) + b.g * alpha,
            b: a.b * (1 - alpha) + b.b * alpha,
            a: a.a * (1 - alpha) + b.a * alpha,
        };
    }

    const LUT_SIZE = 4096;
    const SRGB_TO_LINEAR_LUT = (() => {
        const lut = new Float32Array(LUT_SIZE + 1);
        for (let i = 0; i <= LUT_SIZE; ++i) {
            const c = i / LUT_SIZE;
            lut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        }
        return lut;
    })();
    const LINEAR_TO_SRGB_LUT = (() => {
        const lut = new Float32Array(LUT_SIZE + 1);
        for (let i = 0; i <= LUT_SIZE; ++i) {
            const c = i / LUT_SIZE;
            lut[i] = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1.0 / 2.4) - 0.055;
        }
        return lut;
    })();

    export function srgbToLinear(channel: number): number {
        const c = channel <= 0 ? 0 : (channel >= 1 ? 1 : channel);
        const scaled = c * LUT_SIZE;
        const idx = scaled | 0;
        if (idx >= LUT_SIZE) {
            return SRGB_TO_LINEAR_LUT[LUT_SIZE];
        }
        const frac = scaled - idx;
        const v0 = SRGB_TO_LINEAR_LUT[idx];
        return v0 + (SRGB_TO_LINEAR_LUT[idx + 1] - v0) * frac;
    }

    export function linearToSrgb(channel: number): number {
        const c = channel <= 0 ? 0 : (channel >= 1 ? 1 : channel);
        const scaled = c * LUT_SIZE;
        const idx = scaled | 0;
        if (idx >= LUT_SIZE) {
            return LINEAR_TO_SRGB_LUT[LUT_SIZE];
        }
        const frac = scaled - idx;
        const v0 = LINEAR_TO_SRGB_LUT[idx];
        return v0 + (LINEAR_TO_SRGB_LUT[idx + 1] - v0) * frac;
    }

    /**
     * Note this is a very naive approach to averaging a colour
     */
    export function average(...colours: RGBA[]) {
        const avg = { r: 0.0, g: 0.0, b: 0.0, a: 0.0 };
        for (let i = 0; i < colours.length; ++i) {
            avg.r += colours[i].r;
            avg.g += colours[i].g;
            avg.b += colours[i].b;
            avg.a += colours[i].a;
        }
        avg.r /= colours.length;
        avg.g /= colours.length;
        avg.b /= colours.length;
        avg.a /= colours.length;
        return avg;
    }

    /**
     * Physically-correct linear-light averaging of sRGB colours to avoid darkened/muddy boundaries.
     */
    export function averageLinear(...colours: RGBA[]): RGBA {
        if (colours.length === 0) {
            return { r: 0, g: 0, b: 0, a: 0 };
        }
        let lr = 0;
        let lg = 0;
        let lb = 0;
        let alpha = 0;
        for (let i = 0; i < colours.length; ++i) {
            lr += srgbToLinear(colours[i].r);
            lg += srgbToLinear(colours[i].g);
            lb += srgbToLinear(colours[i].b);
            alpha += colours[i].a;
        }
        const n = colours.length;
        return {
            r: linearToSrgb(lr / n),
            g: linearToSrgb(lg / n),
            b: linearToSrgb(lb / n),
            a: alpha / n,
        };
    }

    /**
     * Linear-light RGB interpolation with linear alpha interpolation for bilinear texture filtering.
     */
    export function lerpLinear(a: RGBA, b: RGBA, alpha: number): RGBA {
        const t = Math.max(0, Math.min(1, alpha));
        const lr = srgbToLinear(a.r) * (1 - t) + srgbToLinear(b.r) * t;
        const lg = srgbToLinear(a.g) * (1 - t) + srgbToLinear(b.g) * t;
        const lb = srgbToLinear(a.b) * (1 - t) + srgbToLinear(b.b) * t;
        return {
            r: linearToSrgb(lr),
            g: linearToSrgb(lg),
            b: linearToSrgb(lb),
            a: a.a * (1 - t) + b.a * t,
        };
    }

    /**
     * Alpha-weighted linear-light averaging so transparent boundary texels never inject
     * black/magenta halo darkening into opaque edge voxels.
     */
    export function averageLinearAlphaWeighted(...colours: RGBA[]): RGBA {
        if (colours.length === 0) {
            return { r: 0, g: 0, b: 0, a: 0 };
        }
        let lr = 0;
        let lg = 0;
        let lb = 0;
        let alphaSum = 0;
        for (let i = 0; i < colours.length; ++i) {
            const c = colours[i];
            const w = Math.max(0, Math.min(1, c.a));
            lr += srgbToLinear(c.r) * w;
            lg += srgbToLinear(c.g) * w;
            lb += srgbToLinear(c.b) * w;
            alphaSum += w;
        }
        const avgAlpha = alphaSum / colours.length;
        if (alphaSum <= 1e-6) {
            return { r: 0, g: 0, b: 0, a: 0 };
        }
        return {
            r: linearToSrgb(lr / alphaSum),
            g: linearToSrgb(lg / alphaSum),
            b: linearToSrgb(lb / alphaSum),
            a: avgAlpha,
        };
    }

    /**
     * Converts normalized sRGB colour into Björn Ottosson's perceptual Oklab space [L, a, b].
     */
    export function toOklab(colour: RGBA): [number, number, number] {
        const r = srgbToLinear(colour.r);
        const g = srgbToLinear(colour.g);
        const b = srgbToLinear(colour.b);

        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

        return [
            0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
        ];
    }

    export function oklabToSrgb(L: number, a: number, b: number, alpha = 1.0): RGBA {
        const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
        const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
        const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

        const l = l_ * l_ * l_;
        const m = m_ * m_ * m_;
        const s = s_ * s_ * s_;

        const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
        const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
        const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

        return {
            r: linearToSrgb(lr),
            g: linearToSrgb(lg),
            b: linearToSrgb(lb),
            a: alpha,
        };
    }

    /**
     * Perceptual colour distance in Oklab space (~0..1).
     * Avoids CIE76's blue->purple and warm beige hue distortions.
     */
    export function oklabDistance(a: RGBA, b: RGBA): number {
        const [L1, a1, b1] = toOklab(a);
        const [L2, a2, b2] = toOklab(b);
        const dL = L1 - L2;
        const da = a1 - a2;
        const db = b1 - b2;
        return Math.sqrt(dL * dL + da * da + db * db);
    }

    /**
     * Weighted Oklab distance emphasizing chroma/hue fidelity slightly over minor lightness shifts.
     * Prevents saturated yellows/blues from mapping onto dull brown/grey blocks.
     */
    export function oklabWeightedDistance(
        a: RGBA,
        b: RGBA,
        lightnessWeight = 0.75,
        chromaWeight = 1.15,
    ): number {
        const [L1, a1, b1] = toOklab(a);
        const [L2, a2, b2] = toOklab(b);
        const dL = (L1 - L2) * lightnessWeight;
        const da = (a1 - a2) * chromaWeight;
        const db = (b1 - b2) * chromaWeight;
        return Math.sqrt(dL * dL + da * da + db * db);
    }

    /**
     * Non-destructive brightness (-50..+50) and saturation (-50..+50) adjustment in Oklab space.
     */
    export function adjustColour(colour: RGBA, brightnessShift: number, saturationShift: number): RGBA {
        if (brightnessShift === 0 && saturationShift === 0) {
            return copy(colour);
        }
        const [L, a, b] = toOklab(colour);
        const adjL = Math.max(0, Math.min(1, L + (brightnessShift / 100) * 0.45));
        const satScale = saturationShift >= 0 ?
            1.0 + (saturationShift / 50) * 0.75 :
            Math.max(0, 1.0 + saturationShift / 50);
        return oklabToSrgb(adjL, a * satScale, b * satScale, colour.a);
    }

    export function toLab(colour: RGBA): [number, number, number] {
        const red = srgbToLinear(colour.r);
        const green = srgbToLinear(colour.g);
        const blue = srgbToLinear(colour.b);

        const x = (red * 0.4124 + green * 0.3576 + blue * 0.1805) / 0.95047;
        const y = red * 0.2126 + green * 0.7152 + blue * 0.0722;
        const z = (red * 0.0193 + green * 0.1192 + blue * 0.9505) / 1.08883;
        const pivot = (value: number) => value > 0.008856 ?
            Math.pow(value, 1 / 3) : 7.787 * value + 16 / 116;
        const fx = pivot(x);
        const fy = pivot(y);
        const fz = pivot(z);

        return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    }

    /**
     * CIE76 Delta E distance between two normalized sRGB colours.
     * Higher values indicate a more visible perceptual mismatch.
     */
    export function perceptualDistance(a: RGBA, b: RGBA): number {
        const labA = toLab(a);
        const labB = toLab(b);
        const dl = labA[0] - labB[0];
        const da = labA[1] - labB[1];
        const db = labA[2] - labB[2];

        return Math.sqrt(dl * dl + da * da + db * db);
    }

    /**
     * Specialized perceptual color distance for character statues, anatomical models,
     * high-contrast specular highlights, and vibrant superhero outfits.
     * 1) Preserves lightness contours (facial depth, cheekbones, nose bridge, muscle definition).
     * 2) Heavily penalizes hue drift in subtle organic/skin/marble tones (preventing green/purple discoloration).
     * 3) Protects chroma saturation on vibrant/neon colors (preventing washed-out superhero suits).
     */
    export function characterStatueDistance(target: RGBA, candidate: RGBA): number {
        const [l1, a1, b1] = toLab(target);
        const [l2, a2, b2] = toLab(candidate);

        const dl = l1 - l2;
        const da = a1 - a2;
        const db = b1 - b2;

        const c1 = Math.sqrt(a1 * a1 + b1 * b1);
        const c2 = Math.sqrt(a2 * a2 + b2 * b2);
        const dc = c1 - c2;
        const dh2 = Math.max(0, da * da + db * db - dc * dc);
        const dh = Math.sqrt(dh2);

        // 1. Lightness weighting for anatomy and highlights:
        // Highlights (L* > 75) and deep contours (L* < 25) define 3D anatomy and facial expression.
        const isHighlightOrDeepShadow = l1 > 75 || l1 < 25;
        const wl = isHighlightOrDeepShadow ? 1.5 : 1.25;

        // 2. Hue weighting:
        // Human eyes are extremely sensitive to hue drift on skin/organic/marble tones (c1 < 30).
        const wh = c1 < 30 ? 1.6 : 1.1;

        // 3. Chroma weighting & neon saturation protection:
        // Superhero costumes (c1 >= 30) must not be replaced with washed-out/desaturated blocks.
        let wc = 1.0;
        let desaturationPenalty = 0.0;
        if (c1 >= 30) {
            wc = 1.2;
            if (c2 < c1 - 10) {
                desaturationPenalty = (c1 - 10 - c2) * 0.8;
            }
        }

        const weightedDist = Math.sqrt(
            (dl * wl) * (dl * wl) +
            (dc * wc) * (dc * wc) +
            (dh * wh) * (dh * wh),
        ) + desaturationPenalty;

        return weightedDist / 100;
    }

    export function squaredDistance(a: RGBA, b: RGBA) {
        let squaredDistance = 0.0;
        squaredDistance += (a.r - b.r) * (a.r - b.r);
        squaredDistance += (a.g - b.g) * (a.g - b.g);
        squaredDistance += (a.b - b.b) * (a.b - b.b);
        squaredDistance += (a.a - b.a) * (a.a - b.a) * AppConfig.Get.ALPHA_BIAS;
        return squaredDistance;
    }

    export function copy(a: RGBA): RGBA {
        return {
            r: a.r,
            g: a.g,
            b: a.b,
            a: a.a,
        };
    }

    export function copy255(a: RGBA_255): RGBA_255 {
        return {
            r: Math.round(Math.max(0, Math.min(255, a.r))),
            g: Math.round(Math.max(0, Math.min(255, a.g))),
            b: Math.round(Math.max(0, Math.min(255, a.b))),
            a: Math.round(Math.max(0, Math.min(255, a.a))),
        } as RGBA_255;
    }

    export function toArray(a: RGBA): number[] {
        return [a.r, a.g, a.b, a.a];
    }

    export function bin(col: RGBA, resolution: TColourAccuracy) {
        const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
        const quantizeChannel = (v: number): number => {
            const clamped = clamp01(v);
            if (resolution >= 255) {
                return Math.round(clamped * 255);
            }
            const steps = Math.max(1, resolution - 1);
            return Math.min(255, Math.max(0, Math.round(Math.round(clamped * steps) * (255 / steps))));
        };
        const binnedColour: RGBA = {
            r: quantizeChannel(col.r),
            g: quantizeChannel(col.g),
            b: quantizeChannel(col.b),
            a: Math.min(255, Math.max(0, Math.round(clamp01(col.a) * 255))),
        };

        return binnedColour as RGBA_255;
    }

    /**
     * Encodes a colour as a single number.
     * Note this will bin colours together.
     * @param col The colour to hash.
     * @param resolution An uint8, the larger the more accurate the hash.
     */
    export function hash(col: RGBA, resolution: TColourAccuracy): number {
        const r = Math.floor(col.r * resolution);
        const g = Math.floor(col.g * resolution);
        const b = Math.floor(col.b * resolution);
        const a = Math.floor(col.a * resolution);

        let hash = r;
        hash = (hash << 8) + g;
        hash = (hash << 8) + b;
        hash = (hash << 8) + a;
        return hash;
    }

    export function hash255(col: RGBA_255): number {
        const r = Math.round(Math.max(0, Math.min(255, col.r)));
        const g = Math.round(Math.max(0, Math.min(255, col.g)));
        const b = Math.round(Math.max(0, Math.min(255, col.b)));
        const a = Math.round(Math.max(0, Math.min(255, col.a)));
        return (r * 16777216) + (g * 65536) + (b * 256) + a;
    }

    export type TColourAccuracy = number;
}

export namespace RGBAColours {
    export const RED: RGBA = { r: 1.0, g: 0.0, b: 0.0, a: 1.0 };
    export const GREEN: RGBA = { r: 0.0, g: 1.0, b: 0.0, a: 1.0 };
    export const BLUE: RGBA = { r: 0.0, g: 0.0, b: 1.0, a: 1.0 };

    export const YELLOW: RGBA = { r: 1.0, g: 1.0, b: 0.0, a: 1.0 };
    export const CYAN: RGBA = { r: 0.0, g: 1.0, b: 1.0, a: 1.0 };
    export const MAGENTA: RGBA = { r: 1.0, g: 0.0, b: 1.0, a: 1.0 };

    export const WHITE: RGBA = { r: 1.0, g: 1.0, b: 1.0, a: 1.0 };
    export const BLACK: RGBA = { r: 0.0, g: 0.0, b: 0.0, a: 1.0 };
}
