import assert from 'node:assert/strict';
import test from 'node:test';

import {
    bakeImageOverlayIntoPaintPixels,
    clonePaintCanvasDocument,
    compositeCanvasPixels,
    computeNonEmptyPixelBounds,
    createPaintCanvasDocument,
    cropPaintCanvasToBounds,
    drawBrushDabOnCanvas,
    floodFillCanvas,
    resizePaintCanvas,
    setUploadedImageOnCanvas,
    updateUploadedImageTransform,
} from './paint_canvas_model';

test('create, clone, and resize multi-canvas documents preserving pixels', () => {
    const doc = createPaintCanvasDocument({ id: 'c1', name: 'Hero', width: 8, height: 8 });
    drawBrushDabOnCanvas(doc, 2, 3, 0, { r: 255, g: 10, b: 20, a: 255 });

    const copy = clonePaintCanvasDocument(doc, 'c2', 'Hero Copy');
    assert.equal(copy.id, 'c2');
    assert.equal(copy.name, 'Hero Copy');
    assert.equal(copy.paintPixels[(3 * 8 + 2) * 4], 255);

    const resized = resizePaintCanvas(doc, 12, 10, 'top-left');
    assert.equal(resized.width, 12);
    assert.equal(resized.height, 10);
    assert.equal(resized.paintPixels[(3 * 12 + 2) * 4], 255);
});

test('uploaded image supports stretch-to-canvas and arbitrary custom transform + compositing', () => {
    let doc = createPaintCanvasDocument({ width: 8, height: 6 });
    // 2x2 source image: top-left Red, top-right Green, bottom-left Blue, bottom-right Yellow
    const src = new Uint8ClampedArray([
        255, 0, 0, 255, 0, 255, 0, 255,
        0, 0, 255, 255, 255, 255, 0, 255,
    ]);

    doc = setUploadedImageOnCanvas(doc, src, 2, 2, 'stretch');
    assert.equal(doc.imageOverlay?.mode, 'stretch');
    assert.equal(doc.imageOverlay?.width, 8);
    assert.equal(doc.imageOverlay?.height, 6);

    let comp = compositeCanvasPixels(doc);
    // Top-left quadrant is Red, top-right quadrant is Green
    assert.equal(comp[0], 255);
    assert.equal(comp[1], 0);
    assert.equal(comp[(0 * 8 + 7) * 4 + 1], 255);

    // Switch to custom arbitrary placement & proportions (offset 2,1, size 4x2)
    doc = updateUploadedImageTransform(doc, {
        mode: 'custom',
        offsetX: 2,
        offsetY: 1,
        width: 4,
        height: 2,
    });
    comp = compositeCanvasPixels(doc);
    // Pixel (0,0) outside overlay -> transparent
    assert.equal(comp[3], 0);
    // Pixel (2,1) inside overlay top-left -> Red
    assert.equal(comp[(1 * 8 + 2) * 4], 255);
    assert.equal(comp[(1 * 8 + 2) * 4 + 3], 255);

    // Paint dab on top composites over overlay, and baking merges into paintPixels
    drawBrushDabOnCanvas(doc, 2, 1, 0, { r: 0, g: 0, b: 0, a: 255 });
    const baked = bakeImageOverlayIntoPaintPixels(doc);
    assert.equal(baked.imageOverlay, null);
    assert.equal(baked.paintPixels[(1 * 8 + 2) * 4], 0);
    assert.equal(baked.paintPixels[(1 * 8 + 2) * 4 + 3], 255);
});

test('cropPaintCanvasToBounds and computeNonEmptyPixelBounds fit/clip canvas accurately', () => {
    let doc = createPaintCanvasDocument({ width: 10, height: 10 });
    drawBrushDabOnCanvas(doc, 4, 5, 0, { r: 20, g: 200, b: 50, a: 255 });
    drawBrushDabOnCanvas(doc, 7, 8, 0, { r: 20, g: 200, b: 50, a: 255 });

    const tight = computeNonEmptyPixelBounds(doc.paintPixels, doc.width, doc.height);
    assert.deepEqual(tight, { x: 4, y: 5, width: 4, height: 4 });

    doc = cropPaintCanvasToBounds(doc, tight!);
    assert.equal(doc.width, 4);
    assert.equal(doc.height, 4);
    // Former (4,5) is now (0,0) and former (7,8) is now (3,3)
    assert.equal(doc.paintPixels[1], 200);
    assert.equal(doc.paintPixels[(3 * 4 + 3) * 4 + 1], 200);
});

test('floodFillCanvas fills connected transparent/matching region only', () => {
    const doc = createPaintCanvasDocument({ width: 6, height: 6 });
    // Draw a vertical barrier at x=3
    for (let y = 0; y < 6; ++y) {
        drawBrushDabOnCanvas(doc, 3, y, 0, { r: 10, g: 10, b: 10, a: 255 });
    }
    const filled = floodFillCanvas(doc, 1, 1, { r: 100, g: 150, b: 200, a: 255 });
    assert.equal(filled, true);
    assert.equal(doc.paintPixels[(1 * 6 + 0) * 4], 100);
    // Barrier untouched
    assert.equal(doc.paintPixels[(1 * 6 + 3) * 4], 10);
    // Right side untouched
    assert.equal(doc.paintPixels[(1 * 6 + 5) * 4 + 3], 0);
});
