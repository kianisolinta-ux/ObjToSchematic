import assert from 'node:assert/strict';
import test from 'node:test';

import {
    computePlacedImageBasis,
    computePlacedImageDimensions,
    IPlacedImageLayer,
    projectPlacedImagesOntoVoxelGrid,
    raycastPlacedImagePlane,
    reorderPlacedImageLayer,
} from './image_projection';
import { VoxelEditGrid } from './voxel_edit_engine';

function makeSolidPixelSource(w: number, h: number, rgba: [number, number, number, number]) {
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = rgba[0];
        pixels[i + 1] = rgba[1];
        pixels[i + 2] = rgba[2];
        pixels[i + 3] = rgba[3];
    }
    return { width: w, height: h, pixels };
}

test('computePlacedImageBasis aligns normal along projection direction and rotates cleanly', () => {
    const front = computePlacedImageBasis({ x: 0, y: 0, z: 0 });
    assert.ok(Math.abs(front.normal.z - (-1)) < 1e-6);
    assert.ok(Math.abs(front.right.x - 1) < 1e-6);
    assert.ok(Math.abs(front.up.y - 1) < 1e-6);

    const flipped = computePlacedImageBasis({ x: 0, y: 180, z: 0 });
    assert.ok(Math.abs(flipped.normal.z - 1) < 1e-6);

    const dims = computePlacedImageDimensions(
        { size: 10, proportionX: 1.5, proportionY: 0.5 },
        20,
        10,
    );
    assert.equal(dims.widthVoxels, 15);
    assert.equal(dims.heightVoxels, 2.5);
});

test('raycastPlacedImagePlane hits inside bounds and misses outside bounds', () => {
    const basis = computePlacedImageBasis({ x: 0, y: 0, z: 0 });
    const hit = raycastPlacedImagePlane({
        rayOrigin: { x: 1, y: -1, z: 10 },
        rayDir: { x: 0, y: 0, z: -1 },
        planeCenter: { x: 0, y: 0, z: 4 },
        basis,
        halfWidth: 2,
        halfHeight: 2,
    });
    assert.ok(hit !== null);
    assert.ok(Math.abs(hit.distance - 6) < 1e-5);

    const miss = raycastPlacedImagePlane({
        rayOrigin: { x: 3, y: 0, z: 10 },
        rayDir: { x: 0, y: 0, z: -1 },
        planeCenter: { x: 0, y: 0, z: 4 },
        basis,
        halfWidth: 2,
        halfHeight: 2,
    });
    assert.equal(miss, null);
});

test('projectPlacedImagesOntoVoxelGrid paints front surface only along normal and skips transparent pixels', () => {
    const grid = new VoxelEditGrid();
    // 5x5x3 slab centered at (0,0,0) in grey
    for (let x = -2; x <= 2; ++x) {
        for (let y = -2; y <= 2; ++y) {
            for (let z = -1; z <= 1; ++z) {
                grid.setVoxel(x, y, z, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
            }
        }
    }

    // 2x2 image: left red, right transparent
    const pixels = new Uint8ClampedArray([
        255, 0, 0, 255, 0, 0, 0, 0,
        255, 0, 0, 255, 0, 0, 0, 0,
    ]);

    const layer: IPlacedImageLayer = {
        id: 'l1',
        canvasId: 'c1',
        name: 'L1',
        visible: true,
        opacity: 1,
        position: { x: 0, y: 0, z: 5 },
        size: 5,
        proportionX: 1,
        proportionY: 1,
        rotationDeg: { x: 0, y: 0, z: 0 }, // normal = (0, 0, -1) pointing toward z=1 face
    };

    const { edits } = projectPlacedImagesOntoVoxelGrid({
        grid,
        layers: [layer],
        getCanvasPixels: () => ({ width: 2, height: 2, pixels }),
    });

    assert.ok(edits.length > 0);
    // Front face (z=1) on left half (x=-2, -1) should be red; right half (x=1,2) untouched; back face (z=-1) untouched!
    assert.ok(edits.some((e) => e.x === -2 && e.y === 0 && e.z === 1 && e.colour && e.colour.r > 0.9));
    assert.ok(!edits.some((e) => e.x === 2 && e.z === 1));
    assert.ok(!edits.some((e) => e.z === -1));

    // Flipping normal away (+Z) from z=5 should hit zero voxels
    const flippedLayer: IPlacedImageLayer = { ...layer, rotationDeg: { x: 0, y: 180, z: 0 } };
    const flippedRes = projectPlacedImagesOntoVoxelGrid({
        grid,
        layers: [flippedLayer],
        getCanvasPixels: () => ({ width: 2, height: 2, pixels }),
    });
    assert.equal(flippedRes.edits.length, 0);
});

test('reordering multiple placed images changes final layered voxel projection colour', () => {
    const grid = new VoxelEditGrid();
    for (let x = -2; x <= 2; ++x) {
        for (let y = -2; y <= 2; ++y) {
            grid.setVoxel(x, y, 0, { r: 0.2, g: 0.2, b: 0.2, a: 1.0 });
        }
    }

    const redLayer: IPlacedImageLayer = {
        id: 'red',
        canvasId: 'cRed',
        name: 'Red',
        visible: true,
        opacity: 1,
        position: { x: 0, y: 0, z: 4 },
        size: 5,
        proportionX: 1,
        proportionY: 1,
        rotationDeg: { x: 0, y: 0, z: 0 },
    };
    const blueLayer: IPlacedImageLayer = {
        id: 'blue',
        canvasId: 'cBlue',
        name: 'Blue',
        visible: true,
        opacity: 1,
        position: { x: 0, y: 0, z: 5 },
        size: 5,
        proportionX: 1,
        proportionY: 1,
        rotationDeg: { x: 0, y: 0, z: 0 },
    };

    const getPixels = (id: string) =>
        id === 'cRed' ?
            makeSolidPixelSource(4, 4, [255, 0, 0, 255]) :
            makeSolidPixelSource(4, 4, [0, 0, 255, 255]);

    const orderRedThenBlue = [redLayer, blueLayer];
    const res1 = projectPlacedImagesOntoVoxelGrid({
        grid,
        layers: orderRedThenBlue,
        getCanvasPixels: getPixels,
    });
    const center1 = res1.edits.find((e) => e.x === 0 && e.y === 0 && e.z === 0);
    assert.ok(center1?.colour && center1.colour.b > 0.9 && center1.colour.r < 0.1);

    // Reorder: move blue up so order is [blue, red] -> red projects last on top!
    const orderBlueThenRed = reorderPlacedImageLayer(orderRedThenBlue, 'blue', 'up');
    assert.deepEqual(orderBlueThenRed.map((l) => l.id), ['blue', 'red']);

    const res2 = projectPlacedImagesOntoVoxelGrid({
        grid,
        layers: orderBlueThenRed,
        getCanvasPixels: getPixels,
    });
    const center2 = res2.edits.find((e) => e.x === 0 && e.y === 0 && e.z === 0);
    assert.ok(center2?.colour && center2.colour.r > 0.9 && center2.colour.b < 0.1);
});
