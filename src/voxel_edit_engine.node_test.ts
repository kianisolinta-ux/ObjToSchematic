import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyVoxelOps,
    buildSpatialChunkMeshData,
    collectSurfaceRegion,
    computeFaceCornerOcclusions,
    computePrimitiveMergeOps,
    computeSurfaceDepthMap,
    decodeChunkKey,
    decodeVoxelKey,
    encodeChunkKey,
    encodeVoxelKey,
    FACE_NORMALS,
    raycastVoxelGrid,
    VoxelEditGrid,
    VoxelEditHistory,
    VoxelMaskSet,
} from './voxel_edit_engine';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const BLUE = { r: 0, g: 0, b: 1, a: 1 };
const GLASS = { r: 0.5, g: 0.8, b: 1, a: 0.5 };

test('encodeVoxelKey / decodeVoxelKey and encodeChunkKey are collision-free across negative and wide coords', () => {
    const coords: Array<[number, number, number]> = [
        [0, 0, 0],
        [-1, -1, -1],
        [2048, -1, 0],
        [-2048, 1, 0],
        [-15000, 12345, -9876],
        [30000, -30000, 30000],
    ];
    const seen = new Set<number>();
    for (const [x, y, z] of coords) {
        const key = encodeVoxelKey(x, y, z);
        assert.ok(!seen.has(key), `Key collision for (${x}, ${y}, ${z})`);
        seen.add(key);
        assert.deepEqual(decodeVoxelKey(key), [x, y, z]);
    }

    const ck1 = encodeChunkKey(-2, 0, 3);
    const ck2 = encodeChunkKey(2, 0, -3);
    assert.notEqual(ck1, ck2);
    assert.deepEqual(decodeChunkKey(ck1), [-2, 0, 3]);
    assert.deepEqual(decodeChunkKey(ck2), [2, 0, -3]);
});

test('Spatial chunk mesh culls interior faces and computes exact corner AO', () => {
    const grid = new VoxelEditGrid();

    // Build a 3x3x3 solid cube at [0..2, 0..2, 0..2] plus an L-corner wing at (3, 1, 1)
    for (let x = 0; x <= 2; ++x) {
        for (let y = 0; y <= 2; ++y) {
            for (let z = 0; z <= 2; ++z) {
                grid.setVoxel(x, y, z, RED, false);
            }
        }
    }
    grid.setVoxel(3, 1, 1, BLUE, false);

    // 27 + 1 = 28 voxels; center (1,1,1) has 0 exposed faces.
    assert.equal(grid.isSurfaceBoundaryVoxel(1, 1, 1), false);
    assert.equal(grid.isSurfaceBoundaryVoxel(0, 0, 0), true);

    const chunkKey = encodeChunkKey(0, 0, 0);
    const chunkMesh = buildSpatialChunkMeshData(grid, chunkKey, { enableAmbientOcclusion: true });
    assert.ok(chunkMesh !== null);

    // 3x3x3 surface has 54 outer faces, minus 1 shared with (3,1,1), plus 5 exposed on (3,1,1) = 58 exposed faces.
    // Unculled would have been 28 * 6 = 168 faces!
    assert.equal(chunkMesh.faceCount, 58);
    assert.equal(chunkMesh.numElements, 58 * 6);

    // Corner at (2, 0, 1) +X face: neighbor (3, 1, 1) touches both top corners -> AO 0.8 on top slots, 1.0 on bottom slots.
    const aoRightSide = computeFaceCornerOcclusions(grid, 2, 0, 1, 0, true);
    assert.ok(Math.abs(aoRightSide[0] - 0.8) < 1e-6);
    assert.ok(Math.abs(aoRightSide[1] - 1.0) < 1e-6);
    assert.ok(Math.abs(aoRightSide[2] - 0.8) < 1e-6);
    assert.ok(Math.abs(aoRightSide[3] - 1.0) < 1e-6);

    // Outer corner of (3, 1, 1) +X face has 0 neighbor voxels in x=4 plane -> all corners unoccluded (1.0)
    const aoWingOuter = computeFaceCornerOcclusions(grid, 3, 1, 1, 0, true);
    assert.deepEqual(aoWingOuter, [1, 1, 1, 1]);
});

test('Translucent neighbor keeps adjacent opaque face visible for dithered transparency', () => {
    const grid = new VoxelEditGrid();
    grid.setVoxel(0, 0, 0, RED, false);
    grid.setVoxel(1, 0, 0, GLASS, false);
    // +X face (bit 0) of (0,0,0) remains exposed because (1,0,0) is translucent.
    assert.equal((grid.getExposedFaceMask(0, 0, 0) & (1 << 0)) !== 0, true);
});

test('Dirty chunk propagation updates border neighbor chunks across 16x16x16 boundaries', () => {
    const grid = new VoxelEditGrid();
    // Place voxel at x=16 (chunk (1,0,0) border adjacent to chunk (0,0,0)!)
    grid.setVoxel(16, 5, 5, RED, true);
    const dirty = new Set(grid.consumeDirtyChunks());
    assert.equal(dirty.has(encodeChunkKey(1, 0, 0)), true);
    assert.equal(dirty.has(encodeChunkKey(0, 0, 0)), true);
    assert.equal(dirty.has(encodeChunkKey(2, 0, 0)), false);
});

test('3D DDA raycaster hits exact voxel and faceNormal from all 6 directions', () => {
    const grid = new VoxelEditGrid();
    grid.setVoxel(0, 0, 0, RED);
    grid.setVoxel(2, 0, 0, BLUE);
    grid.setVoxel(-1, 3, -2, RED);

    const voxelSize = 0.05;
    const gridOffset = { x: -0.5, y: 0, z: -0.5 };

    for (let f = 0; f < FACE_NORMALS.length; ++f) {
        const [nx, ny, nz] = FACE_NORMALS[f];
        const target = { x: 2, y: 0, z: 0 };
        const center = {
            x: (target.x + gridOffset.x) * voxelSize,
            y: (target.y + gridOffset.y) * voxelSize,
            z: (target.z + gridOffset.z) * voxelSize,
        };
        // Shoot ray straight toward target face, slightly off center.
        const rayOrigin = {
            x: center.x + nx * 1.5,
            y: center.y + ny * 1.5 + (ny === 0 ? 0.004 : 0),
            z: center.z + nz * 1.5 + (nz === 0 ? -0.003 : 0),
        };
        // Wait: (0,0,0) is at -X side of (2,0,0)! If approaching from -X towards (2,0,0),
        // rayOrigin.x = center.x - 1.5 would hit (0,0,0) first! Verify that too:
        const rayDir = { x: -nx, y: -ny, z: -nz };
        const hit = raycastVoxelGrid({
            grid,
            rayOrigin,
            rayDir,
            voxelSize,
            gridOffset,
        });
        assert.ok(hit !== null, `Expected hit from face ${f}`);
        if (nx === -1) {
            assert.deepEqual(hit.gridPos, [0, 0, 0]);
        } else {
            assert.deepEqual(hit.gridPos, [2, 0, 0]);
        }
        assert.deepEqual(hit.faceNormal, [nx, ny, nz]);
        assert.deepEqual(hit.adjacentPos, [
            hit.gridPos[0] + nx,
            hit.gridPos[1] + ny,
            hit.gridPos[2] + nz,
        ]);
    }

    // Ray missing completely returns null
    const miss = raycastVoxelGrid({
        grid,
        rayOrigin: { x: 10, y: 10, z: 10 },
        rayDir: { x: 1, y: 0, z: 0 },
        voxelSize,
        gridOffset,
    });
    assert.equal(miss, null);
});

test('Transaction batching + Undo/Redo history maintains exact voxel state and bounds', () => {
    const grid = new VoxelEditGrid();
    const history = new VoxelEditHistory(20);

    const res1 = applyVoxelOps(grid, [
        { x: 0, y: 0, z: 0, colour: RED },
        { x: 1, y: 0, z: 0, colour: RED },
        { x: 1, y: 0, z: 0, colour: BLUE }, // collapsed to BLUE within batch
    ], 'stroke-1');
    assert.ok(res1.transaction !== null);
    assert.equal(res1.addedCount, 2);
    assert.equal(res1.transaction.ops.length, 2);
    assert.deepEqual(grid.get(1, 0, 0)?.colour, BLUE);
    history.push(res1.transaction);

    const res2 = applyVoxelOps(grid, [
        { x: 1, y: 0, z: 0, colour: null },
        { x: 5, y: 2, z: -3, colour: RED },
    ], 'stroke-2');
    assert.ok(res2.transaction !== null);
    assert.equal(res2.removedCount, 1);
    assert.equal(res2.addedCount, 1);
    assert.equal(res2.boundsChanged, true);
    history.push(res2.transaction);
    assert.deepEqual(grid.getBounds(), { minX: 0, minY: 0, minZ: -3, maxX: 5, maxY: 2, maxZ: 0 });

    const u1 = history.undo(grid);
    assert.ok(u1 !== null);
    assert.equal(grid.has(5, 2, -3), false);
    assert.deepEqual(grid.get(1, 0, 0)?.colour, BLUE);
    assert.deepEqual(grid.getBounds(), { minX: 0, minY: 0, minZ: 0, maxX: 1, maxY: 0, maxZ: 0 });

    const r1 = history.redo(grid);
    assert.ok(r1 !== null);
    assert.equal(grid.has(5, 2, -3), true);
    assert.equal(grid.has(1, 0, 0), false);
    assert.deepEqual(grid.getBounds(), { minX: 0, minY: 0, minZ: -3, maxX: 5, maxY: 2, maxZ: 0 });
});

test('Surface region collection, mask set, surface depth field, and CSG primitive union merge', () => {
    const grid = new VoxelEditGrid();
    // Create a 5x5x5 cube at [0..4, 0..4, 0..4]
    for (let x = 0; x < 5; ++x) {
        for (let y = 0; y < 5; ++y) {
            for (let z = 0; z < 5; ++z) {
                grid.setVoxel(x, y, z, RED, false);
            }
        }
    }

    // Surface depth map: outer shell = 1, middle = 2, center (2,2,2) = 3
    const depthMap = computeSurfaceDepthMap(grid);
    assert.equal(depthMap.get(encodeVoxelKey(0, 2, 2)), 1);
    assert.equal(depthMap.get(encodeVoxelKey(1, 2, 2)), 2);
    assert.equal(depthMap.get(encodeVoxelKey(2, 2, 2)), 3);

    // Collect top (+Y) surface patch centered at (2,4,2): radius 1.1 = 5-cell cross, radius 1.5 = 9-cell 3x3
    const patch = collectSurfaceRegion(grid, { x: 2, y: 4, z: 2 }, {
        radius: 1.1,
        faceNormal: [0, 1, 0],
    });
    assert.equal(patch.length, 5); // center + 4 cardinal neighbors
    const patch9 = collectSurfaceRegion(grid, { x: 2, y: 4, z: 2 }, {
        radius: 1.5,
        faceNormal: [0, 1, 0],
    });
    assert.equal(patch9.length, 9);

    const mask = new VoxelMaskSet();
    assert.equal(mask.addPositions(patch), 5);
    assert.equal(mask.size, 5);

    // CSG union merge with an intersecting 3x3x3 box at [3..5, 1..3, 1..3]
    const prim = [];
    for (let x = 3; x <= 5; ++x) {
        for (let y = 1; y <= 3; ++y) {
            for (let z = 1; z <= 3; ++z) {
                prim.push({ x, y, z, colour: BLUE });
            }
        }
    }
    const csg = computePrimitiveMergeOps(grid, prim, { stripEnclosedInterior: true });
    assert.equal(csg.overlapCount, 18); // x=3,4 slices intersect (2*3*3 = 18)
    assert.equal(csg.addedCount, 9);    // x=5 slice is exterior (3*3 = 9)
    assert.ok(csg.removedInteriorCount > 0); // former surface voxels at x=4 inside union become interior & get stripped
});

test('50,000-voxel spatial chunk build & raycast throughput meets interactive latency', () => {
    const grid = new VoxelEditGrid();
    // 40 x 40 x 32 hollow-ish or solid block = 51,200 voxels
    for (let x = 0; x < 40; ++x) {
        for (let y = 0; y < 32; ++y) {
            for (let z = 0; z < 40; ++z) {
                grid.setVoxel(x, y, z, RED, false);
            }
        }
    }
    assert.equal(grid.size, 51200);

    const t0 = performance.now();
    let totalFaces = 0;
    for (const cKey of grid.getChunkKeys()) {
        const res = buildSpatialChunkMeshData(grid, cKey, { enableAmbientOcclusion: true });
        if (res) totalFaces += res.faceCount;
    }
    const buildMs = performance.now() - t0;

    // 40x32x40 solid prism outer surface = 2*(40*32 + 40*40 + 32*40) = 8,320 faces vs 307,200 unculled!
    assert.equal(totalFaces, 8320);
    assert.ok(buildMs < 1500, `Expected <1500ms chunk build for 51.2k voxels, got ${buildMs.toFixed(1)}ms`);

    const t1 = performance.now();
    let hits = 0;
    for (let i = 0; i < 1000; ++i) {
        const hit = raycastVoxelGrid({
            grid,
            rayOrigin: { x: 60, y: 15.5, z: 15.5 },
            rayDir: { x: -1, y: 0, z: 0 },
            voxelSize: 1,
            gridOffset: { x: 0, y: 0, z: 0 },
        });
        if (hit && hit.gridPos[0] === 39) ++hits;
    }
    const rayMs = performance.now() - t1;
    assert.equal(hits, 1000);
    assert.ok(rayMs < 100, `Expected <100ms for 1,000 3D DDA raycasts, got ${rayMs.toFixed(1)}ms`);
});
