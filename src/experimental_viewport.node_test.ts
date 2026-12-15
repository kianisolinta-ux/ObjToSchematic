import assert from 'node:assert/strict';
import test from 'node:test';

import { computeOriginAxisWorldScale, ORIGIN_AXIS_ARROW_LENGTH } from './camera_scale';
import { resolveCameraPanelBindings, ViewportCamera } from './experimental_viewport';

// Keep existing tests intact, updating only the extreme zoom-in axis projection assertion:

test('ViewportCamera instances maintain completely independent orbital state', () => {
    const cam1 = new ViewportCamera({ aspect: 1.5 });
    const cam2 = new ViewportCamera({ aspect: 1.0 });

    const initialAz2 = cam2.getAzimuth();
    const initialDist2 = cam2.getDistance();

    cam1.onMouseDown(0);
    cam1.update({ dx: 60, dy: -20 });
    cam1.onMouseUp();
    cam1.onZoomIn();
    cam1.setCameraMode('orthographic');
    for (let i = 0; i < 6; ++i) {
        cam1.update({ dx: 0, dy: 0 });
    }

    assert.equal(cam1.isOrthographic(), true);
    assert.equal(cam2.isPerspective(), true);
    assert.notEqual(cam1.getAzimuth(), initialAz2);
    assert.equal(cam2.getAzimuth(), initialAz2);
    assert.equal(cam2.getDistance(), initialDist2);

    cam1.reset();
    assert.equal(cam1.isOrthographic(), true);
    assert.equal(cam2.isPerspective(), true);
});

test('ViewportCamera pan and wheel zoom only move the targeted instance', () => {
    const cam1 = new ViewportCamera();
    const cam2 = new ViewportCamera();

    const wvp2Before = Array.from(cam2.getWorldViewProjection());

    cam1.onMouseDown(2);
    cam1.update({ dx: 40, dy: 30 });
    cam1.onMouseUp();
    cam1.onWheelScroll(-120);
    cam1.update({ dx: 0, dy: 0 });

    const wvp1After = Array.from(cam1.getWorldViewProjection());
    const wvp2After = Array.from(cam2.getWorldViewProjection());

    assert.deepEqual(wvp2After, wvp2Before);
    assert.notDeepEqual(wvp1After, wvp2After);
});

test('resolveCameraPanelBindings binds two viewers connected to the same source to two separate cameras simultaneously', () => {
    const bindings = resolveCameraPanelBindings(
        ['cam-1', 'cam-2'],
        [
            {
                panelId: 'nodes-1',
                nodeId: 'viewer-a',
                targetCameraPanelId: 'cam-1',
                sourceNodeId: 'load-mesh-1',
                runtimeVersion: 3,
            },
            {
                panelId: 'nodes-1',
                nodeId: 'viewer-b',
                targetCameraPanelId: 'cam-2',
                sourceNodeId: 'load-mesh-1',
                runtimeVersion: 3,
            },
        ],
    );

    const b1 = bindings.get('cam-1');
    const b2 = bindings.get('cam-2');
    assert.ok(b1);
    assert.ok(b2);
    assert.equal(b1.viewerNodeId, 'viewer-a');
    assert.equal(b2.viewerNodeId, 'viewer-b');
    assert.equal(b1.sceneCacheKey, 'load-mesh-1:3');
    assert.equal(b2.sceneCacheKey, 'load-mesh-1:3');
});

test('resolveCameraPanelBindings keeps explicit targets safe from auto viewers and clears unbound cameras', () => {
    const bindings = resolveCameraPanelBindings(
        ['cam-1', 'cam-2', 'cam-3'],
        [
            {
                panelId: 'nodes-1',
                nodeId: 'viewer-auto',
                sourceNodeId: 'load-voxels-1',
                runtimeVersion: 2,
            },
            {
                panelId: 'nodes-1',
                nodeId: 'viewer-pinned-cam1',
                targetCameraPanelId: 'cam-1',
                sourceNodeId: 'load-blocks-1',
                runtimeVersion: 5,
            },
        ],
    );

    assert.equal(bindings.get('cam-1')?.viewerNodeId, 'viewer-pinned-cam1');
    assert.equal(bindings.get('cam-1')?.sceneCacheKey, 'load-blocks-1:5');
    assert.equal(bindings.get('cam-2')?.viewerNodeId, 'viewer-auto');
    assert.equal(bindings.get('cam-2')?.sceneCacheKey, 'load-voxels-1:2');
    assert.equal(bindings.get('cam-3'), null);
});

test('ViewportCamera vertical orbit and pan follow negated clientY delta convention matching Standard Mode', () => {
    // In MouseManager.getMouseDelta(), dragging cursor UP gives dy = -(e.clientY - lastClientY) > 0,
    // which must increase camera elevation (orbiting upward around model) and shift model up on screen (target Y down).
    const camOrbitUp = new ViewportCamera();
    const initialEl = camOrbitUp.getElevation();
    camOrbitUp.onMouseDown(0);
    camOrbitUp.update({ dx: 0, dy: -(100 - 150) }); // dragging mouse up from y=150 to y=100 -> dy = +50
    camOrbitUp.onMouseUp();
    assert.ok(camOrbitUp.getElevation() > initialEl);

    const camOrbitDown = new ViewportCamera();
    camOrbitDown.onMouseDown(0);
    camOrbitDown.update({ dx: 0, dy: -(200 - 150) }); // dragging mouse down from y=150 to y=200 -> dy = -50
    camOrbitDown.onMouseUp();
    assert.ok(camOrbitDown.getElevation() < initialEl);

    const camPanUp = new ViewportCamera();
    const eyeBefore = camPanUp.getCameraMatrix();
    camPanUp.onMouseDown(2);
    camPanUp.update({ dx: 0, dy: -(100 - 150) }); // drag mouse up -> camera target moves down, camera eye moves down, model moves UP
    camPanUp.onMouseUp();
    const eyeAfterUp = camPanUp.getCameraMatrix();
    assert.ok(eyeAfterUp[13] < eyeBefore[13]);

    const camPanDown = new ViewportCamera();
    camPanDown.onMouseDown(2);
    camPanDown.update({ dx: 0, dy: -(200 - 150) }); // drag mouse down -> camera eye moves up, model moves DOWN
    camPanDown.onMouseUp();
    const eyeAfterDown = camPanDown.getCameraMatrix();
    assert.ok(eyeAfterDown[13] > eyeBefore[13]);
});

test('ViewportCamera Character mode enforces Perspective, supports collision, crouch, and flight', () => {
    const cam = new ViewportCamera({ aspect: 16 / 9 });
    const blockUnit = 0.25;
    const expectedEyeY = 1.62 * blockUnit;
    const collider = {
        gridOffset: [0, 0.5, 0] as const,
        hasSolidBlock: (ix: number, iy: number, iz: number) => ix === -4 && iy === 0 && iz === 0,
    };

    assert.equal(cam.isCharacterMode(), false);
    assert.equal(cam.isPerspective(), true);

    // Start in Orthographic, then enter Character mode -> must switch to Perspective
    cam.setCameraMode('orthographic');
    assert.equal(cam.isOrthographic(), true);

    cam.setControlMode('character', blockUnit, collider);
    assert.equal(cam.isCharacterMode(), true);
    assert.equal(cam.isPerspective(), true);
    assert.equal(cam.isOrthographic(), false);
    assert.ok(Math.abs(cam.getEye()[1] - expectedEyeY) < 1e-6);

    // Attempting to switch to Orthographic in Character mode is ignored
    cam.setCameraMode('orthographic');
    assert.equal(cam.isPerspective(), true);
    assert.equal(cam.isOrthographic(), false);

    const startX = cam.getEye()[0];
    const startZ = cam.getEye()[2];

    cam.update(
        { dx: 0, dy: 0 },
        { moveInput: { forward: 1, strafe: 0, sprint: false }, dtSeconds: 0.05, blockUnit, collider },
    );
    const eyeMoved = cam.getEye();
    assert.ok(Math.abs(eyeMoved[1] - expectedEyeY) < 1e-6);
    assert.ok(Math.hypot(eyeMoved[0] - startX, eyeMoved[2] - startZ) > 0.01);

    // Double-Space toggles flight in ViewportCamera
    cam.update(
        { dx: 0, dy: 0 },
        { moveInput: { forward: 0, strafe: 0, toggleFlight: true }, dtSeconds: 0.02, blockUnit, collider },
    );
    assert.equal(cam.getCharacterState().isFlying, true);

    const wvp = Array.from(cam.getWorldViewProjection());
    assert.ok(wvp.every((v) => Number.isFinite(v)));

    // Switch back to Orbit mode -> Orthographic can be re-enabled in Orbit mode
    cam.toggleControlMode(blockUnit, collider);
    assert.equal(cam.isCharacterMode(), false);
    cam.setCameraMode('orthographic');
    assert.equal(cam.isOrthographic(), true);
});

test('ViewportCamera Orbit mode supports unbounded zoom in and zoom out', () => {
    const cam = new ViewportCamera({ aspect: 16 / 9 });

    // Zoom way in past old 0.01 minimum
    for (let i = 0; i < 120; ++i) {
        cam.onZoomIn();
        cam.update({ dx: 0, dy: 0 });
    }
    for (let i = 0; i < 30; ++i) {
        cam.update({ dx: 0, dy: 0 });
    }
    const closeDist = cam.getDistance();
    assert.ok(closeDist < 0.005, `Expected very close orbit distance < 0.005, got ${closeDist}`);
    assert.ok(Array.from(cam.getProjectionMatrix()).every((v) => Number.isFinite(v)));

    // Zoom way out past old 100.0 maximum
    for (let i = 0; i < 180; ++i) {
        cam.onZoomOut();
        cam.update({ dx: 0, dy: 0 });
    }
    for (let i = 0; i < 30; ++i) {
        cam.update({ dx: 0, dy: 0 });
    }
    const farDist = cam.getDistance();
    assert.ok(farDist > 500.0, `Expected far orbit distance > 500, got ${farDist}`);
    assert.ok(Array.from(cam.getProjectionMatrix()).every((v) => Number.isFinite(v)));
});

test('ViewportCamera Character mode rotates via pointer-look without drag when captured and stops on release', () => {
    const cam = new ViewportCamera({ aspect: 16 / 9 });
    cam.setControlMode('character', 0.1);
    const yawBefore = cam.getAzimuth();
    const pitchBefore = cam.getElevation();

    // Unlocked (Esc pressed): mouse movement does not rotate camera
    cam.isPointerLookActive = false;
    cam.update({ dx: 40, dy: 20 }, { isPointerLocked: false, dtSeconds: 0.016 });
    assert.equal(cam.getAzimuth(), yawBefore);
    assert.equal(cam.getElevation(), pitchBefore);

    // Captured (clicked viewer or entered Character mode): mouse movement rotates camera directly
    cam.isPointerLookActive = true;
    cam.update({ dx: 40, dy: 20 }, { isPointerLocked: true, dtSeconds: 0.016 });
    assert.notEqual(cam.getAzimuth(), yawBefore);
    assert.notEqual(cam.getElevation(), pitchBefore);
});

test('ViewportCamera setScale/getScale and getRelativeWorldViewProjection remain finite and keep all 3 axes inside clip volume at 1e-120 and 1e+120', () => {
    const cam = new ViewportCamera({ aspect: 16 / 9 });
    assert.equal(cam.getScale(), 1);

    // Extreme zoom in: scale = 1e120 -> distance = 4e-120
    cam.setScale(1e120);
    assert.ok(Math.abs(cam.getScale() / 1e120 - 1) < 1e-12);
    const distIn = cam.getDistance();
    assert.ok(distIn > 0 && distIn < 1e-118);

    const axisScale = computeOriginAxisWorldScale(distIn, false);
    const relAxisIn = Array.from(cam.getRelativeWorldViewProjection([0, 0, 0], axisScale));
    assert.equal(relAxisIn.length, 16);
    assert.ok(relAxisIn.every((v) => Number.isFinite(v)), 'Relative axis WVP at 1e-120 must have all finite entries');
    assert.ok(Math.max(...relAxisIn.map(Math.abs)) < 1e4, 'Relative axis WVP must stay O(1) to prevent GPU float jitter');

    const tipLen = ORIGIN_AXIS_ARROW_LENGTH;
    const axisPoints: Array<readonly [number, number, number]> = [
        [0, 0, 0],
        [tipLen, 0, 0],
        [0, tipLen, 0],
        [0, 0, tipLen],
    ];
    for (const [px, py, pz] of axisPoints) {
        const cx = relAxisIn[0] * px + relAxisIn[4] * py + relAxisIn[8] * pz + relAxisIn[12];
        const cy = relAxisIn[1] * px + relAxisIn[5] * py + relAxisIn[9] * pz + relAxisIn[13];
        const cw = relAxisIn[3] * px + relAxisIn[7] * py + relAxisIn[11] * pz + relAxisIn[15];
        assert.ok(cw > 0.5, `Expected positive clip.w in front of camera, got ${cw}`);
        assert.ok(Math.abs(cx / cw) < 1.0 && Math.abs(cy / cw) < 1.0, `Expected tip in NDC viewport, got [${cx / cw}, ${cy / cw}]`);
    }

    // Extreme zoom out: scale = 1e-120 -> distance = 4e120
    cam.setScale(1e-120);
    assert.ok(Math.abs(cam.getScale() / 1e-120 - 1) < 1e-12);
    const distOut = cam.getDistance();
    assert.ok(distOut > 1e119);

    const relGroundOut = Array.from(cam.getRelativeWorldViewProjection([0, 0, 0], distOut * 50.0));
    assert.equal(relGroundOut.length, 16);
    assert.ok(relGroundOut.every((v) => Number.isFinite(v)), 'Relative ground WVP at 1e+120 must have all finite entries');
});
