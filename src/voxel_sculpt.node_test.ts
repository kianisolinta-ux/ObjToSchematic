import assert from 'node:assert/strict';
import test from 'node:test';

import { encodeVoxelKey } from './voxel_edit_engine';
import { collectSculptBrushEdits } from './voxel_sculpt';

const STONE = { r: 0.5, g: 0.5, b: 0.5, a: 1 };

function makeCubeGrid(min: number, max: number) {
    const grid = new Map<number, { x: number; y: number; z: number; colour: typeof STONE }>();
    for (let x = min; x <= max; ++x) {
        for (let y = min; y <= max; ++y) {
            for (let z = min; z <= max; ++z) {
                grid.set(encodeVoxelKey(x, y, z), { x, y, z, colour: STONE });
            }
        }
    }
    return grid;
}

test('collectSculptBrushEdits inflate adds outer shell voxels within spherical radius', () => {
    const grid = makeCubeGrid(0, 4);
    const edits = collectSculptBrushEdits({
        grid,
        centerPos: [4, 2, 2],
        faceNormal: [1, 0, 0],
        tool: 'inflate',
        algorithm: 'spherical',
        radius: 2,
        strength: 1,
    });
    assert.ok(edits.length > 0);
    assert.ok(edits.every((e) => e.colour !== null));
    assert.ok(edits.some((e) => e.x === 5 && e.y === 2 && e.z === 2));
    // Distant opposite side must stay untouched
    assert.ok(!edits.some((e) => e.x === -1));
});

test('collectSculptBrushEdits normal inflate only grows outward along hit normal', () => {
    const grid = makeCubeGrid(0, 4);
    const edits = collectSculptBrushEdits({
        grid,
        centerPos: [4, 2, 2],
        faceNormal: [1, 0, 0],
        tool: 'inflate',
        algorithm: 'normal',
        radius: 2,
        strength: 1,
    });
    assert.ok(edits.length > 0);
    assert.ok(edits.every((e) => e.x >= 4));
});

test('collectSculptBrushEdits shell-safe deflate preserves 1-voxel-thick plate while peeling solid cube', () => {
    const plate = new Map<number, { x: number; y: number; z: number; colour: typeof STONE }>();
    for (let x = 0; x <= 4; ++x) {
        for (let z = 0; z <= 4; ++z) {
            plate.set(encodeVoxelKey(x, 0, z), { x, y: 0, z, colour: STONE });
        }
    }
    const plateEdits = collectSculptBrushEdits({
        grid: plate,
        centerPos: [2, 0, 2],
        faceNormal: [0, 1, 0],
        tool: 'deflate',
        algorithm: 'shell-safe',
        radius: 2,
        strength: 1,
    });
    assert.equal(plateEdits.length, 0);

    const cube = makeCubeGrid(0, 4);
    const cubeEdits = collectSculptBrushEdits({
        grid: cube,
        centerPos: [4, 2, 2],
        faceNormal: [1, 0, 0],
        tool: 'deflate',
        algorithm: 'shell-safe',
        radius: 2,
        strength: 1,
    });
    assert.ok(cubeEdits.length > 0);
    assert.ok(cubeEdits.every((e) => e.colour === null));
    // Core voxel (3,2,2) stays protected on 1 pass; exposed face voxel (4,2,2) gets carved
    assert.ok(cubeEdits.some((e) => e.x === 4 && e.y === 2 && e.z === 2));
});

test('collectSculptBrushEdits smooth fills concave notch and trims spike', () => {
    const grid = makeCubeGrid(0, 2);
    // Remove center top face voxel to make a notch
    grid.delete(encodeVoxelKey(1, 2, 1));
    // Add an isolated spike
    grid.set(encodeVoxelKey(1, 3, 2), { x: 1, y: 3, z: 2, colour: STONE });

    const edits = collectSculptBrushEdits({
        grid,
        centerPos: [1, 2, 1],
        faceNormal: [0, 1, 0],
        tool: 'smooth',
        algorithm: 'spherical',
        radius: 2,
        strength: 1,
    });
    assert.ok(edits.some((e) => e.x === 1 && e.y === 2 && e.z === 1 && e.colour !== null));
    assert.ok(edits.some((e) => e.x === 1 && e.y === 3 && e.z === 2 && e.colour === null));
});
