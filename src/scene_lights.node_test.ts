import assert from 'node:assert/strict';
import test from 'node:test';

import {
    applyLightAxisMove,
    computeLightRenderMetrics,
    computeLightShadowMatrix,
    computeMonotoneLightButtonState,
    computeVoxelOutwardNormalFromFaceMask,
    computeVoxelOutwardNormalFromVisibility,
    createDefaultSceneLight,
    delightRgb,
    directionToRotationDeg,
    evaluateCpuSceneLightingForMeshSample,
    evaluateCpuSceneLightingForVoxel,
    getLightDirectionFromRotation,
    hitTestSceneLights,
    MAX_SCENE_LIGHTS,
    packSceneLightUniforms,
    patchSceneLight,
    WorldShadowBvh,
} from './scene_lights';
import { Vector3 } from './vector';

function identityMat4(): number[] {
    return [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    ];
}

test('createDefaultSceneLight staggers multiple lights, enables castShadows by default, and aims toward target', () => {
    const target = { x: 0, y: 0.5, z: 0 };
    const light1 = createDefaultSceneLight([], target, 1.0);
    const light2 = createDefaultSceneLight([light1], target, 1.0);

    assert.equal(light1.id, 'light-1');
    assert.equal(light2.id, 'light-2');
    assert.notDeepEqual(light1.position, light2.position);
    assert.equal(light1.castShadows, true);
    assert.equal(light1.lockedTarget, null);
    assert.ok(light1.shadowStrength > 0.5);

    const dir1 = getLightDirectionFromRotation(light1.rotationDeg);
    const toTarget1 = new Vector3(
        target.x - light1.position.x,
        target.y - light1.position.y,
        target.z - light1.position.z,
    ).normalise();
    const alignment = Vector3.dot(dir1, toTarget1);
    assert.ok(alignment > 0.99, `Expected light 1 to aim at target, got dot=${alignment}`);
});

test('directionToRotationDeg and getLightDirectionFromRotation round-trip accurately', () => {
    const dirs = [
        { x: 0, y: -1, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: -0.6, y: -0.5, z: 0.62 },
        { x: 0.25, y: 0.85, z: -0.46 },
    ];
    for (const d of dirs) {
        const len = Math.hypot(d.x, d.y, d.z);
        const norm = new Vector3(d.x / len, d.y / len, d.z / len);
        const rot = directionToRotationDeg(norm);
        const back = getLightDirectionFromRotation(rot);
        assert.ok(Vector3.dot(norm, back) > 0.998);
    }
});

test('packSceneLightUniforms packs shadow params & matrices and skips disabled lights', () => {
    const lights = [];
    for (let i = 0; i < MAX_SCENE_LIGHTS + 3; ++i) {
        const l = createDefaultSceneLight(lights, { x: 0, y: 0, z: 0 }, 1.0);
        if (i === 1) {
            l.enabled = false;
        }
        if (i === 2) {
            l.castShadows = false;
        }
        lights.push(l);
    }
    const packed = packSceneLightUniforms(lights, { x: 0, y: 0, z: 0 }, 1.5);
    assert.equal(packed.u_sceneLightCount, MAX_SCENE_LIGHTS);
    assert.equal(packed.u_sceneLightPos.length, MAX_SCENE_LIGHTS * 4);
    assert.equal(packed.u_sceneLightShadowParams.length, MAX_SCENE_LIGHTS * 4);
    assert.equal(packed.u_sceneLightViewProj.length, MAX_SCENE_LIGHTS * 16);

    // Light 1 was disabled so uniform slot 1 corresponds to lights[2] (castShadows=false)
    assert.ok(Math.abs(packed.u_sceneLightPos[4] - lights[2].position.x) < 1e-5);
    assert.equal(packed.u_sceneLightShadowParams[4 + 0], 0);
    assert.ok(packed.u_sceneLightShadowParams[0] > 0.8);
});

test('patchSceneLight locks rotation to target when lockedTarget is set and tracks position moves', () => {
    const base = patchSceneLight(createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0), {
        position: { x: 2, y: 2, z: 0 },
    });

    const locked = patchSceneLight(base, {
        lockedTarget: { x: 0, y: 0, z: 0 },
    });
    assert.deepEqual(locked.lockedTarget, { x: 0, y: 0, z: 0 });
    const dirBefore = getLightDirectionFromRotation(locked.rotationDeg);
    assert.ok(Vector3.dot(dirBefore, new Vector3(-2, -2, 0).normalise()) > 0.99);

    // Manual rotation attempt should be blocked while lockedTarget is set
    const rotAttempt = patchSceneLight(locked, {
        rotationDeg: { x: 0, y: 180, z: 0 },
    });
    assert.deepEqual(rotAttempt.rotationDeg, locked.rotationDeg);

    // Moving light position keeps aim glued to lockedTarget
    const movedLocked = patchSceneLight(locked, {
        position: { x: 0, y: 0, z: 3 },
    });
    const dirAfterMove = getLightDirectionFromRotation(movedLocked.rotationDeg);
    assert.ok(Vector3.dot(dirAfterMove, new Vector3(0, 0, -1)) > 0.99);

    // Unlocking restores free rotation
    const unlocked = patchSceneLight(movedLocked, { lockedTarget: null, rotationDeg: { x: 25, y: 90, z: 0 } });
    assert.equal(unlocked.lockedTarget, null);
    assert.equal(unlocked.rotationDeg.x, 25);
    assert.equal(unlocked.rotationDeg.y, 90);
});

test('hitTestSceneLights shows XYZ arrows and 3 rotation rings simultaneously, and disables rings when aim-locked', () => {
    const l1 = patchSceneLight(createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0), {
        position: { x: 0, y: 0, z: 0 },
    });
    const metrics = computeLightRenderMetrics(2.5);
    const wvp = identityMat4();
    const width = 800;
    const height = 600;

    // 1. +X axis arrow
    const axisTipScreenX = width * 0.5 + (metrics.axisLength * width * 0.5);
    const axisHit = hitTestSceneLights({
        lights: [l1],
        selectedLightId: l1.id,
        mouseX: axisTipScreenX,
        mouseY: height * 0.5,
        canvasWidth: width,
        canvasHeight: height,
        worldViewProj: wvp,
        camDist: 2.5,
    });
    assert.equal(axisHit?.part, 'axis-x');

    // 2. Z-plane rotation ring top point (0, +ringRadius, 0) in identity WVP projects to top of circle around center
    const ringScreenY = height * 0.5 - (metrics.ringRadius * height * 0.5);
    // Slightly off-center X so it is clear of +Y arrow (along X=center) and hits ring-z on XY plane!
    const theta = Math.PI * 0.25;
    const rx = width * 0.5 + (Math.cos(theta) * metrics.ringRadius * width * 0.5);
    const ry = height * 0.5 - (Math.sin(theta) * metrics.ringRadius * height * 0.5);
    const ringHit = hitTestSceneLights({
        lights: [l1],
        selectedLightId: l1.id,
        mouseX: rx,
        mouseY: ry,
        canvasWidth: width,
        canvasHeight: height,
        worldViewProj: wvp,
        camDist: 2.5,
    });
    assert.equal(ringHit?.part, 'ring-z');
    assert.ok(ringScreenY < height * 0.5);

    // 3. Locking target blocks ring hits at that same position!
    const lLocked = patchSceneLight(l1, { lockedTarget: { x: 0, y: -1, z: 0 } });
    const lockedRingHit = hitTestSceneLights({
        lights: [lLocked],
        selectedLightId: lLocked.id,
        mouseX: rx,
        mouseY: ry,
        canvasWidth: width,
        canvasHeight: height,
        worldViewProj: wvp,
        camDist: 2.5,
    });
    assert.equal(lockedRingHit, null);
});

test('applyLightAxisMove translates light along projected screen axis', () => {
    const startPos = { x: 0, y: 0, z: 0 };
    const moved = applyLightAxisMove({
        startPos,
        axis: 'x',
        prevMousePx: { x: 400, y: 300 },
        currMousePx: { x: 440, y: 300 },
        worldViewProj: identityMat4(),
        canvasWidth: 800,
        canvasHeight: 600,
        axisLength: 0.25,
    });
    assert.ok(moved.x > 0.05);
    assert.equal(moved.y, 0);
    assert.equal(moved.z, 0);
});

test('delightRgb compresses photogrammetry highlights, lifts baked dark shadows, and keeps pure black dark', () => {
    // Pure black ink / eye outline stays black
    const [kr, kg, kb] = delightRgb(0.0, 0.0, 0.0);
    assert.ok(kr < 0.02 && kg < 0.02 && kb < 0.02);

    // Overexposed highlight on warm skin / peach gets pulled down toward natural albedo & retains warmth
    const [hr, hg, hb] = delightRgb(0.98, 0.92, 0.86);
    const lumaHigh = 0.2126 * hr + 0.7152 * hg + 0.0722 * hb;
    assert.ok(lumaHigh < 0.85, `Expected blown-out highlight reduced, got ${lumaHigh}`);
    assert.ok(hr > hb, 'Warm hue should remain warmer than blue');

    // Crushed dark baked shadow in coloured surface gets lifted & hue recovered
    const [sr, sg, sb] = delightRgb(0.14, 0.08, 0.06);
    const lumaLow = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
    assert.ok(lumaLow > 0.20, `Expected baked dark shadow lifted, got ${lumaLow}`);
    assert.ok(sr > sg && sg > sb);
});

test('computeVoxelOutwardNormal helpers agree across EFaceVisibility and VoxelEditGrid bitmasks', () => {
    // Exposed on +X (faceVis=4, mask=1) and +Y (faceVis=1, mask=4)
    const nMask = computeVoxelOutwardNormalFromFaceMask(1 | 4);
    const nVis = computeVoxelOutwardNormalFromVisibility(4 | 1);
    assert.ok(Math.abs(nMask[0] - Math.SQRT1_2) < 1e-5);
    assert.ok(Math.abs(nMask[1] - Math.SQRT1_2) < 1e-5);
    assert.deepEqual(nMask, nVis);

    // Opposite open faces cancel to [0,0,0] for isotropic single-voxel catchlight
    const nThin = computeVoxelOutwardNormalFromFaceMask(1 | 2);
    assert.deepEqual(nThin, [0, 0, 0]);
});

test('evaluateCpuSceneLightingForVoxel dims shadowed voxels when castShadows=true and ignores occlusion when false', () => {
    const light = patchSceneLight(createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0), {
        type: 'directional',
        position: { x: 0, y: 5, z: 0 },
        rotationDeg: { x: 90, y: 0, z: 0 },
        intensity: 2.0,
        castShadows: true,
        shadowStrength: 1.0,
        shadowSoftness: 0.0,
    });

    const baseInput = {
        voxelPos: { x: 0, y: 0, z: 0 },
        rawColour: { r: 0.8, g: 0.8, b: 0.8, a: 1 },
        outwardNormal: [0, 1, 0] as const,
        delightMode: false,
        lights: [light],
        gridOffset: { x: 0, y: 0, z: 0 },
        voxelSize: 0.1,
    };

    const unblocked = evaluateCpuSceneLightingForVoxel({
        ...baseInput,
        isShadowRayBlocked: () => false,
    });
    const blocked = evaluateCpuSceneLightingForVoxel({
        ...baseInput,
        isShadowRayBlocked: () => true,
    });
    assert.ok(unblocked.r > blocked.r * 2.0, `Expected shadowed voxel (${blocked.r}) to be much darker than lit voxel (${unblocked.r})`);

    const lightNoShadow = patchSceneLight(light, { castShadows: false });
    const ignored = evaluateCpuSceneLightingForVoxel({
        ...baseInput,
        lights: [lightNoShadow],
        isShadowRayBlocked: () => true,
    });
    assert.ok(Math.abs(ignored.r - unblocked.r) < 1e-5);
});

test('computeLightShadowMatrix returns finite 16-element matrix and computeMonotoneLightButtonState works', () => {
    const l = createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0);
    const mat = computeLightShadowMatrix(l, { x: 0, y: 0, z: 0 }, 1.2);
    assert.equal(mat.length, 16);
    for (let i = 0; i < 16; ++i) {
        assert.ok(Number.isFinite(mat[i]));
    }
    assert.deepEqual(computeMonotoneLightButtonState(false), { pressed: false, ariaPressed: 'false' });
    assert.deepEqual(computeMonotoneLightButtonState(true), { pressed: true, ariaPressed: 'true' });
});

test('delightRgb preserves midtones at offset 0 and smoothly darkens/brightens via delightBrightness', () => {
    const [mr0, mg0, mb0] = delightRgb(0.45, 0.35, 0.28, 0);
    // Midtones should stay natural instead of washing out bright
    assert.ok(Math.abs(mr0 - 0.45) < 0.04, `Expected midtone red ~0.45, got ${mr0}`);
    assert.ok(Math.abs(mg0 - 0.35) < 0.04, `Expected midtone green ~0.35, got ${mg0}`);

    const [mrDark, mgDark, mbDark] = delightRgb(0.45, 0.35, 0.28, -0.6);
    const [mrBright, mgBright, mbBright] = delightRgb(0.45, 0.35, 0.28, 0.6);
    assert.ok(mrDark < mr0 && mgDark < mg0 && mbDark < mb0, 'Negative brightness should darken');
    assert.ok(mrBright > mr0 && mgBright > mg0 && mbBright > mb0, 'Positive brightness should brighten');

    // Pure black stays black even with positive brightness boost
    const [br, bg, bb] = delightRgb(0, 0, 0, 0.75);
    assert.ok(br < 0.01 && bg < 0.01 && bb < 0.01);
});

test('evaluateCpuSceneLightingForMeshSample shades surface normals and applies shadow ray occlusion', () => {
    const light = patchSceneLight(createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0), {
        type: 'directional',
        rotationDeg: { x: 90, y: 0, z: 0 },
        intensity: 2.0,
        castShadows: true,
        shadowStrength: 1.0,
        shadowSoftness: 0.0,
    });

    const litTop = evaluateCpuSceneLightingForMeshSample({
        worldPos: { x: 0, y: 0, z: 0 },
        worldNormal: { x: 0, y: 1, z: 0 },
        rawColour: { r: 0.8, g: 0.8, b: 0.8, a: 1 },
        delightMode: false,
        lights: [light],
        isShadowRayBlocked: () => false,
    });
    const shadowedTop = evaluateCpuSceneLightingForMeshSample({
        worldPos: { x: 0, y: 0, z: 0 },
        worldNormal: { x: 0, y: 1, z: 0 },
        rawColour: { r: 0.8, g: 0.8, b: 0.8, a: 1 },
        delightMode: false,
        lights: [light],
        isShadowRayBlocked: () => true,
    });
    assert.ok(litTop.r > shadowedTop.r * 2.0);
});

test('WorldShadowBvh detects blockers, skips origin triangle, and respects maxDist', () => {
    const tris = [
        // Triangle 0: receiver floor at y = 0
        { v0: { x: -1, y: 0, z: -1 }, v1: { x: 1, y: 0, z: -1 }, v2: { x: 0, y: 0, z: 1 } },
        // Triangle 1: blocker quad half-1 at y = 0.5
        { v0: { x: -0.5, y: 0.5, z: -0.5 }, v1: { x: 0.5, y: 0.5, z: -0.5 }, v2: { x: 0.5, y: 0.5, z: 0.5 } },
    ];
    const bvh = new WorldShadowBvh(tris.length, (i) => tris[i]);

    // Straight up (dx=0, dz=0) from receiver should hit blocker
    assert.equal(
        bvh.isRayBlocked({ x: 0.1, y: 0.0, z: -0.1 }, { x: 0, y: 1, z: 0 }, 10, 0),
        true,
    );
    // Skipping the blocker triangle itself should not self-occlude
    assert.equal(
        bvh.isRayBlocked({ x: 0.1, y: 0.5, z: -0.1 }, { x: 0, y: 1, z: 0 }, 10, 1),
        false,
    );
    // Light closer than blocker (maxDist < 0.5) should not be occluded
    assert.equal(
        bvh.isRayBlocked({ x: 0.1, y: 0.0, z: -0.1 }, { x: 0, y: 1, z: 0 }, 0.3, 0),
        false,
    );
    // Ray aimed outside blocker x/z should pass freely
    assert.equal(
        bvh.isRayBlocked({ x: 0.9, y: 0.0, z: -0.9 }, { x: 0, y: 1, z: 0 }, 10, 0),
        false,
    );
});

