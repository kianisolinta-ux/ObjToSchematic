import { m4, v3 } from 'twgl.js';

import { AppConfig } from './config';
import { clamp, degreesToRadians } from './math';
import { Vector3 } from './vector';

export type TCameraControlMode = 'orbit' | 'character';
export type TCameraProjectionMode = 'perspective' | 'orthographic';

/** Total standing character height in Minecraft blocks. */
export const CHARACTER_HEIGHT_BLOCKS = 2.0;

/** Crouched character height in Minecraft blocks. */
export const CHARACTER_CROUCH_HEIGHT_BLOCKS = 1.0;

/** Standing camera eye height above ground (y = 0), strictly inside the 2nd block. */
export const CHARACTER_EYE_HEIGHT_BLOCKS = 1.62;

/** Crouched camera eye height above feet, inside the 1st block. */
export const CHARACTER_CROUCH_EYE_HEIGHT_BLOCKS = 0.81;

/** Character horizontal collision half-width in blocks (0.56 total width fits through 1-block gaps). */
export const CHARACTER_HALF_WIDTH_BLOCKS = 0.28;

/** Default field of view (degrees) in Character mode. */
export const CHARACTER_DEFAULT_FOV_DEGREES = 65.0;

const MIN_CHARACTER_PITCH_RAD = -85 * degreesToRadians;
const MAX_CHARACTER_PITCH_RAD = 85 * degreesToRadians;
const DEFAULT_FALLBACK_BLOCK_UNIT = 0.05;
const COLLISION_EPS = 1e-4;
const CHARACTER_PHYSICS_STORAGE_KEY = 'objtoschematic.character_physics.v1';

export interface ICharacterPhysicsSettings {
    walkSpeed: number;
    sprintMultiplier: number;
    jumpHeight: number;
    gravity: number;
    cameraSensitivity: number;
    flyHorizontalSpeed: number;
    flyVerticalSpeed: number;
    fovDegrees: number;
}

export const DEFAULT_CHARACTER_PHYSICS_SETTINGS: Readonly<ICharacterPhysicsSettings> = {
    walkSpeed: 5.0,
    sprintMultiplier: 2.2,
    jumpHeight: 1.25,
    gravity: 28.0,
    cameraSensitivity: 1.0,
    flyHorizontalSpeed: 11.0,
    flyVerticalSpeed: 7.5,
    fovDegrees: CHARACTER_DEFAULT_FOV_DEGREES,
};

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
        return fallback;
    }
    return clamp(val, min, max);
}

function sanitizePhysicsSettings(
    raw: Partial<ICharacterPhysicsSettings>,
    base: ICharacterPhysicsSettings,
): ICharacterPhysicsSettings {
    return {
        walkSpeed: clampFinite(raw.walkSpeed, 0.2, 100.0, base.walkSpeed),
        sprintMultiplier: clampFinite(raw.sprintMultiplier, 1.0, 20.0, base.sprintMultiplier),
        jumpHeight: clampFinite(raw.jumpHeight, 0.1, 40.0, base.jumpHeight),
        gravity: clampFinite(raw.gravity, 0.5, 200.0, base.gravity),
        cameraSensitivity: clampFinite(raw.cameraSensitivity, 0.05, 8.0, base.cameraSensitivity),
        flyHorizontalSpeed: clampFinite(raw.flyHorizontalSpeed, 0.2, 150.0, base.flyHorizontalSpeed),
        flyVerticalSpeed: clampFinite(raw.flyVerticalSpeed, 0.2, 120.0, base.flyVerticalSpeed),
        fovDegrees: clampFinite(raw.fovDegrees, 25.0, 120.0, base.fovDegrees),
    };
}

function loadStoredPhysicsSettings(): ICharacterPhysicsSettings {
    const base: ICharacterPhysicsSettings = { ...DEFAULT_CHARACTER_PHYSICS_SETTINGS };
    try {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(CHARACTER_PHYSICS_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw) as Partial<ICharacterPhysicsSettings>;
                return sanitizePhysicsSettings(parsed, base);
            }
        }
    } catch {
        // Ignore storage read failures
    }
    return base;
}

let activePhysicsSettings: ICharacterPhysicsSettings = loadStoredPhysicsSettings();
let physicsRevision = 1;
const physicsListeners = new Set<(settings: ICharacterPhysicsSettings) => void>();

function savePhysicsSettings(settings: ICharacterPhysicsSettings): void {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(CHARACTER_PHYSICS_STORAGE_KEY, JSON.stringify(settings));
        }
    } catch {
        // Ignore storage write failures
    }
}

export function getCharacterPhysicsSettings(): ICharacterPhysicsSettings {
    return { ...activePhysicsSettings };
}

export function getCharacterPhysicsRevision(): number {
    return physicsRevision;
}

export function updateCharacterPhysicsSettings(patch: Partial<ICharacterPhysicsSettings>): ICharacterPhysicsSettings {
    activePhysicsSettings = sanitizePhysicsSettings(patch, activePhysicsSettings);
    physicsRevision++;
    savePhysicsSettings(activePhysicsSettings);
    const snapshot = { ...activePhysicsSettings };
    physicsListeners.forEach((cb) => cb(snapshot));
    return snapshot;
}

export function resetCharacterPhysicsSettings(): ICharacterPhysicsSettings {
    activePhysicsSettings = { ...DEFAULT_CHARACTER_PHYSICS_SETTINGS };
    physicsRevision++;
    savePhysicsSettings(activePhysicsSettings);
    const snapshot = { ...activePhysicsSettings };
    physicsListeners.forEach((cb) => cb(snapshot));
    return snapshot;
}

export function subscribeCharacterPhysicsSettings(
    listener: (settings: ICharacterPhysicsSettings) => void,
): () => void {
    physicsListeners.add(listener);
    return () => {
        physicsListeners.delete(listener);
    };
}

export interface ICharacterMoveInput {
    forward: number; // +1 = W/Up, -1 = S/Down
    strafe: number;  // +1 = D/Right, -1 = A/Left
    sprint?: boolean; // Shift
    jump?: boolean;   // Space held
    crouch?: boolean; // Ctrl held
    toggleFlight?: boolean; // True on single frame when Space double-tapped
}

export interface IBlockCollider {
    gridOffset: readonly [number, number, number];
    hasSolidBlock(ix: number, iy: number, iz: number): boolean;
}

export interface IGridBoundsLike {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
}

/**
 * Computes the voxel/block gridOffset such that X/Z stay centered cleanly
 * and the bottom face of the lowest voxel (`minY - 0.5`) sits on world `y = 0`.
 */
export function computeGroundedGridOffset(bounds: IGridBoundsLike | null | undefined): [number, number, number] {
    if (!bounds) {
        return [0, 0.5, 0];
    }
    const dimX = Math.max(0, Math.round(bounds.maxX - bounds.minX));
    const dimZ = Math.max(0, Math.round(bounds.maxZ - bounds.minZ));
    const minY = Number.isFinite(bounds.minY) ? bounds.minY : 0;
    return [
        dimX % 2 === 0 ? 0 : -0.5,
        0.5 - minY,
        dimZ % 2 === 0 ? 0 : -0.5,
    ];
}

export function sanitizeBlockUnit(blockUnit?: number): number {
    if (blockUnit !== undefined && Number.isFinite(blockUnit) && blockUnit > 0) {
        return Math.max(0.0005, Math.min(2.0, blockUnit));
    }
    return DEFAULT_FALLBACK_BLOCK_UNIT;
}

function getOverlappingBlockCoords(
    minCoord: number,
    maxCoord: number,
    offset: number,
): [number, number] {
    const lo = Math.floor(minCoord - offset + 0.5 + COLLISION_EPS);
    const hi = Math.floor(maxCoord - offset + 0.5 - COLLISION_EPS);
    return [lo, hi];
}

export function doesCharacterOverlapCollider(
    px: number,
    feetY: number,
    pz: number,
    heightBlocks: number,
    halfWidthBlocks: number,
    collider: IBlockCollider | null | undefined,
): boolean {
    if (!collider) {
        return false;
    }
    const [ox, oy, oz] = collider.gridOffset;
    const [minIx, maxIx] = getOverlappingBlockCoords(px - halfWidthBlocks, px + halfWidthBlocks, ox);
    const [minIy, maxIy] = getOverlappingBlockCoords(feetY, feetY + heightBlocks, oy);
    const [minIz, maxIz] = getOverlappingBlockCoords(pz - halfWidthBlocks, pz + halfWidthBlocks, oz);

    for (let ix = minIx; ix <= maxIx; ++ix) {
        for (let iy = minIy; iy <= maxIy; ++iy) {
            for (let iz = minIz; iz <= maxIz; ++iz) {
                if (collider.hasSolidBlock(ix, iy, iz)) {
                    return true;
                }
            }
        }
    }
    return false;
}

export function stepCharacterWithCollision(params: {
    px: number;
    feetY: number;
    pz: number;
    dx: number;
    dy: number;
    dz: number;
    heightBlocks: number;
    halfWidthBlocks: number;
    collider?: IBlockCollider | null;
}): {
    px: number;
    feetY: number;
    pz: number;
    hitFloor: boolean;
    hitCeiling: boolean;
} {
    let { px, feetY, pz } = params;
    const { dx, dy, dz, heightBlocks, halfWidthBlocks, collider } = params;
    let hitFloor = false;
    let hitCeiling = false;

    const maxTravel = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    const steps = Math.max(1, Math.ceil(maxTravel / 0.25));
    const stepX = dx / steps;
    const stepY = dy / steps;
    const stepZ = dz / steps;

    for (let s = 0; s < steps; ++s) {
        // 1. Resolve Y movement against y=0 horizon floor and solid blocks
        if (Math.abs(stepY) > 0) {
            const nextY = feetY + stepY;
            if (nextY <= 0) {
                feetY = 0;
                if (stepY < 0) {
                    hitFloor = true;
                }
            } else if (collider) {
                const [ox, oy, oz] = collider.gridOffset;
                const [minIx, maxIx] = getOverlappingBlockCoords(px - halfWidthBlocks, px + halfWidthBlocks, ox);
                const [minIz, maxIz] = getOverlappingBlockCoords(pz - halfWidthBlocks, pz + halfWidthBlocks, oz);
                const [minIy, maxIy] = getOverlappingBlockCoords(nextY, nextY + heightBlocks, oy);

                let resolvedY = nextY;
                if (stepY < 0) {
                    let highestTop = -Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const topY = iy + oy + 0.5;
                                    if (topY > highestTop) {
                                        highestTop = topY;
                                    }
                                }
                            }
                        }
                    }
                    if (highestTop > -Infinity && resolvedY < highestTop) {
                        resolvedY = highestTop;
                        hitFloor = true;
                    }
                } else {
                    let lowestBottom = Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const botY = iy + oy - 0.5;
                                    if (botY < lowestBottom) {
                                        lowestBottom = botY;
                                    }
                                }
                            }
                        }
                    }
                    if (lowestBottom < Infinity && resolvedY + heightBlocks > lowestBottom) {
                        resolvedY = Math.max(0, lowestBottom - heightBlocks);
                        hitCeiling = true;
                    }
                }
                feetY = Math.max(0, resolvedY);
            } else {
                feetY = Math.max(0, nextY);
            }
        } else if (feetY < 0) {
            feetY = 0;
            hitFloor = true;
        }

        // 2. Resolve X movement
        if (Math.abs(stepX) > 0) {
            const nextX = px + stepX;
            if (collider) {
                const [ox, oy, oz] = collider.gridOffset;
                const [minIx, maxIx] = getOverlappingBlockCoords(nextX - halfWidthBlocks, nextX + halfWidthBlocks, ox);
                const [minIy, maxIy] = getOverlappingBlockCoords(feetY, feetY + heightBlocks, oy);
                const [minIz, maxIz] = getOverlappingBlockCoords(pz - halfWidthBlocks, pz + halfWidthBlocks, oz);

                let resolvedX = nextX;
                if (stepX > 0) {
                    let minBlockX = Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const leftX = ix + ox - 0.5;
                                    if (leftX < minBlockX) {
                                        minBlockX = leftX;
                                    }
                                }
                            }
                        }
                    }
                    if (minBlockX < Infinity && resolvedX + halfWidthBlocks > minBlockX) {
                        resolvedX = minBlockX - halfWidthBlocks;
                    }
                } else {
                    let maxBlockX = -Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const rightX = ix + ox + 0.5;
                                    if (rightX > maxBlockX) {
                                        maxBlockX = rightX;
                                    }
                                }
                            }
                        }
                    }
                    if (maxBlockX > -Infinity && resolvedX - halfWidthBlocks < maxBlockX) {
                        resolvedX = maxBlockX + halfWidthBlocks;
                    }
                }
                px = resolvedX;
            } else {
                px = nextX;
            }
        }

        // 3. Resolve Z movement
        if (Math.abs(stepZ) > 0) {
            const nextZ = pz + stepZ;
            if (collider) {
                const [ox, oy, oz] = collider.gridOffset;
                const [minIx, maxIx] = getOverlappingBlockCoords(px - halfWidthBlocks, px + halfWidthBlocks, ox);
                const [minIy, maxIy] = getOverlappingBlockCoords(feetY, feetY + heightBlocks, oy);
                const [minIz, maxIz] = getOverlappingBlockCoords(nextZ - halfWidthBlocks, nextZ + halfWidthBlocks, oz);

                let resolvedZ = nextZ;
                if (stepZ > 0) {
                    let minBlockZ = Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const nearZ = iz + oz - 0.5;
                                    if (nearZ < minBlockZ) {
                                        minBlockZ = nearZ;
                                    }
                                }
                            }
                        }
                    }
                    if (minBlockZ < Infinity && resolvedZ + halfWidthBlocks > minBlockZ) {
                        resolvedZ = minBlockZ - halfWidthBlocks;
                    }
                } else {
                    let maxBlockZ = -Infinity;
                    for (let ix = minIx; ix <= maxIx; ++ix) {
                        for (let iy = minIy; iy <= maxIy; ++iy) {
                            for (let iz = minIz; iz <= maxIz; ++iz) {
                                if (collider.hasSolidBlock(ix, iy, iz)) {
                                    const farZ = iz + oz + 0.5;
                                    if (farZ > maxBlockZ) {
                                        maxBlockZ = farZ;
                                    }
                                }
                            }
                        }
                    }
                    if (maxBlockZ > -Infinity && resolvedZ - halfWidthBlocks < maxBlockZ) {
                        resolvedZ = maxBlockZ + halfWidthBlocks;
                    }
                }
                pz = resolvedZ;
            } else {
                pz = nextZ;
            }
        }
    }

    return { px, feetY, pz, hitFloor, hitCeiling };
}

/**
 * Shared first-person character camera controller:
 * - Standing size: 2 blocks (eye at 1.62 blocks), Crouch: 1 block (eye at 0.81 blocks)
 * - Walk + Jump + Crouch + Gravity + Double-Space Flight + Voxel/Block AABB Collision
 * - Always renders in Perspective projection (Orthographic is disabled in Character mode)
 */
export class CharacterCameraController {
    private _posX = -1.6;
    private _feetY = 0.0;
    private _posZ = 0.0;
    private _blockUnit = DEFAULT_FALLBACK_BLOCK_UNIT;

    private _velY = 0.0; // vertical velocity in blocks / sec
    private _isFlying = false;
    private _isCrouching = false;
    private _isGrounded = true;
    private _currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
    private _visualEyeHeightBlocks = CHARACTER_EYE_HEIGHT_BLOCKS;

    private _yaw = 0.0;   // 0 = +X, PI/2 = +Z
    private _pitch = 0.14;
    private _yawVel = 0.0;
    private _pitchVel = 0.0;

    private _zoomVelocity = 0.0;
    private _lastPhysicsRevision = 0;
    private _dirty = false;

    public setBlockUnit(blockUnit?: number): void {
        const next = sanitizeBlockUnit(blockUnit);
        if (Math.abs(next - this._blockUnit) > 1e-7) {
            this._blockUnit = next;
            this._dirty = true;
        }
    }

    public getBlockUnit(): number {
        return this._blockUnit;
    }

    public isFlying(): boolean {
        return this._isFlying;
    }

    public isCrouching(): boolean {
        return this._isCrouching;
    }

    public isGrounded(): boolean {
        return this._isGrounded;
    }

    public getCharacterHeightBlocks(): number {
        return this._currentHeightBlocks;
    }

    public getEyeHeightBlocks(): number {
        return this._visualEyeHeightBlocks;
    }

    public getEyeHeightWorld(): number {
        return this._visualEyeHeightBlocks * this._blockUnit;
    }

    public getFeetYWorld(): number {
        return this._feetY;
    }

    public getEye(): [number, number, number] {
        return [this._posX, this._feetY + this.getEyeHeightWorld(), this._posZ];
    }

    public getFeetBlockCoords(
        gridOffset?: { x: number; y: number; z: number } | null,
    ): { x: number; y: number; z: number } {
        const unit = this._blockUnit > 0 ? this._blockUnit : 0.05;
        const gx = gridOffset?.x ?? 0;
        const gy = gridOffset?.y ?? 0.5;
        const gz = gridOffset?.z ?? 0;
        return {
            x: this._posX / unit - gx,
            y: this._feetY / unit - gy + 0.5,
            z: this._posZ / unit - gz,
        };
    }

    public getYaw(): number {
        return this._yaw;
    }

    public getPitch(): number {
        return this._pitch;
    }

    public getFovRadians(): number {
        return activePhysicsSettings.fovDegrees * degreesToRadians;
    }

    public getEffectiveDistance(): number {
        return Math.max(0.25, Math.hypot(this._posX, this._posZ));
    }

    private _findClearSpawnY(
        px: number,
        pz: number,
        collider?: IBlockCollider | null,
        startY = 0,
    ): number {
        if (!collider) {
            return startY;
        }
        let fy = Math.max(0, startY);
        for (let step = 0; step < 256; ++step) {
            if (!doesCharacterOverlapCollider(
                px,
                fy,
                pz,
                CHARACTER_HEIGHT_BLOCKS,
                CHARACTER_HALF_WIDTH_BLOCKS,
                collider,
            )) {
                return fy;
            }
            fy += 1.0;
        }
        return startY;
    }

    /**
     * Positions the character at schematic origin (0, 0, 0) while preserving
     * the horizontal viewing direction from the orbit camera.
     */
    public placeAtOrigin(
        eye: readonly [number, number, number],
        target: Vector3,
        blockUnit?: number,
        collider?: IBlockCollider | null,
        gridOffset?: { x: number; y: number; z: number } | null,
    ): void {
        if (blockUnit !== undefined) {
            this.setBlockUnit(blockUnit);
        }
        const gx = gridOffset?.x ?? collider?.gridOffset[0] ?? 0;
        const gy = gridOffset?.y ?? collider?.gridOffset[1] ?? 0.5;
        const gz = gridOffset?.z ?? collider?.gridOffset[2] ?? 0;

        this._posX = gx * this._blockUnit;
        this._posZ = gz * this._blockUnit;

        const baseFeetY = Math.max(0, gy - 0.5);
        const clearBlockY = this._findClearSpawnY(gx, gz, collider, baseFeetY);
        this._feetY = clearBlockY * this._blockUnit;

        this._velY = 0;
        this._isFlying = false;
        this._isCrouching = false;
        this._isGrounded = true;
        this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
        this._visualEyeHeightBlocks = CHARACTER_EYE_HEIGHT_BLOCKS;

        const lookX = target.x - eye[0];
        const lookZ = target.z - eye[2];
        const horizLen = Math.hypot(lookX, lookZ);
        this._yaw = horizLen > 1e-4 ? Math.atan2(lookZ, lookX) : 0.0;
        this._pitch = 0.0;

        this._yawVel = 0;
        this._pitchVel = 0;
        this._zoomVelocity = 0;
        this._dirty = true;
    }

    /**
     * Positions the character cleanly on the y=0 ground facing the target/origin
     * along the current horizontal viewing direction.
     */
    public placeFromOrbit(
        eye: readonly [number, number, number],
        target: Vector3,
        blockUnit?: number,
        collider?: IBlockCollider | null,
    ): void {
        if (blockUnit !== undefined) {
            this.setBlockUnit(blockUnit);
        }
        const dx = eye[0] - target.x;
        const dz = eye[2] - target.z;
        const horizLen = Math.hypot(dx, dz);
        const dirX = horizLen > 1e-4 ? dx / horizLen : -1.0;
        const dirZ = horizLen > 1e-4 ? dz / horizLen : 0.0;

        const spawnDist = clamp(Math.max(horizLen * 0.55, 1.65, this._blockUnit * 12), 1.0, 12.0);
        this._posX = target.x + dirX * spawnDist;
        this._posZ = target.z + dirZ * spawnDist;

        const spawnBlockX = this._posX / this._blockUnit;
        const spawnBlockZ = this._posZ / this._blockUnit;
        const clearBlockY = this._findClearSpawnY(spawnBlockX, spawnBlockZ, collider);
        this._feetY = clearBlockY * this._blockUnit;

        this._velY = 0;
        this._isFlying = false;
        this._isCrouching = false;
        this._isGrounded = true;
        this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
        this._visualEyeHeightBlocks = CHARACTER_EYE_HEIGHT_BLOCKS;

        // Look toward the model
        const lookX = -dirX;
        const lookZ = -dirZ;
        this._yaw = Math.atan2(lookZ, lookX);
        const eyeYWorld = this._feetY + this.getEyeHeightWorld();
        const lookTargetY = Math.max(0.0, target.y);
        this._pitch = clamp(
            Math.atan2(lookTargetY - eyeYWorld, spawnDist),
            -0.16,
            0.12,
        );

        this._yawVel = 0;
        this._pitchVel = 0;
        this._zoomVelocity = 0;
        this._dirty = true;
    }

    public reset(
        blockUnit?: number,
        collider?: IBlockCollider | null,
        gridOffset?: { x: number; y: number; z: number } | null,
    ): void {
        if (blockUnit !== undefined) {
            this.setBlockUnit(blockUnit);
        }
        const gx = gridOffset?.x ?? collider?.gridOffset[0] ?? 0;
        const gy = gridOffset?.y ?? collider?.gridOffset[1] ?? 0.5;
        const gz = gridOffset?.z ?? collider?.gridOffset[2] ?? 0;

        this._posX = gx * this._blockUnit;
        this._posZ = gz * this._blockUnit;
        const baseFeetY = Math.max(0, gy - 0.5);
        const clearBlockY = this._findClearSpawnY(gx, gz, collider, baseFeetY);
        this._feetY = clearBlockY * this._blockUnit;
        this._velY = 0;
        this._isFlying = false;
        this._isCrouching = false;
        this._isGrounded = true;
        this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
        this._visualEyeHeightBlocks = CHARACTER_EYE_HEIGHT_BLOCKS;
        this._yaw = 0.0;
        this._pitch = 0.0;
        this._yawVel = 0;
        this._pitchVel = 0;
        this._zoomVelocity = 0;
        updateCharacterPhysicsSettings({ fovDegrees: CHARACTER_DEFAULT_FOV_DEGREES });
        this._dirty = true;
    }

    public addWheelZoom(deltaY: number): void {
        const clampedDelta = clamp(deltaY, -150, 150);
        this._zoomVelocity = clamp(this._zoomVelocity + clampedDelta * AppConfig.Get.CAMERA_SENSITIVITY_ZOOM, -0.06, 0.06);
        this._dirty = true;
    }

    public zoomIn(): void {
        this._zoomVelocity -= 0.025;
        this._dirty = true;
    }

    public zoomOut(): void {
        this._zoomVelocity += 0.025;
        this._dirty = true;
    }

    public update(params: {
        isLooking: boolean;
        isPointerLocked?: boolean;
        isRotationLocked: boolean;
        mouseDelta: { dx: number; dy: number };
        moveInput?: ICharacterMoveInput;
        dtSeconds?: number;
        projectionMode?: TCameraProjectionMode;
        blockUnit?: number;
        collider?: IBlockCollider | null;
    }): boolean {
        if (params.blockUnit !== undefined) {
            this.setBlockUnit(params.blockUnit);
        }

        const settings = activePhysicsSettings;
        const dt = clamp(params.dtSeconds ?? (1 / 60), 0.001, 0.05);
        const sensitivity = AppConfig.Get.CAMERA_SENSITIVITY_ROTATION * settings.cameraSensitivity;
        const rotDx = params.mouseDelta.dx * sensitivity;
        const rotDy = params.mouseDelta.dy * sensitivity;

        let changed = this._dirty || this._lastPhysicsRevision !== physicsRevision;
        this._lastPhysicsRevision = physicsRevision;
        this._dirty = false;

        if (params.isLooking && !params.isRotationLocked) {
            if (params.isPointerLocked) {
                this._yawVel = 0;
                this._pitchVel = 0;
            } else {
                this._yawVel = this._yawVel * 0.3 + rotDx * 0.7;
                this._pitchVel = this._pitchVel * 0.3 + rotDy * 0.7;
            }
            this._yaw += rotDx;
            this._pitch = clamp(this._pitch + rotDy, MIN_CHARACTER_PITCH_RAD, MAX_CHARACTER_PITCH_RAD);
            if (Math.abs(rotDx) > 0 || Math.abs(rotDy) > 0) {
                changed = true;
            }
        } else if (Math.abs(this._yawVel) > 0.00001 || Math.abs(this._pitchVel) > 0.00001) {
            this._yaw += this._yawVel;
            this._pitch = clamp(this._pitch + this._pitchVel, MIN_CHARACTER_PITCH_RAD, MAX_CHARACTER_PITCH_RAD);
            this._yawVel *= AppConfig.Get.CAMERA_DAMPING;
            this._pitchVel *= AppConfig.Get.CAMERA_DAMPING;
            if (Math.abs(this._yawVel) < 0.00001) this._yawVel = 0;
            if (Math.abs(this._pitchVel) < 0.00001) this._pitchVel = 0;
            changed = true;
        }

        const move = params.moveInput;
        let toggledFlightThisFrame = false;
        if (move?.toggleFlight) {
            this._isFlying = !this._isFlying;
            this._velY = 0;
            toggledFlightThisFrame = true;
            if (this._isFlying) {
                this._isCrouching = false;
                this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
                this._isGrounded = false;
            }
            changed = true;
        }

        let px = this._posX / this._blockUnit;
        let feetBlocks = this._feetY / this._blockUnit;
        let pz = this._posZ / this._blockUnit;

        if (this._isFlying) {
            this._isCrouching = false;
            this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
        } else {
            const wantCrouch = Boolean(move?.crouch);
            if (wantCrouch) {
                if (!this._isCrouching) {
                    this._isCrouching = true;
                    this._currentHeightBlocks = CHARACTER_CROUCH_HEIGHT_BLOCKS;
                    changed = true;
                }
            } else if (this._isCrouching) {
                const blockedStanding = doesCharacterOverlapCollider(
                    px,
                    feetBlocks,
                    pz,
                    CHARACTER_HEIGHT_BLOCKS,
                    CHARACTER_HALF_WIDTH_BLOCKS,
                    params.collider,
                );
                if (!blockedStanding) {
                    this._isCrouching = false;
                    this._currentHeightBlocks = CHARACTER_HEIGHT_BLOCKS;
                    changed = true;
                }
            }
        }

        const targetEyeBlocks = this._isCrouching ?
            CHARACTER_CROUCH_EYE_HEIGHT_BLOCKS :
            CHARACTER_EYE_HEIGHT_BLOCKS;
        if (Math.abs(this._visualEyeHeightBlocks - targetEyeBlocks) > 1e-4) {
            const lerpT = clamp(dt * 16.0, 0.0, 1.0);
            this._visualEyeHeightBlocks += (targetEyeBlocks - this._visualEyeHeightBlocks) * lerpT;
            if (Math.abs(this._visualEyeHeightBlocks - targetEyeBlocks) < 1e-3) {
                this._visualEyeHeightBlocks = targetEyeBlocks;
            }
            changed = true;
        }

        let fwd = move?.forward ?? 0;
        let str = move?.strafe ?? 0;
        const moveLen = Math.hypot(fwd, str);
        if (moveLen > 1.0) {
            fwd /= moveLen;
            str /= moveLen;
        }
        const sprintScale = move?.sprint ? settings.sprintMultiplier : 1.0;
        const horizSpeedBlocks = (this._isFlying ? settings.flyHorizontalSpeed : settings.walkSpeed) * sprintScale;

        const fwdX = Math.cos(this._yaw);
        const fwdZ = Math.sin(this._yaw);
        const rightX = -Math.sin(this._yaw);
        const rightZ = Math.cos(this._yaw);

        const dxBlocks = (fwdX * fwd + rightX * str) * horizSpeedBlocks * dt;
        const dzBlocks = (fwdZ * fwd + rightZ * str) * horizSpeedBlocks * dt;

        let dyBlocks = 0;
        if (this._isFlying) {
            const vertDir = (move?.jump ? 1 : 0) - (move?.crouch ? 1 : 0);
            this._velY = vertDir * settings.flyVerticalSpeed * sprintScale;
            dyBlocks = this._velY * dt;
        } else {
            if (!toggledFlightThisFrame && move?.jump && this._isGrounded) {
                this._velY = Math.sqrt(2.0 * settings.gravity * settings.jumpHeight);
                this._isGrounded = false;
                changed = true;
            }
            this._velY -= settings.gravity * dt;
            dyBlocks = this._velY * dt;
        }

        if (Math.abs(dxBlocks) > 1e-7 || Math.abs(dyBlocks) > 1e-7 || Math.abs(dzBlocks) > 1e-7 || !this._isGrounded) {
            const prevPx = px;
            const prevFeet = feetBlocks;
            const prevPz = pz;

            const resolved = stepCharacterWithCollision({
                px,
                feetY: feetBlocks,
                pz,
                dx: dxBlocks,
                dy: dyBlocks,
                dz: dzBlocks,
                heightBlocks: this._currentHeightBlocks,
                halfWidthBlocks: CHARACTER_HALF_WIDTH_BLOCKS,
                collider: params.collider,
            });

            px = resolved.px;
            feetBlocks = resolved.feetY;
            pz = resolved.pz;

            if (this._isFlying) {
                this._isGrounded = false;
                if (resolved.hitFloor || resolved.hitCeiling) {
                    this._velY = 0;
                }
            } else {
                if (resolved.hitFloor) {
                    this._velY = 0;
                    this._isGrounded = true;
                } else {
                    if (resolved.hitCeiling && this._velY > 0) {
                        this._velY = 0;
                    }
                    // Check if standing surface still exists immediately beneath feet
                    const restingOnFloor = feetBlocks <= 1e-4;
                    const restingOnBlock = !restingOnFloor && doesCharacterOverlapCollider(
                        px,
                        feetBlocks - 0.02,
                        pz,
                        0.02,
                        CHARACTER_HALF_WIDTH_BLOCKS,
                        params.collider,
                    );
                    this._isGrounded = restingOnFloor || restingOnBlock;
                    if (this._isGrounded && this._velY < 0) {
                        this._velY = 0;
                    }
                }
            }

            if (
                Math.abs(px - prevPx) > 1e-6 ||
                Math.abs(feetBlocks - prevFeet) > 1e-6 ||
                Math.abs(pz - prevPz) > 1e-6
            ) {
                changed = true;
            }
        }

        this._posX = px * this._blockUnit;
        this._feetY = feetBlocks * this._blockUnit;
        this._posZ = pz * this._blockUnit;

        if (Math.abs(this._zoomVelocity) > 0.00001) {
            const nextFov = clamp(
                settings.fovDegrees * (1 + this._zoomVelocity * 2.5),
                25.0,
                120.0,
            );
            updateCharacterPhysicsSettings({ fovDegrees: Math.round(nextFov * 10) / 10 });
            this._lastPhysicsRevision = physicsRevision;
            this._zoomVelocity *= 0.82;
            if (Math.abs(this._zoomVelocity) < 0.00001) {
                this._zoomVelocity = 0;
            }
            changed = true;
        }

        return changed;
    }

    public isMoving(moveInput?: ICharacterMoveInput): boolean {
        const hasMove = Boolean(
            moveInput && (
                Math.abs(moveInput.forward) > 1e-4 ||
                Math.abs(moveInput.strafe) > 1e-4 ||
                moveInput.jump ||
                moveInput.crouch ||
                moveInput.toggleFlight
            ),
        );
        const targetEye = this._isCrouching ?
            CHARACTER_CROUCH_EYE_HEIGHT_BLOCKS :
            CHARACTER_EYE_HEIGHT_BLOCKS;
        return (
            this._dirty ||
            this._lastPhysicsRevision !== physicsRevision ||
            hasMove ||
            (!this._isFlying && !this._isGrounded) ||
            Math.abs(this._visualEyeHeightBlocks - targetEye) > 1e-3 ||
            Math.abs(this._yawVel) > 0.00001 ||
            Math.abs(this._pitchVel) > 0.00001 ||
            Math.abs(this._zoomVelocity) > 0.00001
        );
    }

    public getForwardVector(): [number, number, number] {
        const cosPitch = Math.cos(this._pitch);
        return [
            cosPitch * Math.cos(this._yaw),
            Math.sin(this._pitch),
            cosPitch * Math.sin(this._yaw),
        ];
    }

    public getCameraDirection(): Vector3 {
        const fwd = this.getForwardVector();
        return new Vector3(-fwd[0], -fwd[1], -fwd[2]).normalise();
    }

    public getLightPosition(azimuthOffset: number, elevationOffset: number): Vector3 {
        const dist = 4.0;
        const yaw = this._yaw + Math.PI + azimuthOffset;
        const elev = clamp(Math.PI * 0.5 - this._pitch + elevationOffset, 0.1, Math.PI - 0.1);
        return new Vector3(
            dist * Math.cos(yaw) * Math.sin(elev),
            dist * Math.cos(elev),
            dist * Math.sin(yaw) * Math.sin(elev),
        );
    }

    public getProjectionMatrix(_projectionMode: TCameraProjectionMode, aspect: number): m4.Mat4 {
        const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
        const zNear = Math.min(AppConfig.Get.CAMERA_Z_NEAR, Math.max(0.001, this._blockUnit * 0.1));
        const zFar = 200.0;
        return m4.perspective(this.getFovRadians(), safeAspect, zNear, zFar);
    }

    public getCameraMatrix(): m4.Mat4 {
        const eye: v3.Vec3 = this.getEye();
        const fwd = this.getForwardVector();
        const lookAtTarget: v3.Vec3 = [eye[0] + fwd[0], eye[1] + fwd[1], eye[2] + fwd[2]];
        return m4.lookAt(eye, lookAtTarget, [0, 1, 0]);
    }

    public getViewMatrix(): m4.Mat4 {
        return m4.inverse(this.getCameraMatrix());
    }
}
