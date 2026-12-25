import { TDichromeThresholdMode } from './util/type_util';

const HIST_BINS = 256;

/**
 * Computes optimal 2-class threshold in [0, 1] using Otsu's maximum
 * between-class variance method on a normalized tone histogram.
 */
export function computeOtsuThreshold2Class(tones: readonly number[], minTone: number, maxTone: number): number {
    const range = maxTone - minTone;
    if (tones.length === 0 || range <= 1e-6) {
        return (minTone + maxTone) * 0.5;
    }

    const hist = new Float64Array(HIST_BINS);
    for (let i = 0; i < tones.length; ++i) {
        const norm = Math.max(0, Math.min(1, (tones[i] - minTone) / range));
        const bin = Math.min(HIST_BINS - 1, Math.floor(norm * (HIST_BINS - 1)));
        hist[bin] += 1;
    }

    let totalSum = 0;
    for (let b = 0; b < HIST_BINS; ++b) {
        totalSum += b * hist[b];
    }

    const totalCount = tones.length;
    let w0 = 0;
    let sum0 = 0;
    let bestVar = -1;
    let bestBinStart = HIST_BINS >> 1;
    let bestBinEnd = HIST_BINS >> 1;

    for (let b = 0; b < HIST_BINS - 1; ++b) {
        w0 += hist[b];
        if (w0 <= 0) continue;
        const w1 = totalCount - w0;
        if (w1 <= 0) break;

        sum0 += b * hist[b];
        const m0 = sum0 / w0;
        const m1 = (totalSum - sum0) / w1;
        const between = w0 * w1 * (m0 - m1) * (m0 - m1);
        const tol = Math.max(1e-9, bestVar * 1e-12);
        if (between > bestVar + tol) {
            bestVar = between;
            bestBinStart = b;
            bestBinEnd = b;
        } else if (Math.abs(between - bestVar) <= tol) {
            bestBinEnd = b;
        }
    }

    const bestBin = (bestBinStart + bestBinEnd) * 0.5;
    const frac = (bestBin + 0.5) / HIST_BINS;
    return minTone + frac * range;
}

/**
 * Computes quantile (equal-frequency) bucket boundaries so every block in a
 * multi-tone palette gets balanced representation even on skewed models.
 */
export function computeQuantileThresholds(
    tones: readonly number[],
    numBlocks: number,
    minTone: number,
    maxTone: number,
): number[] {
    const n = Math.max(2, numBlocks);
    if (tones.length < n || maxTone - minTone <= 1e-6) {
        const out: number[] = [];
        const step = (maxTone - minTone) / n;
        for (let i = 1; i < n; ++i) out.push(minTone + step * i);
        return out;
    }
    const sorted = Array.from(tones).sort((a, b) => a - b);
    const out: number[] = [];
    for (let i = 1; i < n; ++i) {
        const idx = Math.min(sorted.length - 1, Math.floor((sorted.length * i) / n));
        out.push(sorted[idx]);
    }
    return out;
}

/**
 * Multi-class adaptive Otsu thresholds:
 * - For 2 blocks, exact Otsu.
 * - For N >= 3 blocks, initializes with quantiles then runs iterative
 *   1D Lloyd / K-means refinement maximizing between-class variance.
 */
export function computeMultiOtsuThresholds(
    tones: readonly number[],
    numBlocks: number,
    minTone: number,
    maxTone: number,
): number[] {
    const n = Math.max(2, numBlocks);
    if (n === 2) {
        return [computeOtsuThreshold2Class(tones, minTone, maxTone)];
    }
    const range = maxTone - minTone;
    if (tones.length < n || range <= 1e-6) {
        return computeQuantileThresholds(tones, n, minTone, maxTone);
    }

    const hist = new Float64Array(HIST_BINS);
    for (let i = 0; i < tones.length; ++i) {
        const norm = Math.max(0, Math.min(1, (tones[i] - minTone) / range));
        const bin = Math.min(HIST_BINS - 1, Math.floor(norm * (HIST_BINS - 1)));
        hist[bin] += 1;
    }

    // Initialize centroids from quantiles
    const initThresh = computeQuantileThresholds(tones, n, minTone, maxTone);
    const bounds = new Array<number>(n + 1);
    bounds[0] = 0;
    bounds[n] = HIST_BINS;
    for (let i = 1; i < n; ++i) {
        bounds[i] = Math.max(1, Math.min(HIST_BINS - 1, Math.round(((initThresh[i - 1] - minTone) / range) * HIST_BINS)));
    }

    const centroids = new Array<number>(n).fill(0);
    for (let iter = 0; iter < 16; ++iter) {
        // Update centroids
        for (let k = 0; k < n; ++k) {
            let sum = 0;
            let cnt = 0;
            for (let b = bounds[k]; b < bounds[k + 1]; ++b) {
                sum += b * hist[b];
                cnt += hist[b];
            }
            centroids[k] = cnt > 0 ? sum / cnt : ((k + 0.5) / n) * HIST_BINS;
        }
        // Update split boundaries as midpoints between adjacent centroids
        let changed = false;
        for (let k = 1; k < n; ++k) {
            const nextB = Math.max(
                bounds[k - 1] + 1,
                Math.min(HIST_BINS - (n - k), Math.round((centroids[k - 1] + centroids[k]) * 0.5)),
            );
            if (nextB !== bounds[k]) {
                bounds[k] = nextB;
                changed = true;
            }
        }
        if (!changed) break;
    }

    const out: number[] = [];
    for (let k = 1; k < n; ++k) {
        out.push(minTone + (bounds[k] / HIST_BINS) * range);
    }
    return out;
}

/**
 * Computes tone-band thresholds supporting explicit 'uniform', 'auto-otsu',
 * and 'auto-quantile' modes. When explicit percentage weights are non-uniform,
 * percentages gently bias the computed bands.
 */
export function computeToneBandThresholds(
    tones: readonly number[],
    numBlocks: number,
    minTone: number,
    maxTone: number,
    mode: TDichromeThresholdMode,
    uniformThresholds: readonly number[],
): number[] {
    if (mode === 'auto-otsu') {
        return computeMultiOtsuThresholds(tones, numBlocks, minTone, maxTone);
    }
    if (mode === 'auto-quantile') {
        return computeQuantileThresholds(tones, numBlocks, minTone, maxTone);
    }
    return Array.from(uniformThresholds);
}
