import assert from 'node:assert/strict';
import test from 'node:test';

import { VoxelEditGrid } from './voxel_edit_engine';
import {
    collectBrushVoxelEdits,
    collectBrushVoxelPositions,
    hexToRgba,
    normalizeHexColour,
    pickVoxelColour,
    rgbaToHex,
} from './voxel_painting';

test('hex <-> RGBA round-trip and normalization', () => {
    assert.equal(normalizeHexColour('abc'), '#aabbcc');
    assert.equal(normalizeHexColour('FF8000'), '#ff8000');
    assert.equal(normalizeHexColour('invalid', '#123456'), '#123456');

    const rgba = hexToRgba('#ff8040');
    assert.ok(Math.abs(rgba.r - 1) < 1e-3);
    assert.ok(Math.abs(rgba.g - 128 / 255) < 1e-3);
    assert.ok(Math.abs(rgba.b - 64 / 255) < 1e-3);
    assert.equal(rgbaToHex(rgba), '#ff8040');
});

test('pickVoxelColour reads exact whole voxel colour or returns null when empty', () => {
    const grid = new VoxelEditGrid();
    grid.setVoxel(2, 3, 4, { r: 0.2, g: 0.6, b: 0.8, a: 1.0 });

    const picked = pickVoxelColour(grid, [2, 3, 4]);
    assert.deepEqual(picked, { r: 0.2, g: 0.6, b: 0.8, a: 1.0 });
    assert.equal(pickVoxelColour(grid, [0, 0, 0]), null);
});

test('collectBrushVoxelPositions and edits recolour all existing voxels within sphere radius', () => {
    const grid = new VoxelEditGrid();
    for (let x = -3; x <= 3; ++x) {
        for (let y = -3; y <= 3; ++y) {
            grid.setVoxel(x, y, 0, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
        }
    }

    // Radius 0 paints only center voxel
    const single = collectBrushVoxelPositions({
        grid,
        centerPos: [0, 0, 0],
        radius: 0,
    });
    assert.deepEqual(single, [[0, 0, 0]]);

    // Radius 1.5 paints Manhattan/Euclidean neighborhood within distance <= 1.5 (r^2 = 2.25 -> (0,0), (+-1,0), (0,+-1), (+-1,+-1) = 9 voxels)
    const { edits, positions } = collectBrushVoxelEdits({
        grid,
        centerPos: [0, 0, 0],
        radius: 1.5,
        colour: { r: 1, g: 0, b: 0, a: 1 },
    });
    assert.equal(positions.length, 9);
    assert.equal(edits.length, 9);
    for (const edit of edits) {
        assert.ok(edit.x * edit.x + edit.y * edit.y + edit.z * edit.z <= 2.25 + 1e-5);
        assert.deepEqual(edit.colour, { r: 1, g: 0, b: 0, a: 1 });
    }
    // Corner (-2,-2,0) should NOT be included
    assert.ok(!positions.some(([x, y]) => x === -2 && y === -2));
});
