import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyMonochromeToneCurve,
    buildMonochromeSnapshotSignature,
    buildMonochromeStateLookup,
    clampMonoBrightness,
    clampMonoContrast,
    clampMonoRotationDeg,
    clampMonoScale,
    computeColourToneControlState,
    computeMonochromeStateGrid,
    computeMonoTileSize,
    CUSTOM_MONO_PATTERN_PREFIX,
    deleteCustomMonochromePattern,
    evaluateVoxelMonochromeWhite,
    generateMonochromePatternData,
    generatePresetCustomGrid,
    getMonochromePatternDescriptor,
    hashVoxelCoord3D,
    loadCustomMonochromePatterns,
    MONOCHROME_PATTERN_SPECS,
    projectionToInt,
    projectModelPoint2D,
    renderPatternPreviewPixels,
    resamplePatternToGrid,
    saveCustomMonochromePattern,
} from './monochrome_patterns';
import { encodeVoxelKey } from './voxel_edit_engine';

function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
        getItem(key: string): string | null {
            return map.has(key) ? map.get(key)! : null;
        },
        setItem(key: string, value: string): void {
            map.set(key, value);
        },
        removeItem(key: string): void {
            map.delete(key);
        },
    };
}

test('all 32 monochrome transition patterns generate valid bounded threshold distributions', () => {
    assert.equal(MONOCHROME_PATTERN_SPECS.length, 32);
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

test('renderPatternPreviewPixels outputs strict black or white pixels only for all 32 patterns', () => {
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

test('custom monochrome transitions save, load, resolve descriptors, render previews, and delete cleanly', () => {
    const storage = createMemoryStorage();
    assert.deepEqual(loadCustomMonochromePatterns(storage), []);

    // Reject empty names
    const emptyRes = saveCustomMonochromePattern({
        name: '   ',
        sourceBuiltinId: 'spiral',
        size: 128,
        nearest: false,
        defaultTilePx: 20,
    }, storage);
    assert.equal(emptyRes.ok, false);

    // Save a copy of a built-in pattern with custom tuning
    const copyRes = saveCustomMonochromePattern({
        name: 'Spiral Bold',
        sourceBuiltinId: 'spiral',
        size: 128,
        nearest: false,
        defaultTilePx: 24,
        scale: 1.5,
        rotationDeg: 45,
        contrast: 1.25,
        brightness: 0.1,
        projection: 'xy',
    }, storage);
    assert.equal(copyRes.ok, true);
    if (!copyRes.ok) throw new Error('expected ok');
    assert.ok(copyRes.pattern.id.startsWith(CUSTOM_MONO_PATTERN_PREFIX));

    // Save an 8x8 custom painted grid
    const grid8 = generatePresetCustomGrid('checker', 8, 7);
    assert.equal(grid8.length, 64);
    const customRes = saveCustomMonochromePattern({
        name: 'My Checker',
        customGrid: grid8,
        size: 8,
        nearest: true,
        defaultTilePx: 16,
    }, storage);
    assert.equal(customRes.ok, true);
    if (!customRes.ok) throw new Error('expected ok');

    const loaded = loadCustomMonochromePatterns(storage);
    assert.equal(loaded.length, 2);

    const desc = getMonochromePatternDescriptor(customRes.pattern.id, loaded);
    assert.equal(desc.size, 8);
    assert.equal(desc.nearest, true);
    assert.equal(desc.bytes.length, 64);

    const customRgba = renderPatternPreviewPixels(customRes.pattern.id, 48, 24, loaded);
    assert.equal(customRgba.length, 48 * 24 * 4);

    // Resample built-in pattern into editable 8x8 / 16x16 grid and invert check
    const resampled16 = resamplePatternToGrid('diamonds', 16, loaded, false);
    assert.equal(resampled16.length, 256);
    const resampledInv = resamplePatternToGrid('diamonds', 16, loaded, true);
    assert.ok(Math.abs((resampled16[0] + resampledInv[0]) - 255) <= 2);

    const afterDelete = deleteCustomMonochromePattern(copyRes.pattern.id, storage);
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, customRes.pattern.id);
});

test('evaluateVoxelMonochromeWhite classifies pure tones and spatial voxel halftones deterministically', () => {
    const bounds = { minX: 0, minY: 0, minZ: 0, maxX: 8, maxY: 8, maxZ: 8 };
    const snapshot = {
        patternId: 'bayer4',
        scale: 1.0,
        rotationDeg: 0,
        contrast: 1.0,
        brightness: 0.0,
        projection: 'xy' as const,
        patternBytes: Array.from(generateMonochromePatternData('bayer4')),
        patternSize: 4,
        patternNearest: true,
        patternDefaultTilePx: 14,
        use3DNoise: false,
    };

    // Pure black is always false, pure white is always true
    assert.equal(evaluateVoxelMonochromeWhite(4, 4, 4, 0, 0, 0, bounds, snapshot), false);
    assert.equal(evaluateVoxelMonochromeWhite(4, 4, 4, 1, 1, 1, bounds, snapshot), true);

    // Mid-gray across a 4x4 grid produces a mix of black and white voxels (halftoning)
    let whites = 0;
    let blacks = 0;
    for (let x = 0; x < 4; ++x) {
        for (let y = 0; y < 4; ++y) {
            const isWhite = evaluateVoxelMonochromeWhite(x, y, 0, 0.5, 0.5, 0.5, bounds, snapshot);
            if (isWhite) ++whites;
            else ++blacks;
        }
    }
    assert.ok(whites > 0 && blacks > 0, `expected mixed halftones, got whites=${whites}, blacks=${blacks}`);

    // 3D noise mode also evaluates deterministically for the same voxel coordinates
    const noiseSnapshot = {
        ...snapshot,
        patternId: 'noise',
        patternSize: 64,
        patternDefaultTilePx: 96,
        patternBytes: Array.from(generateMonochromePatternData('noise')),
        use3DNoise: true,
    };
    const r1 = evaluateVoxelMonochromeWhite(3, 2, 1, 0.5, 0.5, 0.5, bounds, noiseSnapshot);
    const r2 = evaluateVoxelMonochromeWhite(3, 2, 1, 0.5, 0.5, 0.5, bounds, noiseSnapshot);
    assert.equal(r1, r2);
});

test('computeMonochromeStateGrid and buildMonochromeStateLookup preserve exact 1:1 per-voxel black/white states', () => {
    const bounds = { minX: -2, minY: 0, minZ: -2, maxX: 5, maxY: 7, maxZ: 5 };
    const snapshot = {
        patternId: 'circles',
        scale: 1.15,
        rotationDeg: 35,
        contrast: 1.2,
        brightness: 0.05,
        projection: 'auto' as const,
        patternBytes: Array.from(generateMonochromePatternData('circles')),
        patternSize: 128,
        patternNearest: false,
        patternDefaultTilePx: 18,
        use3DNoise: false,
    };

    const cells: Array<{ x: number; y: number; z: number; colour: { r: number; g: number; b: number } }> = [];
    for (let x = bounds.minX; x <= bounds.maxX; ++x) {
        for (let y = bounds.minY; y <= bounds.maxY; ++y) {
            for (let z = bounds.minZ; z <= bounds.maxZ; ++z) {
                const t = ((x + 2) + (y) * 0.5 + (z + 2) * 0.25) / 14;
                const v = Math.max(0.15, Math.min(0.85, t));
                cells.push({ x, y, z, colour: { r: v, g: v, b: v } });
            }
        }
    }

    const computed = computeMonochromeStateGrid(cells, bounds, snapshot);
    const lookup = buildMonochromeStateLookup(computed.coords, computed.states);
    assert.equal(computed.states.length, cells.length);
    assert.equal(lookup.size, cells.length);

    for (const c of cells) {
        const key = encodeVoxelKey(c.x, c.y, c.z);
        const expected = evaluateVoxelMonochromeWhite(
            c.x, c.y, c.z, c.colour.r, c.colour.g, c.colour.b, bounds, snapshot,
        ) ? 1 : 0;
        assert.equal(computed.valuesByKey.get(key), expected);
        assert.equal(lookup.get(key), expected);
    }

    const sigBase = buildMonochromeSnapshotSignature(snapshot);
    const sigScaled = buildMonochromeSnapshotSignature({ ...snapshot, scale: 1.5 });
    const sigMutatedBytes = buildMonochromeSnapshotSignature({
        ...snapshot,
        patternBytes: snapshot.patternBytes.map((b, idx) => (idx === 0 ? (b ^ 0xff) : b)),
    });
    assert.notEqual(sigBase, sigScaled);
    assert.notEqual(sigBase, sigMutatedBytes);
});
