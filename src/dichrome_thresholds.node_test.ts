import assert from 'node:assert/strict';
import test from 'node:test';

import {
    computeMultiOtsuThresholds,
    computeOtsuThreshold2Class,
    computeQuantileThresholds,
    computeToneBandThresholds,
} from './dichrome_thresholds';

test('computeOtsuThreshold2Class cleanly splits a bimodal tone distribution', () => {
    const tones: number[] = [];
    for (let i = 0; i < 60; ++i) tones.push(0.15 + (i % 5) * 0.01);
    for (let i = 0; i < 60; ++i) tones.push(0.82 + (i % 5) * 0.01);

    const t = computeOtsuThreshold2Class(tones, 0, 1);
    assert.ok(t > 0.3 && t < 0.75, `expected split between clusters, got ${t}`);
});

test('computeQuantileThresholds balances skewed distributions into equal-count buckets', () => {
    const tones: number[] = [];
    for (let i = 0; i < 80; ++i) tones.push(0.1 + (i / 80) * 0.2);
    for (let i = 0; i < 20; ++i) tones.push(0.7 + (i / 20) * 0.3);

    const splits = computeQuantileThresholds(tones, 4, 0, 1);
    assert.equal(splits.length, 3);
    assert.ok(splits[0] < splits[1] && splits[1] < splits[2]);
    // Most samples sit below 0.3, so median (50%) must lie below 0.3
    assert.ok(splits[1] < 0.3, `expected median split < 0.3, got ${splits[1]}`);
});

test('computeMultiOtsuThresholds produces strictly increasing splits for 3 and 4 clusters', () => {
    const tones: number[] = [];
    for (let i = 0; i < 40; ++i) tones.push(0.08 + (i % 4) * 0.01);
    for (let i = 0; i < 40; ++i) tones.push(0.48 + (i % 4) * 0.01);
    for (let i = 0; i < 40; ++i) tones.push(0.9 + (i % 4) * 0.01);

    const t3 = computeMultiOtsuThresholds(tones, 3, 0, 1);
    assert.equal(t3.length, 2);
    assert.ok(t3[0] > 0.15 && t3[0] < 0.45, `expected first split between 0.15 and 0.45, got ${t3[0]}`);
    assert.ok(t3[1] > 0.55 && t3[1] < 0.85, `expected second split between 0.55 and 0.85, got ${t3[1]}`);

    const t4 = computeMultiOtsuThresholds(tones, 4, 0, 1);
    assert.equal(t4.length, 3);
    assert.ok(t4[0] < t4[1] && t4[1] < t4[2]);
});

test('computeToneBandThresholds dispatches uniform, auto-otsu, and auto-quantile modes', () => {
    const tones = [0.05, 0.08, 0.12, 0.15, 0.85, 0.88, 0.92, 0.95];
    const uniform = [0.5];
    assert.deepEqual(
        computeToneBandThresholds(tones, 2, 0, 1, 'uniform', uniform),
        [0.5],
    );

    const otsu = computeToneBandThresholds(tones, 2, 0, 1, 'auto-otsu', uniform);
    assert.equal(otsu.length, 1);
    assert.ok(otsu[0] > 0.2 && otsu[0] < 0.8);

    const quant = computeToneBandThresholds(tones, 2, 0, 1, 'auto-quantile', uniform);
    assert.equal(quant.length, 1);
    assert.ok(quant[0] >= 0.15 && quant[0] <= 0.95);
});
