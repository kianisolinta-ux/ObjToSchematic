import assert from 'node:assert/strict';
import test from 'node:test';

import { delightTextureRgba } from './intrinsic_delight';

function luma(r: number, g: number, b: number): number {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('fast delight mode returns valid non-mutated copy', () => {
    const w = 16;
    const h = 16;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        src[i * 4] = 40;
        src[i * 4 + 1] = 120;
        src[i * 4 + 2] = 200;
        src[i * 4 + 3] = 255;
    }
    const snapshot = new Uint8ClampedArray(src);
    const res = delightTextureRgba(src, w, h, { algorithm: 'fast', brightnessOffset: 0 });
    assert.equal(res.rgba.length, src.length);
    assert.equal(res.algorithm, 'fast');
    assert.deepEqual(src, snapshot, 'source buffer must not be mutated');
    assert.equal(res.rgba[3], 255);
});

test('fast delight strength=0 preserves original RGB values', () => {
    const w = 8;
    const h = 8;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        src[i * 4] = 35;
        src[i * 4 + 1] = 110;
        src[i * 4 + 2] = 215;
        src[i * 4 + 3] = 220;
    }

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 0,
        specularRemoval: 1,
        shadowLift: 1,
        brightnessOffset: 0,
    });

    assert.deepEqual(res.rgba, src);
});

test('fast delight specularRemoval compresses bright glare pixels', () => {
    const w = 8;
    const h = 8;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        src[i * 4] = 248;
        src[i * 4 + 1] = 245;
        src[i * 4 + 2] = 242;
        src[i * 4 + 3] = 255;
    }

    const low = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 1,
        specularRemoval: 0,
        shadowLift: 0,
    });
    const high = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 1,
        specularRemoval: 1,
        shadowLift: 0,
    });

    const beforeLuma = luma(src[0], src[1], src[2]);
    const lowLuma = luma(low.rgba[0], low.rgba[1], low.rgba[2]);
    const highLuma = luma(high.rgba[0], high.rgba[1], high.rgba[2]);
    assert.ok(highLuma < beforeLuma, `expected high specularRemoval to lower bright glare luma: before=${beforeLuma}, after=${highLuma}`);
    assert.ok(highLuma < lowLuma, `expected high specularRemoval (${highLuma}) < low specularRemoval (${lowLuma})`);
    assert.ok(high.specularPixelsFixed > 0, 'expected specularPixelsFixed to be counted');
});

test('fast delight shadowLift brightens dark shaded pixels', () => {
    const w = 8;
    const h = 8;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        src[i * 4] = 55;
        src[i * 4 + 1] = 38;
        src[i * 4 + 2] = 28;
        src[i * 4 + 3] = 255;
    }

    const low = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 1,
        specularRemoval: 0,
        shadowLift: 0,
    });
    const high = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 1,
        specularRemoval: 0,
        shadowLift: 1,
    });

    const beforeLuma = luma(src[0], src[1], src[2]);
    const lowLuma = luma(low.rgba[0], low.rgba[1], low.rgba[2]);
    const highLuma = luma(high.rgba[0], high.rgba[1], high.rgba[2]);
    assert.ok(highLuma > beforeLuma, `expected high shadowLift to raise shadow luma: before=${beforeLuma}, after=${highLuma}`);
    assert.ok(highLuma > lowLuma, `expected high shadowLift (${highLuma}) > low shadowLift (${lowLuma})`);
});

test('fast delight preserves alpha channel and protects pure black pixels', () => {
    const w = 8;
    const h = 8;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; ++i) {
        if (i === 0) {
            src[0] = 0;
            src[1] = 0;
            src[2] = 0;
            src[3] = 180;
        } else {
            src[i * 4] = 80;
            src[i * 4 + 1] = 60;
            src[i * 4 + 2] = 45;
            src[i * 4 + 3] = 217;
        }
    }

    const res = delightTextureRgba(src, w, h, {
        algorithm: 'fast',
        strength: 1,
        specularRemoval: 1,
        shadowLift: 1,
    });

    assert.equal(res.rgba[3], 180);
    assert.equal(res.rgba[4 + 3], 217);
    assert.ok(luma(res.rgba[0], res.rgba[1], res.rgba[2]) < 25, 'pure black pixel should stay very dark');
});
