import { ASSERT } from './util/error_util';
import { Vector3 } from './vector';

const EPSILON = 0.0000001;

/* eslint-disable */
export enum Axes {
    x, y, z,
}
/* eslint-enable */

export function axesToDirection(axis: Axes) {
    if (axis === Axes.x) {
        return new Vector3(1, 0, 0);
    }
    if (axis === Axes.y) {
        return new Vector3(0, 1, 0);
    }
    if (axis === Axes.z) {
        return new Vector3(0, 0, 1);
    }
    ASSERT(false);
}

export interface Ray {
    origin: Vector3,
    axis: Axes
}

export function rayIntersectTriangle(ray: Ray, v0: Vector3, v1: Vector3, v2: Vector3): (Vector3 | undefined) {
    const edge1 = Vector3.sub(v1, v0);
    const edge2 = Vector3.sub(v2, v0);

    const rayDirection = axesToDirection(ray.axis);
    const h = Vector3.cross(rayDirection, edge2);
    const a = Vector3.dot(edge1, h);

    if (a > -EPSILON && a < EPSILON) {
        return; // Ray is parallel to triangle
    }

    const f = 1.0 / a;
    const s = Vector3.sub(ray.origin, v0);
    const u = f * Vector3.dot(s, h);

    if (u < 0.0 || u > 1.0) {
        return;
    }

    const q = Vector3.cross(s, edge1);
    const v = f * Vector3.dot(rayDirection, q);

    if (v < 0.0 || u + v > 1.0) {
        return;
    }

    const t = f * Vector3.dot(edge2, q);

    if (t > EPSILON) {
        return Vector3.add(ray.origin, Vector3.mulScalar(rayDirection, t));
    }
}

/**
 * Zero-allocation Möller-Trumbore intersection test for a positive axis-aligned ray
 * starting at (ox, oy, oz) pointing along +X (0), +Y (1), or +Z (2).
 * Returns the hit coordinate along `axis` (`NaN` if no hit or t <= EPSILON).
 */
export function rayIntersectAxisCoords(
    ox: number,
    oy: number,
    oz: number,
    axis: Axes,
    v0x: number,
    v0y: number,
    v0z: number,
    v1x: number,
    v1y: number,
    v1z: number,
    v2x: number,
    v2y: number,
    v2z: number,
): number {
    const e1x = v1x - v0x;
    const e1y = v1y - v0y;
    const e1z = v1z - v0z;
    const e2x = v2x - v0x;
    const e2y = v2y - v0y;
    const e2z = v2z - v0z;

    const sx = ox - v0x;
    const sy = oy - v0y;
    const sz = oz - v0z;

    if (axis === Axes.x) {
        const hy = -e2z;
        const hz = e2y;
        const a = e1y * hy + e1z * hz;
        if (a > -EPSILON && a < EPSILON) return NaN;
        const f = 1.0 / a;
        const u = f * (sy * hy + sz * hz);
        if (u < 0.0 || u > 1.0) return NaN;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = f * qx;
        if (v < 0.0 || u + v > 1.0) return NaN;
        const t = f * (e2x * qx + e2y * qy + e2z * qz);
        return t > EPSILON ? ox + t : NaN;
    }

    if (axis === Axes.y) {
        const hx = e2z;
        const hz = -e2x;
        const a = e1x * hx + e1z * hz;
        if (a > -EPSILON && a < EPSILON) return NaN;
        const f = 1.0 / a;
        const u = f * (sx * hx + sz * hz);
        if (u < 0.0 || u > 1.0) return NaN;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = f * qy;
        if (v < 0.0 || u + v > 1.0) return NaN;
        const t = f * (e2x * qx + e2y * qy + e2z * qz);
        return t > EPSILON ? oy + t : NaN;
    }

    const hx = -e2y;
    const hy = e2x;
    const a = e1x * hx + e1y * hy;
    if (a > -EPSILON && a < EPSILON) return NaN;
    const f = 1.0 / a;
    const u = f * (sx * hx + sy * hy);
    if (u < 0.0 || u > 1.0) return NaN;
    const qx = sy * e1z - sz * e1y;
    const qy = sz * e1x - sx * e1z;
    const qz = sx * e1y - sy * e1x;
    const v = f * qz;
    if (v < 0.0 || u + v > 1.0) return NaN;
    const t = f * (e2x * qx + e2y * qy + e2z * qz);
    return t > EPSILON ? oz + t : NaN;
}

