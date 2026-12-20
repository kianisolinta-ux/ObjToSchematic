import assert from 'node:assert/strict';
import test from 'node:test';

import {
    CHARACTER_CROUCH_EYE_HEIGHT_BLOCKS,
    CHARACTER_CROUCH_HEIGHT_BLOCKS,
    CHARACTER_DEFAULT_FOV_DEGREES,
    CHARACTER_EYE_HEIGHT_BLOCKS,
    CHARACTER_HEIGHT_BLOCKS,
    CharacterCameraController,
    computeGroundedGridOffset,
    getCharacterPhysicsSettings,
    IBlockCollider,
    resetCharacterPhysicsSettings,
    updateCharacterPhysicsSettings,
} from './character_camera';
import { Vector3 } from './vector';

function makeSetCollider(
    blocks: Array<[number, number, number]>,
    offset: [number, number, number] = [0, 0.5, 0],
): IBlockCollider {
    const keys = new Set(blocks.map(([x, y, z]) => `${x},${y},${z}`));
    return {
        gridOffset: offset,
        hasSolidBlock: (ix: number, iy: number, iz: number) => keys.has(`${ix},${iy},${iz}`),
    };
}

test('computeGroundedGridOffset places lowest voxel bottom face exactly on y=0', () => {
    const offsetNeg = computeGroundedGridOffset({
        minX: -4,
        maxX: 4,
        minY: -10,
        maxY: 15,
        minZ: -3,
        maxZ: 2,
    });
    // Lowest voxel center is minY = -10, bottom face is minY - 0.5 = -10.5
    assert.equal(-10 - 0.5 + offsetNeg[1], 0);
    assert.equal(offsetNeg[0], 0); // dimX = 8 (even)
    assert.equal(offsetNeg[2], -0.5); // dimZ = 5 (odd)

    const offsetZero = computeGroundedGridOffset({
        minX: 0,
        maxX: 0,
        minY: 0,
        maxY: 0,
        minZ: 0,
        maxZ: 0,
    });
    assert.equal(0 - 0.5 + offsetZero[1], 0);
});

test('CharacterCameraController locks eye height to the 2nd block level of a 2-block-tall character', () => {
    resetCharacterPhysicsSettings();
    const ctrl = new CharacterCameraController();
    assert.equal(CHARACTER_HEIGHT_BLOCKS, 2.0);
    assert.ok(CHARACTER_EYE_HEIGHT_BLOCKS > 1.0 && CHARACTER_EYE_HEIGHT_BLOCKS <= 2.0);

    const blockUnit = 1 / 80;
    ctrl.setBlockUnit(blockUnit);
    assert.ok(Math.abs(ctrl.getEye()[1] - CHARACTER_EYE_HEIGHT_BLOCKS * blockUnit) < 1e-9);

    // Move forward, strafe, and look up/down; eye Y remains at 2nd block level on flat floor
    ctrl.update({
        isLooking: true,
        isRotationLocked: false,
        mouseDelta: { dx: 35, dy: 40 },
        moveInput: { forward: 1, strafe: 0.5, sprint: true },
        dtSeconds: 0.05,
        projectionMode: 'perspective',
    });

    const eyeAfterMove = ctrl.getEye();
    assert.ok(Math.abs(eyeAfterMove[1] - CHARACTER_EYE_HEIGHT_BLOCKS * blockUnit) < 1e-9);
    assert.notEqual(eyeAfterMove[0], -1.6);

    // Switching block scale updates eye Y to stay at the 2nd block level
    const newBlockUnit = 0.05;
    ctrl.setBlockUnit(newBlockUnit);
    assert.ok(Math.abs(ctrl.getEye()[1] - CHARACTER_EYE_HEIGHT_BLOCKS * newBlockUnit) < 1e-9);
});

test('CharacterCameraController enforces perspective projection and adjusts FOV on zoom', () => {
    resetCharacterPhysicsSettings();
    const ctrl = new CharacterCameraController();
    ctrl.placeFromOrbit([-4, 1.0, 0], new Vector3(0, 0, 0), 0.02);

    const perspBefore = Array.from(ctrl.getProjectionMatrix('perspective', 16 / 9));
    const orthoAttempt = Array.from(ctrl.getProjectionMatrix('orthographic', 16 / 9));

    // Character mode always yields a perspective projection (m[15] === 0)
    assert.equal(perspBefore[15], 0);
    assert.deepEqual(orthoAttempt, perspBefore);

    const initialFov = getCharacterPhysicsSettings().fovDegrees;
    assert.equal(initialFov, CHARACTER_DEFAULT_FOV_DEGREES);

    ctrl.zoomIn();
    for (let i = 0; i < 6; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            dtSeconds: 0.02,
            projectionMode: 'perspective',
        });
    }
    assert.ok(getCharacterPhysicsSettings().fovDegrees < initialFov);
    const perspAfter = Array.from(ctrl.getProjectionMatrix('perspective', 16 / 9));
    assert.notDeepEqual(perspAfter, perspBefore);
    resetCharacterPhysicsSettings();
});

test('CharacterCameraController jump and gravity allow climbing onto a 1-block platform', () => {
    resetCharacterPhysicsSettings();
    const blockUnit = 0.1;
    // Place a solid 1-block platform ahead at ix = -15.. -13 (centered at x = -1.4 world with offset [0, 0.5, 0], iy = 0 -> top at y = 1.0 block)
    const platformBlocks: Array<[number, number, number]> = [];
    for (let ix = -16; ix <= -12; ++ix) {
        for (let iz = -1; iz <= 1; ++iz) {
            platformBlocks.push([ix, 0, iz]);
        }
    }
    const collider = makeSetCollider(platformBlocks);

    const ctrl = new CharacterCameraController();
    ctrl.placeFromOrbit([-4, 1.0, 0], new Vector3(0, 0, 0), blockUnit, collider);
    // Walk forward into the block edge: without jumping, AABB stops before x = -16 - 0.5 = -16.5 blocks
    for (let i = 0; i < 30; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 1, strafe: 0 },
            dtSeconds: 0.03,
            blockUnit,
            collider,
        });
    }
    const stoppedXBlocks = ctrl.getEye()[0] / blockUnit;
    assert.ok(stoppedXBlocks <= -16.5, `Expected wall block before -16.5, got ${stoppedXBlocks}`);
    assert.ok(Math.abs(ctrl.getFeetYWorld()) < 1e-6);

    // Now jump while moving forward to land on top of y = 1.0 block
    let maxFeetBlocks = 0;
    for (let i = 0; i < 40; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 1, strafe: 0, jump: i < 5 },
            dtSeconds: 0.025,
            blockUnit,
            collider,
        });
        maxFeetBlocks = Math.max(maxFeetBlocks, ctrl.getFeetYWorld() / blockUnit);
    }
    assert.ok(maxFeetBlocks >= 1.0);
    const landedFeetBlocks = ctrl.getFeetYWorld() / blockUnit;
    assert.ok(Math.abs(landedFeetBlocks - 1.0) < 0.05, `Expected landing on 1-block platform, got ${landedFeetBlocks}`);
    assert.equal(ctrl.isGrounded(), true);
});

test('CharacterCameraController crouch shrinks character to 1 block and respects headroom ceiling', () => {
    resetCharacterPhysicsSettings();
    const blockUnit = 0.1;
    // Corridor ceiling at iy = 1 (bottom face at y = 1.0 block) across ix = -15..-11
    const ceilingBlocks: Array<[number, number, number]> = [];
    for (let ix = -15; ix <= -11; ++ix) {
        for (let iz = -2; iz <= 2; ++iz) {
            ceilingBlocks.push([ix, 1, iz]);
        }
    }
    const collider = makeSetCollider(ceilingBlocks);

    const ctrl = new CharacterCameraController();
    ctrl.placeFromOrbit([-4, 1.0, 0], new Vector3(0, 0, 0), blockUnit, collider);

    // Try walking straight into the 1-block gap while standing (2 blocks tall): blocked before -15.5
    for (let i = 0; i < 40; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 1, strafe: 0 },
            dtSeconds: 0.03,
            blockUnit,
            collider,
        });
    }
    assert.ok(ctrl.getEye()[0] / blockUnit <= -15.5);

    // Hold Ctrl to crouch -> height drops to 1.0 block, eye settles toward 0.81 blocks, slides into tunnel
    for (let i = 0; i < 18; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 1, strafe: 0, crouch: true },
            dtSeconds: 0.03,
            blockUnit,
            collider,
        });
    }
    assert.equal(ctrl.isCrouching(), true);
    assert.equal(ctrl.getCharacterHeightBlocks(), CHARACTER_CROUCH_HEIGHT_BLOCKS);
    assert.ok(Math.abs(ctrl.getEyeHeightBlocks() - CHARACTER_CROUCH_EYE_HEIGHT_BLOCKS) < 0.05);
    const xUnderCeiling = ctrl.getEye()[0] / blockUnit;
    assert.ok(xUnderCeiling > -14.5 && xUnderCeiling < -11.5, `Expected inside tunnel, got ${xUnderCeiling}`);

    // Release Ctrl while still under ceiling: headroom check keeps character crouched
    ctrl.update({
        isLooking: false,
        isRotationLocked: false,
        mouseDelta: { dx: 0, dy: 0 },
        moveInput: { forward: 0, strafe: 0, crouch: false },
        dtSeconds: 0.03,
        blockUnit,
        collider,
    });
    assert.equal(ctrl.isCrouching(), true);
    assert.equal(ctrl.getCharacterHeightBlocks(), CHARACTER_CROUCH_HEIGHT_BLOCKS);
});

test('CharacterCameraController double-Space toggles flight with Space ascend, Ctrl descend, and Shift boost', () => {
    resetCharacterPhysicsSettings();
    updateCharacterPhysicsSettings({
        flyHorizontalSpeed: 10,
        flyVerticalSpeed: 6,
        sprintMultiplier: 2.5,
    });
    const blockUnit = 0.1;
    const ctrl = new CharacterCameraController();
    ctrl.placeFromOrbit([-4, 1.0, 0], new Vector3(0, 0, 0), blockUnit);
    assert.equal(ctrl.isFlying(), false);

    // Double-tap Space activates flight
    ctrl.update({
        isLooking: false,
        isRotationLocked: false,
        mouseDelta: { dx: 0, dy: 0 },
        moveInput: { forward: 0, strafe: 0, toggleFlight: true },
        dtSeconds: 0.02,
        blockUnit,
    });
    assert.equal(ctrl.isFlying(), true);

    // Hold Space + Shift while flying -> ascends quickly with no gravity pulling down
    for (let i = 0; i < 10; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 0, strafe: 0, jump: true, sprint: true },
            dtSeconds: 0.02,
            blockUnit,
        });
    }
    const peakFeetBlocks = ctrl.getFeetYWorld() / blockUnit;
    assert.ok(peakFeetBlocks > 2.5, `Expected ascent in flight, got ${peakFeetBlocks}`);
    assert.equal(ctrl.isCrouching(), false);

    // Hold Ctrl while flying -> descends without crouching
    for (let i = 0; i < 5; ++i) {
        ctrl.update({
            isLooking: false,
            isRotationLocked: false,
            mouseDelta: { dx: 0, dy: 0 },
            moveInput: { forward: 0, strafe: 0, crouch: true },
            dtSeconds: 0.02,
            blockUnit,
        });
    }
    assert.equal(ctrl.isCrouching(), false);
    assert.ok(ctrl.getFeetYWorld() / blockUnit < peakFeetBlocks);

    // Second double-tap Space exits flight mode and gravity resumes
    ctrl.update({
        isLooking: false,
        isRotationLocked: false,
        mouseDelta: { dx: 0, dy: 0 },
        moveInput: { forward: 0, strafe: 0, toggleFlight: true },
        dtSeconds: 0.02,
        blockUnit,
    });
    assert.equal(ctrl.isFlying(), false);
    const feetOnExit = ctrl.getFeetYWorld();
    ctrl.update({
        isLooking: false,
        isRotationLocked: false,
        mouseDelta: { dx: 0, dy: 0 },
        moveInput: { forward: 0, strafe: 0 },
        dtSeconds: 0.05,
        blockUnit,
    });
    assert.ok(ctrl.getFeetYWorld() < feetOnExit);
    resetCharacterPhysicsSettings();
});

test('CharacterCameraController placeAtOrigin and reset start at zero block coordinates', () => {
    resetCharacterPhysicsSettings();
    const ctrl = new CharacterCameraController();
    const blockUnit = 0.1;

    // Default origin with no offset -> (0, 0, 0)
    ctrl.placeAtOrigin([-5, 2, 4], new Vector3(0, 0, 0), blockUnit, null, { x: 0, y: 0.5, z: 0 });
    let coords = ctrl.getFeetBlockCoords({ x: 0, y: 0.5, z: 0 });
    assert.ok(Math.abs(coords.x) < 1e-6 && Math.abs(coords.y) < 1e-6 && Math.abs(coords.z) < 1e-6);

    // Odd-dimension offset (-0.5, 0.5, -0.5) still reports exact (0, 0, 0)
    ctrl.placeAtOrigin([-5, 2, 4], new Vector3(0, 0, 0), blockUnit, null, { x: -0.5, y: 0.5, z: -0.5 });
    coords = ctrl.getFeetBlockCoords({ x: -0.5, y: 0.5, z: -0.5 });
    assert.ok(Math.abs(coords.x) < 1e-6 && Math.abs(coords.y) < 1e-6 && Math.abs(coords.z) < 1e-6);

    // Reset returns to exact (0, 0, 0)
    ctrl.reset(blockUnit, null, { x: -0.5, y: 0.5, z: -0.5 });
    coords = ctrl.getFeetBlockCoords({ x: -0.5, y: 0.5, z: -0.5 });
    assert.ok(Math.abs(coords.x) < 1e-6 && Math.abs(coords.y) < 1e-6 && Math.abs(coords.z) < 1e-6);
});
