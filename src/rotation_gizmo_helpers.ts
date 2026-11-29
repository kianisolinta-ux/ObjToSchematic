import { Vector3 } from './vector';

export type TRotationAxis = 'x' | 'y' | 'z';

export interface IRotationAngles {
    x: number;
    y: number;
    z: number;
}

export interface IGizmoVisibilityInput {
    gizmoFlagEnabled: boolean;
    axesEnabled: boolean;
    hasModel: boolean;
}

export interface IGizmoVisibilityState {
    showOriginArrows: boolean;
    showRotationCircles: boolean;
}

export interface ICircleHitResult {
    axis: TRotationAxis;
    hitWorldPoint: Vector3;
    ndcZ: number;
    distPx: number;
}

const DEG_TO_RAD = Math.PI / 180;

export const AXIS_NORMALS: Record<TRotationAxis, Vector3> = {
    x: new Vector3(1, 0, 0),
    y: new Vector3(0, 1, 0),
    z: new Vector3(0, 0, 1),
};

export function clampAngleDegrees(deg: number): number {
    if (!Number.isFinite(deg)) {
        return 0;
    }
    const clamped = Math.max(-360, Math.min(360, deg));
    const rounded = Math.round(clamped * 10) / 10;
    return Object.is(rounded, -0) ? 0 : rounded;
}

export function computeScrubAngle(startDeg: number, deltaX: number, sensitivity = 0.5): number {
    const safeStart = Number.isFinite(startDeg) ? startDeg : 0;
    const safeDelta = Number.isFinite(deltaX) ? deltaX : 0;
    return clampAngleDegrees(safeStart + safeDelta * sensitivity);
}

export function computeCompactGizmoRadius(maxHalfAxis: number, halfDiag: number): number {
    const safeHalf = Number.isFinite(maxHalfAxis) ? Math.max(0, maxHalfAxis) : 0;
    const safeDiag = Number.isFinite(halfDiag) ? Math.max(0, halfDiag) : 0;
    return Math.max(0.09, Math.min(0.18, Math.max(safeHalf * 1.05, safeDiag * 0.70) * 0.25));
}

export function computeGizmoVisibility(input: IGizmoVisibilityInput): IGizmoVisibilityState {
    const showRotationCircles = input.gizmoFlagEnabled && input.axesEnabled && input.hasModel;
    return {
        showOriginArrows: input.axesEnabled,
        showRotationCircles,
    };
}

/**
 * Builds the 3x3 rotation matrix R = Rz(z) * Ry(y) * Rx(x) in row-major order,
 * matching Mesh._rotateMesh and voxel_rotate.ts buildRotationMatrix.
 */
export function buildEulerRotationMat3(rot: IRotationAngles): [
    number, number, number,
    number, number, number,
    number, number, number,
] {
    const cosa = Math.cos(rot.z * DEG_TO_RAD);
    const sina = Math.sin(rot.z * DEG_TO_RAD);
    const cosb = Math.cos(rot.y * DEG_TO_RAD);
    const sinb = Math.sin(rot.y * DEG_TO_RAD);
    const cosc = Math.cos(rot.x * DEG_TO_RAD);
    const sinc = Math.sin(rot.x * DEG_TO_RAD);

    return [
        cosa * cosb,
        cosa * sinb * sinc - sina * cosc,
        cosa * sinb * cosc + sina * sinc,
        sina * cosb,
        sina * sinb * sinc + cosa * cosc,
        sina * sinb * cosc - cosa * sinc,
        -sinb,
        cosb * sinc,
        cosb * cosc,
    ];
}

/**
 * Builds a WebGL column-major 4x4 matrix for Rz(z) * Ry(y) * Rx(x).
 */
export function buildEulerRotationMat4(rot: IRotationAngles): Float32Array {
    const r = buildEulerRotationMat3(rot);
    return new Float32Array([
        r[0], r[3], r[6], 0,
        r[1], r[4], r[7], 0,
        r[2], r[5], r[8], 0,
        0, 0, 0, 1,
    ]);
}

/**
 * Builds the WebGL column-major 4x4 matrix M = T(pivot) * R(target) * R(applied)^T * T(-pivot)
 * so a mesh already baked with `applied` rotation rigidly previews `target` rotation.
 */
export function buildPreviewDeltaMat4(
    target: IRotationAngles,
    applied: IRotationAngles,
    pivot: { x: number; y: number; z: number },
): Float32Array {
    const rt = buildEulerRotationMat3(target);
    const ra = buildEulerRotationMat3(applied);

    // D = Rt * Ra^T
    const d00 = rt[0] * ra[0] + rt[1] * ra[1] + rt[2] * ra[2];
    const d01 = rt[0] * ra[3] + rt[1] * ra[4] + rt[2] * ra[5];
    const d02 = rt[0] * ra[6] + rt[1] * ra[7] + rt[2] * ra[8];

    const d10 = rt[3] * ra[0] + rt[4] * ra[1] + rt[5] * ra[2];
    const d11 = rt[3] * ra[3] + rt[4] * ra[4] + rt[5] * ra[5];
    const d12 = rt[3] * ra[6] + rt[4] * ra[7] + rt[5] * ra[8];

    const d20 = rt[6] * ra[0] + rt[7] * ra[1] + rt[8] * ra[2];
    const d21 = rt[6] * ra[3] + rt[7] * ra[4] + rt[8] * ra[5];
    const d22 = rt[6] * ra[6] + rt[7] * ra[7] + rt[8] * ra[8];

    const px = pivot.x;
    const py = pivot.y;
    const pz = pivot.z;

    const tx = px - (d00 * px + d01 * py + d02 * pz);
    const ty = py - (d10 * px + d11 * py + d12 * pz);
    const tz = pz - (d20 * px + d21 * py + d22 * pz);

    return new Float32Array([
        d00, d10, d20, 0,
        d01, d11, d21, 0,
        d02, d12, d22, 0,
        tx, ty, tz, 1,
    ]);
}

export function distancePointToSegment2D(
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
): { dist: number; t: number } {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-8) {
        return { dist: Math.hypot(px - x1, py - y1), t: 0 };
    }
    const rawT = ((px - x1) * dx + (py - y1) * dy) / lenSq;
    const t = Math.max(0, Math.min(1, rawT));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;
    return {
        dist: Math.hypot(px - projX, py - projY),
        t,
    };
}

export function projectWorldToScreen(
    worldPos: { x: number; y: number; z: number },
    worldViewProj: ArrayLike<number>,
    width: number,
    height: number,
): { x: number; y: number; ndcZ: number } | null {
    const x = worldPos.x;
    const y = worldPos.y;
    const z = worldPos.z;

    const cx = worldViewProj[0] * x + worldViewProj[4] * y + worldViewProj[8] * z + worldViewProj[12];
    const cy = worldViewProj[1] * x + worldViewProj[5] * y + worldViewProj[9] * z + worldViewProj[13];
    const cz = worldViewProj[2] * x + worldViewProj[6] * y + worldViewProj[10] * z + worldViewProj[14];
    const cw = worldViewProj[3] * x + worldViewProj[7] * y + worldViewProj[11] * z + worldViewProj[15];

    if (cw <= 1e-5) {
        return null;
    }

    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const ndcZ = cz / cw;

    return {
        x: (ndcX * 0.5 + 0.5) * width,
        y: (-ndcY * 0.5 + 0.5) * height,
        ndcZ,
    };
}

function getCircleBasis(axis: TRotationAxis): { u: Vector3; v: Vector3 } {
    switch (axis) {
        case 'x':
            return { u: new Vector3(0, 1, 0), v: new Vector3(0, 0, 1) };
        case 'y':
            return { u: new Vector3(0, 0, 1), v: new Vector3(1, 0, 0) };
        case 'z':
            return { u: new Vector3(1, 0, 0), v: new Vector3(0, 1, 0) };
    }
}

export function hitTestRotationCircles(params: {
    mouseX: number;
    mouseY: number;
    canvasWidth: number;
    canvasHeight: number;
    worldViewProj: ArrayLike<number>;
    pivot: Vector3;
    radius: number;
    hitThresholdPx?: number;
    steps?: number;
}): ICircleHitResult | null {
    const {
        mouseX,
        mouseY,
        canvasWidth,
        canvasHeight,
        worldViewProj,
        pivot,
        radius,
        hitThresholdPx = 12,
        steps = 72,
    } = params;

    if (canvasWidth <= 0 || canvasHeight <= 0 || radius <= 0) {
        return null;
    }

    const candidates: ICircleHitResult[] = [];
    const axes: TRotationAxis[] = ['x', 'y', 'z'];

    for (const axis of axes) {
        const { u, v } = getCircleBasis(axis);
        const worldPts: Vector3[] = new Array(steps);
        const screenPts: Array<{ x: number; y: number; ndcZ: number } | null> = new Array(steps);

        for (let i = 0; i < steps; ++i) {
            const theta = (i / steps) * Math.PI * 2;
            const cosT = Math.cos(theta) * radius;
            const sinT = Math.sin(theta) * radius;
            const wp = new Vector3(
                pivot.x + u.x * cosT + v.x * sinT,
                pivot.y + u.y * cosT + v.y * sinT,
                pivot.z + u.z * cosT + v.z * sinT,
            );
            worldPts[i] = wp;
            screenPts[i] = projectWorldToScreen(wp, worldViewProj, canvasWidth, canvasHeight);
        }

        let bestForAxis: ICircleHitResult | null = null;
        for (let i = 0; i < steps; ++i) {
            const j = (i + 1) % steps;
            const s0 = screenPts[i];
            const s1 = screenPts[j];
            if (!s0 || !s1) {
                continue;
            }
            const { dist, t } = distancePointToSegment2D(mouseX, mouseY, s0.x, s0.y, s1.x, s1.y);
            if (dist <= hitThresholdPx) {
                const ndcZ = s0.ndcZ + (s1.ndcZ - s0.ndcZ) * t;
                if (!bestForAxis || dist < bestForAxis.distPx) {
                    const p0 = worldPts[i];
                    const p1 = worldPts[j];
                    const hitWorldPoint = new Vector3(
                        p0.x + (p1.x - p0.x) * t,
                        p0.y + (p1.y - p0.y) * t,
                        p0.z + (p1.z - p0.z) * t,
                    );
                    bestForAxis = {
                        axis,
                        hitWorldPoint,
                        ndcZ,
                        distPx: dist,
                    };
                }
            }
        }

        if (bestForAxis) {
            candidates.push(bestForAxis);
        }
    }

    if (candidates.length === 0) {
        return null;
    }

    let minDist = Infinity;
    for (const c of candidates) {
        if (c.distPx < minDist) {
            minDist = c.distPx;
        }
    }

    // Among rings essentially overlapping at the cursor, pick the front-most one.
    const nearBest = candidates.filter((c) => c.distPx <= minDist + 5);
    nearBest.sort((a, b) => a.ndcZ - b.ndcZ || a.distPx - b.distPx);
    return nearBest[0];
}

function intersectRayWithPlane(
    rayOrigin: Vector3,
    rayDir: Vector3,
    planePoint: Vector3,
    planeNormal: Vector3,
): Vector3 | null {
    const denom = Vector3.dot(rayDir, planeNormal);
    if (Math.abs(denom) <= 0.38) {
        return null;
    }
    const t = Vector3.dot(Vector3.sub(planePoint, rayOrigin), planeNormal) / denom;
    if (t <= 0) {
        return null;
    }
    return new Vector3(
        rayOrigin.x + rayDir.x * t,
        rayOrigin.y + rayDir.y * t,
        rayOrigin.z + rayDir.z * t,
    );
}

/**
 * Computes an incremental rotation delta (in degrees) for dragging a gizmo circle.
 * Uses ray-plane angular tracking when not edge-on, and falls back smoothly to
 * screen-space tangent projection when viewing the circle near edge-on.
 */
export function computeRingDragStepDegrees(params: {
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
}): number {
    const {
        axis,
        pivot,
        hitWorldPoint,
        prevRay,
        currRay,
        prevMousePx,
        currMousePx,
        worldViewProj,
        canvasWidth,
        canvasHeight,
    } = params;

    const axisNormal = AXIS_NORMALS[axis];
    const pPrev = intersectRayWithPlane(prevRay.origin, prevRay.dir, pivot, axisNormal);
    const pCurr = intersectRayWithPlane(currRay.origin, currRay.dir, pivot, axisNormal);

    if (pPrev && pCurr) {
        const vPrev = Vector3.sub(pPrev, pivot);
        const vCurr = Vector3.sub(pCurr, pivot);
        if (vPrev.magnitude() > 1e-4 && vCurr.magnitude() > 1e-4) {
            vPrev.normalise();
            vCurr.normalise();
            const cross = Vector3.cross(vPrev, vCurr);
            const sinA = Vector3.dot(cross, axisNormal);
            const cosA = Vector3.dot(vPrev, vCurr);
            const deltaDeg = Math.atan2(sinA, cosA) * (180 / Math.PI);
            if (Number.isFinite(deltaDeg)) {
                return Math.max(-45, Math.min(45, deltaDeg));
            }
        }
    }

    // Edge-on fallback: project positive tangent at hit point to 2D screen space
    const radial = Vector3.sub(hitWorldPoint, pivot);
    if (radial.magnitude() <= 1e-5) {
        return (currMousePx.x - prevMousePx.x) * 0.75;
    }
    radial.normalise();
    const tangent = Vector3.cross(axisNormal, radial).normalise();
    const s0 = projectWorldToScreen(hitWorldPoint, worldViewProj, canvasWidth, canvasHeight);
    const s1 = projectWorldToScreen(
        new Vector3(hitWorldPoint.x + tangent.x * 0.1, hitWorldPoint.y + tangent.y * 0.1, hitWorldPoint.z + tangent.z * 0.1),
        worldViewProj,
        canvasWidth,
        canvasHeight,
    );

    if (!s0 || !s1) {
        return (currMousePx.x - prevMousePx.x) * 0.75;
    }

    const tx = s1.x - s0.x;
    const ty = s1.y - s0.y;
    const tLen = Math.hypot(tx, ty);
    if (tLen <= 1e-5) {
        return (currMousePx.x - prevMousePx.x) * 0.75;
    }

    const ux = tx / tLen;
    const uy = ty / tLen;
    const dx = currMousePx.x - prevMousePx.x;
    const dy = currMousePx.y - prevMousePx.y;
    return (dx * ux + dy * uy) * 0.85;
}
