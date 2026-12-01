import assert from 'node:assert/strict';
import test from 'node:test';

import { RGBAUtil } from './colour';

test('RGBAUtil.lerpLinear interpolates in physical linear light instead of naive gamma space', () => {
    const midGray = RGBAUtil.lerpLinear(
        { r: 0, g: 0, b: 0, a: 1 },
        { r: 1, g: 1, b: 1, a: 1 },
        0.5,
    );
    assert.ok(midGray.r > 0.72 && midGray.r < 0.75, `expected ~0.735, got ${midGray.r}`);
    assert.equal(midGray.a, 1);

    const yellowMix = RGBAUtil.lerpLinear(
        { r: 1, g: 0, b: 0, a: 1 },
        { r: 0, g: 1, b: 0, a: 1 },
        0.5,
    );
    assert.ok(yellowMix.r > 0.72 && yellowMix.g > 0.72, 'red + green linear midpoint stays luminous yellow');
});

test('RGBAUtil.averageLinearAlphaWeighted prevents transparent black fringe halos', () => {
    const pureGreenEdge = RGBAUtil.averageLinearAlphaWeighted(
        { r: 0, g: 1, b: 0, a: 1 },
        { r: 0, g: 0, b: 0, a: 0 },
        { r: 1, g: 0, b: 1, a: 0 },
    );
    assert.equal(pureGreenEdge.r, 0);
    assert.ok(pureGreenEdge.g > 0.99, `expected pure green chroma, got g=${pureGreenEdge.g}`);
    assert.equal(pureGreenEdge.b, 0);
    assert.ok(Math.abs(pureGreenEdge.a - 1 / 3) < 1e-6);

    const emptyAlpha = RGBAUtil.averageLinearAlphaWeighted(
        { r: 1, g: 0, b: 0, a: 0 },
        { r: 0, g: 0, b: 1, a: 0 },
    );
    assert.deepEqual(emptyAlpha, { r: 0, g: 0, b: 0, a: 0 });
});

test('RGBAUtil.bin performs unbiased nearest-step quantization without dark truncation drift', () => {
    const exactMax = RGBAUtil.bin({ r: 1, g: 1, b: 1, a: 1 }, 32);
    assert.deepEqual(exactMax, { r: 255, g: 255, b: 255, a: 255 });

    // Input (135, 92, 62) at resolution 32 should round near (135, 92, 62), not floor by 7-8 units
    const warm = { r: 135 / 255, g: 92 / 255, b: 62 / 255, a: 1 };
    const binned32 = RGBAUtil.bin(warm, 32);
    assert.ok(Math.abs(binned32.r - 135) <= 5, `r drift too high: ${binned32.r}`);
    assert.ok(Math.abs(binned32.g - 92) <= 5, `g drift too high: ${binned32.g}`);
    assert.ok(Math.abs(binned32.b - 62) <= 5, `b drift too high: ${binned32.b}`);

    // At resolution 256 (max colour accuracy), round-trip is exact 0..255
    const binned256 = RGBAUtil.bin(warm, 256);
    assert.deepEqual(binned256, { r: 135, g: 92, b: 62, a: 255 });
});
