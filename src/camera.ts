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
    ICharacterMoveInput,
    TCameraControlMode,
    TCameraProjectionMode,
} from './character_camera';
import { AppConfig } from './config';
import { AppMath, between, clamp, degreesToRadians, roundToNearest, SmoothVariable, SmoothVectorVariable } from './math';
import { MouseManager } from './mouse';
import { Renderer } from './renderer';
import { ASSERT } from './util/error_util';
import { Vector3 } from './vector';

export class ArcballCamera {
    public isUserRotating = false;
    public isUserTranslating = false;
    public isRotationLocked = false;

    private _isPerspective: boolean;
    private _controlMode: TCameraControlMode = 'orbit';
    private _isPointerLocked = false;
    private _virtualLookActive = false;
    private _characterCam = new CharacterCameraController();
    private _moveInput: ICharacterMoveInput = { forward: 0, strafe: 0, sprint: false };
    private _lastUpdateMs: number | null = null;
    private _fov: number;
    private _zNear: number;
    private _zFar: number;
    private _aspect: number;

    private _distance: SmoothVariable;// = new SmoothVariable(this._defaultDistance, 0.025);
    private _azimuth: SmoothVariable;// = new SmoothVariable(this._defaultAzimuth, 0.025);
    private _elevation: SmoothVariable;// = new SmoothVariable(this._defaultElevation, 0.025);
    private _target: SmoothVectorVariable;// = new SmoothVectorVariable(new Vector3(0, 0, 0), 0.025);

    private readonly up: v3.Vec3 = [0, 1, 0];
    private eye: v3.Vec3 = [0, 0, 0];

    private _azimuthRelief = 0.0;
    private _elevationRelief = 0.0;
    private _isAngleSnapped = false;
    private _angleSnap = true;

    private _azimuthVelocity = 0.0;
    private _elevationVelocity = 0.0;
    private _panVelocity: Vector3 = new Vector3(0, 0, 0);
    private _zoomVelocity = 0.0;

    private _gl: WebGLRenderingContext;

    private static _instance: ArcballCamera;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private constructor() {
        this._gl = Renderer.Get._gl;

        this._isPerspective = true;
        this._fov = AppConfig.Get.CAMERA_FOV_DEGREES * degreesToRadians;
        this._zNear = AppConfig.Get.CAMERA_Z_NEAR;
        this._zFar = 100.0;
        this._aspect = this._gl.canvas.width / this._gl.canvas.height;
        this._distance = new SmoothVariable(AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS, AppConfig.Get.CAMERA_SMOOTHING);
        this._azimuth = new SmoothVariable(AppConfig.Get.CAMERA_DEFAULT_AZIMUTH_RADIANS, AppConfig.Get.CAMERA_SMOOTHING);
        this._elevation = new SmoothVariable(AppConfig.Get.CAMERA_DEFAULT_ELEVATION_RADIANS, AppConfig.Get.CAMERA_SMOOTHING);
        this._target = new SmoothVectorVariable(new Vector3(0, 0, 0), AppConfig.Get.CAMERA_SMOOTHING);

        this._elevation.setClamp(0.001, Math.PI - 0.001);
        this._distance.setClamp(MIN_ORBIT_DISTANCE, MAX_ORBIT_DISTANCE);
        this._distance.setLogSpace(true);

        const target = this._target.getActual().toArray();
        this.eye = [
            this._distance.getActual() * Math.cos(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[0],
            this._distance.getActual() * Math.cos(this._elevation.getActual()) + target[1],
            this._distance.getActual() * Math.sin(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[2],
        ];
    }

    public init() {
        this.setCameraMode(this._isPerspective ? 'perspective' : 'orthographic');

        const canvas = document.getElementById('canvas');
        ASSERT(canvas !== null);

        canvas.addEventListener('mousedown', (e) => {
            this.onMouseDown(e);
        });
        canvas.addEventListener('contextmenu', (e) => {
            if (this._controlMode === 'character') {
                e.preventDefault();
            }
        });
        document.addEventListener('mouseup', (e) => {
            this.onMouseUp(e);
        });
        canvas.addEventListener('wheel', (e) => {
            this.onWheelScroll(e);
        });
        document.addEventListener('pointerlockchange', () => {
            const locked = document.pointerLockElement === canvas && this._controlMode === 'character';
            this._isPointerLocked = locked;
            if (locked) {
                this._virtualLookActive = false;
            }
            this.isUserRotating = false;
            Renderer.Get.forceRedraw();
        });
        document.addEventListener('pointerlockerror', () => {
            if (this._controlMode === 'character') {
                this._virtualLookActive = true;
                Renderer.Get.forceRedraw();
            }
        });
        window.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Escape' && this._controlMode === 'character') {
                this.exitCharacterPointerLock();
            }
        });
        window.addEventListener('blur', () => {
            this._isPointerLocked = false;
            this._virtualLookActive = false;
        });
    }

    public isPerspective() {
        return this._isPerspective;
    }

    public isOrthographic() {
        return !this._isPerspective;
    }

    public getProjectionMode(): TCameraProjectionMode {
        return this._isPerspective ? 'perspective' : 'orthographic';
    }

    public getControlMode(): TCameraControlMode {
        return this._controlMode;
    }

    public isCharacterMode(): boolean {
        return this._controlMode === 'character';
    }

    public isCharacterPointerLookActive(): boolean {
        return this._controlMode === 'character' &&
            !this.isRotationLocked &&
            (this._isPointerLocked || this._virtualLookActive);
    }

    public requestCharacterPointerLock(): void {
        if (typeof document === 'undefined' || this._controlMode !== 'character') {
            return;
        }
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) {
            return;
        }
        if (document.pointerLockElement === canvas) {
            this._isPointerLocked = true;
            this._virtualLookActive = false;
            Renderer.Get.forceRedraw();
            return;
        }
        try {
            const res = canvas.requestPointerLock?.() as unknown;
            if (res && typeof (res as Promise<void>).catch === 'function') {
                (res as Promise<void>).catch(() => {
                    if (this._controlMode === 'character') {
                        this._virtualLookActive = true;
                        Renderer.Get.forceRedraw();
                    }
                });
            }
        } catch {
            if (this._controlMode === 'character') {
                this._virtualLookActive = true;
                Renderer.Get.forceRedraw();
            }
        }
    }

    public exitCharacterPointerLock(): void {
        this._isPointerLocked = false;
        this._virtualLookActive = false;
        if (typeof document !== 'undefined' && document.pointerLockElement) {
            try {
                document.exitPointerLock?.();
            } catch {
                // Ignore exitPointerLock failures
            }
        }
        if (typeof document !== 'undefined') {
            Renderer.Get.forceRedraw();
        }
    }

    public setControlMode(mode: TCameraControlMode) {
        const blockUnit = Renderer.Get.getSceneBlockUnit();
        this._characterCam.setBlockUnit(blockUnit);
        if (this._controlMode === mode) {
            return;
        }
        this._controlMode = mode;
        this.isUserRotating = false;
        this.isUserTranslating = false;
        if (mode === 'character') {
            this._isPerspective = true;
            this._characterCam.placeAtOrigin(
                [this.eye[0], this.eye[1], this.eye[2]],
                this._target.getActual(),
                blockUnit,
                Renderer.Get.getActiveBlockCollider(),
                Renderer.Get.getGridOffset(),
            );
            this.eye = this._characterCam.getEye();
        } else {
            this.exitCharacterPointerLock();
        }
        Renderer.Get.forceRedraw();
    }

    public toggleControlMode(): TCameraControlMode {
        const next: TCameraControlMode = this._controlMode === 'orbit' ? 'character' : 'orbit';
        this.setControlMode(next);
        return next;
    }

    public setCharacterMoveInput(input: ICharacterMoveInput) {
        this._moveInput = {
            forward: input.forward,
            strafe: input.strafe,
            sprint: Boolean(input.sprint),
            jump: Boolean(input.jump),
            crouch: Boolean(input.crouch),
            toggleFlight: Boolean(input.toggleFlight),
        };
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

    public syncBlockUnit(blockUnit: number) {
        this._characterCam.setBlockUnit(blockUnit);
    }

    public isAlignedWithAxis(axis: 'x' | 'y' | 'z'): boolean {
        if (this._controlMode === 'character') {
            return false;
        }
        const azimuth = Math.abs(this._azimuth.getTarget() % (Math.PI * 2));
        const elevation = this._elevation.getTarget();

        switch (axis) {
            case 'x':
                return AppMath.nearlyEqual(azimuth, AppMath.RADIANS_0) || AppMath.nearlyEqual(azimuth, AppMath.RADIANS_180);
            case 'y':
                return AppMath.nearlyEqual(elevation, AppMath.RADIANS_0, 0.002) || AppMath.nearlyEqual(elevation, AppMath.RADIANS_180, 0.002);
            case 'z':
                return AppMath.nearlyEqual(azimuth, AppMath.RADIANS_90) || AppMath.nearlyEqual(azimuth, AppMath.RADIANS_270);
        }
    }

    public setCameraMode(mode: 'perspective' | 'orthographic') {
        if (this._controlMode === 'character' && mode === 'orthographic') {
            this._isPerspective = true;
            return;
        }
        this._isPerspective = mode === 'perspective';
        Renderer.Get.forceRedraw();
    }

    public toggleAngleSnap() {
        this._angleSnap = !this._angleSnap;

        if (!this._angleSnap) {
            this._isAngleSnapped = false;
            this._azimuthRelief = 0.0;
            this._elevationRelief = 0.0;
        }

        Renderer.Get.forceRedraw();
    }
    public isAngleSnapEnabled() {
        return this._angleSnap;
    }

    public updateCamera() {
        this._aspect = this._gl.canvas.width / this._gl.canvas.height;
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dtSeconds = this._lastUpdateMs !== null ? (nowMs - this._lastUpdateMs) / 1000 : (1 / 60);
        this._lastUpdateMs = nowMs;

        const rawMouseDelta = MouseManager.Get.getMouseDelta();
        const blockUnit = Renderer.Get.getSceneBlockUnit();
        this._characterCam.setBlockUnit(blockUnit);

        if (this._controlMode === 'character') {
            const lookActive = this.isCharacterPointerLookActive();
            const changed = this._characterCam.update({
                isLooking: lookActive,
                isPointerLocked: lookActive,
                isRotationLocked: this.isRotationLocked,
                mouseDelta: rawMouseDelta,
                moveInput: this._moveInput,
                dtSeconds,
                projectionMode: 'perspective',
                blockUnit,
                collider: Renderer.Get.getActiveBlockCollider(),
            });
            this._moveInput.toggleFlight = false;
            this.eye = this._characterCam.getEye();
            if (changed) {
                Renderer.Get.forceRedraw();
            }
            return;
        }

        const rotDeltaX = rawMouseDelta.dx * AppConfig.Get.CAMERA_SENSITIVITY_ROTATION;
        const rotDeltaY = rawMouseDelta.dy * AppConfig.Get.CAMERA_SENSITIVITY_ROTATION;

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
            const panFactor = AppConfig.Get.CAMERA_SENSITIVITY_PAN * (Math.max(currentDist, MIN_ORBIT_DISTANCE) / AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS);
            const my = rawMouseDelta.dy * panFactor;
            const mx = rawMouseDelta.dx * panFactor;
            // Up-down
            const dy = -Math.cos(this._elevation.getTarget() - Math.PI / 2);
            const df = Math.sin(this._elevation.getTarget() - Math.PI / 2);
            const deltaY = new Vector3(
                -Math.sin(this._azimuth.getTarget() - Math.PI / 2) * my * df,
                dy * my,
                Math.cos(this._azimuth.getTarget() - Math.PI / 2) * my * df,
            );
            // Left-right
            const dx = Math.sin(this._azimuth.getTarget());
            const dz = -Math.cos(this._azimuth.getTarget());
            const deltaX = new Vector3(dx * mx, 0.0, dz * mx);
            const panStep = Vector3.add(deltaY, deltaX);
            this._panVelocity = Vector3.add(Vector3.mulScalar(this._panVelocity, 0.3), Vector3.mulScalar(panStep, 0.7));
            this._target.addToTarget(panStep);
        } else if (Math.abs(this._panVelocity.x) > panTol || Math.abs(this._panVelocity.y) > panTol || Math.abs(this._panVelocity.z) > panTol) {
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

        if (this._shouldSnapCameraAngle()) {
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

        /*
        if (this.isOrthographic()) {
            const azimuth0 = between(this._azimuth.getTarget(), 0.0 - axisSnapRadius, 0.0 + axisSnapRadius);
            const azimuth90 = between(this._azimuth.getTarget(), Math.PI/2 - axisSnapRadius, Math.PI/2 + axisSnapRadius);
            const azimuth180 = between(this._azimuth.getTarget(), Math.PI - axisSnapRadius, Math.PI + axisSnapRadius);
            const azimuth270 = between(this._azimuth.getTarget(), 3*Math.PI/2 - axisSnapRadius, 3*Math.PI/2 + axisSnapRadius);

            const elevationTop = between(this._elevation.getTarget(), 0.0 - axisSnapRadius, 0.0 + axisSnapRadius);
            const elevationMiddle = between(this._elevation.getTarget(), Math.PI/2 - axisSnapRadius, Math.PI/2 + axisSnapRadius);
            const elevationBottom = between(this._elevation.getTarget(), Math.PI - axisSnapRadius, Math.PI + axisSnapRadius);

            if (elevationMiddle) {
                if (azimuth0) {
                    this._azimuth.setTarget(0);
                    this._elevation.setTarget(Math.PI/2);
                    this._isAngleSnapped = true;
                } else if (azimuth90) {
                    this._azimuth.setTarget(90);
                    this._elevation.setTarget(Math.PI/2);
                    this._isAngleSnapped = true;
                } else if (azimuth180) {
                    this._azimuth.setTarget(180);
                    this._elevation.setTarget(Math.PI/2);
                    this._isAngleSnapped = true;
                } else if (azimuth270) {
                    this._azimuth.setTarget(270);
                    this._elevation.setTarget(Math.PI/2);
                    this._isAngleSnapped = true;
                }
            }
        }
        */

        if (this._isAngleSnapped && this.isUserRotating) {
            this._azimuthRelief += rotDeltaX;
            this._elevationRelief += rotDeltaY;

            if (!between(this._azimuthRelief, -axisSnapRadius, axisSnapRadius) || !between(this._elevationRelief, -axisSnapRadius, axisSnapRadius)) {
                this._azimuth.setTarget(this._azimuth.getTarget() + this._azimuthRelief * 2);
                this._elevation.setTarget(this._elevation.getTarget() + this._elevationRelief * 2);
                this._isAngleSnapped = false;
            }
        }

        if (!this._isAngleSnapped) {
            this._azimuthRelief = 0.0;
            this._elevationRelief = 0.0;
        }

        // Move camera towards target location
        this._distance.tick();
        this._azimuth.tick();
        this._elevation.tick();
        this._target.tick();

        const target = this._target.getActual().toArray();
        this.eye = [
            this._distance.getActual() * Math.cos(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[0],
            this._distance.getActual() * Math.cos(this._elevation.getActual()) + target[1],
            this._distance.getActual() * Math.sin(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[2],
        ];
    }

    private _shouldSnapCameraAngle() {
        return this._controlMode === 'orbit' && this.isOrthographic() && this._angleSnap;
    }

    getCameraPosition(azimuthOffset: number, elevationOffset: number): Vector3 {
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

    public onMouseDown(e: MouseEvent) {
        if (this._controlMode === 'character') {
            this.requestCharacterPointerLock();
            return;
        }
        if (e.buttons === 1) {
            if (!this.isRotationLocked) {
                this.isUserRotating = true;
                this._azimuthVelocity = 0;
                this._elevationVelocity = 0;
            }
        } else if (e.buttons === 2) {
            this.isUserTranslating = true;
            this._panVelocity.set(0, 0, 0);
        }
    }

    public onMouseUp(e: MouseEvent) {
        this.isUserRotating = false;
        this.isUserTranslating = false;
    }

    public onWheelScroll(e: WheelEvent) {
        if (this._controlMode === 'character') {
            this._characterCam.addWheelZoom(e.deltaY);
            Renderer.Get.forceRedraw();
            return;
        }
        const clampedDelta = clamp(e.deltaY, -150, 150);
        this._zoomVelocity = clamp(this._zoomVelocity + clampedDelta * AppConfig.Get.CAMERA_SENSITIVITY_ZOOM, -0.06, 0.06);
        Renderer.Get.forceRedraw();
    }

    public getProjectionMatrix() {
        if (this._controlMode === 'character') {
            return this._characterCam.getProjectionMatrix(this.getProjectionMode(), this._aspect);
        }
        const dist = Math.max(this._distance.getActual(), MIN_ORBIT_DISTANCE);
        if (this._isPerspective) {
            const zNear = dist * 0.001;
            const zFar = Math.max(dist * 250.0, Math.min(200.0, dist * 5000.0));
            return m4.perspective(this._fov, this._aspect, zNear, zFar);
        } else {
            const zoom = dist / 3.6;
            const orthoDepth = Math.max(1000.0 * dist, dist * 8.0);
            return m4.ortho(-zoom * this._aspect, zoom * this._aspect, -zoom, zoom, -orthoDepth, orthoDepth);
        }
    }

    public getCameraMatrix() {
        if (this._controlMode === 'character') {
            return this._characterCam.getCameraMatrix();
        }
        return m4.lookAt(this.eye, this._target.getActual().toArray(), this.up);
    }

    public getViewMatrix() {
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
        const xAxis = v3.normalize(v3.cross(this.up, zAxis));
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

    public getViewProjection() {
        return this.getRelativeWorldViewProjection([0, 0, 0], 1.0);
    }

    public getWorldMatrix() {
        return m4.identity();
    }

    public getWorldViewProjection() {
        return this.getRelativeWorldViewProjection([0, 0, 0], 1.0);
    }

    public getWorldInverseTranspose() {
        return m4.transpose(m4.inverse(this.getWorldMatrix()));
    }

    public getInverseWorldViewProjection() {
        return m4.inverse(this.getWorldViewProjection());
    }

    public getScale(): number {
        if (this._controlMode === 'character') {
            const fovRad = Math.max(1e-4, getCharacterPhysicsSettings().fovDegrees * degreesToRadians);
            return Math.tan(CHARACTER_DEFAULT_FOV_DEGREES * degreesToRadians * 0.5) / Math.tan(fovRad * 0.5);
        }
        return distanceToCameraScale(this._distance.getActual(), AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS);
    }

    public setScale(scale: number) {
        if (this._controlMode === 'character') {
            return;
        }
        this.setDistanceInstant(cameraScaleToDistance(scale, AppConfig.Get.CAMERA_DEFAULT_DISTANCE_UNITS));
    }

    public setDistanceInstant(distance: number) {
        const safeDist = clampOrbitDistance(distance);
        this._zoomVelocity = 0;
        this._distance.setTarget(safeDist);
        this._distance.setActual(safeDist);
        const target = this._target.getActual().toArray();
        this.eye = [
            safeDist * Math.cos(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[0],
            safeDist * Math.cos(this._elevation.getActual()) + target[1],
            safeDist * Math.sin(this._azimuth.getActual()) * -Math.sin(this._elevation.getActual()) + target[2],
        ];
        if (typeof document !== 'undefined') {
            Renderer.Get.forceRedraw();
        }
    }

    public onZoomOut() {
        if (this._controlMode === 'character') {
            this._characterCam.zoomOut();
            Renderer.Get.forceRedraw();
            return;
        }
        this._zoomVelocity += 0.025;
        Renderer.Get.forceRedraw();
    }

    public onZoomIn() {
        if (this._controlMode === 'character') {
            this._characterCam.zoomIn();
            Renderer.Get.forceRedraw();
            return;
        }
        this._zoomVelocity -= 0.025;
        Renderer.Get.forceRedraw();
    }

    public isMoving(): boolean {
        if (this._controlMode === 'character') {
            return this._characterCam.isMoving(this._moveInput);
        }
        const panTol = Math.min(0.00001, Math.max(MIN_ORBIT_DISTANCE, this._distance.getActual() * 1e-6));
        const targetTol = Math.min(0.00005, Math.max(MIN_ORBIT_DISTANCE, this._distance.getActual() * 1e-6));
        return this.isUserRotating ||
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
            this._target.isMoving(targetTol);
    }

    public reset() {
        if (this._controlMode === 'character') {
            this._characterCam.reset(
                Renderer.Get.getSceneBlockUnit(),
                Renderer.Get.getActiveBlockCollider(),
                Renderer.Get.getGridOffset(),
            );
            this.eye = this._characterCam.getEye();
            Renderer.Get.forceRedraw();
            return;
        }
        this._azimuthVelocity = 0;
        this._elevationVelocity = 0;
        this._panVelocity.set(0, 0, 0);
        this._zoomVelocity = 0;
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

        Renderer.Get.forceRedraw();
    }

    public getAspect() {
        return this._aspect;
    }

    public setAspect(aspect: number) {
        this._aspect = aspect;
    }

    public setTarget(newTarget: Vector3) {
        if (this._controlMode === 'character') {
            const eye = this._characterCam.getEye();
            this._characterCam.placeFromOrbit(
                eye,
                newTarget,
                Renderer.Get.getSceneBlockUnit(),
                Renderer.Get.getActiveBlockCollider(),
            );
            this.eye = this._characterCam.getEye();
            if (typeof document !== 'undefined') {
                Renderer.Get.forceRedraw();
            }
            return;
        }
        this._target.setTarget(newTarget.copy());
        this._panVelocity.set(0, 0, 0);
        if (typeof document !== 'undefined') {
            Renderer.Get.forceRedraw();
        }
    }

    public getTarget(): Vector3 {
        return this._target.getTarget();
    }

    public focusWorldBounds(
        center: { x: number; y: number; z: number },
        halfExtents: { x: number; y: number; z: number },
    ) {
        if (this._controlMode === 'character') {
            this.setTarget(new Vector3(center.x, center.y, center.z));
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
        if (typeof document !== 'undefined') {
            Renderer.Get.forceRedraw();
        }
    }

    public getDistance(): number {
        if (this._controlMode === 'character') {
            return this._characterCam.getEffectiveDistance();
        }
        return this._distance.getActual();
    }

    public getEye(): [number, number, number] {
        if (this._controlMode === 'character') {
            return this._characterCam.getEye();
        }
        return [this.eye[0], this.eye[1], this.eye[2]];
    }

    public getAzimuth(): number {
        return this._controlMode === 'character' ? this._characterCam.getYaw() : this._azimuth.getActual();
    }

    public getElevation(): number {
        return this._controlMode === 'character' ? this._characterCam.getPitch() : this._elevation.getActual();
    }

    public setViewAngles(azimuthRadians: number, elevationRadians?: number) {
        this._azimuthVelocity = 0;
        this._elevationVelocity = 0;

        const current = this._azimuth.getActual();
        const delta = ((azimuthRadians - current) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        this._azimuth.setTarget(current + delta);

        if (elevationRadians !== undefined) {
            this._elevation.setTarget(clamp(elevationRadians, 0.001, Math.PI - 0.001));
        }

        if (typeof document !== 'undefined') {
            Renderer.Get.forceRedraw();
        }
    }

    public snapToPreset(preset: 'front' | 'right' | 'top' | 'iso') {
        switch (preset) {
            case 'front':
                this.setViewAngles(Math.PI * 1.5, Math.PI * 0.5);
                break;
            case 'right':
                this.setViewAngles(Math.PI, Math.PI * 0.5);
                break;
            case 'top':
                this.setViewAngles(Math.PI * 1.5, 0.015);
                break;
            case 'iso':
            default:
                this.reset();
                break;
        }
    }

    public getRayFromScreen(screenX: number, screenY: number, canvas: HTMLCanvasElement): { origin: Vector3, dir: Vector3 } {
        const rect = canvas.getBoundingClientRect();
        const ndcX = ((screenX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -(((screenY - rect.top) / rect.height) * 2 - 1);

        const invWorldViewProj = this.getInverseWorldViewProjection();
        const nearPoint = m4.transformPoint(invWorldViewProj, [ndcX, ndcY, -1]);
        const farPoint = m4.transformPoint(invWorldViewProj, [ndcX, ndcY, 1]);

        const origin = new Vector3(nearPoint[0], nearPoint[1], nearPoint[2]);
        const end = new Vector3(farPoint[0], farPoint[1], farPoint[2]);
        const dir = Vector3.sub(end, origin).normalise();

        return { origin, dir };
    }
}


module.exports.ArcballCamera = ArcballCamera;
