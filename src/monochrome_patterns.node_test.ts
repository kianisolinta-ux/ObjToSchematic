import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyMonochromeToneCurve,
    clampMonoBrightness,
    clampMonoContrast,
    clampMonoRotationDeg,
    clampMonoScale,
    computeColourToneControlState,
    computeMonoTileSize,
    generateMonochromePatternData,
    hashVoxelCoord3D,
    MONOCHROME_PATTERN_SPECS,
    projectionToInt,
    projectModelPoint2D,
    renderPatternPreviewPixels,
} from './monochrome_patterns';

test('all 16 monochrome transition patterns generate valid bounded threshold distributions', () => {
    assert.equal(MONOCHROME_PATTERN_SPECS.length, 16);
    for (const spec of MONOCHROME_PATTERN_SPECS) {
        const bytes = generateMonochromePatternData(spec.id);
        assert.equal(bytes.length, spec.size * spec.size);

        let min = 255;
        let max = 0;
        let sum = 0;
        for (let i = 0; i < bytes.length; ++i) {
            const v = bytes[i];
            if (v < min) min = v;
            if (v > max) max = v;
            sum += v;
        }
        assert.ok(min >= 2 && max <= 253, `${spec.id} thresholds stayed within [2..253] (got ${min}..${max})`);
        assert.ok(max - min >= 150, `${spec.id} spans broad tonal range (${min}..${max})`);
        const mean = sum / bytes.length;
        assert.ok(mean > 55 && mean < 200, `${spec.id} mean threshold balanced (${mean.toFixed(1)})`);
    }
});

test('circles transition pattern increases threshold monotonically away from circle centres', () => {
    const size = 128;
    const bytes = generateMonochromePatternData('circles');
    const centerVal = bytes[0]; // (0.5/128, 0.5/128) near (0,0)
    const midVal = bytes[Math.floor(size * 0.12) * size + Math.floor(size * 0.12)];
    const edgeVal = bytes[Math.floor(size * 0.5) * size + 0];
    assert.ok(centerVal < midVal, `center (${centerVal}) < mid (${midVal})`);
    assert.ok(midVal < edgeVal, `mid (${midVal}) < edge (${edgeVal})`);
});

test('renderPatternPreviewPixels outputs strict black or white pixels only for all 16 patterns', () => {
    for (const spec of MONOCHROME_PATTERN_SPECS) {
        const rgba = renderPatternPreviewPixels(spec.id, 48, 24);
        assert.equal(rgba.length, 48 * 24 * 4);
        let blackCount = 0;
        let whiteCount = 0;
        for (let i = 0; i < rgba.length; i += 4) {
            assert.equal(rgba[i], rgba[i + 1]);
            assert.equal(rgba[i], rgba[i + 2]);
            assert.equal(rgba[i + 3], 255);
            assert.ok(rgba[i] === 0 || rgba[i] === 255, `pixel must be strict black or white, got ${rgba[i]}`);
            if (rgba[i] === 0) ++blackCount;
            else ++whiteCount;
        }
        assert.ok(blackCount > 50 && whiteCount > 50, `${spec.id} preview shows both black and white`);
    }
});

test('hashVoxelCoord3D distributes voxel thresholds uniformly across [0, 1)', () => {
    let sum = 0;
    let count = 0;
    const seen = new Set<number>();
    for (let x = 0; x < 6; ++x) {
        for (let y = 0; y < 6; ++y) {
            for (let z = 0; z < 6; ++z) {
                const h = hashVoxelCoord3D(x, y, z);
                assert.ok(h >= 0 && h < 1);
                sum += h;
                ++count;
                seen.add(Math.round(h * 10000));
            }
        }
    }
    const mean = sum / count;
    assert.ok(mean > 0.35 && mean < 0.65, `mean=${mean}`);
    assert.ok(seen.size > 200, 'hashes across 216 voxels are distinct');
});

test('computeColourToneControlState enables grayscale and monochrome for Mesh and VoxelMesh only, not BlockMesh', () => {
    assert.deepEqual(computeColourToneControlState(0, 'grayscale'), {
        enabled: false,
        grayscaleActive: false,
        monochromeActive: false,
        effectiveMode: 'normal',
    });

    assert.deepEqual(computeColourToneControlState(1, 'grayscale'), {
        enabled: true,
        grayscaleActive: true,
        monochromeActive: false,
        effectiveMode: 'grayscale',
    });

    assert.deepEqual(computeColourToneControlState(2, 'monochrome'), {
        enabled: true,
        grayscaleActive: false,
        monochromeActive: true,
        effectiveMode: 'monochrome',
    });

    assert.deepEqual(computeColourToneControlState(3, 'monochrome'), {
        enabled: false,
        grayscaleActive: false,
        monochromeActive: false,
        effectiveMode: 'normal',
    });

    assert.deepEqual(computeColourToneControlState(3, 'grayscale'), {
        enabled: false,
        grayscaleActive: false,
        monochromeActive: false,
        effectiveMode: 'normal',
    });
});

test('voxel model-space projection yields identical UV across all 6 faces of the same voxel cube', () => {
    const faceNormals: Array<[number, number, number]> = [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0, 0, 1],
        [0, 0, -1],
    ];
    for (const proj of ['auto', 'xy', 'xz', 'zy'] as const) {
        const expected = projectModelPoint2D(0.2, -0.15, 0.35, 1, 0, 0, proj, true);
        for (const [nx, ny, nz] of faceNormals) {
            const actual = projectModelPoint2D(0.2, -0.15, 0.35, nx, ny, nz, proj, true);
            assert.deepEqual(actual, expected, `voxel projection ${proj} invariant across normal (${nx},${ny},${nz})`);
        }
    }
});

test('monochrome parameter clamping, tile sizing, and tone curve behave deterministically', () => {
    assert.equal(clampMonoScale(0.05), 0.25);
    assert.equal(clampMonoScale(10), 4.0);
    assert.equal(clampMonoRotationDeg(450), 90);
    assert.equal(clampMonoRotationDeg(-45), 315);
    assert.equal(clampMonoContrast(0.1), 0.4);
    assert.equal(clampMonoContrast(5.0), 2.5);
    assert.equal(clampMonoBrightness(-1.0), -0.5);
    assert.equal(clampMonoBrightness(1.0), 0.5);
    assert.equal(projectionToInt('auto'), 0);
    assert.equal(projectionToInt('xy'), 1);
    assert.equal(projectionToInt('xz'), 2);
    assert.equal(projectionToInt('zy'), 3);
    assert.ok(computeMonoTileSize('circles', 2.0) > computeMonoTileSize('circles', 1.0));
    assert.ok(applyMonochromeToneCurve(0.6, 2.0, 0.0) > 0.6);
    assert.ok(applyMonochromeToneCurve(0.5, 1.0, 0.2) > 0.65);
    assert.ok(applyMonochromeToneCurve(0.5, 1.0, -0.2) < 0.35);
});
