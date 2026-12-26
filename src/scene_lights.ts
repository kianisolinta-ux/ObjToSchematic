import {
    AXIS_NORMALS,
    buildEulerRotationMat3,
    clampAngleDegrees,
    computeRingDragStepDegrees,
    distancePointToSegment2D,
    IRotationAngles,
    projectWorldToScreen,
    TRotationAxis,
} from './rotation_gizmo_helpers';
import { Vector3 } from './vector';

export const MAX_SCENE_LIGHTS = 8;
export const DELIGHT_BRIGHTNESS_MIN = -0.75;
export const DELIGHT_BRIGHTNESS_MAX = 0.75;

export function clampDelightBrightness(val: number): number {
    if (!Number.isFinite(val)) {
        return 0;
    }
    return Math.max(DELIGHT_BRIGHTNESS_MIN, Math.min(DELIGHT_BRIGHTNESS_MAX, val));
}

export interface ISceneLightingBakeParams {
    delightMode: boolean;
    delightBrightness: number;
    lights: ISceneLight[];
}

export type TSceneLightType = 'spot' | 'point' | 'directional';
export type TLightTransformMode = 'move' | 'rotate';
export type TSceneLightHitPart =
    | 'body'
    | 'axis-x'
    | 'axis-y'
    | 'axis-z'
    | 'ring-x'
    | 'ring-y'
    | 'ring-z'
    | 'aim-tip';

export interface IVec3Like {
    x: number;
    y: number;
    z: number;
}

export interface ISceneLight {
    id: string;
    name: string;
    enabled: boolean;
    type: TSceneLightType;
    transformMode: TLightTransformMode;
    position: IVec3Like;
    rotationDeg: IRotationAngles;
    lockedTarget: IVec3Like | null;
    colorHex: string;
    intensity: number;
    range: number;
    spotAngleDeg: number;
    castShadows: boolean;
    shadowStrength: number;
    shadowSoftness: number;
    shadowBias: number;
}

export interface ISceneLightPatch {
    name?: string;
    enabled?: boolean;
    type?: TSceneLightType;
    transformMode?: TLightTransformMode;
    position?: Partial<IVec3Like>;
    rotationDeg?: Partial<IRotationAngles>;
    lockedTarget?: IVec3Like | null;
    colorHex?: string;
    intensity?: number;
    range?: number;
    spotAngleDeg?: number;
    castShadows?: boolean;
    shadowStrength?: number;
    shadowSoftness?: number;
    shadowBias?: number;
}

export interface ISceneLightUniformArrays {
    u_sceneLightCount: number;
    u_sceneLightPos: Float32Array;
    u_sceneLightDir: Float32Array;
    u_sceneLightColor: Float32Array;
    u_sceneLightParams: Float32Array;
    u_sceneLightShadowParams: Float32Array;
    u_sceneLightViewProj: Float32Array;
}

export interface ISceneLightHitResult {
    lightId: string;
    part: TSceneLightHitPart;
    hitWorldPoint: Vector3;
    ndcZ: number;
    distPx: number;
}

export interface ILightRenderMetrics {
    cubeSize: number;
    axisLength: number;
    ringRadius: number;
    aimLength: number;
    aimTipSize: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function clampLightNumber(val: number, min: number, max: number, fallback: number): number {
    if (!Number.isFinite(val)) {
        return fallback;
    }
    return Math.max(min, Math.min(max, val));
}

function clamp01(v: number): number {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

export function normalizeHexColour(hex: string | undefined, fallback = '#fff6e8'): string {
    if (!hex) {
        return fallback;
    }
    const clean = hex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
        return clean.toLowerCase();
    }
    if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
        const r = clean[1];
        const g = clean[2];
        const b = clean[3];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return fallback;
}

export function hexToRgbUnit(hex: string): [number, number, number] {
    const norm = normalizeHexColour(hex);
    const r = parseInt(norm.slice(1, 3), 16) / 255;
    const g = parseInt(norm.slice(3, 5), 16) / 255;
    const b = parseInt(norm.slice(5, 7), 16) / 255;
    return [r, g, b];
}

export function lightTypeToInt(type: TSceneLightType): number {
    switch (type) {
        case 'point': return 0;
        case 'directional': return 1;
        case 'spot':
        default:
            return 2;
    }
}

export function getLightDirectionFromRotation(rotationDeg: IRotationAngles): Vector3 {
    const r = buildEulerRotationMat3({
        x: clampAngleDegrees(rotationDeg.x),
        y: clampAngleDegrees(rotationDeg.y),
        z: clampAngleDegrees(rotationDeg.z),
    });
    const dir = new Vector3(r[2], r[5], r[8]);
    if (dir.magnitude() <= 1e-6) {
        return new Vector3(0, -1, 0);
    }
    return dir.normalise();
}

export function directionToRotationDeg(dir: IVec3Like): IRotationAngles {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len <= 1e-6) {
        return { x: 45, y: 0, z: 0 };
    }
    const nx = dir.x / len;
    const ny = Math.max(-1, Math.min(1, dir.y / len));
    const nz = dir.z / len;
    const xDeg = clampAngleDegrees(Math.asin(-ny) * RAD_TO_DEG);
    const horiz = Math.hypot(nx, nz);
    const yDeg = horiz > 1e-5 ? clampAngleDegrees(Math.atan2(nx, nz) * RAD_TO_DEG) : 0;
    return { x: xDeg, y: yDeg, z: 0 };
}

export function computeLightBasis(rotationDeg: IRotationAngles): {
    forward: Vector3;
    right: Vector3;
    up: Vector3;
} {
    const r = buildEulerRotationMat3(rotationDeg);
    const right = new Vector3(r[0], r[3], r[6]).normalise();
    const up = new Vector3(r[1], r[4], r[7]).normalise();
    const forward = new Vector3(r[2], r[5], r[8]).normalise();
    return { forward, right, up };
}

export interface ILightCameraFraming {
    distance?: number;
    /** Vector from target toward camera eye (e.g. ArcballCamera.Get.getCameraDirection()). */
    cameraDir?: IVec3Like;
}

export function createDefaultSceneLight(
    existingLights: readonly ISceneLight[],
    targetCenter: IVec3Like = { x: 0, y: 0.2, z: 0 },
    modelScale = 1.0,
    indexOverride?: number,
    cameraFraming?: ILightCameraFraming,
): ISceneLight {
    const safeScale = Math.max(0.4, Number.isFinite(modelScale) ? modelScale : 1.0);
    const camDist = clampLightNumber(cameraFraming?.distance ?? 4.0, 0.8, 50.0, 4.0);
    const visHalfH = camDist * 0.2679;

    const camX = cameraFraming?.cameraDir?.x ?? 1;
    const camZ = cameraFraming?.cameraDir?.z ?? 0;
    const camHorizLen = Math.hypot(camX, camZ);
    const toCamX = camHorizLen > 1e-4 ? camX / camHorizLen : 1;
    const toCamZ = camHorizLen > 1e-4 ? camZ / camHorizLen : 0;
    const rightX = toCamZ;
    const rightZ = -toCamX;

    const idx = indexOverride ?? (existingLights.length + 1);
    const ringIndex = existingLights.length;

    const maxVisRadius = Math.max(0.42, visHalfH * 0.78);
    const desiredRadius = Math.min(maxVisRadius, Math.max(0.52, safeScale * 0.56));
    const desiredUp = Math.min(visHalfH * 0.48, Math.max(0.28, safeScale * 0.34));

    const slotPresets: ReadonlyArray<[number, number, number]> = [
        [0.92, 0.38, 1.0],
        [-0.95, 0.32, 0.86],
        [0.52, 0.65, -0.78],
        [-0.55, 0.62, -0.78],
        [0.98, -0.25, 0.45],
        [-0.98, -0.25, 0.45],
        [0.12, 0.78, 1.08],
        [-0.14, -0.82, 0.95],
    ];
    const [rFrac, fFrac, uFrac] = slotPresets[ringIndex % slotPresets.length];

    const pos = {
        x: Math.round((targetCenter.x + (rightX * rFrac + toCamX * fFrac) * desiredRadius) * 1000) / 1000,
        y: Math.round((targetCenter.y + uFrac * desiredUp) * 1000) / 1000,
        z: Math.round((targetCenter.z + (rightZ * rFrac + toCamZ * fFrac) * desiredRadius) * 1000) / 1000,
    };

    const aimDir = {
        x: targetCenter.x - pos.x,
        y: targetCenter.y - pos.y,
        z: targetCenter.z - pos.z,
    };

    const palettePresets = ['#fff6e8', '#e6f2ff', '#ffe9d2', '#f3e8ff', '#e7fff5', '#fff2cc', '#ffe3eb', '#e2f7ff'];
    const colorHex = palettePresets[ringIndex % palettePresets.length];

    let maxNum = idx;
    const usedIds = new Set(existingLights.map((l) => l.id));
    while (usedIds.has(`light-${maxNum}`)) {
        ++maxNum;
    }

    return {
        id: `light-${maxNum}`,
        name: `Light ${maxNum}`,
        enabled: true,
        type: 'spot',
        transformMode: 'move',
        position: pos,
        rotationDeg: directionToRotationDeg(aimDir),
        lockedTarget: null,
        colorHex,
        intensity: 1.65,
        range: Math.round(Math.max(5.5, safeScale * 4.5, camDist * 2.0) * 10) / 10,
        spotAngleDeg: 62,
        castShadows: true,
        shadowStrength: 0.92,
        shadowSoftness: 0.35,
        shadowBias: 0.004,
    };
}

export function patchSceneLight(light: ISceneLight, patch: ISceneLightPatch): ISceneLight {
    const nextPos = patch.position ?
        {
            x: Number.isFinite(patch.position.x) ? Number(patch.position.x) : light.position.x,
            y: Number.isFinite(patch.position.y) ? Number(patch.position.y) : light.position.y,
            z: Number.isFinite(patch.position.z) ? Number(patch.position.z) : light.position.z,
        } :
        { ...light.position };

    let nextLockedTarget: IVec3Like | null = light.lockedTarget ? { ...light.lockedTarget } : null;
    if (patch.lockedTarget === null) {
        nextLockedTarget = null;
    } else if (
        patch.lockedTarget &&
        Number.isFinite(patch.lockedTarget.x) &&
        Number.isFinite(patch.lockedTarget.y) &&
        Number.isFinite(patch.lockedTarget.z)
    ) {
        nextLockedTarget = {
            x: Math.round(patch.lockedTarget.x * 10000) / 10000,
            y: Math.round(patch.lockedTarget.y * 10000) / 10000,
            z: Math.round(patch.lockedTarget.z * 10000) / 10000,
        };
    }

    const nextType: TSceneLightType = patch.type && (patch.type === 'spot' || patch.type === 'point' || patch.type === 'directional') ?
        patch.type :
        light.type;
    if (nextType === 'point') {
        nextLockedTarget = null;
    }

    let nextRot: IRotationAngles;
    if (nextLockedTarget !== null) {
        const dx = nextLockedTarget.x - nextPos.x;
        const dy = nextLockedTarget.y - nextPos.y;
        const dz = nextLockedTarget.z - nextPos.z;
        const len = Math.hypot(dx, dy, dz);
        nextRot = len > 1e-6 ? directionToRotationDeg({ x: dx, y: dy, z: dz }) : { ...light.rotationDeg };
    } else {
        nextRot = patch.rotationDeg ?
            {
                x: patch.rotationDeg.x !== undefined ? clampAngleDegrees(patch.rotationDeg.x) : light.rotationDeg.x,
                y: patch.rotationDeg.y !== undefined ? clampAngleDegrees(patch.rotationDeg.y) : light.rotationDeg.y,
                z: patch.rotationDeg.z !== undefined ? clampAngleDegrees(patch.rotationDeg.z) : light.rotationDeg.z,
            } :
            { ...light.rotationDeg };
    }

    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 48) || light.name : light.name;
    const nextMode: TLightTransformMode = patch.transformMode && (patch.transformMode === 'move' || patch.transformMode === 'rotate') ?
        patch.transformMode :
        light.transformMode;

    return {
        ...light,
        name: nextName,
        enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : light.enabled,
        type: nextType,
        transformMode: nextMode,
        position: nextPos,
        rotationDeg: nextRot,
        lockedTarget: nextLockedTarget,
        colorHex: patch.colorHex !== undefined ? normalizeHexColour(patch.colorHex, light.colorHex) : light.colorHex,
        intensity: patch.intensity !== undefined ? clampLightNumber(patch.intensity, 0, 5, light.intensity) : light.intensity,
        range: patch.range !== undefined ? clampLightNumber(patch.range, 0.5, 60, light.range) : light.range,
        spotAngleDeg: patch.spotAngleDeg !== undefined ? clampLightNumber(patch.spotAngleDeg, 8, 85, light.spotAngleDeg) : light.spotAngleDeg,
        castShadows: patch.castShadows !== undefined ? Boolean(patch.castShadows) : (light.castShadows ?? true),
        shadowStrength: patch.shadowStrength !== undefined ? clampLightNumber(patch.shadowStrength, 0, 1, light.shadowStrength) : (light.shadowStrength ?? 0.92),
        shadowSoftness: patch.shadowSoftness !== undefined ? clampLightNumber(patch.shadowSoftness, 0, 1, light.shadowSoftness) : (light.shadowSoftness ?? 0.35),
        shadowBias: patch.shadowBias !== undefined ? clampLightNumber(patch.shadowBias, 0.0005, 0.025, light.shadowBias) : (light.shadowBias ?? 0.004),
    };
}

function mat4Identity(out: Float32Array, offset = 0): void {
    out.fill(0, offset, offset + 16);
    out[offset + 0] = 1;
    out[offset + 5] = 1;
    out[offset + 10] = 1;
    out[offset + 15] = 1;
}

function mat4MultiplyInto(a: Float32Array, b: Float32Array, out: Float32Array, offset = 0): void {
    for (let col = 0; col < 4; ++col) {
        const b0 = b[col * 4 + 0];
        const b1 = b[col * 4 + 1];
        const b2 = b[col * 4 + 2];
        const b3 = b[col * 4 + 3];
        out[offset + col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        out[offset + col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        out[offset + col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        out[offset + col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
}

function mat4LookAtView(eye: IVec3Like, target: IVec3Like): Float32Array {
    let zx = eye.x - target.x;
    let zy = eye.y - target.y;
    let zz = eye.z - target.z;
    let zLen = Math.hypot(zx, zy, zz);
    if (zLen <= 1e-6) {
        zx = 0; zy = 1; zz = 0;
        zLen = 1;
    }
    zx /= zLen; zy /= zLen; zz /= zLen;

    // Pick stable world up perpendicular to view axis
    const upX = Math.abs(zy) > 0.96 ? 0 : 0;
    const upY = Math.abs(zy) > 0.96 ? 0 : 1;
    const upZ = Math.abs(zy) > 0.96 ? 1 : 0;

    // xAxis = normalize(up x zAxis)
    let xx = upY * zz - upZ * zy;
    let xy = upZ * zx - upX * zz;
    let xz = upX * zy - upY * zx;
    const xLen = Math.hypot(xx, xy, xz) || 1;
    xx /= xLen; xy /= xLen; xz /= xLen;

    // yAxis = zAxis x xAxis
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    const tx = -(xx * eye.x + xy * eye.y + xz * eye.z);
    const ty = -(yx * eye.x + yy * eye.y + yz * eye.z);
    const tz = -(zx * eye.x + zy * eye.y + zz * eye.z);

    return new Float32Array([
        xx, yx, zx, 0,
        xy, yy, zy, 0,
        xz, yz, zz, 0,
        tx, ty, tz, 1,
    ]);
}

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const rangeInv = 1.0 / (near - far);
    return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (near + far) * rangeInv, -1,
        0, 0, 2 * near * far * rangeInv, 0,
    ]);
}

function mat4Ortho(left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array {
    const lr = 1.0 / (left - right);
    const bt = 1.0 / (bottom - top);
    const nf = 1.0 / (near - far);
    return new Float32Array([
        -2 * lr, 0, 0, 0,
        0, -2 * bt, 0, 0,
        0, 0, 2 * nf, 0,
        (left + right) * lr, (top + bottom) * bt, (far + near) * nf, 1,
    ]);
}

export function computeLightShadowMatrix(
    light: ISceneLight,
    sceneCenter: IVec3Like = { x: 0, y: 0, z: 0 },
    sceneRadius = 1.0,
    out?: Float32Array,
    outOffset = 0,
): Float32Array {
    const target = out ?? new Float32Array(16);
    const safeRadius = Math.max(0.45, Number.isFinite(sceneRadius) ? sceneRadius : 1.0);
    const fwd = getLightDirectionFromRotation(light.rotationDeg);

    let proj: Float32Array;
    let view: Float32Array;

    if (light.type === 'directional') {
        const halfExtent = safeRadius * 1.18;
        const eyeDist = safeRadius * 2.4;
        const eye = {
            x: sceneCenter.x - fwd.x * eyeDist,
            y: sceneCenter.y - fwd.y * eyeDist,
            z: sceneCenter.z - fwd.z * eyeDist,
        };
        view = mat4LookAtView(eye, sceneCenter);
        proj = mat4Ortho(-halfExtent, halfExtent, -halfExtent, halfExtent, 0.02, eyeDist + safeRadius * 2.2);
    } else if (light.type === 'spot') {
        const eye = light.position;
        const lookTarget = {
            x: eye.x + fwd.x,
            y: eye.y + fwd.y,
            z: eye.z + fwd.z,
        };
        const distToCenter = Math.hypot(sceneCenter.x - eye.x, sceneCenter.y - eye.y, sceneCenter.z - eye.z);
        const near = Math.max(0.02, Math.min(0.22, safeRadius * 0.08));
        const far = Math.max(light.range, distToCenter + safeRadius * 1.8, near + 1.0);
        const fovRad = clampLightNumber(light.spotAngleDeg * 2.08, 24, 152, 120) * DEG_TO_RAD;
        view = mat4LookAtView(eye, lookTarget);
        proj = mat4Perspective(fovRad, 1.0, near, far);
    } else {
        // Point light: aim a wide 136deg shadow frustum toward scene center to cover front occlusion
        const eye = light.position;
        const dx = sceneCenter.x - eye.x;
        const dy = sceneCenter.y - eye.y;
        const dz = sceneCenter.z - eye.z;
        const distToCenter = Math.hypot(dx, dy, dz);
        const lookTarget = distToCenter > 1e-4 ?
            sceneCenter :
            { x: eye.x, y: eye.y - 1, z: eye.z };
        const near = Math.max(0.02, Math.min(0.22, safeRadius * 0.08));
        const far = Math.max(light.range, distToCenter + safeRadius * 1.8, near + 1.0);
        view = mat4LookAtView(eye, lookTarget);
        proj = mat4Perspective(136 * DEG_TO_RAD, 1.0, near, far);
    }

    mat4MultiplyInto(proj, view, target, outOffset);
    return target;
}

export function packSceneLightUniforms(
    lights: readonly ISceneLight[],
    sceneCenter: IVec3Like = { x: 0, y: 0, z: 0 },
    sceneRadius = 1.0,
): ISceneLightUniformArrays {
    const pos = new Float32Array(MAX_SCENE_LIGHTS * 4);
    const dir = new Float32Array(MAX_SCENE_LIGHTS * 4);
    const col = new Float32Array(MAX_SCENE_LIGHTS * 4);
    const params = new Float32Array(MAX_SCENE_LIGHTS * 4);
    const shadowParams = new Float32Array(MAX_SCENE_LIGHTS * 4);
    const viewProj = new Float32Array(MAX_SCENE_LIGHTS * 16);

    for (let i = 0; i < MAX_SCENE_LIGHTS; ++i) {
        mat4Identity(viewProj, i * 16);
    }

    let activeCount = 0;
    for (let i = 0; i < lights.length && activeCount < MAX_SCENE_LIGHTS; ++i) {
        const light = lights[i];
        if (!light.enabled || light.intensity <= 0.001) {
            continue;
        }
        const base = activeCount * 4;
        const d = getLightDirectionFromRotation(light.rotationDeg);
        const [r, g, b] = hexToRgbUnit(light.colorHex);
        const cosOuter = Math.cos(clampLightNumber(light.spotAngleDeg, 8, 85, 45) * DEG_TO_RAD);

        pos[base + 0] = light.position.x;
        pos[base + 1] = light.position.y;
        pos[base + 2] = light.position.z;
        pos[base + 3] = lightTypeToInt(light.type);

        dir[base + 0] = d.x;
        dir[base + 1] = d.y;
        dir[base + 2] = d.z;
        dir[base + 3] = cosOuter;

        col[base + 0] = r;
        col[base + 1] = g;
        col[base + 2] = b;
        col[base + 3] = clampLightNumber(light.intensity, 0, 5, 1.0);

        params[base + 0] = Math.max(0.5, light.range);
        params[base + 1] = 1.0;
        params[base + 2] = 0.0;
        params[base + 3] = 0.0;

        const cast = light.castShadows !== false;
        const strength = cast ? clampLightNumber(light.shadowStrength ?? 0.92, 0, 1, 0.92) : 0.0;
        shadowParams[base + 0] = strength;
        shadowParams[base + 1] = clampLightNumber(light.shadowSoftness ?? 0.35, 0, 1, 0.35);
        shadowParams[base + 2] = clampLightNumber(light.shadowBias ?? 0.004, 0.0005, 0.025, 0.004);
        shadowParams[base + 3] = activeCount;

        if (strength > 0.001) {
            computeLightShadowMatrix(light, sceneCenter, sceneRadius, viewProj, activeCount * 16);
        }

        ++activeCount;
    }

    return {
        u_sceneLightCount: activeCount,
        u_sceneLightPos: pos,
        u_sceneLightDir: dir,
        u_sceneLightColor: col,
        u_sceneLightParams: params,
        u_sceneLightShadowParams: shadowParams,
        u_sceneLightViewProj: viewProj,
    };
}

/**
 * Matches GLSL delightColor(): removes baked photogrammetry highlights (glare washouts)
 * and dark baked ambient/shadow crushes without lifting natural midtones, and supports
 * continuous darkening/brightening adjustment via brightnessOffset in [-0.75, 0.75].
 */
export function delightRgb(
    r: number,
    g: number,
    b: number,
    brightnessOffset = 0,
    strength = 1.0,
    specularRemoval = 1.0,
    shadowLift = 1.0,
): [number, number, number] {
    const cr = clamp01(r);
    const cg = clamp01(g);
    const cb = clamp01(b);
    const s = clamp01(strength);
    const spec = clamp01(specularRemoval);
    const shd = clamp01(shadowLift);
    const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
    const maxCh = Math.max(cr, cg, cb);

    const shadowZone = smoothstep(0.28, 0.02, luma) * smoothstep(0.0, 0.04, maxCh);
    const highZone = smoothstep(0.56, 0.98, luma);

    let flatLuma = mix(luma, Math.max(luma, 0.26 + luma * 0.55), shadowZone * 0.65 * shd);
    flatLuma = mix(flatLuma, 0.56 + (luma - 0.56) * 0.38, highZone * 0.82 * spec);

    const chromaBoost = 1.0 + 0.38 * highZone * spec + 0.32 * shadowZone * shd;
    const dr = (cr - luma) * chromaBoost;
    const dg = (cg - luma) * chromaBoost;
    const db = (cb - luma) * chromaBoost;

    let rr = mix(cr, clamp01(flatLuma + dr), s);
    let rg = mix(cg, clamp01(flatLuma + dg), s);
    let rb = mix(cb, clamp01(flatLuma + db), s);

    const k = clampDelightBrightness(brightnessOffset);
    if (k < -1e-4) {
        const t = -k;
        const exp = 1.0 + t * 0.6;
        const mul = 1.0 - t * 0.55;
        rr = clamp01(Math.pow(Math.max(rr, 0), exp) * mul);
        rg = clamp01(Math.pow(Math.max(rg, 0), exp) * mul);
        rb = clamp01(Math.pow(Math.max(rb, 0), exp) * mul);
    } else if (k > 1e-4) {
        const t = k;
        const darkMask = smoothstep(0.0, 0.004, Math.max(rr, rg, rb));
        const invExp = 1.0 / (1.0 + t * 1.1);
        const gain = 1.0 + t * 0.55;
        const brightenChannel = (ch: number) => {
            const gammaUp = Math.pow(Math.max(ch, 0.0001), invExp) * darkMask;
            const gainUp = Math.min(1.0, ch * gain);
            return clamp01(mix(gammaUp, gainUp, 0.45));
        };
        rr = brightenChannel(rr);
        rg = brightenChannel(rg);
        rb = brightenChannel(rb);
    }

    return [rr, rg, rb];
}

export function evaluateCpuSceneLightingForMeshSample(params: {
    worldPos: IVec3Like;
    worldNormal: IVec3Like;
    triIndex?: number;
    rawColour: { r: number; g: number; b: number; a: number };
    delightMode: boolean;
    delightBrightness?: number;
    lights: readonly ISceneLight[];
    isShadowRayBlocked?: (
        originWorld: IVec3Like,
        dirUnit: IVec3Like,
        maxDistWorld: number,
        originTriIndex?: number,
    ) => boolean;
}): { r: number; g: number; b: number; a: number } {
    const {
        worldPos,
        worldNormal,
        triIndex,
        rawColour,
        delightMode,
        delightBrightness = 0,
        lights,
        isShadowRayBlocked,
    } = params;

    const [br, bg, bb] = delightMode ?
        delightRgb(rawColour.r, rawColour.g, rawColour.b, delightBrightness) :
        [clamp01(rawColour.r), clamp01(rawColour.g), clamp01(rawColour.b)];

    const activeLights = lights.filter((l) => l.enabled && l.intensity > 0.001);
    if (activeLights.length === 0) {
        return { r: br, g: bg, b: bb, a: rawColour.a };
    }

    const nLen = Math.hypot(worldNormal.x, worldNormal.y, worldNormal.z);
    const nx = nLen > 1e-4 ? worldNormal.x / nLen : 0;
    const ny = nLen > 1e-4 ? worldNormal.y / nLen : 1;
    const nz = nLen > 1e-4 ? worldNormal.z / nLen : 0;

    let accR = 0.26;
    let accG = 0.27;
    let accB = 0.30;

    const maxSceneLights = Math.min(MAX_SCENE_LIGHTS, activeLights.length);
    for (let i = 0; i < maxSceneLights; ++i) {
        const light = activeLights[i];
        const lDir = getLightDirectionFromRotation(light.rotationDeg);
        const [lr, lg, lb] = hexToRgbUnit(light.colorHex);
        const intensity = clampLightNumber(light.intensity, 0, 5, 1.0);

        let toLx: number;
        let toLy: number;
        let toLz: number;
        let atten = 1.0;
        let shadowMaxDist = Infinity;

        if (light.type === 'directional') {
            toLx = -lDir.x;
            toLy = -lDir.y;
            toLz = -lDir.z;
        } else {
            const dx = light.position.x - worldPos.x;
            const dy = light.position.y - worldPos.y;
            const dz = light.position.z - worldPos.z;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > 1e-4) {
                toLx = dx / dist;
                toLy = dy / dist;
                toLz = dz / dist;
            } else {
                toLx = 0; toLy = 1; toLz = 0;
            }
            shadowMaxDist = Math.max(0.005, dist - 0.002);
            const range = Math.max(light.range, 0.1);
            const ratio = clamp01(1.0 - dist / range);
            atten = (ratio * (0.35 + 0.65 * ratio)) / (1.0 + 0.08 * dist * dist);

            if (light.type === 'spot') {
                const spotCos = -(toLx * lDir.x + toLy * lDir.y + toLz * lDir.z);
                const outerCos = Math.cos(clampLightNumber(light.spotAngleDeg, 8, 85, 45) * DEG_TO_RAD);
                const innerCos = mix(outerCos, 1.0, 0.45);
                atten *= smoothstep(outerCos, innerCos, spotCos);
            }
        }

        if (atten <= 1e-4) {
            continue;
        }

        const dotNL = nx * toLx + ny * toLy + nz * toLz;
        const ndotl = Math.max(dotNL, 0);
        const wrap = Math.max(dotNL * 0.72 + 0.28, 0) * 0.14;

        let shadowVis = 1.0;
        const shadowStrength = light.castShadows !== false ? clampLightNumber(light.shadowStrength ?? 0.92, 0, 1, 0.92) : 0;
        if (shadowStrength > 0.001 && isShadowRayBlocked) {
            const baseBias = Math.max(0.0015, clampLightNumber(light.shadowBias ?? 0.004, 0.0005, 0.025, 0.004));
            const offsetAmt = baseBias * (1.0 + 1.5 * (1.0 - ndotl));
            const sx = worldPos.x + nx * offsetAmt;
            const sy = worldPos.y + ny * offsetAmt;
            const sz = worldPos.z + nz * offsetAmt;
            const rayDir = { x: toLx, y: toLy, z: toLz };
            const softness = clampLightNumber(light.shadowSoftness ?? 0.35, 0, 1, 0.35);
            if (softness > 0.15) {
                const refX = Math.abs(toLy) < 0.9 ? 0 : 1;
                const refY = Math.abs(toLy) < 0.9 ? 1 : 0;
                const refZ = 0;
                let tx = toLy * refZ - toLz * refY;
                let ty = toLz * refX - toLx * refZ;
                let tz = toLx * refY - toLy * refX;
                const tLen = Math.hypot(tx, ty, tz) || 1;
                tx /= tLen; ty /= tLen; tz /= tLen;
                const bx = toLy * tz - toLz * ty;
                const by = toLz * tx - toLx * tz;
                const bz = toLx * ty - toLy * tx;
                const jitter = softness * 0.014;

                let hits = 0;
                const offsets: ReadonlyArray<[number, number]> = [
                    [0, 0],
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                ];
                for (let s = 0; s < offsets.length; ++s) {
                    const [ou, ov] = offsets[s];
                    const blocked = isShadowRayBlocked(
                        {
                            x: sx + (tx * ou + bx * ov) * jitter,
                            y: sy + (ty * ou + by * ov) * jitter,
                            z: sz + (tz * ou + bz * ov) * jitter,
                        },
                        rayDir,
                        shadowMaxDist,
                        triIndex,
                    );
                    if (blocked) ++hits;
                }
                shadowVis = 1.0 - shadowStrength * (hits / offsets.length);
            } else {
                const blocked = isShadowRayBlocked(
                    { x: sx, y: sy, z: sz },
                    rayDir,
                    shadowMaxDist,
                    triIndex,
                );
                if (blocked) {
                    shadowVis = 1.0 - shadowStrength;
                }
            }
        }

        const contrib = intensity * (ndotl + wrap) * atten * shadowVis;
        accR += lr * contrib;
        accG += lg * contrib;
        accB += lb * contrib;
    }

    const lfR = accR / (1.0 + 0.22 * accR);
    const lfG = accG / (1.0 + 0.22 * accG);
    const lfB = accB / (1.0 + 0.22 * accB);

    return {
        r: clamp01(br * lfR),
        g: clamp01(bg * lfG),
        b: clamp01(bb * lfB),
        a: rawColour.a,
    };
}

/**
 * Computes unit outward voxel normal from cardinal neighbor openness.
 * Returns [0, 0, 0] if opposite faces cancel out (e.g. 1-voxel-thin wall or isolated cube),
 * allowing both GPU and CPU evaluators to use uniform isotropic catch-light per voxel.
 */
export function computeVoxelOutwardNormalFromCardinals(
    openPosX: boolean,
    openNegX: boolean,
    openPosY: boolean,
    openNegY: boolean,
    openPosZ: boolean,
    openNegZ: boolean,
): [number, number, number] {
    const nx = (openPosX ? 1 : 0) - (openNegX ? 1 : 0);
    const ny = (openPosY ? 1 : 0) - (openNegY ? 1 : 0);
    const nz = (openPosZ ? 1 : 0) - (openNegZ ? 1 : 0);
    const len = Math.hypot(nx, ny, nz);
    if (len < 0.1) {
        return [0, 0, 0];
    }
    return [nx / len, ny / len, nz / len];
}

/** Mask bit layout matching VoxelEditGrid.getExposedFaceMask (0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z). */
export function computeVoxelOutwardNormalFromFaceMask(mask: number): [number, number, number] {
    return computeVoxelOutwardNormalFromCardinals(
        (mask & 1) !== 0,
        (mask & 2) !== 0,
        (mask & 4) !== 0,
        (mask & 8) !== 0,
        (mask & 16) !== 0,
        (mask & 32) !== 0,
    );
}

/** Mask bit layout matching EFaceVisibility (Up=1, Down=2, North(+X)=4, East(+Z)=8, South(-X)=16, West(-Z)=32). */
export function computeVoxelOutwardNormalFromVisibility(faceVis: number): [number, number, number] {
    return computeVoxelOutwardNormalFromCardinals(
        (faceVis & 4) !== 0,
        (faceVis & 16) !== 0,
        (faceVis & 1) !== 0,
        (faceVis & 2) !== 0,
        (faceVis & 8) !== 0,
        (faceVis & 32) !== 0,
    );
}

export function evaluateCpuSceneLightingForVoxel(params: {
    voxelPos: IVec3Like;
    rawColour: { r: number; g: number; b: number; a: number };
    outwardNormal: readonly [number, number, number];
    delightMode: boolean;
    delightBrightness?: number;
    lights: readonly ISceneLight[];
    gridOffset: IVec3Like;
    voxelSize: number;
    ambientOcclusionFactor?: number;
    isShadowRayBlocked?: (
        originWorld: IVec3Like,
        dirUnit: IVec3Like,
        maxDistWorld: number,
        originVoxel: IVec3Like,
    ) => boolean;
}): { r: number; g: number; b: number; a: number } {
    const {
        voxelPos,
        rawColour,
        outwardNormal,
        delightMode,
        delightBrightness = 0,
        lights,
        gridOffset,
        voxelSize,
        ambientOcclusionFactor = 1.0,
        isShadowRayBlocked,
    } = params;

    const [br, bg, bb] = delightMode ?
        delightRgb(rawColour.r, rawColour.g, rawColour.b, delightBrightness) :
        [clamp01(rawColour.r), clamp01(rawColour.g), clamp01(rawColour.b)];

    const activeLights = lights.filter((l) => l.enabled && l.intensity > 0.001);
    if (activeLights.length === 0) {
        return { r: br, g: bg, b: bb, a: rawColour.a };
    }

    const wx = (voxelPos.x + gridOffset.x) * voxelSize;
    const wy = (voxelPos.y + gridOffset.y) * voxelSize;
    const wz = (voxelPos.z + gridOffset.z) * voxelSize;
    const nx = outwardNormal[0];
    const ny = outwardNormal[1];
    const nz = outwardNormal[2];
    const hasNorm = (nx * nx + ny * ny + nz * nz) > 0.01;

    // Step slightly along outward normal to mirror GPU shadow sampling outside self-cube
    const sampleStep = hasNorm ? voxelSize * 0.55 : 0;
    const sx = wx + nx * sampleStep;
    const sy = wy + ny * sampleStep;
    const sz = wz + nz * sampleStep;

    let accR = 0.26;
    let accG = 0.27;
    let accB = 0.30;

    const maxSceneLights = Math.min(MAX_SCENE_LIGHTS, activeLights.length);
    for (let i = 0; i < maxSceneLights; ++i) {
        const light = activeLights[i];
        const lDir = getLightDirectionFromRotation(light.rotationDeg);
        const [lr, lg, lb] = hexToRgbUnit(light.colorHex);
        const intensity = clampLightNumber(light.intensity, 0, 5, 1.0);

        let toLx: number;
        let toLy: number;
        let toLz: number;
        let atten = 1.0;
        let shadowMaxDist = Infinity;

        if (light.type === 'directional') {
            toLx = -lDir.x;
            toLy = -lDir.y;
            toLz = -lDir.z;
        } else {
            const dx = light.position.x - wx;
            const dy = light.position.y - wy;
            const dz = light.position.z - wz;
            const dist = Math.hypot(dx, dy, dz);
            if (dist > 1e-4) {
                toLx = dx / dist;
                toLy = dy / dist;
                toLz = dz / dist;
            } else {
                toLx = 0; toLy = 1; toLz = 0;
            }
            shadowMaxDist = Math.max(0.01, dist - voxelSize * 0.4);
            const range = Math.max(light.range, 0.1);
            const ratio = clamp01(1.0 - dist / range);
            atten = (ratio * (0.35 + 0.65 * ratio)) / (1.0 + 0.08 * dist * dist);

            if (light.type === 'spot') {
                const spotCos = -(toLx * lDir.x + toLy * lDir.y + toLz * lDir.z);
                const outerCos = Math.cos(clampLightNumber(light.spotAngleDeg, 8, 85, 45) * DEG_TO_RAD);
                const innerCos = mix(outerCos, 1.0, 0.45);
                atten *= smoothstep(outerCos, innerCos, spotCos);
            }
        }

        if (atten <= 1e-4) {
            continue;
        }

        let ndotl: number;
        let wrap: number;
        if (hasNorm) {
            const dotNL = nx * toLx + ny * toLy + nz * toLz;
            ndotl = Math.max(dotNL, 0);
            wrap = Math.max(dotNL * 0.72 + 0.28, 0) * 0.14;
        } else {
            ndotl = 0.72;
            wrap = 0.10;
        }

        let shadowVis = 1.0;
        const shadowStrength = light.castShadows !== false ? clampLightNumber(light.shadowStrength ?? 0.92, 0, 1, 0.92) : 0;
        if (shadowStrength > 0.001 && isShadowRayBlocked) {
            const rayDir = { x: toLx, y: toLy, z: toLz };
            const softness = clampLightNumber(light.shadowSoftness ?? 0.35, 0, 1, 0.35);
            if (softness > 0.15) {
                // Tangent basis around light ray for subtle soft-shadow penumbra averaging per voxel
                const refX = Math.abs(toLy) < 0.9 ? 0 : 1;
                const refY = Math.abs(toLy) < 0.9 ? 1 : 0;
                const refZ = 0;
                let tx = toLy * refZ - toLz * refY;
                let ty = toLz * refX - toLx * refZ;
                let tz = toLx * refY - toLy * refX;
                const tLen = Math.hypot(tx, ty, tz) || 1;
                tx /= tLen; ty /= tLen; tz /= tLen;
                const bx = toLy * tz - toLz * ty;
                const by = toLz * tx - toLx * tz;
                const bz = toLx * ty - toLy * tx;
                const jitter = softness * voxelSize * 1.15;

                let hits = 0;
                const offsets: ReadonlyArray<[number, number]> = [
                    [0, 0],
                    [1, 0],
                    [-1, 0],
                    [0, 1],
                    [0, -1],
                ];
                for (let s = 0; s < offsets.length; ++s) {
                    const [ou, ov] = offsets[s];
                    const blocked = isShadowRayBlocked(
                        {
                            x: sx + (tx * ou + bx * ov) * jitter,
                            y: sy + (ty * ou + by * ov) * jitter,
                            z: sz + (tz * ou + bz * ov) * jitter,
                        },
                        rayDir,
                        shadowMaxDist,
                        voxelPos,
                    );
                    if (blocked) ++hits;
                }
                shadowVis = 1.0 - shadowStrength * (hits / offsets.length);
            } else {
                const blocked = isShadowRayBlocked(
                    { x: sx, y: sy, z: sz },
                    rayDir,
                    shadowMaxDist,
                    voxelPos,
                );
                if (blocked) {
                    shadowVis = 1.0 - shadowStrength;
                }
            }
        }

        const contrib = intensity * (ndotl + wrap) * atten * shadowVis;
        accR += lr * contrib;
        accG += lg * contrib;
        accB += lb * contrib;
    }

    const ao = clamp01(ambientOcclusionFactor);
    const lfR = (accR / (1.0 + 0.22 * accR)) * ao;
    const lfG = (accG / (1.0 + 0.22 * accG)) * ao;
    const lfB = (accB / (1.0 + 0.22 * accB)) * ao;

    return {
        r: clamp01(br * lfR),
        g: clamp01(bg * lfG),
        b: clamp01(bb * lfB),
        a: rawColour.a,
    };
}

export function computeLightRenderMetrics(camDist: number): ILightRenderMetrics {
    const safeDist = Math.max(0.5, Number.isFinite(camDist) ? camDist : 2.5);
    const cubeSize = Math.max(0.05, Math.min(0.14, safeDist * 0.032));
    const axisLength = cubeSize * 2.5;
    const ringRadius = cubeSize * 1.85;
    const aimLength = cubeSize * 2.75;
    const aimTipSize = cubeSize * 0.44;
    return { cubeSize, axisLength, ringRadius, aimLength, aimTipSize };
}

export function computeLightAimTipPosition(light: ISceneLight, aimLength: number): Vector3 {
    const dir = getLightDirectionFromRotation(light.rotationDeg);
    return new Vector3(
        light.position.x + dir.x * aimLength,
        light.position.y + dir.y * aimLength,
        light.position.z + dir.z * aimLength,
    );
}

export function hitTestSceneLights(params: {
    lights: readonly ISceneLight[];
    selectedLightId: string | null;
    mouseX: number;
    mouseY: number;
    canvasWidth: number;
    canvasHeight: number;
    worldViewProj: ArrayLike<number>;
    camDist: number;
}): ISceneLightHitResult | null {
    const { lights, selectedLightId, mouseX, mouseY, canvasWidth, canvasHeight, worldViewProj, camDist } = params;
    if (lights.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
        return null;
    }

    const metrics = computeLightRenderMetrics(camDist);

    // 1. Selected light gizmo handles get top picking priority
    if (selectedLightId) {
        const sel = lights.find((l) => l.id === selectedLightId);
        if (sel) {
            const center = new Vector3(sel.position.x, sel.position.y, sel.position.z);
            let bestHandle: ISceneLightHitResult | null = null;
            let bestScore = Infinity;

            // Aim tip cube (always clickable on spot/directional lights)
            if (sel.type !== 'point') {
                const aimTip = computeLightAimTipPosition(sel, metrics.aimLength);
                const aimProj = projectWorldToScreen(aimTip, worldViewProj, canvasWidth, canvasHeight);
                if (aimProj) {
                    const distPx = Math.hypot(mouseX - aimProj.x, mouseY - aimProj.y);
                    if (distPx <= 14) {
                        bestHandle = {
                            lightId: sel.id,
                            part: 'aim-tip',
                            hitWorldPoint: aimTip,
                            ndcZ: aimProj.ndcZ,
                            distPx,
                        };
                        bestScore = distPx;
                    }
                }
            }

            // XYZ Translation arrows (always available)
            const centerProj = projectWorldToScreen(center, worldViewProj, canvasWidth, canvasHeight);
            if (centerProj) {
                const axes: TRotationAxis[] = ['x', 'y', 'z'];
                for (const axis of axes) {
                    const n = AXIS_NORMALS[axis];
                    const start = Vector3.add(center, Vector3.mulScalar(n, metrics.cubeSize * 0.72));
                    const end = Vector3.add(center, Vector3.mulScalar(n, metrics.axisLength));
                    const startProj = projectWorldToScreen(start, worldViewProj, canvasWidth, canvasHeight);
                    const endProj = projectWorldToScreen(end, worldViewProj, canvasWidth, canvasHeight);
                    if (!startProj || !endProj) continue;
                    if (Math.hypot(endProj.x - startProj.x, endProj.y - startProj.y) < 10) continue;

                    const seg = distancePointToSegment2D(mouseX, mouseY, startProj.x, startProj.y, endProj.x, endProj.y);
                    if (seg.dist <= 10 && seg.dist < bestScore) {
                        const hitPt = new Vector3(
                            start.x + (end.x - start.x) * seg.t,
                            start.y + (end.y - start.y) * seg.t,
                            start.z + (end.z - start.z) * seg.t,
                        );
                        const hitProj = projectWorldToScreen(hitPt, worldViewProj, canvasWidth, canvasHeight);
                        bestScore = seg.dist;
                        bestHandle = {
                            lightId: sel.id,
                            part: (`axis-${axis}` as TSceneLightHitPart),
                            hitWorldPoint: hitPt,
                            ndcZ: hitProj?.ndcZ ?? endProj.ndcZ,
                            distPx: seg.dist,
                        };
                    }
                }
            }

            // 3 Simultaneous Rotation Rings (blocked when aim-locked to a target point!)
            if (sel.lockedTarget === null) {
                const axes: TRotationAxis[] = ['x', 'y', 'z'];
                const steps = 36;
                for (const axis of axes) {
                    const normal = AXIS_NORMALS[axis];
                    const ref = Math.abs(normal.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
                    const tangentU = Vector3.cross(normal, ref).normalise();
                    const tangentV = Vector3.cross(normal, tangentU).normalise();
                    for (let i = 0; i < steps; ++i) {
                        const t0 = (i / steps) * Math.PI * 2;
                        const t1 = ((i + 1) / steps) * Math.PI * 2;
                        const p0 = new Vector3(
                            center.x + (tangentU.x * Math.cos(t0) + tangentV.x * Math.sin(t0)) * metrics.ringRadius,
                            center.y + (tangentU.y * Math.cos(t0) + tangentV.y * Math.sin(t0)) * metrics.ringRadius,
                            center.z + (tangentU.z * Math.cos(t0) + tangentV.z * Math.sin(t0)) * metrics.ringRadius,
                        );
                        const p1 = new Vector3(
                            center.x + (tangentU.x * Math.cos(t1) + tangentV.x * Math.sin(t1)) * metrics.ringRadius,
                            center.y + (tangentU.y * Math.cos(t1) + tangentV.y * Math.sin(t1)) * metrics.ringRadius,
                            center.z + (tangentU.z * Math.cos(t1) + tangentV.z * Math.sin(t1)) * metrics.ringRadius,
                        );
                        const s0 = projectWorldToScreen(p0, worldViewProj, canvasWidth, canvasHeight);
                        const s1 = projectWorldToScreen(p1, worldViewProj, canvasWidth, canvasHeight);
                        if (!s0 || !s1) continue;
                        const seg = distancePointToSegment2D(mouseX, mouseY, s0.x, s0.y, s1.x, s1.y);
                        if (seg.dist <= 9 && seg.dist < bestScore) {
                            const hitPt = new Vector3(
                                p0.x + (p1.x - p0.x) * seg.t,
                                p0.y + (p1.y - p0.y) * seg.t,
                                p0.z + (p1.z - p0.z) * seg.t,
                            );
                            const hitProj = projectWorldToScreen(hitPt, worldViewProj, canvasWidth, canvasHeight);
                            bestScore = seg.dist;
                            bestHandle = {
                                lightId: sel.id,
                                part: (`ring-${axis}` as TSceneLightHitPart),
                                hitWorldPoint: hitPt,
                                ndcZ: hitProj?.ndcZ ?? s0.ndcZ,
                                distPx: seg.dist,
                            };
                        }
                    }
                }
            }

            if (bestHandle) {
                return bestHandle;
            }
        }
    }

    // 2. Hit test light body cubes
    let bestBody: ISceneLightHitResult | null = null;
    for (const light of lights) {
        const center = new Vector3(light.position.x, light.position.y, light.position.z);
        const centerProj = projectWorldToScreen(center, worldViewProj, canvasWidth, canvasHeight);
        if (!centerProj) continue;

        const half = metrics.cubeSize * 0.5;
        let maxScreenHalf = 14;
        const corners: [number, number, number][] = [
            [-half, -half, -half],
            [half, -half, -half],
            [-half, half, -half],
            [half, half, -half],
            [-half, -half, half],
            [half, -half, half],
            [-half, half, half],
            [half, half, half],
        ];
        for (let c = 0; c < corners.length; ++c) {
            const p = new Vector3(center.x + corners[c][0], center.y + corners[c][1], center.z + corners[c][2]);
            const cp = projectWorldToScreen(p, worldViewProj, canvasWidth, canvasHeight);
            if (cp) {
                maxScreenHalf = Math.max(maxScreenHalf, Math.abs(cp.x - centerProj.x) + 6, Math.abs(cp.y - centerProj.y) + 6);
            }
        }

        const hitRadiusPx = Math.min(34, maxScreenHalf);
        const distPx = Math.hypot(mouseX - centerProj.x, mouseY - centerProj.y);
        if (distPx <= hitRadiusPx) {
            if (!bestBody || centerProj.ndcZ < bestBody.ndcZ - 0.01 || (Math.abs(centerProj.ndcZ - bestBody.ndcZ) <= 0.01 && distPx < bestBody.distPx)) {
                bestBody = {
                    lightId: light.id,
                    part: 'body',
                    hitWorldPoint: center,
                    ndcZ: centerProj.ndcZ,
                    distPx,
                };
            }
        }
    }

    return bestBody;
}

export function intersectRayWithPlane(
    rayOrigin: Vector3,
    rayDir: Vector3,
    planePoint: Vector3,
    planeNormal: Vector3,
): Vector3 | null {
    const denom = Vector3.dot(rayDir, planeNormal);
    if (Math.abs(denom) <= 1e-6) {
        return null;
    }
    const t = Vector3.dot(Vector3.sub(planePoint, rayOrigin), planeNormal) / denom;
    if (!Number.isFinite(t) || t < 0) {
        return null;
    }
    return Vector3.add(rayOrigin, Vector3.mulScalar(rayDir, t));
}

export function applyLightScreenMove(
    startPos: IVec3Like,
    startHitWorld: Vector3,
    currRay: { origin: Vector3; dir: Vector3 },
    camDir: Vector3,
): IVec3Like | null {
    const hit = intersectRayWithPlane(currRay.origin, currRay.dir, startHitWorld, camDir);
    if (!hit) {
        return null;
    }
    const delta = Vector3.sub(hit, startHitWorld);
    return {
        x: Math.round((startPos.x + delta.x) * 1000) / 1000,
        y: Math.round((startPos.y + delta.y) * 1000) / 1000,
        z: Math.round((startPos.z + delta.z) * 1000) / 1000,
    };
}

export function applyLightAxisMove(params: {
    startPos: IVec3Like;
    axis: TRotationAxis;
    prevMousePx: { x: number; y: number };
    currMousePx: { x: number; y: number };
    worldViewProj: ArrayLike<number>;
    canvasWidth: number;
    canvasHeight: number;
    axisLength: number;
}): IVec3Like {
    const { startPos, axis, prevMousePx, currMousePx, worldViewProj, canvasWidth, canvasHeight, axisLength } = params;
    const axisVec = AXIS_NORMALS[axis];
    const p0 = new Vector3(startPos.x, startPos.y, startPos.z);
    const p1 = Vector3.add(p0, Vector3.mulScalar(axisVec, axisLength));
    const s0 = projectWorldToScreen(p0, worldViewProj, canvasWidth, canvasHeight);
    const s1 = projectWorldToScreen(p1, worldViewProj, canvasWidth, canvasHeight);
    if (!s0 || !s1) {
        return { ...startPos };
    }
    const sx = s1.x - s0.x;
    const sy = s1.y - s0.y;
    const lenSq = sx * sx + sy * sy;
    if (lenSq <= 1e-4) {
        return { ...startPos };
    }
    const dx = currMousePx.x - prevMousePx.x;
    const dy = currMousePx.y - prevMousePx.y;
    const projT = (dx * sx + dy * sy) / lenSq;
    const worldStep = projT * axisLength;
    return {
        x: Math.round((startPos.x + axisVec.x * worldStep) * 1000) / 1000,
        y: Math.round((startPos.y + axisVec.y * worldStep) * 1000) / 1000,
        z: Math.round((startPos.z + axisVec.z * worldStep) * 1000) / 1000,
    };
}

export function applyLightAimRotate(
    lightPos: IVec3Like,
    currRay: { origin: Vector3; dir: Vector3 },
    camDir: Vector3,
    aimLength: number,
): IRotationAngles | null {
    const pos = new Vector3(lightPos.x, lightPos.y, lightPos.z);
    const hit = intersectRayWithPlane(currRay.origin, currRay.dir, pos, camDir);
    if (!hit) {
        return null;
    }
    const delta = Vector3.sub(hit, pos);
    if (delta.magnitude() < Math.max(0.01, aimLength * 0.05)) {
        return null;
    }
    return directionToRotationDeg(delta);
}

export function applyLightAxisRotate(params: {
    startRot: IRotationAngles;
    axis: TRotationAxis;
    pivot: Vector3;
    hitWorldPoint: Vector3;
    prevRay: { origin: Vector3; dir: Vector3 };
    currRay: { origin: Vector3; dir: Vector3 };
    prevMousePx: { x: number; y: number };
    currMousePx: { x: number; y: number };
    worldViewProj: ArrayLike<number>;
    canvasWidth: number;
    canvasHeight: number;
}): IRotationAngles {
    const delta = computeRingDragStepDegrees({
        axis: params.axis,
        pivot: params.pivot,
        hitWorldPoint: params.hitWorldPoint,
        prevRay: params.prevRay,
        currRay: params.currRay,
        prevMousePx: params.prevMousePx,
        currMousePx: params.currMousePx,
        worldViewProj: params.worldViewProj,
        canvasWidth: params.canvasWidth,
        canvasHeight: params.canvasHeight,
    });
    return {
        ...params.startRot,
        [params.axis]: clampAngleDegrees(params.startRot[params.axis] + delta),
    };
}

export function computeMonotoneLightButtonState(unlitFlatMode: boolean): {
    pressed: boolean;
    ariaPressed: 'true' | 'false';
} {
    return {
        pressed: unlitFlatMode,
        ariaPressed: unlitFlatMode ? 'true' : 'false',
    };
}

/**
 * Fast, zero-allocation AABB BVH for any-hit shadow occlusion ray queries on world-space mesh triangles.
 * Replaces full-hit collecting BVH traversals during CPU voxel lighting baking.
 */
export class WorldShadowBvh {
    private readonly _triCount: number;
    private readonly _triData: Float32Array; // [v0x,v0y,v0z, e1x,e1y,e1z, e2x,e2y,e2z] per tri
    private readonly _triIndices: Int32Array;
    private readonly _nodeBounds: Float32Array; // [minX,minY,minZ, maxX,maxY,maxZ] per node
    private readonly _nodeLeft: Int32Array; // >= 0: left child index; < 0: ~leafStart
    private readonly _nodeRight: Int32Array; // >= 0: right child index; < 0: ~leafEnd
    private readonly _stack = new Int32Array(64);
    private _nodeCount = 0;

    public constructor(
        triCount: number,
        getTriWorld: (triIndex: number) => { v0: IVec3Like; v1: IVec3Like; v2: IVec3Like },
    ) {
        this._triCount = triCount;
        this._triData = new Float32Array(triCount * 9);
        this._triIndices = new Int32Array(triCount);

        if (triCount <= 0) {
            this._nodeBounds = new Float32Array(0);
            this._nodeLeft = new Int32Array(0);
            this._nodeRight = new Int32Array(0);
            return;
        }

        const triAabb = new Float32Array(triCount * 6);
        const triCentroids = new Float32Array(triCount * 3);

        for (let i = 0; i < triCount; ++i) {
            const { v0, v1, v2 } = getTriWorld(i);
            const dBase = i * 9;
            this._triData[dBase + 0] = v0.x;
            this._triData[dBase + 1] = v0.y;
            this._triData[dBase + 2] = v0.z;
            this._triData[dBase + 3] = v1.x - v0.x;
            this._triData[dBase + 4] = v1.y - v0.y;
            this._triData[dBase + 5] = v1.z - v0.z;
            this._triData[dBase + 6] = v2.x - v0.x;
            this._triData[dBase + 7] = v2.y - v0.y;
            this._triData[dBase + 8] = v2.z - v0.z;

            const aBase = i * 6;
            triAabb[aBase + 0] = Math.min(v0.x, v1.x, v2.x);
            triAabb[aBase + 1] = Math.min(v0.y, v1.y, v2.y);
            triAabb[aBase + 2] = Math.min(v0.z, v1.z, v2.z);
            triAabb[aBase + 3] = Math.max(v0.x, v1.x, v2.x);
            triAabb[aBase + 4] = Math.max(v0.y, v1.y, v2.y);
            triAabb[aBase + 5] = Math.max(v0.z, v1.z, v2.z);

            const cBase = i * 3;
            triCentroids[cBase + 0] = (v0.x + v1.x + v2.x) * (1 / 3);
            triCentroids[cBase + 1] = (v0.y + v1.y + v2.y) * (1 / 3);
            triCentroids[cBase + 2] = (v0.z + v1.z + v2.z) * (1 / 3);

            this._triIndices[i] = i;
        }

        const maxNodes = Math.max(1, triCount * 2);
        this._nodeBounds = new Float32Array(maxNodes * 6);
        this._nodeLeft = new Int32Array(maxNodes);
        this._nodeRight = new Int32Array(maxNodes);

        this._buildNode(0, triCount, 0, triAabb, triCentroids);
    }

    private _buildNode(
        start: number,
        end: number,
        depth: number,
        triAabb: Float32Array,
        triCentroids: Float32Array,
    ): number {
        const nodeIdx = this._nodeCount++;
        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;

        let cMinX = Infinity;
        let cMinY = Infinity;
        let cMinZ = Infinity;
        let cMaxX = -Infinity;
        let cMaxY = -Infinity;
        let cMaxZ = -Infinity;

        for (let i = start; i < end; ++i) {
            const t = this._triIndices[i];
            const aBase = t * 6;
            if (triAabb[aBase + 0] < minX) minX = triAabb[aBase + 0];
            if (triAabb[aBase + 1] < minY) minY = triAabb[aBase + 1];
            if (triAabb[aBase + 2] < minZ) minZ = triAabb[aBase + 2];
            if (triAabb[aBase + 3] > maxX) maxX = triAabb[aBase + 3];
            if (triAabb[aBase + 4] > maxY) maxY = triAabb[aBase + 4];
            if (triAabb[aBase + 5] > maxZ) maxZ = triAabb[aBase + 5];

            const cBase = t * 3;
            const cx = triCentroids[cBase + 0];
            const cy = triCentroids[cBase + 1];
            const cz = triCentroids[cBase + 2];
            if (cx < cMinX) cMinX = cx;
            if (cy < cMinY) cMinY = cy;
            if (cz < cMinZ) cMinZ = cz;
            if (cx > cMaxX) cMaxX = cx;
            if (cy > cMaxY) cMaxY = cy;
            if (cz > cMaxZ) cMaxZ = cz;
        }

        const nBase = nodeIdx * 6;
        const eps = 1e-5;
        this._nodeBounds[nBase + 0] = minX - eps;
        this._nodeBounds[nBase + 1] = minY - eps;
        this._nodeBounds[nBase + 2] = minZ - eps;
        this._nodeBounds[nBase + 3] = maxX + eps;
        this._nodeBounds[nBase + 4] = maxY + eps;
        this._nodeBounds[nBase + 5] = maxZ + eps;

        const count = end - start;
        if (count <= 8 || depth >= 30) {
            this._nodeLeft[nodeIdx] = ~start;
            this._nodeRight[nodeIdx] = ~end;
            return nodeIdx;
        }

        const ex = cMaxX - cMinX;
        const ey = cMaxY - cMinY;
        const ez = cMaxZ - cMinZ;
        let axis = 0;
        if (ey > ex && ey >= ez) axis = 1;
        else if (ez > ex && ez > ey) axis = 2;

        const cMin = axis === 0 ? cMinX : (axis === 1 ? cMinY : cMinZ);
        const cMax = axis === 0 ? cMaxX : (axis === 1 ? cMaxY : cMaxZ);
        let midIdx = start;

        if (cMax - cMin > 1e-6) {
            const splitPos = 0.5 * (cMin + cMax);
            let i = start;
            let j = end - 1;
            while (i <= j) {
                const c = triCentroids[this._triIndices[i] * 3 + axis];
                if (c < splitPos) {
                    ++i;
                } else {
                    const tmp = this._triIndices[i];
                    this._triIndices[i] = this._triIndices[j];
                    this._triIndices[j] = tmp;
                    --j;
                }
            }
            midIdx = i;
        }

        if (midIdx <= start || midIdx >= end) {
            midIdx = (start + end) >> 1;
        }

        const leftChild = this._buildNode(start, midIdx, depth + 1, triAabb, triCentroids);
        const rightChild = this._buildNode(midIdx, end, depth + 1, triAabb, triCentroids);
        this._nodeLeft[nodeIdx] = leftChild;
        this._nodeRight[nodeIdx] = rightChild;
        return nodeIdx;
    }

    public isRayBlocked(
        originWorld: IVec3Like,
        dirUnit: IVec3Like,
        maxDistWorld: number,
        originTriIndex?: number,
    ): boolean {
        if (this._triCount === 0) {
            return false;
        }

        const ox = originWorld.x;
        const oy = originWorld.y;
        const oz = originWorld.z;
        const dx = dirUnit.x;
        const dy = dirUnit.y;
        const dz = dirUnit.z;
        const invDx = dx === 0 ? 1e30 : 1.0 / dx;
        const invDy = dy === 0 ? 1e30 : 1.0 / dy;
        const invDz = dz === 0 ? 1e30 : 1.0 / dz;
        const tMaxLimit = Math.min(maxDistWorld, 1e12);
        const skipTri = originTriIndex !== undefined ? originTriIndex : -1;

        const stack = this._stack;
        const nodeBounds = this._nodeBounds;
        const nodeLeft = this._nodeLeft;
        const nodeRight = this._nodeRight;
        const triIndices = this._triIndices;
        const triData = this._triData;

        let sp = 0;
        stack[sp++] = 0;

        while (sp > 0) {
            const nodeIdx = stack[--sp];
            const nBase = nodeIdx * 6;

            const t1x = (nodeBounds[nBase + 0] - ox) * invDx;
            const t2x = (nodeBounds[nBase + 3] - ox) * invDx;
            let tMin = t1x < t2x ? t1x : t2x;
            let tMax = t1x > t2x ? t1x : t2x;
            if (tMin < 0) tMin = 0;
            if (tMax > tMaxLimit) tMax = tMaxLimit;

            const t1y = (nodeBounds[nBase + 1] - oy) * invDy;
            const t2y = (nodeBounds[nBase + 4] - oy) * invDy;
            const tyMin = t1y < t2y ? t1y : t2y;
            const tyMax = t1y > t2y ? t1y : t2y;
            if (tyMin > tMin) tMin = tyMin;
            if (tyMax < tMax) tMax = tyMax;
            if (tMax < tMin) continue;

            const t1z = (nodeBounds[nBase + 2] - oz) * invDz;
            const t2z = (nodeBounds[nBase + 5] - oz) * invDz;
            const tzMin = t1z < t2z ? t1z : t2z;
            const tzMax = t1z > t2z ? t1z : t2z;
            if (tzMin > tMin) tMin = tzMin;
            if (tzMax < tMax) tMax = tzMax;
            if (tMax < tMin) continue;

            const left = nodeLeft[nodeIdx];
            if (left < 0) {
                const start = ~left;
                const end = ~nodeRight[nodeIdx];
                for (let i = start; i < end; ++i) {
                    const tri = triIndices[i];
                    if (tri === skipTri) continue;
                    const dBase = tri * 9;
                    const v0x = triData[dBase + 0];
                    const v0y = triData[dBase + 1];
                    const v0z = triData[dBase + 2];
                    const e1x = triData[dBase + 3];
                    const e1y = triData[dBase + 4];
                    const e1z = triData[dBase + 5];
                    const e2x = triData[dBase + 6];
                    const e2y = triData[dBase + 7];
                    const e2z = triData[dBase + 8];

                    const px = dy * e2z - dz * e2y;
                    const py = dz * e2x - dx * e2z;
                    const pz = dx * e2y - dy * e2x;
                    const det = e1x * px + e1y * py + e1z * pz;
                    if (det > -1e-12 && det < 1e-12) continue;

                    const invDet = 1.0 / det;
                    const tx = ox - v0x;
                    const ty = oy - v0y;
                    const tz = oz - v0z;
                    const u = (tx * px + ty * py + tz * pz) * invDet;
                    if (u < -1e-6 || u > 1.0 + 1e-6) continue;

                    const qx = ty * e1z - tz * e1y;
                    const qy = tz * e1x - tx * e1z;
                    const qz = tx * e1y - ty * e1x;
                    const v = (dx * qx + dy * qy + dz * qz) * invDet;
                    if (v < -1e-6 || u + v > 1.0 + 1e-6) continue;

                    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
                    if (t > 1e-4 && t < tMaxLimit) {
                        return true;
                    }
                }
            } else {
                stack[sp++] = left;
                stack[sp++] = nodeRight[nodeIdx];
            }
        }

        return false;
    }
}

