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
    up: { name?: string; colour?: RGBA };
    down: { name?: string; colour?: RGBA };
    north: { name?: string; colour?: RGBA };
    east: { name?: string; colour?: RGBA };
    south: { name?: string; colour?: RGBA };
    west: { name?: string; colour?: RGBA };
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

export const COLOR_CHART_MAX_DELTA_E = 20.0;

export function normalizeColorChartError(rawScore: number): number {
    return Math.max(0, Math.min(1.0, rawScore / COLOR_CHART_MAX_DELTA_E));
}

export function classifyColorChartQuality(error01: number): TColorChartQuality {
    if (error01 < 0.25) return 'excellent';
    if (error01 < 0.50) return 'good';
    if (error01 < 0.75) return 'fair';
    return 'poor';
}

function computePurePerceptualScore(
    source: RGBA,
    candidate: RGBA,
    lab1: readonly [number, number, number],
    lab2?: readonly [number, number, number],
): { rawScore: number; deltaE00: number; lab2: readonly [number, number, number] } {
    const resolvedLab2 = lab2 ?? RGBAUtil.toLab(candidate);
    const deltaE00 = ciede2000DeltaEFromLab(lab1, resolvedLab2);

    // Smooth continuous opacity penalty so semi-transparent glass/ice blocks do not
    // masquerade as solid opaque colour matches (and vice versa), without cliff discontinuities.
    const alphaDiff = Math.abs(source.a - candidate.a);
    const alphaPenalty = alphaDiff * 36.0;

    return {
        rawScore: Math.max(0, deltaE00 + alphaPenalty),
        deltaE00,
        lab2: resolvedLab2,
    };
}

/**
 * Pure scalar perceptual score (CIEDE2000 ΔE00 + smooth alpha mismatch) matching `computeColorChartError.rawScore`.
 */
export function computeColorChartRawScore(
    source: RGBA,
    candidate: RGBA,
    sourceLab?: readonly [number, number, number],
): number {
    const lab1 = sourceLab ?? RGBAUtil.toLab(source);
    return computePurePerceptualScore(source, candidate, lab1).rawScore;
}

/**
 * Evaluates a block across all visible exposed faces:
 * - When all visible faces share the same colour (most solid blocks), returns pure `computeColorChartRawScore`.
 * - When 2+ exposed faces differ significantly (e.g., logs, crafting table, warped stems/nylium),
 *   blends average, RMS, and worst exposed face score so a misleading multi-face average never
 *   creates an unexpected contrasting face spot.
 */
export function computeBlockColorChartRawScore(
    source: RGBA,
    averageColour: RGBA,
    visibleFaceColours?: ReadonlyArray<RGBA>,
    sourceLab?: readonly [number, number, number],
): number {
    const lab1 = sourceLab ?? RGBAUtil.toLab(source);
    if (!visibleFaceColours || visibleFaceColours.length <= 1) {
        return computePurePerceptualScore(source, visibleFaceColours?.[0] ?? averageColour, lab1).rawScore;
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

    const avgScore = computePurePerceptualScore(source, averageColour, lab1).rawScore;
    if (!facesDiffer) {
        return avgScore;
    }

    let maxFaceScore = 0;
    let sumSq = 0;
    for (let i = 0; i < visibleFaceColours.length; ++i) {
        const fs = computePurePerceptualScore(source, visibleFaceColours[i], lab1).rawScore;
        if (fs > maxFaceScore) {
            maxFaceScore = fs;
        }
        sumSq += fs * fs;
    }
    const rmsScore = Math.sqrt(sumSq / visibleFaceColours.length);
    return 0.35 * avgScore + 0.35 * rmsScore + 0.30 * maxFaceScore;
}

export function extractVisibleFaceColours(faces: IColorChartBlockFaces, faceVisibility?: number, fallbackColour?: RGBA): RGBA[] {
    const pick = (face: { colour?: RGBA }): RGBA | undefined => face.colour ?? fallbackColour;
    const allFaces = [
        pick(faces.up),
        pick(faces.down),
        pick(faces.north),
        pick(faces.east),
        pick(faces.south),
        pick(faces.west),
    ].filter((c): c is RGBA => c !== undefined);

    if (faceVisibility === undefined || faceVisibility === 0) {
        return allFaces;
    }
    const visible: RGBA[] = [];
    const pushIf = (bit: number, face: { colour?: RGBA }) => {
        if ((faceVisibility & bit) !== 0) {
            const c = pick(face);
            if (c) visible.push(c);
        }
    };
    pushIf(1 << 0, faces.up);
    pushIf(1 << 1, faces.down);
    pushIf(1 << 2, faces.north);
    pushIf(1 << 3, faces.east);
    pushIf(1 << 4, faces.south);
    pushIf(1 << 5, faces.west);
    return visible;
}

/**
 * Computes realistic perceptual mismatch between an original voxel colour and an
 * assigned Minecraft block colour using pure CIEDE2000 + continuous alpha weighting.
 */
export function computeColorChartError(source: RGBA, candidate: RGBA): IColorChartComparison {
    const lab1 = RGBAUtil.toLab(source);
    const { rawScore, deltaE00, lab2 } = computePurePerceptualScore(source, candidate, lab1);
    const dl = lab1[0] - lab2[0];
    const da = lab1[1] - lab2[1];
    const db = lab1[2] - lab2[2];
    const deltaE76 = Math.sqrt(dl * dl + da * da + db * db);

    const error01 = normalizeColorChartError(rawScore);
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

/**
 * Single canonical block evaluation shared identically by:
 * 1) `CIEDE2000` block assignment (`AtlasPalette._scoreBlock`),
 * 2) 3D Color Chart heatmap buffer generation (`ChunkedBufferGenerator.fromBlockMesh`), and
 * 3) Color Chart Inspector candidate ranking (`rankColorChartCandidates`).
 */
export function evaluateBlockColorChartMatch(
    sourceColour: RGBA,
    entry: IColorChartBlockEntry,
    contextualAveraging = true,
    faceVisibility?: number,
    sourceLab?: readonly [number, number, number],
): { colour: RGBA; comparison: IColorChartComparison } {
    const resolvedLab1 = sourceLab ?? RGBAUtil.toLab(sourceColour);
    const useFaces = contextualAveraging && Boolean(entry.faces) && (faceVisibility === undefined || faceVisibility !== 0);
    if (!useFaces || !entry.faces) {
        return {
            colour: entry.colour,
            comparison: computeColorChartError(sourceColour, entry.colour),
        };
    }

    const visibleFaces = extractVisibleFaceColours(entry.faces, faceVisibility, entry.colour);
    const contextualColour = visibleFaces.length > 0 ?
        RGBAUtil.averageLinear(...visibleFaces) :
        entry.colour;
    const baseComparison = computeColorChartError(sourceColour, contextualColour);
    const effectiveRawScore = computeBlockColorChartRawScore(
        sourceColour,
        contextualColour,
        visibleFaces,
        resolvedLab1,
    );
    const effectiveError01 = normalizeColorChartError(effectiveRawScore);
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
    options?: {
        contextualAveraging?: boolean;
        excludedBlockNames?: ReadonlySet<string>;
    },
): IColorChartCandidateRanking {
    const sourceLab = RGBAUtil.toLab(sourceColour);
    const contextualAveraging = options?.contextualAveraging ?? true;
    const excluded = options?.excludedBlockNames;
    const currentEvaluated = evaluateBlockColorChartMatch(
        sourceColour,
        {
            name: currentBlockName,
            colour: currentBlockColour,
            faces: currentBlockFaces,
        },
        contextualAveraging,
        faceVisibility,
        sourceLab,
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
        if (!entry || seen.has(entry.name) || excluded?.has(entry.name)) continue;
        seen.add(entry.name);

        const evaluated = evaluateBlockColorChartMatch(
            sourceColour,
            entry,
            contextualAveraging,
            faceVisibility,
            sourceLab,
        );
        const item: IColorChartBlockCandidate = {
            name: entry.name,
            colour: evaluated.colour,
            comparison: evaluated.comparison,
        };
        if (evaluated.comparison.rawScore < currentEvaluated.comparison.rawScore - 1e-6) {
            better.push(item);
        } else if (evaluated.comparison.rawScore > currentEvaluated.comparison.rawScore + 1e-6) {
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
