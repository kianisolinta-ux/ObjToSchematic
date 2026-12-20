import { m4, v3 } from 'twgl.js';

import {
    cameraScaleToDistance,
    clampOrbitDistance,
    computeStageFramingDistance,
    distanceToCameraScale,
    MAX_ORBIT_DISTANCE,
    MIN_ORBIT_DISTANCE,
} from './camera_scale';
import {
    CHARACTER_DEFAULT_FOV_DEGREES,
    CharacterCameraController,
    getCharacterPhysicsSettings,
    IBlockCollider,
    ICharacterMoveInput,
    TCameraControlMode,
    TCameraProjectionMode,
} from './character_camera';
import { AppConfig } from './config';
import { between, clamp, degreesToRadians, roundToNearest, SmoothVariable, SmoothVectorVariable } from './math';
import { Vector3 } from './vector';

export interface ICameraUniformProvider {
    setAspect(aspect: number): void;
    getWorldViewProjection(): m4.Mat4;
    getRelativeWorldViewProjection?(worldOffset?: readonly [number, number, number], worldScale?: number): m4.Mat4;
    getWorldInverseTranspose(): m4.Mat4;
    getCameraPosition(azimuthOffset: number, elevationOffset: number): Vector3;
    getCameraDirection(): Vector3;
    getEye(): [number, number, number];
    getDistance?(): number;
    isCharacterMode?(): boolean;
    isOrthographic?(): boolean;
}

export class ViewportCamera implements ICameraUniformProvider {
    public isUserRotating = false;
    public isUserTranslating = false;
    public isRotationLocked = false;
    public isPointerLookActive = false;

    private _isPerspective = true;
    private _controlMode: TCameraControlMode = 'orbit';
    private _characterCam = new CharacterCameraController();
    private _fov: number;
    private _zNear: number;
    private _zFar = 100.0;
    private _aspect: number;

    private _distance: SmoothVariable;
    private _azimuth: SmoothVariable;
    private _elevation: SmoothVariable;
    private _target: SmoothVectorVariable;

    private readonly _up: v3.Vec3 = [0, 1, 0];
    private _eye: v3.Vec3 = [0, 0, 0];

    private _azimuthRelief = 0.0;
    private _elevationRelief = 0.0;
    private _isAngleSnapped = false;
    private _angleSnap = true;

    private _azimuthVelocity = 0.0;
    private _elevationVelocity = 0.0;
    private _panVelocity = new Vector3(0, 0, 0);
    private _zoomVelocity = 0.0;
    private _dirty = true;

    public constructor(options?: { aspect?: number }) {
        this._fov = AppConfig.Get.CAMERA_FOV_DEGREES * degreesToRadians;
        this._zNear = AppConfig.Get.CAMERA_Z_NEAR;
        this._aspect = options?.aspect && options.aspect > 0 ? options.aspect : 16 / 9;

        this._distance = new SmoothVariable(
            AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS,
            AppConfig.Get.CAMERA_SMOOTHING,
        );
        this._azimuth = new SmoothVariable(
            AppConfig.Get.CAMERA_DEFAULT_AZIMUTH_RADIANS,
            AppConfig.Get.CAMERA_SMOOTHING,
        );
        this._elevation = new SmoothVariable(
            AppConfig.Get.CAMERA_DEFAULT_ELEVATION_RADIANS,
            AppConfig.Get.CAMERA_SMOOTHING,
        );
        this._target = new SmoothVectorVariable(
            new Vector3(0, 0, 0),
            AppConfig.Get.CAMERA_SMOOTHING,
        );

        this._elevation.setClamp(0.001, Math.PI - 0.001);
        this._distance.setClamp(MIN_ORBIT_DISTANCE, MAX_ORBIT_DISTANCE);
        this._distance.setLogSpace(true);
        this._recomputeEye();
    }

    private _recomputeEye(): void {
        const target = this._target.getActual().toArray();
        const dist = this._distance.getActual();
        const az = this._azimuth.getActual();
        const el = this._elevation.getActual();
        this._eye = [
            dist * Math.cos(az) * -Math.sin(el) + target[0],
            dist * Math.cos(el) + target[1],
            dist * Math.sin(az) * -Math.sin(el) + target[2],
        ];
    }

    public isPerspective(): boolean {
        return this._isPerspective;
    }

    public isOrthographic(): boolean {
        return !this._isPerspective;
    }

    public getProjectionMode(): TCameraProjectionMode {
        return this._isPerspective ? 'perspective' : 'orthographic';
    }

    public setCameraMode(mode: 'perspective' | 'orthographic'): void {
        if (this._controlMode === 'character' && mode === 'orthographic') {
            if (!this._isPerspective) {
                this._isPerspective = true;
                this._dirty = true;
            }
            return;
        }
        const nextPersp = mode === 'perspective';
        if (this._isPerspective !== nextPersp) {
            this._isPerspective = nextPersp;
            this._dirty = true;
        }
    }

    public getControlMode(): TCameraControlMode {
        return this._controlMode;
    }

    public isCharacterMode(): boolean {
        return this._controlMode === 'character';
    }

    public getCharacterState(): { isFlying: boolean; isCrouching: boolean; isGrounded: boolean } {
        return {
            isFlying: this._characterCam.isFlying(),
            isCrouching: this._characterCam.isCrouching(),
            isGrounded: this._characterCam.isGrounded(),
        };
    }

    public getCharacterBlockCoords(
        gridOffset?: { x: number; y: number; z: number } | null,
    ): { x: number; y: number; z: number } {
        return this._characterCam.getFeetBlockCoords(gridOffset);
    }

    public setControlMode(
        mode: TCameraControlMode,
        blockUnit?: number,
        collider?: IBlockCollider | null,
    ): void {
        if (blockUnit !== undefined) {
            this._characterCam.setBlockUnit(blockUnit);
        }
        if (this._controlMode === mode) {
            return;
        }
        this._controlMode = mode;
        this.isUserRotating = false;
        this.isUserTranslating = false;
        this.isPointerLookActive = false;
        if (mode === 'character') {
            this._isPerspective = true;
            this._characterCam.placeAtOrigin(
                [this._eye[0], this._eye[1], this._eye[2]],
                this._target.getActual(),
                blockUnit,
                collider,
            );
        }
        this._dirty = true;
    }

    public toggleControlMode(blockUnit?: number, collider?: IBlockCollider | null): TCameraControlMode {
        const next: TCameraControlMode = this._controlMode === 'orbit' ? 'character' : 'orbit';
        this.setControlMode(next, blockUnit, collider);
        return next;
    }

    public setBlockUnit(blockUnit?: number): void {
        this._characterCam.setBlockUnit(blockUnit);
    }

    public onMouseDown(button: number): void {
        if (this._controlMode === 'character') {
            return;
        }
        if (button === 0) {
            if (!this.isRotationLocked) {
                this.isUserRotating = true;
                this._azimuthVelocity = 0;
                this._elevationVelocity = 0;
            }
        } else if (button === 2) {
            this.isUserTranslating = true;
            this._panVelocity.set(0, 0, 0);
        }
    }

    public onMouseUp(): void {
        this.isUserRotating = false;
        this.isUserTranslating = false;
    }

    public onWheelScroll(deltaY: number): void {
        if (this._controlMode === 'character') {
            this._characterCam.addWheelZoom(deltaY);
            this._dirty = true;
            return;
        }
        const clampedDelta = clamp(deltaY, -150, 150);
        this._zoomVelocity = clamp(
            this._zoomVelocity + clampedDelta * AppConfig.Get.CAMERA_SENSITIVITY_ZOOM,
            -0.06,
            0.06,
        );
        this._dirty = true;
    }

    public onZoomIn(): void {
        if (this._controlMode === 'character') {
            this._characterCam.zoomIn();
            this._dirty = true;
            return;
        }
        this._zoomVelocity -= 0.025;
        this._dirty = true;
    }

    public onZoomOut(): void {
        if (this._controlMode === 'character') {
            this._characterCam.zoomOut();
            this._dirty = true;
            return;
        }
        this._zoomVelocity += 0.025;
        this._dirty = true;
    }

    public reset(blockUnit?: number, collider?: IBlockCollider | null): void {
        if (this._controlMode === 'character') {
            this._characterCam.reset(blockUnit, collider);
            this._dirty = true;
            return;
        }
        this._azimuthVelocity = 0;
        this._elevationVelocity = 0;
        this._panVelocity.set(0, 0, 0);
        this._zoomVelocity = 0;
        this._isAngleSnapped = false;
        this._azimuthRelief = 0;
        this._elevationRelief = 0;
        this._target.setTarget(new Vector3(0, 0, 0));
        this._distance.setTarget(AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS);
        this._azimuth.setTarget(AppConfig.Get.CAMERA_DEFAULT_AZIMUTH_RADIANS);
        this._elevation.setTarget(AppConfig.Get.CAMERA_DEFAULT_ELEVATION_RADIANS);

        while (this._azimuth.getActual() < AppConfig.Get.CAMERA_DEFAULT_AZIMUTH_RADIANS - Math.PI) {
            this._azimuth.setActual(this._azimuth.getActual() + Math.PI * 2);
        }
        while (this._azimuth.getActual() > AppConfig.Get.CAMERA_DEFAULT_AZIMUTH_RADIANS + Math.PI) {
            this._azimuth.setActual(this._azimuth.getActual() - Math.PI * 2);
        }
        this._dirty = true;
    }

    public focusWorldBounds(
        center: { x: number; y: number; z: number },
        halfExtents: { x: number; y: number; z: number },
        blockUnit?: number,
        collider?: IBlockCollider | null,
    ): void {
        if (this._controlMode === 'character') {
            this._characterCam.placeFromOrbit(
                this._characterCam.getEye(),
                new Vector3(center.x, center.y, center.z),
                blockUnit,
                collider,
            );
            this._dirty = true;
            return;
        }
        this._panVelocity.set(0, 0, 0);
        this._zoomVelocity = 0;
        this._azimuthVelocity = 0;
        this._elevationVelocity = 0;
        this._target.setTarget(new Vector3(center.x, center.y, center.z));
        const fitDist = computeStageFramingDistance(
            halfExtents,
            this._fov,
            this._aspect,
            this._isPerspective,
        );
        this._distance.setTarget(fitDist);
        this._dirty = true;
    }

    public setAspect(aspect: number): void {
        if (Number.isFinite(aspect) && aspect > 0 && Math.abs(this._aspect - aspect) > 1e-6) {
            this._aspect = aspect;
            this._dirty = true;
        }
    }

    public consumeDirty(): boolean {
        const wasDirty = this._dirty;
        this._dirty = false;
        return wasDirty;
    }

    public markDirty(): void {
        this._dirty = true;
    }

    public update(
        mouseDelta: { dx: number; dy: number },
        options?: {
            moveInput?: ICharacterMoveInput;
            dtSeconds?: number;
            blockUnit?: number;
            collider?: IBlockCollider | null;
            isPointerLocked?: boolean;
        },
    ): boolean {
        if (options?.blockUnit !== undefined) {
            this._characterCam.setBlockUnit(options.blockUnit);
        }

        if (this._controlMode === 'character') {
            const wasDirty = this._dirty;
            this._dirty = false;
            const lookActive = Boolean(options?.isPointerLocked) || this.isPointerLookActive;
            const charChanged = this._characterCam.update({
                isLooking: lookActive,
                isPointerLocked: lookActive,
                isRotationLocked: this.isRotationLocked,
                mouseDelta,
                moveInput: options?.moveInput,
                dtSeconds: options?.dtSeconds,
                projectionMode: 'perspective',
                blockUnit: options?.blockUnit,
                collider: options?.collider,
            });
            return wasDirty || charChanged || this._characterCam.isMoving(options?.moveInput);
        }

        const hadDelta = Math.abs(mouseDelta.dx) > 0 || Math.abs(mouseDelta.dy) > 0;
        const wasMoving = this.isMoving() || hadDelta || this._dirty;

        const rotDeltaX = mouseDelta.dx * AppConfig.Get.CAMERA_SENSITIVITY_ROTATION;
        const rotDeltaY = mouseDelta.dy * AppConfig.Get.CAMERA_SENSITIVITY_ROTATION;

        if (this.isUserRotating && !this.isRotationLocked) {
            this._azimuthVelocity = this._azimuthVelocity * 0.3 + rotDeltaX * 0.7;
            this._elevationVelocity = this._elevationVelocity * 0.3 + rotDeltaY * 0.7;
            this._azimuth.addToTarget(rotDeltaX);
            this._elevation.addToTarget(rotDeltaY);
        } else if (Math.abs(this._azimuthVelocity) > 0.00001 || Math.abs(this._elevationVelocity) > 0.00001) {
            this._azimuth.addToTarget(this._azimuthVelocity);
            this._elevation.addToTarget(this._elevationVelocity);
            this._azimuthVelocity *= AppConfig.Get.CAMERA_DAMPING;
            this._elevationVelocity *= AppConfig.Get.CAMERA_DAMPING;
            if (Math.abs(this._azimuthVelocity) < 0.00001) {
                this._azimuthVelocity = 0.0;
            }
            if (Math.abs(this._elevationVelocity) < 0.00001) {
                this._elevationVelocity = 0.0;
            }
        }

        const panTol = Math.min(0.00001, Math.max(MIN_ORBIT_DISTANCE, this._distance.getActual() * 1e-6));
        if (this.isUserTranslating) {
            const currentDist = this._distance.getTarget();
            const panFactor = AppConfig.Get.CAMERA_SENSITIVITY_PAN * (
                Math.max(currentDist, MIN_ORBIT_DISTANCE) / AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS
            );
            const my = mouseDelta.dy * panFactor;
            const mx = mouseDelta.dx * panFactor;

            const dy = -Math.cos(this._elevation.getTarget() - Math.PI / 2);
            const df = Math.sin(this._elevation.getTarget() - Math.PI / 2);
            const deltaY = new Vector3(
                -Math.sin(this._azimuth.getTarget() - Math.PI / 2) * my * df,
                dy * my,
                Math.cos(this._azimuth.getTarget() - Math.PI / 2) * my * df,
            );

            const dx = Math.sin(this._azimuth.getTarget());
            const dz = -Math.cos(this._azimuth.getTarget());
            const deltaX = new Vector3(dx * mx, 0.0, dz * mx);
            const panStep = Vector3.add(deltaY, deltaX);
            this._panVelocity = Vector3.add(
                Vector3.mulScalar(this._panVelocity, 0.3),
                Vector3.mulScalar(panStep, 0.7),
            );
            this._target.addToTarget(panStep);
        } else if (
            Math.abs(this._panVelocity.x) > panTol ||
            Math.abs(this._panVelocity.y) > panTol ||
            Math.abs(this._panVelocity.z) > panTol
        ) {
            this._target.addToTarget(this._panVelocity);
            this._panVelocity.mulScalar(0.65);
            if (Math.abs(this._panVelocity.x) < panTol) this._panVelocity.x = 0;
            if (Math.abs(this._panVelocity.y) < panTol) this._panVelocity.y = 0;
            if (Math.abs(this._panVelocity.z) < panTol) this._panVelocity.z = 0;
        }

        if (Math.abs(this._zoomVelocity) > 0.00001) {
            const currentDist = Math.max(this._distance.getTarget(), MIN_ORBIT_DISTANCE);
            const step = clamp(this._zoomVelocity, -0.35, 0.35);
            this._distance.setTarget(currentDist * Math.exp(step));
            this._zoomVelocity *= 0.82;
            if (Math.abs(this._zoomVelocity) < 0.00001) {
                this._zoomVelocity = 0;
            }
        }

        const axisSnapRadius = clamp(AppConfig.Get.ANGLE_SNAP_RADIUS_DEGREES, 0.0, 90.0) * degreesToRadians;
        if (!this._isPerspective && this._angleSnap) {
            let shouldSnapToAzimuth = false;
            let shouldSnapToElevation = false;
            let snapAngleAzimuth = 0.0;
            let snapAngleElevation = 0.0;

            const azimuth = this._azimuth.getTarget();
            const elevation = this._elevation.getTarget();
            const modAzimuth = Math.abs(azimuth % (90 * degreesToRadians));
            if (modAzimuth < axisSnapRadius || modAzimuth > (90 * degreesToRadians - axisSnapRadius)) {
                shouldSnapToAzimuth = true;
                snapAngleAzimuth = roundToNearest(azimuth, 90 * degreesToRadians);
            }

            const elevationSnapPoints = [0, 90, 180].map((x) => x * degreesToRadians);
            for (const elevationSnapPoint of elevationSnapPoints) {
                if (elevationSnapPoint - axisSnapRadius <= elevation && elevation <= elevationSnapPoint + axisSnapRadius) {
                    shouldSnapToElevation = true;
                    snapAngleElevation = elevationSnapPoint;
                    break;
                }
            }

            if (shouldSnapToAzimuth && shouldSnapToElevation) {
                this._azimuth.setTarget(snapAngleAzimuth);
                this._elevation.setTarget(snapAngleElevation);
                this._isAngleSnapped = true;
            }
        }

        if (this._isAngleSnapped && this.isUserRotating) {
            this._azimuthRelief += rotDeltaX;
            this._elevationRelief += rotDeltaY;

            if (
                !between(this._azimuthRelief, -axisSnapRadius, axisSnapRadius) ||
                !between(this._elevationRelief, -axisSnapRadius, axisSnapRadius)
            ) {
                this._azimuth.setTarget(this._azimuth.getTarget() + this._azimuthRelief * 2);
                this._elevation.setTarget(this._elevation.getTarget() + this._elevationRelief * 2);
                this._isAngleSnapped = false;
            }
        }

        if (!this._isAngleSnapped) {
            this._azimuthRelief = 0.0;
            this._elevationRelief = 0.0;
        }

        this._distance.tick();
        this._azimuth.tick();
        this._elevation.tick();
        this._target.tick();
        this._recomputeEye();

        const stillMoving = this.isMoving();
        this._dirty = false;
        return wasMoving || stillMoving;
    }

    public isMoving(): boolean {
        if (this._controlMode === 'character') {
            return this._characterCam.isMoving();
        }
        const panTol = Math.min(0.00001, Math.max(MIN_ORBIT_DISTANCE, this._distance.getActual() * 1e-6));
        const targetTol = Math.min(0.00005, Math.max(MIN_ORBIT_DISTANCE, this._distance.getActual() * 1e-6));
        return (
            this.isUserRotating ||
            this.isUserTranslating ||
            Math.abs(this._azimuthVelocity) > 0.00001 ||
            Math.abs(this._elevationVelocity) > 0.00001 ||
            Math.abs(this._zoomVelocity) > 0.00001 ||
            Math.abs(this._panVelocity.x) > panTol ||
            Math.abs(this._panVelocity.y) > panTol ||
            Math.abs(this._panVelocity.z) > panTol ||
            this._distance.isMoving() ||
            this._azimuth.isMoving() ||
            this._elevation.isMoving() ||
            this._target.isMoving(targetTol)
        );
    }

    public getAzimuth(): number {
        return this._controlMode === 'character' ? this._characterCam.getYaw() : this._azimuth.getActual();
    }

    public getElevation(): number {
        return this._controlMode === 'character' ? this._characterCam.getPitch() : this._elevation.getActual();
    }

    public getDistance(): number {
        return this._controlMode === 'character' ?
            this._characterCam.getEffectiveDistance() :
            this._distance.getActual();
    }

    public getEye(): [number, number, number] {
        if (this._controlMode === 'character') {
            return this._characterCam.getEye();
        }
        return [this._eye[0], this._eye[1], this._eye[2]];
    }

    public getCameraPosition(azimuthOffset: number, elevationOffset: number): Vector3 {
        if (this._controlMode === 'character') {
            return this._characterCam.getLightPosition(azimuthOffset, elevationOffset);
        }
        const azimuth = this._azimuth.getActual() + azimuthOffset;
        const elevation = this._elevation.getActual() + elevationOffset;
        return new Vector3(
            this._distance.getActual() * Math.cos(azimuth) * -Math.sin(elevation),
            this._distance.getActual() * Math.cos(elevation),
            this._distance.getActual() * Math.sin(azimuth) * -Math.sin(elevation),
        );
    }

    public getCameraDirection(): Vector3 {
        if (this._controlMode === 'character') {
            return this._characterCam.getCameraDirection();
        }
        return this.getCameraPosition(0.0, 0.0)
            .sub(this._target.getActual())
            .normalise();
    }

    public getScale(): number {
        if (this._controlMode === 'character') {
            const fovRad = Math.max(1e-4, getCharacterPhysicsSettings().fovDegrees * degreesToRadians);
            return Math.tan(CHARACTER_DEFAULT_FOV_DEGREES * degreesToRadians * 0.5) / Math.tan(fovRad * 0.5);
        }
        return distanceToCameraScale(this._distance.getActual(), AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS);
    }

    public setScale(scale: number): void {
        if (this._controlMode === 'character') {
            return;
        }
        this.setDistanceInstant(cameraScaleToDistance(scale, AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS));
    }

    public setDistanceInstant(distance: number): void {
        const safeDist = clampOrbitDistance(distance);
        this._zoomVelocity = 0;
        this._distance.setTarget(safeDist);
        this._distance.setActual(safeDist);
        this._recomputeEye();
        this._dirty = true;
    }

    public getProjectionMatrix(): m4.Mat4 {
        if (this._controlMode === 'character') {
            return this._characterCam.getProjectionMatrix(this.getProjectionMode(), this._aspect);
        }
        const dist = Math.max(this._distance.getActual(), MIN_ORBIT_DISTANCE);
        if (this._isPerspective) {
            const zNear = dist * 0.001;
            const zFar = Math.max(dist * 250.0, Math.min(200.0, dist * 5000.0));
            return m4.perspective(this._fov, this._aspect, zNear, zFar);
        }
        const zoom = dist / 3.6;
        const orthoDepth = Math.max(1000.0 * dist, dist * 8.0);
        return m4.ortho(-zoom * this._aspect, zoom * this._aspect, -zoom, zoom, -orthoDepth, orthoDepth);
    }

    public getCameraMatrix(): m4.Mat4 {
        if (this._controlMode === 'character') {
            return this._characterCam.getCameraMatrix();
        }
        return m4.lookAt(this._eye, this._target.getActual().toArray(), this._up);
    }

    public getViewMatrix(): m4.Mat4 {
        if (this._controlMode === 'character') {
            return this._characterCam.getViewMatrix();
        }
        return m4.inverse(this.getCameraMatrix());
    }

    public getRelativeWorldViewProjection(
        worldOffset: readonly [number, number, number] = [0, 0, 0],
        worldScale = 1.0,
    ): m4.Mat4 {
        if (this._controlMode === 'character') {
            const vp = m4.multiply(this.getProjectionMatrix(), this.getViewMatrix());
            if (worldOffset[0] === 0 && worldOffset[1] === 0 && worldOffset[2] === 0 && worldScale === 1.0) {
                return vp;
            }
            const model = m4.scale(
                m4.translation([worldOffset[0], worldOffset[1], worldOffset[2]]),
                [worldScale, worldScale, worldScale],
            );
            return m4.multiply(vp, model);
        }

        const dist = Math.max(this._distance.getActual(), MIN_ORBIT_DISTANCE);
        const az = this._azimuth.getActual();
        const el = this._elevation.getActual();
        const target = this._target.getActual();

        const sinEl = Math.sin(el);
        const cosEl = Math.cos(el);
        const cosAz = Math.cos(az);
        const sinAz = Math.sin(az);
        const zAxis: v3.Vec3 = [cosAz * -sinEl, cosEl, sinAz * -sinEl];
        const xAxis = v3.normalize(v3.cross(this._up, zAxis));
        const yAxis = v3.cross(zAxis, xAxis);

        const relX = (worldOffset[0] - target.x) / dist - zAxis[0];
        const relY = (worldOffset[1] - target.y) / dist - zAxis[1];
        const relZ = (worldOffset[2] - target.z) / dist - zAxis[2];

        const tx = xAxis[0] * relX + xAxis[1] * relY + xAxis[2] * relZ;
        const ty = yAxis[0] * relX + yAxis[1] * relY + yAxis[2] * relZ;
        const tz = zAxis[0] * relX + zAxis[1] * relY + zAxis[2] * relZ;
        const s = worldScale / dist;

        const mvNorm: m4.Mat4 = [
            xAxis[0] * s, yAxis[0] * s, zAxis[0] * s, 0,
            xAxis[1] * s, yAxis[1] * s, zAxis[1] * s, 0,
            xAxis[2] * s, yAxis[2] * s, zAxis[2] * s, 0,
            tx, ty, tz, 1,
        ];

        let pNorm: m4.Mat4;
        if (this._isPerspective) {
            const zNearNorm = 0.001;
            const zFarNorm = Math.max(250.0, Math.min(200.0 / dist, 5000.0));
            pNorm = m4.perspective(this._fov, this._aspect, zNearNorm, zFarNorm);
        } else {
            const zoomNorm = 1.0 / 3.6;
            const orthoDepthNorm = 1000.0;
            pNorm = m4.ortho(
                -zoomNorm * this._aspect,
                zoomNorm * this._aspect,
                -zoomNorm,
                zoomNorm,
                -orthoDepthNorm,
                orthoDepthNorm,
            );
        }
        return m4.multiply(pNorm, mvNorm);
    }

    public getViewProjection(): m4.Mat4 {
        return this.getRelativeWorldViewProjection([0, 0, 0], 1.0);
    }

    public getWorldMatrix(): m4.Mat4 {
        return m4.identity();
    }

    public getWorldViewProjection(): m4.Mat4 {
        return this.getRelativeWorldViewProjection([0, 0, 0], 1.0);
    }

    public getWorldInverseTranspose(): m4.Mat4 {
        return m4.transpose(m4.inverse(this.getWorldMatrix()));
    }
}

export interface IViewerBindingInput {
    panelId: string;
    nodeId: string;
    targetCameraPanelId?: string;
    sourceNodeId: string;
    runtimeVersion: number;
}

export interface IViewerBindingResolved {
    viewerPanelId: string;
    viewerNodeId: string;
    sourceNodeId: string;
    runtimeVersion: number;
    sceneCacheKey: string;
}

export function resolveCameraPanelBindings(
    cameraPanelIds: readonly string[],
    viewers: readonly IViewerBindingInput[],
): Map<string, IViewerBindingResolved | null> {
    const result = new Map<string, IViewerBindingResolved | null>();
    const cameraSet = new Set(cameraPanelIds);
    for (let i = 0; i < cameraPanelIds.length; ++i) {
        result.set(cameraPanelIds[i], null);
    }

    if (cameraPanelIds.length === 0) {
        return result;
    }

    const toResolved = (v: IViewerBindingInput): IViewerBindingResolved => ({
        viewerPanelId: v.panelId,
        viewerNodeId: v.nodeId,
        sourceNodeId: v.sourceNodeId,
        runtimeVersion: v.runtimeVersion,
        sceneCacheKey: `${v.sourceNodeId}:${v.runtimeVersion}`,
    });

    const autoViewers: IViewerBindingInput[] = [];
    for (let i = 0; i < viewers.length; ++i) {
        const viewer = viewers[i];
        const targetId = viewer.targetCameraPanelId;
        if (targetId && cameraSet.has(targetId)) {
            result.set(targetId, toResolved(viewer));
        } else {
            autoViewers.push(viewer);
        }
    }

    for (let i = 0; i < autoViewers.length; ++i) {
        const viewer = autoViewers[i];
        let freeCamId: string | null = null;
        for (let c = 0; c < cameraPanelIds.length; ++c) {
            const camId = cameraPanelIds[c];
            if (result.get(camId) === null) {
                freeCamId = camId;
                break;
            }
        }
        if (freeCamId) {
            result.set(freeCamId, toResolved(viewer));
        }
    }

    return result;
}
