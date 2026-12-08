import { Axes, rayIntersectAxisCoords } from '../ray';

export interface IVoxelRayMesh {
    getTriangleCount(): number;
    getVertices(triIndex: number): {
        v0: { x: number; y: number; z: number };
        v1: { x: number; y: number; z: number };
        v2: { x: number; y: number; z: number };
    };
}

const AABB_PAD = 1e-5;
const RAY_EPS = 1e-7;
const MAX_LEAF_TRIS = 8;
const MAX_DEPTH = 48;

/**
 * High-speed flat typed-array BVH tailored for orthographic scanline rays
 * along +X/+Y/+Z (and top-hit -Y columns for heightmap relief).
 * Zero object allocations during ray traversal.
 */
export class VoxelRayBvh {
    private readonly _numTris: number;
    // Per-triangle packed vertices: [v0x,v0y,v0z, v1x,v1y,v1z, v2x,v2y,v2z] indexed by original triIndex * 9
    private readonly _verts: Float64Array;
    // Per-triangle bounding boxes & centroids
    private readonly _triMinX: Float64Array;
    private readonly _triMaxX: Float64Array;
    private readonly _triMinY: Float64Array;
    private readonly _triMaxY: Float64Array;
    private readonly _triMinZ: Float64Array;
    private readonly _triMaxZ: Float64Array;
    private readonly _triOrder: Int32Array;

    // Flat BVH node arrays
    private _nodeCount = 0;
    private readonly _nodeMinX: Float64Array;
    private readonly _nodeMaxX: Float64Array;
    private readonly _nodeMinY: Float64Array;
    private readonly _nodeMaxY: Float64Array;
    private readonly _nodeMinZ: Float64Array;
    private readonly _nodeMaxZ: Float64Array;
    private readonly _nodeLeft: Int32Array;
    private readonly _nodeRight: Int32Array;
    private readonly _nodeTriStart: Int32Array;
    private readonly _nodeTriCount: Int32Array;

    // Reusable per-ray output & stack buffers (zero per-ray allocations)
    private readonly _stack = new Int32Array(256);
    public hitTris = new Int32Array(256);
    public hitCoords = new Float64Array(256);

    public constructor(mesh: IVoxelRayMesh) {
        const numTris = mesh.getTriangleCount();
        this._numTris = numTris;
        this._verts = new Float64Array(numTris * 9);
        this._triMinX = new Float64Array(numTris);
        this._triMaxX = new Float64Array(numTris);
        this._triMinY = new Float64Array(numTris);
        this._triMaxY = new Float64Array(numTris);
        this._triMinZ = new Float64Array(numTris);
        this._triMaxZ = new Float64Array(numTris);
        this._triOrder = new Int32Array(numTris);

        for (let i = 0; i < numTris; ++i) {
            const pos = mesh.getVertices(i);
            const v0 = pos.v0;
            const v1 = pos.v1;
            const v2 = pos.v2;
            const base = i * 9;
            this._verts[base + 0] = v0.x;
            this._verts[base + 1] = v0.y;
            this._verts[base + 2] = v0.z;
            this._verts[base + 3] = v1.x;
            this._verts[base + 4] = v1.y;
            this._verts[base + 5] = v1.z;
            this._verts[base + 6] = v2.x;
            this._verts[base + 7] = v2.y;
            this._verts[base + 8] = v2.z;

            this._triMinX[i] = Math.min(v0.x, v1.x, v2.x);
            this._triMaxX[i] = Math.max(v0.x, v1.x, v2.x);
            this._triMinY[i] = Math.min(v0.y, v1.y, v2.y);
            this._triMaxY[i] = Math.max(v0.y, v1.y, v2.y);
            this._triMinZ[i] = Math.min(v0.z, v1.z, v2.z);
            this._triMaxZ[i] = Math.max(v0.z, v1.z, v2.z);
            this._triOrder[i] = i;
        }

        const maxNodes = Math.max(1, numTris * 2);
        this._nodeMinX = new Float64Array(maxNodes);
        this._nodeMaxX = new Float64Array(maxNodes);
        this._nodeMinY = new Float64Array(maxNodes);
        this._nodeMaxY = new Float64Array(maxNodes);
        this._nodeMinZ = new Float64Array(maxNodes);
        this._nodeMaxZ = new Float64Array(maxNodes);
        this._nodeLeft = new Int32Array(maxNodes);
        this._nodeRight = new Int32Array(maxNodes);
        this._nodeTriStart = new Int32Array(maxNodes);
        this._nodeTriCount = new Int32Array(maxNodes);

        if (numTris > 0) {
            this._buildNode(0, numTris, 0);
        }
    }

    private _buildNode(start: number, end: number, depth: number): number {
        const nodeIdx = this._nodeCount++;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        let cMinX = Infinity;
        let cMaxX = -Infinity;
        let cMinY = Infinity;
        let cMaxY = -Infinity;
        let cMinZ = Infinity;
        let cMaxZ = -Infinity;

        const order = this._triOrder;
        for (let i = start; i < end; ++i) {
            const t = order[i];
            const tMinX = this._triMinX[t];
            const tMaxX = this._triMaxX[t];
            const tMinY = this._triMinY[t];
            const tMaxY = this._triMaxY[t];
            const tMinZ = this._triMinZ[t];
            const tMaxZ = this._triMaxZ[t];

            if (tMinX < minX) minX = tMinX;
            if (tMaxX > maxX) maxX = tMaxX;
            if (tMinY < minY) minY = tMinY;
            if (tMaxY > maxY) maxY = tMaxY;
            if (tMinZ < minZ) minZ = tMinZ;
            if (tMaxZ > maxZ) maxZ = tMaxZ;

            const cx = (tMinX + tMaxX) * 0.5;
            const cy = (tMinY + tMaxY) * 0.5;
            const cz = (tMinZ + tMaxZ) * 0.5;
            if (cx < cMinX) cMinX = cx;
            if (cx > cMaxX) cMaxX = cx;
            if (cy < cMinY) cMinY = cy;
            if (cy > cMaxY) cMaxY = cy;
            if (cz < cMinZ) cMinZ = cz;
            if (cz > cMaxZ) cMaxZ = cz;
        }

        this._nodeMinX[nodeIdx] = minX;
        this._nodeMaxX[nodeIdx] = maxX;
        this._nodeMinY[nodeIdx] = minY;
        this._nodeMaxY[nodeIdx] = maxY;
        this._nodeMinZ[nodeIdx] = minZ;
        this._nodeMaxZ[nodeIdx] = maxZ;

        const count = end - start;
        const extX = cMaxX - cMinX;
        const extY = cMaxY - cMinY;
        const extZ = cMaxZ - cMinZ;

        if (count <= MAX_LEAF_TRIS || depth >= MAX_DEPTH || (extX <= 1e-9 && extY <= 1e-9 && extZ <= 1e-9)) {
            this._nodeLeft[nodeIdx] = -1;
            this._nodeRight[nodeIdx] = -1;
            this._nodeTriStart[nodeIdx] = start;
            this._nodeTriCount[nodeIdx] = count;
            return nodeIdx;
        }

        let axis = 0;
        let splitVal = (cMinX + cMaxX) * 0.5;
        if (extY > extX && extY >= extZ) {
            axis = 1;
            splitVal = (cMinY + cMaxY) * 0.5;
        } else if (extZ > extX && extZ > extY) {
            axis = 2;
            splitVal = (cMinZ + cMaxZ) * 0.5;
        }

        const cMin = axis === 0 ? this._triMinX : (axis === 1 ? this._triMinY : this._triMinZ);
        const cMax = axis === 0 ? this._triMaxX : (axis === 1 ? this._triMaxY : this._triMaxZ);

        let mid = start;
        for (let i = start; i < end; ++i) {
            const t = order[i];
            if ((cMin[t] + cMax[t]) * 0.5 < splitVal) {
                const tmp = order[mid];
                order[mid] = t;
                order[i] = tmp;
                ++mid;
            }
        }

        if (mid === start || mid === end) {
            mid = (start + end) >>> 1;
        }

        this._nodeTriStart[nodeIdx] = 0;
        this._nodeTriCount[nodeIdx] = 0;
        this._nodeLeft[nodeIdx] = this._buildNode(start, mid, depth + 1);
        this._nodeRight[nodeIdx] = this._buildNode(mid, end, depth + 1);
        return nodeIdx;
    }

    private _pushHit(hitCount: number, triIndex: number, hitCoord: number): number {
        if (hitCount >= this.hitTris.length) {
            const nextCap = this.hitTris.length * 2;
            const nextTris = new Int32Array(nextCap);
            nextTris.set(this.hitTris);
            this.hitTris = nextTris;
            const nextCoords = new Float64Array(nextCap);
            nextCoords.set(this.hitCoords);
            this.hitCoords = nextCoords;
        }
        this.hitTris[hitCount] = triIndex;
        this.hitCoords[hitCount] = hitCoord;
        return hitCount + 1;
    }

    /**
     * Intersects a ray starting at `(ox, oy, oz)` moving in the positive `axis` direction.
     * Results are stored in `this.hitTris[0..hitCount-1]` and `this.hitCoords[0..hitCount-1]`.
     */
    public intersectPositiveAxisRay(ox: number, oy: number, oz: number, axis: Axes): number {
        if (this._numTris === 0) {
            return 0;
        }

        let hitCount = 0;
        let sp = 0;
        const stack = this._stack;
        stack[sp++] = 0;

        const verts = this._verts;
        const order = this._triOrder;
        const nMinX = this._nodeMinX;
        const nMaxX = this._nodeMaxX;
        const nMinY = this._nodeMinY;
        const nMaxY = this._nodeMaxY;
        const nMinZ = this._nodeMinZ;
        const nMaxZ = this._nodeMaxZ;
        const nLeft = this._nodeLeft;
        const nRight = this._nodeRight;
        const nStart = this._nodeTriStart;
        const nCount = this._nodeTriCount;

        if (axis === Axes.x) {
            while (sp > 0) {
                const node = stack[--sp];
                if (
                    ox > nMaxX[node] + AABB_PAD ||
                    oy < nMinY[node] - AABB_PAD || oy > nMaxY[node] + AABB_PAD ||
                    oz < nMinZ[node] - AABB_PAD || oz > nMaxZ[node] + AABB_PAD
                ) {
                    continue;
                }
                const left = nLeft[node];
                if (left >= 0) {
                    stack[sp++] = left;
                    stack[sp++] = nRight[node];
                } else {
                    const start = nStart[node];
                    const end = start + nCount[node];
                    for (let i = start; i < end; ++i) {
                        const triIdx = order[i];
                        if (
                            ox > this._triMaxX[triIdx] + AABB_PAD ||
                            oy < this._triMinY[triIdx] - AABB_PAD || oy > this._triMaxY[triIdx] + AABB_PAD ||
                            oz < this._triMinZ[triIdx] - AABB_PAD || oz > this._triMaxZ[triIdx] + AABB_PAD
                        ) {
                            continue;
                        }
                        const b = triIdx * 9;
                        const hitX = rayIntersectAxisCoords(
                            ox, oy, oz, Axes.x,
                            verts[b + 0], verts[b + 1], verts[b + 2],
                            verts[b + 3], verts[b + 4], verts[b + 5],
                            verts[b + 6], verts[b + 7], verts[b + 8],
                        );
                        if (!Number.isNaN(hitX)) {
                            hitCount = this._pushHit(hitCount, triIdx, hitX);
                        }
                    }
                }
            }
            return hitCount;
        }

        if (axis === Axes.y) {
            while (sp > 0) {
                const node = stack[--sp];
                if (
                    oy > nMaxY[node] + AABB_PAD ||
                    ox < nMinX[node] - AABB_PAD || ox > nMaxX[node] + AABB_PAD ||
                    oz < nMinZ[node] - AABB_PAD || oz > nMaxZ[node] + AABB_PAD
                ) {
                    continue;
                }
                const left = nLeft[node];
                if (left >= 0) {
                    stack[sp++] = left;
                    stack[sp++] = nRight[node];
                } else {
                    const start = nStart[node];
                    const end = start + nCount[node];
                    for (let i = start; i < end; ++i) {
                        const triIdx = order[i];
                        if (
                            oy > this._triMaxY[triIdx] + AABB_PAD ||
                            ox < this._triMinX[triIdx] - AABB_PAD || ox > this._triMaxX[triIdx] + AABB_PAD ||
                            oz < this._triMinZ[triIdx] - AABB_PAD || oz > this._triMaxZ[triIdx] + AABB_PAD
                        ) {
                            continue;
                        }
                        const b = triIdx * 9;
                        const hitY = rayIntersectAxisCoords(
                            ox, oy, oz, Axes.y,
                            verts[b + 0], verts[b + 1], verts[b + 2],
                            verts[b + 3], verts[b + 4], verts[b + 5],
                            verts[b + 6], verts[b + 7], verts[b + 8],
                        );
                        if (!Number.isNaN(hitY)) {
                            hitCount = this._pushHit(hitCount, triIdx, hitY);
                        }
                    }
                }
            }
            return hitCount;
        }

        while (sp > 0) {
            const node = stack[--sp];
            if (
                oz > nMaxZ[node] + AABB_PAD ||
                ox < nMinX[node] - AABB_PAD || ox > nMaxX[node] + AABB_PAD ||
                oy < nMinY[node] - AABB_PAD || oy > nMaxY[node] + AABB_PAD
            ) {
                continue;
            }
            const left = nLeft[node];
            if (left >= 0) {
                stack[sp++] = left;
                stack[sp++] = nRight[node];
            } else {
                const start = nStart[node];
                const end = start + nCount[node];
                for (let i = start; i < end; ++i) {
                    const triIdx = order[i];
                    if (
                        oz > this._triMaxZ[triIdx] + AABB_PAD ||
                        ox < this._triMinX[triIdx] - AABB_PAD || ox > this._triMaxX[triIdx] + AABB_PAD ||
                        oy < this._triMinY[triIdx] - AABB_PAD || oy > this._triMaxY[triIdx] + AABB_PAD
                    ) {
                        continue;
                    }
                    const b = triIdx * 9;
                    const hitZ = rayIntersectAxisCoords(
                        ox, oy, oz, Axes.z,
                        verts[b + 0], verts[b + 1], verts[b + 2],
                        verts[b + 3], verts[b + 4], verts[b + 5],
                        verts[b + 6], verts[b + 7], verts[b + 8],
                    );
                    if (!Number.isNaN(hitZ)) {
                        hitCount = this._pushHit(hitCount, triIdx, hitZ);
                    }
                }
            }
        }
        return hitCount;
    }

    /**
     * Casts a downward ray `(gx, startY, gz)` in direction `(0, -1, 0)` and returns the
     * uppermost hit `(triIndex, y)` using max-Y branch ordering & subtree pruning.
     */
    public intersectDownwardYRayTopHit(
        gx: number,
        startY: number,
        gz: number,
        outHit: { triIndex: number; y: number },
    ): boolean {
        if (this._numTris === 0) {
            return false;
        }

        let bestY = -Infinity;
        let bestTri = -1;
        let sp = 0;
        const stack = this._stack;
        stack[sp++] = 0;

        const verts = this._verts;
        const order = this._triOrder;
        const nMinX = this._nodeMinX;
        const nMaxX = this._nodeMaxX;
        const nMinY = this._nodeMinY;
        const nMaxY = this._nodeMaxY;
        const nMinZ = this._nodeMinZ;
        const nMaxZ = this._nodeMaxZ;
        const nLeft = this._nodeLeft;
        const nRight = this._nodeRight;
        const nStart = this._nodeTriStart;
        const nCount = this._nodeTriCount;

        while (sp > 0) {
            const node = stack[--sp];
            if (
                nMaxY[node] <= bestY ||
                startY < nMinY[node] - AABB_PAD ||
                gx < nMinX[node] - AABB_PAD || gx > nMaxX[node] + AABB_PAD ||
                gz < nMinZ[node] - AABB_PAD || gz > nMaxZ[node] + AABB_PAD
            ) {
                continue;
            }
            const left = nLeft[node];
            if (left >= 0) {
                const right = nRight[node];
                // Push lower maxY first so higher maxY pops first for faster bestY pruning
                if (nMaxY[left] >= nMaxY[right]) {
                    stack[sp++] = right;
                    stack[sp++] = left;
                } else {
                    stack[sp++] = left;
                    stack[sp++] = right;
                }
            } else {
                const start = nStart[node];
                const end = start + nCount[node];
                for (let i = start; i < end; ++i) {
                    const triIdx = order[i];
                    if (
                        this._triMaxY[triIdx] <= bestY ||
                        startY < this._triMinY[triIdx] - AABB_PAD ||
                        gx < this._triMinX[triIdx] - AABB_PAD || gx > this._triMaxX[triIdx] + AABB_PAD ||
                        gz < this._triMinZ[triIdx] - AABB_PAD || gz > this._triMaxZ[triIdx] + AABB_PAD
                    ) {
                        continue;
                    }
                    const b = triIdx * 9;
                    const v0x = verts[b + 0];
                    const v0y = verts[b + 1];
                    const v0z = verts[b + 2];
                    const e1x = verts[b + 3] - v0x;
                    const e1y = verts[b + 4] - v0y;
                    const e1z = verts[b + 5] - v0z;
                    const e2x = verts[b + 6] - v0x;
                    const e2y = verts[b + 7] - v0y;
                    const e2z = verts[b + 8] - v0z;

                    // Ray dir = (0, -1, 0) => h = d x e2 = (-e2z, 0, e2x)
                    const a = -e1x * e2z + e1z * e2x;
                    if (a > -RAY_EPS && a < RAY_EPS) continue;
                    const f = 1.0 / a;
                    const sx = gx - v0x;
                    const sy = startY - v0y;
                    const sz = gz - v0z;
                    const u = f * (-sx * e2z + sz * e2x);
                    if (u < 0.0 || u > 1.0) continue;
                    const qx = sy * e1z - sz * e1y;
                    const qy = sz * e1x - sx * e1z;
                    const qz = sx * e1y - sy * e1x;
                    const v = f * (-qy);
                    if (v < 0.0 || u + v > 1.0) continue;
                    const t = f * (e2x * qx + e2y * qy + e2z * qz);
                    if (t > RAY_EPS) {
                        const hitY = startY - t;
                        if (hitY > bestY) {
                            bestY = hitY;
                            bestTri = triIdx;
                        }
                    }
                }
            }
        }

        if (bestTri === -1) {
            return false;
        }
        outHit.triIndex = bestTri;
        outHit.y = bestY;
        return true;
    }
}
