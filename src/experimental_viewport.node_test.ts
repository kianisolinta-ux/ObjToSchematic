import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveCameraPanelBindings, ViewportCamera } from './experimental_viewport';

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
