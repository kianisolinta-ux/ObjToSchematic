import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyVoxelMorphology,
    applyVoxelMorphologyStack,
    computeBasePlinthVoxels,
    computeCylindricalPlinthVoxels,
    computeFloodSolidInterior,
    computeMirroredVoxels,
    computeRecommendedPlinthRadius,
    VoxelColourRecord,
} from './voxel_postprocess';
import {
    countMaskBits8,
    distanceSquaredToTriangle,
    evaluateSubVoxelCoverage,
} from './voxelisers/voxel_algos_math';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };

function keySet(voxels: readonly VoxelColourRecord[]): Set<string> {
    return new Set(voxels.map((v) => `${v.x},${v.y},${v.z}`));
}

test('distanceSquaredToTriangle measures exact SDF distance and closest point', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 2, y: 0, z: 0 };
    const c = { x: 0, y: 2, z: 0 };
    const res = distanceSquaredToTriangle({ x: 0.5, y: 0.5, z: 1.5 }, a, b, c);
    assert.ok(Math.abs(res.distSq - 2.25) < 1e-6);
    assert.ok(Math.abs(res.closest.z) < 1e-6);
});

test('evaluateSubVoxelCoverage counts intersected 2x2x2 sub-voxels accurately', () => {
    // Horizontal plane slicing across upper half y = 0.25 fills upper 4 sub-voxels
    const a = { x: -2, y: 0.25, z: -2 };
    const b = { x: 2, y: 0.25, z: -2 };
    const c = { x: 0, y: 0.25, z: 2 };
    const mask = evaluateSubVoxelCoverage(a, b, c, { x: 0, y: 0, z: 0 });
    assert.equal(countMaskBits8(mask), 4);
});

test('applyVoxelMorphology close fills 1-voxel pinhole in flat sheet', () => {
    const voxels: VoxelColourRecord[] = [];
    for (let x = -1; x <= 1; ++x) {
        for (let z = -1; z <= 1; ++z) {
            if (x === 0 && z === 0) continue; // center pinhole
            voxels.push({ x, y: 0, z, colour: RED });
        }
    }
    const res = applyVoxelMorphology(voxels, 'close');
    assert.equal(res.addedCount, 1);
    assert.equal(keySet(res.voxels).has('0,0,0'), true);
});

test('applyVoxelMorphology smooth prunes isolated spike without deleting bulk', () => {
    const voxels: VoxelColourRecord[] = [];
    for (let x = 0; x < 3; ++x) {
        for (let y = 0; y < 3; ++y) {
            for (let z = 0; z < 3; ++z) {
                voxels.push({ x, y, z, colour: BLUE });
            }
        }
    }
    // Isolated distant spike + 1-neighbour tip
    voxels.push({ x: 10, y: 10, z: 10, colour: RED });
    const res = applyVoxelMorphology(voxels, 'smooth');
    assert.equal(res.removedCount, 1);
    assert.equal(keySet(res.voxels).has('10,10,10'), false);
    assert.equal(keySet(res.voxels).has('1,1,1'), true);
});

test('applyVoxelMorphology erode peels thick solid core skin while preserving 1-voxel thin shells', () => {
    // 5x5x5 solid cube: core voxels (nb=6) are protected; face voxels adjacent to core peel cleanly
    const cube: VoxelColourRecord[] = [];
    for (let x = 0; x < 5; ++x) {
        for (let y = 0; y < 5; ++y) {
            for (let z = 0; z < 5; ++z) {
                cube.push({ x, y, z, colour: RED });
            }
        }
    }
    const eroded = applyVoxelMorphology(cube, 'erode');
    assert.ok(eroded.removedCount > 0);
    assert.equal(keySet(eroded.voxels).has('2,2,2'), true);
    assert.equal(keySet(eroded.voxels).has('4,2,2'), false);

    // 1-voxel-thick 5x5 flat plate must remain completely intact (no interior core)
    const sheet: VoxelColourRecord[] = [];
    for (let x = 0; x < 5; ++x) {
        for (let z = 0; z < 5; ++z) {
            sheet.push({ x, y: 0, z, colour: RED });
        }
    }
    const safeSheet = applyVoxelMorphology(sheet, 'erode');
    assert.equal(safeSheet.removedCount, 0);
    assert.equal(safeSheet.voxels.length, 25);
});

test('applyVoxelMorphologyStack runs enabled modifiers strictly in sequence and skips disabled ones', () => {
    const seed: VoxelColourRecord[] = [{ x: 0, y: 0, z: 0, colour: RED }];
    const res = applyVoxelMorphologyStack(seed, [
        { id: 's1', mode: 'dilate', passes: 1, enabled: true }, // 1 -> 7
        { id: 's2', mode: 'dilate', passes: 2, enabled: false }, // skipped
        { id: 's3', mode: 'dilate', passes: 1, enabled: true }, // 7 -> 25
    ]);
    assert.equal(res.voxels.length, 25);
});

test('computeRecommendedPlinthRadius and computeCylindricalPlinthVoxels build solid cylinder with embed', () => {
    // Model with uneven feet: left foot at y=2, right foot at y=4
    const voxels: VoxelColourRecord[] = [
        { x: -2, y: 2, z: 0, colour: RED },
        { x: -2, y: 3, z: 0, colour: RED },
        { x: 2, y: 4, z: 0, colour: BLUE },
        { x: 2, y: 5, z: 0, colour: BLUE },
        { x: 0, y: 6, z: 0, colour: BLUE },
    ];
    const rec = computeRecommendedPlinthRadius(voxels, 2);
    assert.equal(rec.autoMinRadius, 2);
    assert.equal(rec.recommendedRadius, 4);

    // embed=2 lifts cylinder top to minY + 2 - 1 = 3, catching the lower foot without overwriting it
    const cyl = computeCylindricalPlinthVoxels(voxels, { radius: 0, extraPadding: 2, thickness: 3, embed: 2 });
    assert.equal(cyl.radius, 4);
    assert.equal(cyl.topY, 3);
    assert.equal(cyl.bottomY, 1);

    const byKey = new Map(cyl.voxels.map((v) => [`${v.x},${v.y},${v.z}`, v]));
    // Existing left foot voxel must NOT be overwritten
    assert.deepEqual(byKey.get('-2,2,0')?.colour, RED);
    // Cylinder must fill empty area around center at topY=3 and beneath at y=1
    assert.equal(byKey.has('0,3,0'), true);
    assert.equal(byKey.has('0,1,0'), true);
    // Far corners outside radius=4 circle must be excluded
    assert.equal(byKey.has('4,1,4'), false);
});

test('computeMirroredVoxels mirrors asymmetric arm across X bounds without overwriting', () => {
    const voxels: VoxelColourRecord[] = [
        { x: 0, y: 0, z: 0, colour: RED },
        { x: 4, y: 0, z: 0, colour: BLUE },
        { x: 1, y: 2, z: 0, colour: RED },
    ];
    const res = computeMirroredVoxels(voxels, 'x');
    const keys = keySet(res.voxels);
    assert.equal(res.addedCount, 1);
    assert.equal(keys.has('3,2,0'), true);
});

test('computeBasePlinthVoxels extrudes N layers below minY footprint', () => {
    const voxels: VoxelColourRecord[] = [
        { x: 0, y: 2, z: 0, colour: RED },
        { x: 1, y: 2, z: 0, colour: BLUE },
        { x: 0, y: 3, z: 0, colour: RED },
    ];
    const res = computeBasePlinthVoxels(voxels, 2);
    const keys = keySet(res.voxels);
    assert.equal(res.addedCount, 4);
    assert.equal(keys.has('0,1,0'), true);
    assert.equal(keys.has('0,0,0'), true);
    assert.equal(keys.has('1,1,0'), true);
    assert.equal(keys.has('1,0,0'), true);
});

test('computeFloodSolidInterior fills enclosed 5x5x5 hollow box interior cleanly', () => {
    const shell: VoxelColourRecord[] = [];
    for (let x = 0; x < 5; ++x) {
        for (let y = 0; y < 5; ++y) {
            for (let z = 0; z < 5; ++z) {
                const isBoundary = x === 0 || x === 4 || y === 0 || y === 4 || z === 0 || z === 4;
                if (isBoundary) {
                    shell.push({ x, y, z, colour: RED });
                }
            }
        }
    }
    const interior = computeFloodSolidInterior(shell);
    // Interior is 3x3x3 = 27 voxels
    assert.equal(interior.length, 27);
    const keys = keySet(interior);
    assert.equal(keys.has('2,2,2'), true);
    assert.equal(keys.has('0,0,0'), false);
});

test('applyVoxelMorphology bevel trims protruding 90-degree corners on a 3x3x3 cube', () => {
    const cube: VoxelColourRecord[] = [];
    for (let x = 0; x < 3; ++x) {
        for (let y = 0; y < 3; ++y) {
            for (let z = 0; z < 3; ++z) {
                cube.push({ x, y, z, colour: RED });
            }
        }
    }
    const res = applyVoxelMorphology(cube, 'bevel');
    const keys = keySet(res.voxels);
    // All 8 outer corners have 3 non-opposing neighbours and get chamfered
    assert.equal(res.removedCount, 8);
    assert.equal(keys.has('0,0,0'), false);
    assert.equal(keys.has('2,2,2'), false);
    // Face centers and interior stay intact
    assert.equal(keys.has('1,1,0'), true);
    assert.equal(keys.has('1,1,1'), true);
});

test('applyVoxelMorphology fill-cavities fills 3-way inside corner step cleanly', () => {
    // 2x2x2 cube missing (1,1,1): voxel (1,1,1) has 3 non-opposing neighbours (0,1,1), (1,0,1), (1,1,0)
    const lCorner: VoxelColourRecord[] = [];
    for (let x = 0; x <= 1; ++x) {
        for (let y = 0; y <= 1; ++y) {
            for (let z = 0; z <= 1; ++z) {
                if (x === 1 && y === 1 && z === 1) continue;
                lCorner.push({ x, y, z, colour: BLUE });
            }
        }
    }
    const res = applyVoxelMorphology(lCorner, 'fill-cavities');
    assert.equal(res.addedCount, 1);
    assert.equal(keySet(res.voxels).has('1,1,1'), true);
});

test('applyVoxelMorphology supports multi-pass dilate expansion', () => {
    const seed: VoxelColourRecord[] = [{ x: 0, y: 0, z: 0, colour: RED }];
    const pass1 = applyVoxelMorphology(seed, 'dilate', 1);
    const pass2 = applyVoxelMorphology(seed, 'dilate', 2);
    assert.equal(pass1.voxels.length, 7);
    assert.equal(pass2.voxels.length, 25);
});

