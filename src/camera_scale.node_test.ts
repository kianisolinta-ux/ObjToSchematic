import assert from 'node:assert/strict';
import test from 'node:test';

import {
    cameraScaleToDistance,
    computeHorizonGridOriginXZ,
    computeOriginAxisWorldScale,
    distanceToCameraScale,
    formatCameraScale,
    MAX_CAMERA_SCALE,
    MAX_ORBIT_DISTANCE,
    MIN_CAMERA_SCALE,
    MIN_ORBIT_DISTANCE,
    ORIGIN_AXIS_ARROW_LENGTH,
    parseCameraScaleInput,
    wrapHorizonGridAnchoredCells,
} from './camera_scale';

test('distanceToCameraScale and cameraScaleToDistance round-trip across 400+ orders of magnitude', () => {
    assert.equal(distanceToCameraScale(4.0, 4.0), 1);
    assert.equal(cameraScaleToDistance(1, 4.0), 4.0);

    const tinyDist = 1e-180;
    const hugeScale = distanceToCameraScale(tinyDist, 4.0);
    assert.ok(hugeScale > 1e179);
    assert.ok(Math.abs(cameraScaleToDistance(hugeScale, 4.0) / tinyDist - 1) < 1e-12);

    const hugeDist = 1e180;
    const tinyScale = distanceToCameraScale(hugeDist, 4.0);
    assert.ok(tinyScale < 1e-179);
    assert.ok(Math.abs(cameraScaleToDistance(tinyScale, 4.0) / hugeDist - 1) < 1e-12);

    assert.equal(distanceToCameraScale(1e-300, 4.0), MAX_CAMERA_SCALE);
    assert.equal(distanceToCameraScale(1e300, 4.0), MIN_CAMERA_SCALE);
    assert.ok(cameraScaleToDistance(1e300, 4.0) >= MIN_ORBIT_DISTANCE);
    assert.ok(cameraScaleToDistance(1e-300, 4.0) <= MAX_ORBIT_DISTANCE);
});

test('formatCameraScale keeps layout compact for numbers with many zeroes before or after decimal point', () => {
    assert.equal(formatCameraScale(1).display, '1');
    assert.equal(formatCameraScale(2.5).display, '2.5');
    assert.equal(formatCameraScale(0.00125).display, '0.00125');

    const huge = formatCameraScale(1e45);
    assert.ok(huge.display.length <= 12, `Expected compact display, got ${huge.display}`);
    assert.equal(huge.display, '1e+45');

    const tiny = formatCameraScale(2.5e-68);
    assert.ok(tiny.display.length <= 12, `Expected compact display, got ${tiny.display}`);
    assert.equal(tiny.display, '2.5e-68');

    const fiftyZeroes = formatCameraScale(Number('1' + '0'.repeat(50)));
    assert.equal(fiftyZeroes.display, '1e+50');

    const fiftyDecimalZeroes = formatCameraScale(Number('0.' + '0'.repeat(50) + '1'));
    assert.equal(fiftyDecimalZeroes.display, '1e-51');
});

test('parseCameraScaleInput handles commas, spaces, suffixes, scientific notation, and 350+ zero chains', () => {
    assert.equal(parseCameraScaleInput('1'), 1);
    assert.equal(parseCameraScaleInput('0,000001'), 1e-6);
    assert.equal(parseCameraScaleInput('1 000 000'), 1e6);
    assert.equal(parseCameraScaleInput('250×'), 250);
    assert.equal(parseCameraScaleInput('50%'), 0.5);
    assert.equal(parseCameraScaleInput('1e-150'), 1e-150);
    assert.equal(parseCameraScaleInput('2.5e+150'), 2.5e150);

    // Beyond IEEE-754 max/min should clamp safely rather than failing or producing Infinity/0
    assert.equal(parseCameraScaleInput('1' + '0'.repeat(400)), MAX_CAMERA_SCALE);
    assert.equal(parseCameraScaleInput('0.' + '0'.repeat(400) + '1'), MIN_CAMERA_SCALE);

    // Invalid or non-positive inputs rejected cleanly
    assert.equal(parseCameraScaleInput(''), null);
    assert.equal(parseCameraScaleInput('0'), null);
    assert.equal(parseCameraScaleInput('0.0000'), null);
    assert.equal(parseCameraScaleInput('-5'), null);
    assert.equal(parseCameraScaleInput('abc'), null);
});

test('computeOriginAxisWorldScale bounds arrow length inside camera sphere at extreme zoom-in', () => {
    assert.equal(computeOriginAxisWorldScale(4.0, false), 1.0);
    assert.equal(computeOriginAxisWorldScale(1e-40, true), 1.0);

    for (const dist of [0.5, 0.004, 1e-40, 1e-240]) {
        const worldScale = computeOriginAxisWorldScale(dist, false);
        const normTipRadius = (ORIGIN_AXIS_ARROW_LENGTH * worldScale) / dist;
        assert.ok(normTipRadius > 0.1 && normTipRadius < 0.2, `Expected normTipRadius ~0.12 at dist=${dist}, got ${normTipRadius}`);
    }
});

test('horizon grid origin anchors at (0, 0) so major fractal grid intersections align with axes at all zoom levels', () => {
    const [originX, originZ] = computeHorizonGridOriginXZ();
    assert.equal(originX, 0);
    assert.equal(originZ, 0);

    const eyeX = 2.75;
    const eyeZ = -1.85;
    for (const cellSize of [1e-12, 0.0125, 0.05, 0.2, 0.8, 3.2, 1e12]) {
        const offX = wrapHorizonGridAnchoredCells(eyeX, originX, cellSize, 256.0);
        const offZ = wrapHorizonGridAnchoredCells(eyeZ, originZ, cellSize, 256.0);
        // Evaluate shader baseCoord at world (0, 0): (-eye / cellSize) + offset
        const coordX = (-eyeX / cellSize) + offX;
        const coordZ = (-eyeZ / cellSize) + offZ;
        // Must be an exact integer multiple of 256 (= 4^4), so all k=0..4 fractal levels hit (0, 0) on a line
        for (const divisor of [1, 4, 16, 64, 256]) {
            const lx = coordX / divisor;
            const lz = coordZ / divisor;
            assert.ok(Math.abs(lx - Math.round(lx)) < 1e-9, `X misaligned at cellSize=${cellSize}, div=${divisor}: ${lx}`);
            assert.ok(Math.abs(lz - Math.round(lz)) < 1e-9, `Z misaligned at cellSize=${cellSize}, div=${divisor}: ${lz}`);
        }
    }
});
