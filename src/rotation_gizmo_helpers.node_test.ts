import assert from 'node:assert/strict';
import test from 'node:test';

import {
    buildPreviewDeltaMat4,
    clampAngleDegrees,
    computeCompactGizmoRadius,
    computeGizmoVisibility,
    computeRingDragStepDegrees,
    computeScrubAngle,
    hitTestRotationCircles,
} from './rotation_gizmo_helpers';
import { Vector3 } from './vector';

test('computeGizmoVisibility keeps center origin axes visible and toggles rotation circles', () => {
    const normal = computeGizmoVisibility({
        gizmoFlagEnabled: false,
        axesEnabled: true,
        hasModel: true,
    });
    assert.deepEqual(normal, {
        showOriginArrows: true,
        showRotationCircles: false,
    });

    const gizmoOn = computeGizmoVisibility({
        gizmoFlagEnabled: true,
        axesEnabled: true,
        hasModel: true,
    });
    assert.deepEqual(gizmoOn, {
        showOriginArrows: true,
        showRotationCircles: true,
    });

    const axesOff = computeGizmoVisibility({
        gizmoFlagEnabled: true,
        axesEnabled: false,
        hasModel: true,
    });
    assert.deepEqual(axesOff, {
        showOriginArrows: false,
        showRotationCircles: false,
    });
});

test('computeCompactGizmoRadius returns compact radius 4x smaller than model envelope', () => {
    const largeModel = computeCompactGizmoRadius(0.7, 1.1);
    assert.ok(Math.abs(largeModel - 0.18) < 1e-6);

    const smallModel = computeCompactGizmoRadius(0.2, 0.3);
    assert.ok(smallModel >= 0.09 && smallModel <= 0.18);
});

test('computeScrubAngle decreases left, increases right, and clamps within [-360, 360]', () => {
    assert.equal(computeScrubAngle(10, 40, 0.5), 30);
    assert.equal(computeScrubAngle(10, -40, 0.5), -10);
    assert.equal(computeScrubAngle(350, 100, 0.5), 360);
    assert.equal(computeScrubAngle(-350, -100, 0.5), -360);
    assert.equal(clampAngleDegrees(-0), 0);
});

test('buildPreviewDeltaMat4 returns identity when target matches applied and exact delta otherwise', () => {
    const id = buildPreviewDeltaMat4({ x: 30, y: 45, z: -15 }, { x: 30, y: 45, z: -15 }, { x: 0.2, y: -0.1, z: 0.3 });
    const expectedId = [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    ];
    for (let i = 0; i < 16; ++i) {
        assert.ok(Math.abs(id[i] - expectedId[i]) < 1e-6, `index ${i}: ${id[i]}`);
    }

    // 90 deg around Y from 0 around pivot (1, 0, 0)
    const mat90Y = buildPreviewDeltaMat4({ x: 0, y: 90, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    // Transform point (2, 0, 0) => relative to pivot (1, 0, 0) is (1, 0, 0) => rotated +90Y is (0, 0, -1) => + pivot => (1, 0, -1)
    const vx = mat90Y[0] * 2 + mat90Y[4] * 0 + mat90Y[8] * 0 + mat90Y[12];
    const vy = mat90Y[1] * 2 + mat90Y[5] * 0 + mat90Y[9] * 0 + mat90Y[13];
    const vz = mat90Y[2] * 2 + mat90Y[6] * 0 + mat90Y[10] * 0 + mat90Y[14];
    assert.ok(Math.abs(vx - 1) < 1e-6);
    assert.ok(Math.abs(vy - 0) < 1e-6);
    assert.ok(Math.abs(vz - (-1)) < 1e-6);
});

test('hitTestRotationCircles detects hovered ring and computeRingDragStepDegrees yields signed delta', () => {
    // Simple identity-like ortho projection mapping [-2, 2] to [0, 800] x [0, 600]
    const wvp = [
        0.5, 0, 0, 0,
        0, 0.5, 0, 0,
        0, 0, -0.5, 0,
        0, 0, 0, 1,
    ];
    // Circle radius 1 around origin: Z-circle passes uniquely through (sqrt(0.5), sqrt(0.5), 0)
    const sx = (0.5 * Math.SQRT1_2 * 0.5 + 0.5) * 800;
    const sy = (-0.5 * Math.SQRT1_2 * 0.5 + 0.5) * 600;
    const hit = hitTestRotationCircles({
        mouseX: sx,
        mouseY: sy,
        canvasWidth: 800,
        canvasHeight: 600,
        worldViewProj: wvp,
        pivot: new Vector3(0, 0, 0),
        radius: 1.0,
        hitThresholdPx: 12,
    });
    assert.ok(hit !== null);
    assert.equal(hit.axis, 'z');

    // Y-circle passes uniquely through (sqrt(0.5), 0, sqrt(0.5))
    const hitY = hitTestRotationCircles({
        mouseX: sx,
        mouseY: 300,
        canvasWidth: 800,
        canvasHeight: 600,
        worldViewProj: wvp,
        pivot: new Vector3(0, 0, 0),
        radius: 1.0,
        hitThresholdPx: 12,
    });
    assert.ok(hitY !== null);
    assert.equal(hitY.axis, 'y');

    // Dragging Z-ring from angle 0 to angle +30 deg counter-clockwise in XY plane
    const prevRay = { origin: new Vector3(1, 0, 5), dir: new Vector3(0, 0, -1) };
    const rad30 = (30 * Math.PI) / 180;
    const currRay = { origin: new Vector3(Math.cos(rad30), Math.sin(rad30), 5), dir: new Vector3(0, 0, -1) };
    const delta = computeRingDragStepDegrees({
        axis: 'z',
        pivot: new Vector3(0, 0, 0),
        hitWorldPoint: new Vector3(1, 0, 0),
        prevRay,
        currRay,
        prevMousePx: { x: 600, y: 300 },
        currMousePx: { x: 580, y: 220 },
        worldViewProj: wvp,
        canvasWidth: 800,
        canvasHeight: 600,
    });
    assert.ok(Math.abs(delta - 30) < 0.01, `expected ~30, got ${delta}`);
});
