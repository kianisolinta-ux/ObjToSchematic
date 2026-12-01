import { RGBA, RGBAUtil } from './colour';
import { ciede2000DeltaEFromLab } from './colour_algorithms';

export type TColorChartQuality = 'excellent' | 'good' | 'fair' | 'poor';

export interface IColorChartComparison {
    rawScore: number;
    error01: number;
    errorPct: number;
    deltaE00: number;
    deltaE76: number;
    deltaR: number;
    deltaG: number;
    deltaB: number;
    rgbDistance: number;
    quality: TColorChartQuality;
    sourceHex: string;
    candidateHex: string;
}

export interface IColorChartBlockFaces {
    up: { colour: RGBA };
    down: { colour: RGBA };
    north: { colour: RGBA };
    east: { colour: RGBA };
    south: { colour: RGBA };
    west: { colour: RGBA };
}

export interface IColorChartBlockEntry {
    name: string;
    colour: RGBA;
    faces?: IColorChartBlockFaces;
}

export interface IColorChartBlockCandidate {
    name: string;
    colour: RGBA;
    comparison: IColorChartComparison;
}

export interface IColorChartCandidateRanking {
    current: IColorChartBlockCandidate;
    better: IColorChartBlockCandidate[];
    worse: IColorChartBlockCandidate[];
}

export function classifyColorChartQuality(error01: number): TColorChartQuality {
    if (error01 < 0.24) return 'excellent';
    if (error01 < 0.48) return 'good';
    if (error01 < 0.74) return 'fair';
    return 'poor';
}

function computeChromaAndAlphaScore(
    source: RGBA,
    candidate: RGBA,
    lab1: readonly [number, number, number],
    lab2?: readonly [number, number, number],
): { rawScore: number; deltaE00: number; lab2: readonly [number, number, number] } {
    const resolvedLab2 = lab2 ?? RGBAUtil.toLab(candidate);
    const [L1, a1, b1] = lab1;
    const [L2, a2, b2] = resolvedLab2;
    const c1 = Math.hypot(a1, b1);
    const c2 = Math.hypot(a2, b2);

    const deltaE00 = ciede2000DeltaEFromLab(lab1, resolvedLab2);

    // Penalise chroma collapse (chromatic source -> near-achromatic block like white/grey/black)
    // as well as hue/saturation drift so washed-out substitutions stand out honestly.
    let chromaPenalty = 0;
    if (c1 > 10 && c2 < 6) {
        chromaPenalty = 0.45 * (c1 - c2);
    } else if (c1 > 14 && c2 < c1 * 0.4) {
        chromaPenalty = 0.25 * (c1 - c2);
    }
    const chromaDot = c1 > 1e-4 && c2 > 1e-4 ? (a1 * a2 + b1 * b2) / (c1 * c2) : 1;
    if (c1 > 12 && c2 > 12 && chromaDot < 0.25 && Math.abs(L1 - L2) < 15) {
        chromaPenalty += (0.25 - chromaDot) * 4.0;
    }

    // Penalise opacity mismatch so semi-transparent blocks (stained glass, glass, ice)
    // do not masquerade as solid opaque colour matches (and vice versa).
    const alphaDiff = Math.abs(source.a - candidate.a);
    const alphaPenalty = alphaDiff > 0.05 ? alphaDiff * 24.0 : 0;

    return {
        rawScore: Math.max(0, deltaE00 + chromaPenalty + alphaPenalty),
        deltaE00,
        lab2: resolvedLab2,
    };
}

/**
 * Fast scalar perceptual score (DeltaE00 + chroma washout + alpha mismatch) matching `computeColorChartError.rawScore`.
 */
export function computeColorChartRawScore(
    source: RGBA,
    candidate: RGBA,
    sourceLab?: readonly [number, number, number],
): number {
    const lab1 = sourceLab ?? RGBAUtil.toLab(source);
    return computeChromaAndAlphaScore(source, candidate, lab1).rawScore;
}

/**
 * Evaluates a block across all visible exposed faces:
 * - When all visible faces share the same colour (most solid blocks), returns `computeColorChartRawScore`.
 * - When 2+ exposed faces differ significantly (e.g., logs, crafting table, warped stems/nylium),
 *   blends average, RMS, and worst exposed face score so a misleading multi-face average never
 *   creates an unexpected red face spot.
 */
export function computeBlockColorChartRawScore(
    source: RGBA,
    averageColour: RGBA,
    visibleFaceColours?: ReadonlyArray<RGBA>,
    sourceLab?: readonly [number, number, number],
): number {
    const lab1 = sourceLab ?? RGBAUtil.toLab(source);
    if (!visibleFaceColours || visibleFaceColours.length <= 1) {
        return computeChromaAndAlphaScore(source, visibleFaceColours?.[0] ?? averageColour, lab1).rawScore;
    }

    const first = visibleFaceColours[0];
    let facesDiffer = false;
    for (let i = 1; i < visibleFaceColours.length; ++i) {
        const fc = visibleFaceColours[i];
        if (
            Math.abs(fc.r - first.r) > 1e-4 ||
            Math.abs(fc.g - first.g) > 1e-4 ||
            Math.abs(fc.b - first.b) > 1e-4 ||
            Math.abs(fc.a - first.a) > 1e-4
        ) {
            facesDiffer = true;
            break;
        }
    }

    const avgScore = computeChromaAndAlphaScore(source, averageColour, lab1).rawScore;
    if (!facesDiffer) {
        return avgScore;
    }

    let maxFaceScore = 0;
    let sumSq = 0;
    for (let i = 0; i < visibleFaceColours.length; ++i) {
        const fs = computeChromaAndAlphaScore(source, visibleFaceColours[i], lab1).rawScore;
        if (fs > maxFaceScore) {
            maxFaceScore = fs;
        }
        sumSq += fs * fs;
    }
    const rmsScore = Math.sqrt(sumSq / visibleFaceColours.length);
    return 0.35 * avgScore + 0.35 * rmsScore + 0.30 * maxFaceScore;
}

export function extractVisibleFaceColours(faces: IColorChartBlockFaces, faceVisibility?: number): RGBA[] {
    if (faceVisibility === undefined || faceVisibility === 0) {
        return [
            faces.up.colour,
            faces.down.colour,
            faces.north.colour,
            faces.east.colour,
            faces.south.colour,
            faces.west.colour,
        ];
    }
    const visible: RGBA[] = [];
    if (faceVisibility & (1 << 0)) visible.push(faces.up.colour);
    if (faceVisibility & (1 << 1)) visible.push(faces.down.colour);
    if (faceVisibility & (1 << 2)) visible.push(faces.north.colour);
    if (faceVisibility & (1 << 3)) visible.push(faces.east.colour);
    if (faceVisibility & (1 << 4)) visible.push(faces.south.colour);
    if (faceVisibility & (1 << 5)) visible.push(faces.west.colour);
    return visible;
}

/**
 * Computes realistic perceptual mismatch between an original voxel colour and an
 * assigned Minecraft block (or block face) colour.
 */
export function computeColorChartError(source: RGBA, candidate: RGBA): IColorChartComparison {
    const lab1 = RGBAUtil.toLab(source);
    const { rawScore, deltaE00, lab2 } = computeChromaAndAlphaScore(source, candidate, lab1);
    const dl = lab1[0] - lab2[0];
    const da = lab1[1] - lab2[1];
    const db = lab1[2] - lab2[2];
    const deltaE76 = Math.sqrt(dl * dl + da * da + db * db);

    const error01 = Math.min(1.0, rawScore / 22.0);
    const errorPct = Math.round(error01 * 100);

    const s255 = RGBAUtil.toRGBA255(source);
    const c255 = RGBAUtil.toRGBA255(candidate);
    const deltaR = Math.round(c255.r - s255.r);
    const deltaG = Math.round(c255.g - s255.g);
    const deltaB = Math.round(c255.b - s255.b);
    const rgbDistance = Math.round(Math.hypot(deltaR, deltaG, deltaB));

    return {
        rawScore,
        error01,
        errorPct,
        deltaE00,
        deltaE76,
        deltaR,
        deltaG,
        deltaB,
        rgbDistance,
        quality: classifyColorChartQuality(error01),
        sourceHex: RGBAUtil.toHexString(source),
        candidateHex: RGBAUtil.toHexString(candidate),
    };
}

function evaluateEntryForRanking(
    sourceColour: RGBA,
    entry: IColorChartBlockEntry,
    sourceLab: readonly [number, number, number],
    faceVisibility?: number,
): { colour: RGBA; comparison: IColorChartComparison } {
    if (!entry.faces) {
        return {
            colour: entry.colour,
            comparison: computeColorChartError(sourceColour, entry.colour),
        };
    }

    const visibleFaces = extractVisibleFaceColours(entry.faces, faceVisibility);
    const contextualColour = visibleFaces.length > 0 ?
        RGBAUtil.averageLinear(...visibleFaces) :
        entry.colour;
    const baseComparison = computeColorChartError(sourceColour, contextualColour);
    const effectiveRawScore = computeBlockColorChartRawScore(
        sourceColour,
        contextualColour,
        visibleFaces,
        sourceLab,
    );
    const effectiveError01 = Math.min(1.0, effectiveRawScore / 22.0);
    return {
        colour: contextualColour,
        comparison: {
            ...baseComparison,
            rawScore: effectiveRawScore,
            error01: effectiveError01,
            errorPct: Math.round(effectiveError01 * 100),
            quality: classifyColorChartQuality(effectiveError01),
        },
    };
}

export function rankColorChartCandidates(
    sourceColour: RGBA,
    currentBlockName: string,
    currentBlockColour: RGBA,
    paletteEntries: ReadonlyArray<IColorChartBlockEntry>,
    limit = 5,
    faceVisibility?: number,
    currentBlockFaces?: IColorChartBlockFaces,
): IColorChartCandidateRanking {
    const sourceLab = RGBAUtil.toLab(sourceColour);
    const currentEvaluated = evaluateEntryForRanking(
        sourceColour,
        {
            name: currentBlockName,
            colour: currentBlockColour,
            faces: currentBlockFaces,
        },
        sourceLab,
        faceVisibility,
    );
    const current: IColorChartBlockCandidate = {
        name: currentBlockName,
        colour: currentEvaluated.colour,
        comparison: currentEvaluated.comparison,
    };

    const better: IColorChartBlockCandidate[] = [];
    const worse: IColorChartBlockCandidate[] = [];
    const seen = new Set<string>([currentBlockName]);

    for (let i = 0; i < paletteEntries.length; ++i) {
        const entry = paletteEntries[i];
        if (!entry || seen.has(entry.name)) continue;
        seen.add(entry.name);

        const evaluated = evaluateEntryForRanking(sourceColour, entry, sourceLab, faceVisibility);
        const item: IColorChartBlockCandidate = {
            name: entry.name,
            colour: evaluated.colour,
            comparison: evaluated.comparison,
        };
        if (evaluated.comparison.rawScore < currentEvaluated.comparison.rawScore - 1e-4) {
            better.push(item);
        } else if (evaluated.comparison.rawScore > currentEvaluated.comparison.rawScore + 1e-4) {
            worse.push(item);
        }
    }

    better.sort((a, b) => a.comparison.rawScore - b.comparison.rawScore);
    worse.sort((a, b) => a.comparison.rawScore - b.comparison.rawScore);

    return {
        current,
        better: better.slice(0, limit),
        worse: worse.slice(0, limit),
    };
}
