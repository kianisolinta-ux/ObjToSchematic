import { clampDelightBrightness, delightRgb } from './scene_lights';

export type TDelightAlgorithm = 'fast' | 'retinex' | 'intrinsic';

export interface IDelightGeometryInput {
    /** Packed triangle world positions: length = numTris * 9 */
    positions: Float32Array | Float64Array;
    /** Packed triangle vertex normals (normalized): length = numTris * 9 */
    normals: Float32Array | Float64Array;
    /** Packed triangle UVs: length = numTris * 6 */
    uvs: Float32Array | Float64Array;
    /** Number of triangles belonging to this material (0..numTris-1) */
    materialTriIndices?: Int32Array | number[];
    /** Optional global bounds diagonal override */
    boundsDiag?: number;
}

export interface IDelightOptions {
    algorithm: TDelightAlgorithm;
    /** 0..1 overall delight strength (default 0.85) */
    strength?: number;
    /** 0..1 specular glare removal strength (default 0.75) */
    specularRemoval?: number;
    /** 0..1 shadow/AO lifting strength (default 0.75) */
    shadowLift?: number;
    /** Hemisphere rays per texel for intrinsic AO (4..64, default 16) */
    aoRays?: number;
    /** Optional post brightness offset in [-0.75, 0.75] */
    brightnessOffset?: number;
    /** Progress callback in [0, 1] */
    onProgress?: (ratio: number) => void;
}

export interface IDelightResult {
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    algorithm: TDelightAlgorithm;
    specularPixelsFixed: number;
    meanIlluminationGain: number;
    fittedLightDir?: [number, number, number];
    fittedAoStrength?: number;
    durationMs: number;
}

const EPS = 1e-5;
const RAY_EPS = 1e-6;
const MAX_BVH_LEAF = 6;
const MAX_BVH_DEPTH = 40;

function clamp01(v: number): number {
    return v <= 0 ? 0 : (v >= 1 ? 1 : v);
}

function clamp(v: number, lo: number, hi: number): number {
    return v <= lo ? lo : (v >= hi ? hi : v);
}

export function srgbToLinear(c: number): number {
    const x = clamp01(c);
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
    const x = clamp01(c);
    return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1.0 / 2.4) - 0.055;
}

function linearLuma(r: number, g: number, b: number): number {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function computeSaturation(r: number, g: number, b: number): number {
    const maxC = Math.max(r, g, b);
    if (maxC <= EPS) return 0;
    const minC = Math.min(r, g, b);
    return (maxC - minC) / maxC;
}

/**
 * Compact general-purpose 3D BVH supporting arbitrary ray directions
 * for hemisphere Ambient Occlusion raycasting on AI/photogrammetry meshes.
 */
class GeneralRayBvh {
    private readonly _verts: Float64Array;
    private readonly _triMinX: Float64Array;
    private readonly _triMaxX: Float64Array;
    private readonly _triMinY: Float64Array;
    private readonly _triMaxY: Float64Array;
    private readonly _triMinZ: Float64Array;
    private readonly _triMaxZ: Float64Array;
    private readonly _triOrder: Int32Array;

    private _nodeCount = 0;
    private readonly _nodeMinX: Float64Array;
    private readonly _nodeMaxX: Float64Array;
    private readonly _nodeMinY: Float64Array;
    private readonly _nodeMaxY: Float64Array;
    private readonly _nodeMinZ: Float64Array;
    private readonly _nodeMaxZ: Float64Array;
    private readonly _nodeLeft: Int32Array;
    private readonly _nodeRight: Int32Array;
    private readonly _nodeStart: Int32Array;
    private readonly _nodeCountArr: Int32Array;
    private readonly _stack = new Int32Array(256);

    public readonly diag: number;

    constructor(positions: Float32Array | Float64Array) {
        const numTris = Math.floor(positions.length / 9);
        this._verts = new Float64Array(numTris * 9);
        this._triMinX = new Float64Array(numTris);
        this._triMaxX = new Float64Array(numTris);
        this._triMinY = new Float64Array(numTris);
        this._triMaxY = new Float64Array(numTris);
        this._triMinZ = new Float64Array(numTris);
        this._triMaxZ = new Float64Array(numTris);
        this._triOrder = new Int32Array(numTris);

        let gMinX = Infinity;
        let gMaxX = -Infinity;
        let gMinY = Infinity;
        let gMaxY = -Infinity;
        let gMinZ = Infinity;
        let gMaxZ = -Infinity;

        for (let i = 0; i < numTris; ++i) {
            const b = i * 9;
            const x0 = positions[b];
            const y0 = positions[b + 1];
            const z0 = positions[b + 2];
            const x1 = positions[b + 3];
            const y1 = positions[b + 4];
            const z1 = positions[b + 5];
            const x2 = positions[b + 6];
            const y2 = positions[b + 7];
            const z2 = positions[b + 8];
            this._verts[b] = x0;
            this._verts[b + 1] = y0;
            this._verts[b + 2] = z0;
            this._verts[b + 3] = x1;
            this._verts[b + 4] = y1;
            this._verts[b + 5] = z1;
            this._verts[b + 6] = x2;
            this._verts[b + 7] = y2;
            this._verts[b + 8] = z2;

            const minX = Math.min(x0, x1, x2);
            const maxX = Math.max(x0, x1, x2);
            const minY = Math.min(y0, y1, y2);
            const maxY = Math.max(y0, y1, y2);
            const minZ = Math.min(z0, z1, z2);
            const maxZ = Math.max(z0, z1, z2);
            this._triMinX[i] = minX;
            this._triMaxX[i] = maxX;
            this._triMinY[i] = minY;
            this._triMaxY[i] = maxY;
            this._triMinZ[i] = minZ;
            this._triMaxZ[i] = maxZ;
            this._triOrder[i] = i;

            if (minX < gMinX) gMinX = minX;
            if (maxX > gMaxX) gMaxX = maxX;
            if (minY < gMinY) gMinY = minY;
            if (maxY > gMaxY) gMaxY = maxY;
            if (minZ < gMinZ) gMinZ = minZ;
            if (maxZ > gMaxZ) gMaxZ = maxZ;
        }

        this.diag = Number.isFinite(gMinX) ?
            Math.max(1e-4, Math.hypot(gMaxX - gMinX, gMaxY - gMinY, gMaxZ - gMinZ)) :
            1.0;

        const maxNodes = Math.max(1, numTris * 2);
        this._nodeMinX = new Float64Array(maxNodes);
        this._nodeMaxX = new Float64Array(maxNodes);
        this._nodeMinY = new Float64Array(maxNodes);
        this._nodeMaxY = new Float64Array(maxNodes);
        this._nodeMinZ = new Float64Array(maxNodes);
        this._nodeMaxZ = new Float64Array(maxNodes);
        this._nodeLeft = new Int32Array(maxNodes);
        this._nodeRight = new Int32Array(maxNodes);
        this._nodeStart = new Int32Array(maxNodes);
        this._nodeCountArr = new Int32Array(maxNodes);

        if (numTris > 0) {
            this._build(0, numTris, 0);
        }
    }

    private _build(start: number, end: number, depth: number): number {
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

        for (let i = start; i < end; ++i) {
            const t = this._triOrder[i];
            if (this._triMinX[t] < minX) minX = this._triMinX[t];
            if (this._triMaxX[t] > maxX) maxX = this._triMaxX[t];
            if (this._triMinY[t] < minY) minY = this._triMinY[t];
            if (this._triMaxY[t] > maxY) maxY = this._triMaxY[t];
            if (this._triMinZ[t] < minZ) minZ = this._triMinZ[t];
            if (this._triMaxZ[t] > maxZ) maxZ = this._triMaxZ[t];

            const cx = (this._triMinX[t] + this._triMaxX[t]) * 0.5;
            const cy = (this._triMinY[t] + this._triMaxY[t]) * 0.5;
            const cz = (this._triMinZ[t] + this._triMaxZ[t]) * 0.5;
            if (cx < cMinX) cMinX = cx;
            if (cx > cMaxX) cMaxX = cx;
            if (cy < cMinY) cMinY = cy;
            if (cy > cMaxY) cMaxY = cy;
            if (cz < cMinZ) cMinZ = cz;
            if (cz > cMaxZ) cMaxZ = cz;
        }

        const pad = 1e-5;
        this._nodeMinX[nodeIdx] = minX - pad;
        this._nodeMaxX[nodeIdx] = maxX + pad;
        this._nodeMinY[nodeIdx] = minY - pad;
        this._nodeMaxY[nodeIdx] = maxY + pad;
        this._nodeMinZ[nodeIdx] = minZ - pad;
        this._nodeMaxZ[nodeIdx] = maxZ + pad;

        const count = end - start;
        if (count <= MAX_BVH_LEAF || depth >= MAX_BVH_DEPTH) {
            this._nodeLeft[nodeIdx] = -1;
            this._nodeRight[nodeIdx] = -1;
            this._nodeStart[nodeIdx] = start;
            this._nodeCountArr[nodeIdx] = count;
            return nodeIdx;
        }

        const ex = cMaxX - cMinX;
        const ey = cMaxY - cMinY;
        const ez = cMaxZ - cMinZ;
        const axis = ex >= ey && ex >= ez ? 0 : (ey >= ez ? 1 : 2);
        const midVal = axis === 0 ? (cMinX + cMaxX) * 0.5 : (axis === 1 ? (cMinY + cMaxY) * 0.5 : (cMinZ + cMaxZ) * 0.5);

        let left = start;
        let right = end - 1;
        while (left <= right) {
            const t = this._triOrder[left];
            const c = axis === 0 ?
                (this._triMinX[t] + this._triMaxX[t]) * 0.5 :
                (axis === 1 ? (this._triMinY[t] + this._triMaxY[t]) * 0.5 : (this._triMinZ[t] + this._triMaxZ[t]) * 0.5);
            if (c < midVal) {
                ++left;
            } else {
                const tmp = this._triOrder[left];
                this._triOrder[left] = this._triOrder[right];
                this._triOrder[right] = tmp;
                --right;
            }
        }

        let split = left;
        if (split <= start || split >= end) {
            split = (start + end) >> 1;
        }

        this._nodeCountArr[nodeIdx] = 0;
        this._nodeLeft[nodeIdx] = this._build(start, split, depth + 1);
        this._nodeRight[nodeIdx] = this._build(split, end, depth + 1);
        return nodeIdx;
    }

    public isOccluded(
        ox: number,
        oy: number,
        oz: number,
        dx: number,
        dy: number,
        dz: number,
        maxDist: number,
        ignoreTriIndex = -1,
    ): boolean {
        if (this._nodeCount === 0) return false;

        const invDx = Math.abs(dx) > 1e-12 ? 1.0 / dx : (dx >= 0 ? 1e12 : -1e12);
        const invDy = Math.abs(dy) > 1e-12 ? 1.0 / dy : (dy >= 0 ? 1e12 : -1e12);
        const invDz = Math.abs(dz) > 1e-12 ? 1.0 / dz : (dz >= 0 ? 1e12 : -1e12);

        let sp = 0;
        this._stack[sp++] = 0;

        while (sp > 0) {
            const nodeIdx = this._stack[--sp];
            // Slab AABB intersection
            const tx1 = (this._nodeMinX[nodeIdx] - ox) * invDx;
            const tx2 = (this._nodeMaxX[nodeIdx] - ox) * invDx;
            let tMin = Math.min(tx1, tx2);
            let tMax = Math.max(tx1, tx2);

            const ty1 = (this._nodeMinY[nodeIdx] - oy) * invDy;
            const ty2 = (this._nodeMaxY[nodeIdx] - oy) * invDy;
            tMin = Math.max(tMin, Math.min(ty1, ty2));
            tMax = Math.min(tMax, Math.max(ty1, ty2));

            const tz1 = (this._nodeMinZ[nodeIdx] - oz) * invDz;
            const tz2 = (this._nodeMaxZ[nodeIdx] - oz) * invDz;
            tMin = Math.max(tMin, Math.min(tz1, tz2));
            tMax = Math.min(tMax, Math.max(tz1, tz2));

            if (tMax < Math.max(tMin, RAY_EPS) || tMin > maxDist) {
                continue;
            }

            const count = this._nodeCountArr[nodeIdx];
            if (count > 0) {
                const start = this._nodeStart[nodeIdx];
                const end = start + count;
                for (let i = start; i < end; ++i) {
                    const tIdx = this._triOrder[i];
                    if (tIdx === ignoreTriIndex) continue;
                    const b = tIdx * 9;
                    const v0x = this._verts[b];
                    const v0y = this._verts[b + 1];
                    const v0z = this._verts[b + 2];
                    const e1x = this._verts[b + 3] - v0x;
                    const e1y = this._verts[b + 4] - v0y;
                    const e1z = this._verts[b + 5] - v0z;
                    const e2x = this._verts[b + 6] - v0x;
                    const e2y = this._verts[b + 7] - v0y;
                    const e2z = this._verts[b + 8] - v0z;

                    const px = dy * e2z - dz * e2y;
                    const py = dz * e2x - dx * e2z;
                    const pz = dx * e2y - dy * e2x;
                    const det = e1x * px + e1y * py + e1z * pz;
                    if (Math.abs(det) < 1e-10) continue;

                    const invDet = 1.0 / det;
                    const tx = ox - v0x;
                    const ty = oy - v0y;
                    const tz = oz - v0z;
                    const u = (tx * px + ty * py + tz * pz) * invDet;
                    if (u < -1e-5 || u > 1.0 + 1e-5) continue;

                    const qx = ty * e1z - tz * e1y;
                    const qy = tz * e1x - tx * e1z;
                    const qz = tx * e1y - ty * e1x;
                    const v = (dx * qx + dy * qy + dz * qz) * invDet;
                    if (v < -1e-5 || u + v > 1.0 + 1e-5) continue;

                    const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
                    if (t > RAY_EPS && t < maxDist) {
                        return true;
                    }
                }
            } else if (sp + 2 < this._stack.length) {
                this._stack[sp++] = this._nodeLeft[nodeIdx];
                this._stack[sp++] = this._nodeRight[nodeIdx];
            }
        }

        return false;
    }
}

/**
 * Separable sliding-window masked box blur (O(W*H) per pass regardless of radius!).
 * Strictly respects UV mask so empty gutters never bleed dark halos into UV islands.
 */
function maskedBoxBlur(
    src: Float32Array,
    mask: Uint8Array,
    width: number,
    height: number,
    radius: number,
    tmpVal: Float32Array,
    tmpW: Float32Array,
    dst: Float32Array,
): void {
    const r = Math.max(1, Math.min(Math.floor(Math.min(width, height) * 0.45), Math.round(radius)));

    // Horizontal pass
    for (let y = 0; y < height; ++y) {
        const row = y * width;
        let sumV = 0;
        let sumW = 0;
        const initEnd = Math.min(width - 1, r);
        for (let x = 0; x <= initEnd; ++x) {
            const idx = row + x;
            if (mask[idx]) {
                sumV += src[idx];
                sumW += 1;
            }
        }
        for (let x = 0; x < width; ++x) {
            const idx = row + x;
            tmpVal[idx] = sumV;
            tmpW[idx] = sumW;

            const remX = x - r;
            if (remX >= 0) {
                const ri = row + remX;
                if (mask[ri]) {
                    sumV -= src[ri];
                    sumW -= 1;
                }
            }
            const addX = x + r + 1;
            if (addX < width) {
                const ai = row + addX;
                if (mask[ai]) {
                    sumV += src[ai];
                    sumW += 1;
                }
            }
        }
    }

    // Vertical pass
    for (let x = 0; x < width; ++x) {
        let sumV = 0;
        let sumW = 0;
        const initEnd = Math.min(height - 1, r);
        for (let y = 0; y <= initEnd; ++y) {
            const idx = y * width + x;
            sumV += tmpVal[idx];
            sumW += tmpW[idx];
        }
        for (let y = 0; y < height; ++y) {
            const idx = y * width + x;
            dst[idx] = sumW > 0 ? sumV / sumW : src[idx];

            const remY = y - r;
            if (remY >= 0) {
                const ri = remY * width + x;
                sumV -= tmpVal[ri];
                sumW -= tmpW[ri];
            }
            const addY = y + r + 1;
            if (addY < height) {
                const ai = addY * width + x;
                sumV += tmpVal[ai];
                sumW += tmpW[ai];
            }
        }
    }
}

/**
 * 2-iteration separable masked blur approximating a smooth Gaussian envelope.
 */
function maskedGaussianApprox(
    src: Float32Array,
    mask: Uint8Array,
    width: number,
    height: number,
    radius: number,
    tmpVal: Float32Array,
    tmpW: Float32Array,
    mid: Float32Array,
    dst: Float32Array,
): void {
    const r = Math.max(1, Math.round(radius * 0.72));
    maskedBoxBlur(src, mask, width, height, r, tmpVal, tmpW, mid);
    maskedBoxBlur(mid, mask, width, height, r, tmpVal, tmpW, dst);
}

/**
 * Dilates valid UV island edge texels into empty gutter pixels so linear filtering
 * and mipmaps never pick up black background borders.
 */
function dilateGutterPixels(
    rgba: Uint8ClampedArray,
    mask: Uint8Array,
    width: number,
    height: number,
    passes = 2,
): void {
    let curMask = mask.slice();
    const nextMask = new Uint8Array(curMask.length);
    for (let pass = 0; pass < passes; ++pass) {
        nextMask.set(curMask);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const idx = y * width + x;
                if (curMask[idx]) continue;
                let sr = 0;
                let sg = 0;
                let sb = 0;
                let sa = 0;
                let cnt = 0;
                for (let dy = -1; dy <= 1; ++dy) {
                    const ny = y + dy;
                    if (ny < 0 || ny >= height) continue;
                    for (let dx = -1; dx <= 1; ++dx) {
                        const nx = x + dx;
                        if (nx < 0 || nx >= width) continue;
                        const ni = ny * width + nx;
                        if (!curMask[ni]) continue;
                        const o = ni * 4;
                        sr += rgba[o];
                        sg += rgba[o + 1];
                        sb += rgba[o + 2];
                        sa += rgba[o + 3];
                        ++cnt;
                    }
                }
                if (cnt > 0) {
                    const o = idx * 4;
                    rgba[o] = Math.round(sr / cnt);
                    rgba[o + 1] = Math.round(sg / cnt);
                    rgba[o + 2] = Math.round(sb / cnt);
                    rgba[o + 3] = Math.round(sa / cnt);
                    nextMask[idx] = 1;
                }
            }
        }
        curMask = nextMask.slice();
    }
}

/**
 * Generates deterministic cosine-weighted Fibonacci hemisphere directions around +Z.
 */
function buildHemisphereSamples(count: number): Float32Array {
    const n = Math.max(4, Math.min(64, Math.round(count)));
    const dirs = new Float32Array(n * 3);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; ++i) {
        const u = (i + 0.5) / n;
        const r = Math.sqrt(u); // cosine-weighted distribution
        const z = Math.sqrt(Math.max(0, 1 - u));
        const theta = golden * i;
        dirs[i * 3] = Math.cos(theta) * r;
        dirs[i * 3 + 1] = Math.sin(theta) * r;
        dirs[i * 3 + 2] = z;
    }
    return dirs;
}

/**
 * Solves small symmetric linear system A * x = b (Gaussian elimination with partial pivoting).
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; ++col) {
        let pivot = col;
        let maxAbs = Math.abs(M[col][col]);
        for (let r = col + 1; r < n; ++r) {
            const v = Math.abs(M[r][col]);
            if (v > maxAbs) {
                maxAbs = v;
                pivot = r;
            }
        }
        if (maxAbs < 1e-10) return null;
        if (pivot !== col) {
            const tmp = M[col];
            M[col] = M[pivot];
            M[pivot] = tmp;
        }
        const diag = M[col][col];
        for (let j = col; j <= n; ++j) M[col][j] /= diag;
        for (let r = 0; r < n; ++r) {
            if (r === col) continue;
            const factor = M[r][col];
            for (let j = col; j <= n; ++j) {
                M[r][j] -= factor * M[col][j];
            }
        }
    }
    return M.map((row) => row[n]);
}

function buildUvCoverageMask(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    geometryMask?: Uint8Array,
): Uint8Array {
    const count = width * height;
    if (geometryMask) {
        let covered = 0;
        for (let i = 0; i < count; ++i) {
            if (geometryMask[i] && rgba[i * 4 + 3] > 8) {
                ++covered;
            }
        }
        if (covered >= 16) {
            const out = new Uint8Array(count);
            for (let i = 0; i < count; ++i) {
                out[i] = geometryMask[i] && rgba[i * 4 + 3] > 8 ? 1 : 0;
            }
            return out;
        }
    }
    // Heuristic fallback for UV gutter detection when no geometry UV map is supplied
    const mask = new Uint8Array(count);
    let active = 0;
    for (let i = 0; i < count; ++i) {
        const o = i * 4;
        const a = rgba[o + 3];
        const maxC = Math.max(rgba[o], rgba[o + 1], rgba[o + 2]);
        if (a > 8 && maxC > 1) {
            mask[i] = 1;
            ++active;
        }
    }
    if (active < count * 0.02) {
        // Treat entire opaque image as valid
        for (let i = 0; i < count; ++i) {
            mask[i] = rgba[i * 4 + 3] > 8 ? 1 : 0;
        }
    }
    return mask;
}

/**
 * Detects and removes specular glare spikes (high local luminance + dropped saturation)
 * by transferring diffuse chroma and moderated luminance from nearby non-specular texels.
 */
function suppressSpecularHighlights(
    linR: Float32Array,
    linG: Float32Array,
    linB: Float32Array,
    mask: Uint8Array,
    width: number,
    height: number,
    strength: number,
): number {
    const s = clamp01(strength);
    if (s <= 0.01) return 0;

    const count = width * height;
    const luma = new Float32Array(count);
    const sat = new Float32Array(count);
    for (let i = 0; i < count; ++i) {
        const r = linR[i];
        const g = linG[i];
        const b = linB[i];
        luma[i] = linearLuma(r, g, b);
        sat[i] = computeSaturation(r, g, b);
    }

    const tmpVal = new Float32Array(count);
    const tmpW = new Float32Array(count);
    const mid = new Float32Array(count);
    const localLuma = new Float32Array(count);
    const localSat = new Float32Array(count);
    const broadLuma = new Float32Array(count);
    const broadSat = new Float32Array(count);
    const minDim = Math.min(width, height);
    const tightRadius = Math.max(3, Math.round(minDim * 0.045));
    const broadRadius = Math.max(8, Math.round(minDim * 0.14));

    maskedGaussianApprox(luma, mask, width, height, tightRadius, tmpVal, tmpW, mid, localLuma);
    maskedGaussianApprox(sat, mask, width, height, tightRadius, tmpVal, tmpW, mid, localSat);
    maskedGaussianApprox(luma, mask, width, height, broadRadius, tmpVal, tmpW, mid, broadLuma);
    maskedGaussianApprox(sat, mask, width, height, broadRadius, tmpVal, tmpW, mid, broadSat);

    // Estimate per-pixel specular confidence:
    // Specular glare = bright spike relative to tight OR broad neighborhood
    // AND desaturated relative to surrounding diffuse chroma.
    // Using both scales catches both tiny glints and centers of wide Tripo3D hotspots.
    const specConf = new Float32Array(count);
    const nonSpecWeight = new Uint8Array(count);
    let fixedCount = 0;

    for (let i = 0; i < count; ++i) {
        if (!mask[i]) continue;
        const l = luma[i];
        const st = sat[i];
        const ll = Math.min(localLuma[i], broadLuma[i]);
        const ls = Math.max(localSat[i], broadSat[i]);

        const lumaSpike = l - Math.max(ll * 1.12, ll + 0.045);
        const satDrop = ls - st;

        let conf = 0;
        if (l > 0.28 && lumaSpike > 0) {
            const spikeFactor = clamp01(lumaSpike / Math.max(0.08, ll * 0.65));
            // Classic white glare on colored materials drops saturation significantly
            if (ls > 0.14 && satDrop > 0.04) {
                const satFactor = clamp01((satDrop - 0.04) / Math.max(0.12, ls * 0.65));
                conf = clamp01(spikeFactor * (0.45 + 0.75 * satFactor));
            } else if (l > 0.72 && lumaSpike > 0.16) {
                // Extreme clipped white hotspot even on low-sat materials
                conf = clamp01((lumaSpike - 0.12) / 0.28) * 0.75;
            }
        }
        specConf[i] = conf;
        nonSpecWeight[i] = conf < 0.22 ? 1 : 0;
    }

    // Build clean local diffuse reference from non-specular neighbor texels
    const cleanMask = new Uint8Array(count);
    for (let i = 0; i < count; ++i) {
        cleanMask[i] = mask[i] && nonSpecWeight[i] ? 1 : 0;
    }
    const cleanR = new Float32Array(count);
    const cleanG = new Float32Array(count);
    const cleanB = new Float32Array(count);
    const refRadius = Math.max(8, Math.round(minDim * 0.14));
    maskedGaussianApprox(linR, cleanMask, width, height, refRadius, tmpVal, tmpW, mid, cleanR);
    maskedGaussianApprox(linG, cleanMask, width, height, refRadius, tmpVal, tmpW, mid, cleanG);
    maskedGaussianApprox(linB, cleanMask, width, height, refRadius, tmpVal, tmpW, mid, cleanB);

    for (let i = 0; i < count; ++i) {
        const c = specConf[i] * s;
        if (c <= 0.02) continue;
        const rr = cleanR[i];
        const rg = cleanG[i];
        const rb = cleanB[i];
        const rL = linearLuma(rr, rg, rb);
        if (rL <= EPS) continue;

        // Pull both luminance down toward clean diffuse reference and restore underlying chroma
        const targetL = Math.min(luma[i], rL * 1.08);
        const chromaGain = targetL / rL;
        const tr = rr * chromaGain;
        const tg = rg * chromaGain;
        const tb = rb * chromaGain;

        linR[i] = linR[i] * (1 - c) + tr * c;
        linG[i] = linG[i] * (1 - c) + tg * c;
        linB[i] = linB[i] * (1 - c) + tb * c;
        ++fixedCount;
    }

    return fixedCount;
}

/**
 * UV-masked Multi-Scale Retinex illumination flattening in linear log-luminance space.
 * Preserves sharp reflectance edges and avoids darkening true white or bleaching true black.
 */
function applyMultiScaleRetinex(
    linR: Float32Array,
    linG: Float32Array,
    linB: Float32Array,
    mask: Uint8Array,
    width: number,
    height: number,
    strength: number,
    shadowLift: number,
): number {
    const s = clamp01(strength);
    if (s <= 0.01) return 1.0;

    const count = width * height;
    const luma = new Float32Array(count);
    const logLuma = new Float32Array(count);
    let logSum = 0;
    let logCount = 0;

    for (let i = 0; i < count; ++i) {
        const l = Math.max(1e-4, linearLuma(linR[i], linG[i], linB[i]));
        luma[i] = l;
        const ll = Math.log(l + 0.008);
        logLuma[i] = ll;
        if (mask[i]) {
            logSum += ll;
            ++logCount;
        }
    }
    if (logCount < 4) return 1.0;

    const globalLogMean = logSum / logCount;
    const minDim = Math.min(width, height);
    const rMid = Math.max(6, Math.round(minDim * 0.085));
    const rBroad = Math.max(12, Math.round(minDim * 0.22));

    const tmpVal = new Float32Array(count);
    const tmpW = new Float32Array(count);
    const midBuf = new Float32Array(count);
    const sMid = new Float32Array(count);
    const sBroad = new Float32Array(count);

    maskedGaussianApprox(logLuma, mask, width, height, rMid, tmpVal, tmpW, midBuf, sMid);
    maskedGaussianApprox(logLuma, mask, width, height, rBroad, tmpVal, tmpW, midBuf, sBroad);

    const minGain = 1.0 - 0.36 * s; // >= 0.64 (prevents dark blotches)
    const maxGain = 1.0 + 0.68 * s * (0.45 + 0.55 * clamp01(shadowLift)); // <= 1.68 (prevents blown crevices)
    let gainSum = 0;
    let gainCnt = 0;

    for (let i = 0; i < count; ++i) {
        if (!mask[i]) continue;
        const r = linR[i];
        const g = linG[i];
        const b = linB[i];
        const l = luma[i];
        const sat = computeSaturation(r, g, b);

        // Broad-only smooth illumination estimate avoids polygon/UV seam ringing & halos
        const illLog = 0.36 * sMid[i] + 0.64 * sBroad[i];

        // Gentle edge-preservation gate so sharp albedo markings keep natural contrast
        const edgeDelta = Math.abs(logLuma[i] - sMid[i]);
        const edgePreserve = 1.0 / (1.0 + edgeDelta * edgeDelta * 1.15);

        // Protect true deep-black neutral materials (eyes, black hair, ink) from greying out
        const darkProtect = (l < 0.035 && sat < 0.25) ? clamp01(l / 0.035) : 1.0;

        let targetLogDelta = (globalLogMean - illLog) * s * edgePreserve * darkProtect;
        // Scale upward shadow lifting separately from highlight pullback
        if (targetLogDelta > 0) {
            targetLogDelta *= (0.4 + 0.6 * clamp01(shadowLift));
        }

        const gain = clamp(Math.exp(targetLogDelta), minGain, maxGain);
        linR[i] = clamp01(r * gain);
        linG[i] = clamp01(g * gain);
        linB[i] = clamp01(b * gain);
        gainSum += gain;
        ++gainCnt;
    }

    return gainCnt > 0 ? gainSum / gainCnt : 1.0;
}

interface IRasterizedGBuffer {
    mask: Uint8Array;
    triIdx: Int32Array;
    posX: Float32Array;
    posY: Float32Array;
    posZ: Float32Array;
    normX: Float32Array;
    normY: Float32Array;
    normZ: Float32Array;
}

function rasterizeUvGBuffer(
    geo: IDelightGeometryInput,
    width: number,
    height: number,
): IRasterizedGBuffer {
    const count = width * height;
    const mask = new Uint8Array(count);
    const triIdxArr = new Int32Array(count).fill(-1);
    const posX = new Float32Array(count);
    const posY = new Float32Array(count);
    const posZ = new Float32Array(count);
    const normX = new Float32Array(count);
    const normY = new Float32Array(count);
    const normZ = new Float32Array(count);

    const totalTris = Math.floor(geo.positions.length / 9);
    const indices = geo.materialTriIndices;
    const iterCount = indices ? indices.length : totalTris;

    // Weld split-vertex normals at matching 3D positions so low-poly/AI meshes (e.g. Tripo3D)
    // do not bake hard polygonal facet jumps across triangle edges.
    const posAccum = new Map<string, [number, number, number]>();
    const quantizePos = (x: number, y: number, z: number): string =>
        `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    for (let k = 0; k < iterCount; ++k) {
        const ti = indices ? indices[k] : k;
        if (ti < 0 || ti >= totalTris) continue;
        const pB = ti * 9;
        for (let vi = 0; vi < 3; ++vi) {
            const off = pB + vi * 3;
            const key = quantizePos(geo.positions[off], geo.positions[off + 1], geo.positions[off + 2]);
            const entry = posAccum.get(key);
            if (entry) {
                entry[0] += geo.normals[off];
                entry[1] += geo.normals[off + 1];
                entry[2] += geo.normals[off + 2];
            } else {
                posAccum.set(key, [geo.normals[off], geo.normals[off + 1], geo.normals[off + 2]]);
            }
        }
    }
    const resolveSmoothNormal = (px: number, py: number, pz: number, fx: number, fy: number, fz: number): [number, number, number] => {
        const sum = posAccum.get(quantizePos(px, py, pz));
        if (!sum) return [fx, fy, fz];
        const sLen = Math.hypot(sum[0], sum[1], sum[2]);
        if (sLen < 1e-6) return [fx, fy, fz];
        const sx = sum[0] / sLen;
        const sy = sum[1] / sLen;
        const sz = sum[2] / sLen;
        const fLen = Math.hypot(fx, fy, fz) || 1;
        const dot = (sx * fx + sy * fy + sz * fz) / fLen;
        // Blend smoothly unless it's a sharp hard crease (>75 deg)
        return dot > 0.25 ? [sx, sy, sz] : [fx / fLen, fy / fLen, fz / fLen];
    };

    for (let k = 0; k < iterCount; ++k) {
        const ti = indices ? indices[k] : k;
        if (ti < 0 || ti >= totalTris) continue;
        const uvB = ti * 6;
        const u0 = geo.uvs[uvB];
        const v0 = geo.uvs[uvB + 1];
        const u1 = geo.uvs[uvB + 2];
        const v1 = geo.uvs[uvB + 3];
        const u2 = geo.uvs[uvB + 4];
        const v2 = geo.uvs[uvB + 5];

        // Wrap only if triangle sits inside a unit shifted tile (common on GLTF)
        const baseU = Math.floor((u0 + u1 + u2) / 3);
        const baseV = Math.floor((v0 + v1 + v2) / 3);
        const lu0 = u0 - baseU;
        const lv0 = v0 - baseV;
        const lu1 = u1 - baseU;
        const lv1 = v1 - baseV;
        const lu2 = u2 - baseU;
        const lv2 = v2 - baseV;

        // Flip V to match Texture._getRGBA (uv.v = 1 - uv.v)
        const x0 = lu0 * (width - 1);
        const y0 = (1 - lv0) * (height - 1);
        const x1 = lu1 * (width - 1);
        const y1 = (1 - lv1) * (height - 1);
        const x2 = lu2 * (width - 1);
        const y2 = (1 - lv2) * (height - 1);

        const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
        if (Math.abs(area) < 1e-6) continue;
        const invArea = 1.0 / area;

        const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 0.5));
        const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2) + 0.5));
        const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 0.5));
        const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2) + 0.5));

        const pB = ti * 9;
        const p0x = geo.positions[pB];
        const p0y = geo.positions[pB + 1];
        const p0z = geo.positions[pB + 2];
        const p1x = geo.positions[pB + 3];
        const p1y = geo.positions[pB + 4];
        const p1z = geo.positions[pB + 5];
        const p2x = geo.positions[pB + 6];
        const p2y = geo.positions[pB + 7];
        const p2z = geo.positions[pB + 8];

        const [n0x, n0y, n0z] = resolveSmoothNormal(p0x, p0y, p0z, geo.normals[pB], geo.normals[pB + 1], geo.normals[pB + 2]);
        const [n1x, n1y, n1z] = resolveSmoothNormal(p1x, p1y, p1z, geo.normals[pB + 3], geo.normals[pB + 4], geo.normals[pB + 5]);
        const [n2x, n2y, n2z] = resolveSmoothNormal(p2x, p2y, p2z, geo.normals[pB + 6], geo.normals[pB + 7], geo.normals[pB + 8]);

        for (let py = minY; py <= maxY; ++py) {
            const sy = py + 0.5;
            const row = py * width;
            for (let px = minX; px <= maxX; ++px) {
                const sx = px + 0.5;
                const w0 = ((x1 - sx) * (y2 - sy) - (y1 - sy) * (x2 - sx)) * invArea;
                const w1 = ((x2 - sx) * (y0 - sy) - (y2 - sy) * (x0 - sx)) * invArea;
                const w2 = 1.0 - w0 - w1;
                if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;

                const idx = row + px;
                mask[idx] = 1;
                triIdxArr[idx] = ti;
                posX[idx] = w0 * p0x + w1 * p1x + w2 * p2x;
                posY[idx] = w0 * p0y + w1 * p1y + w2 * p2y;
                posZ[idx] = w0 * p0z + w1 * p1z + w2 * p2z;

                const nx = w0 * n0x + w1 * n1x + w2 * n2x;
                const ny = w0 * n0y + w1 * n1y + w2 * n2y;
                const nz = w0 * n0z + w1 * n1z + w2 * n2z;
                const nLen = Math.hypot(nx, ny, nz);
                if (nLen > 1e-6) {
                    normX[idx] = nx / nLen;
                    normY[idx] = ny / nLen;
                    normZ[idx] = nz / nLen;
                } else {
                    normX[idx] = 0;
                    normY[idx] = 1;
                    normZ[idx] = 0;
                }
            }
        }
    }

    return {
        mask,
        triIdx: triIdxArr,
        posX,
        posY,
        posZ,
        normX,
        normY,
        normZ,
    };
}

function bakeUvAmbientOcclusion(
    bvh: GeneralRayBvh,
    gbuf: IRasterizedGBuffer,
    width: number,
    height: number,
    rayCount: number,
    onProgress?: (ratio: number) => void,
): Float32Array {
    const count = width * height;
    const ao = new Float32Array(count).fill(1.0);
    const dirs = buildHemisphereSamples(rayCount);
    const numDirs = Math.floor(dirs.length / 3);
    const maxDist = bvh.diag * 0.35;
    const normalBias = bvh.diag * 0.0025;

    for (let y = 0; y < height; ++y) {
        if (onProgress && (y & 15) === 0) {
            onProgress(y / Math.max(1, height));
        }
        const row = y * width;
        for (let x = 0; x < width; ++x) {
            const idx = row + x;
            if (!gbuf.mask[idx]) continue;

            const nx = gbuf.normX[idx];
            const ny = gbuf.normY[idx];
            const nz = gbuf.normZ[idx];

            // Build orthonormal tangent basis around (nx, ny, nz)
            const upX = Math.abs(ny) < 0.9 ? 0 : 1;
            const upY = Math.abs(ny) < 0.9 ? 1 : 0;
            const upZ = 0;
            let tx = upY * nz - upZ * ny;
            let ty = upZ * nx - upX * nz;
            let tz = upX * ny - upY * nx;
            const tLen = Math.hypot(tx, ty, tz) || 1;
            tx /= tLen;
            ty /= tLen;
            tz /= tLen;
            const bx = ny * tz - nz * ty;
            const by = nz * tx - nx * tz;
            const bz = nx * ty - ny * tx;

            const ox = gbuf.posX[idx] + nx * normalBias;
            const oy = gbuf.posY[idx] + ny * normalBias;
            const oz = gbuf.posZ[idx] + nz * normalBias;
            const ignoreTri = gbuf.triIdx[idx];

            let openHits = 0;
            for (let d = 0; d < numDirs; ++d) {
                const lx = dirs[d * 3];
                const ly = dirs[d * 3 + 1];
                const lz = dirs[d * 3 + 2];
                const rx = lx * tx + ly * bx + lz * nx;
                const ry = lx * ty + ly * by + lz * ny;
                const rz = lx * tz + ly * bz + lz * nz;
                if (!bvh.isOccluded(ox, oy, oz, rx, ry, rz, maxDist, ignoreTri)) {
                    ++openHits;
                }
            }
            ao[idx] = Math.max(0.28, openHits / numDirs);
        }
    }

    // Smooth AO strictly inside the UV island mask to erase Monte Carlo ray noise
    const tmpVal = new Float32Array(count);
    const tmpW = new Float32Array(count);
    const mid = new Float32Array(count);
    const smoothAo = new Float32Array(count);
    maskedGaussianApprox(ao, gbuf.mask, width, height, Math.max(2.5, width * 0.02), tmpVal, tmpW, mid, smoothAo);

    // Dilate valid AO outward into empty UV gutters so bilinear upsampling NEVER pulls 1.0 background across seams
    const dilMask = new Uint8Array(gbuf.mask);
    for (let pass = 0; pass < 4; ++pass) {
        const nextUpdates: Array<[number, number]> = [];
        for (let y = 0; y < height; ++y) {
            const row = y * width;
            for (let x = 0; x < width; ++x) {
                const idx = row + x;
                if (dilMask[idx]) continue;
                let sum = 0;
                let cnt = 0;
                if (x > 0 && dilMask[idx - 1]) { sum += smoothAo[idx - 1]; ++cnt; }
                if (x + 1 < width && dilMask[idx + 1]) { sum += smoothAo[idx + 1]; ++cnt; }
                if (y > 0 && dilMask[idx - width]) { sum += smoothAo[idx - width]; ++cnt; }
                if (y + 1 < height && dilMask[idx + width]) { sum += smoothAo[idx + width]; ++cnt; }
                if (cnt > 0) nextUpdates.push([idx, sum / cnt]);
            }
        }
        if (nextUpdates.length === 0) break;
        for (let i = 0; i < nextUpdates.length; ++i) {
            const [idx, val] = nextUpdates[i];
            smoothAo[idx] = val;
            dilMask[idx] = 1;
        }
    }
    return smoothAo;
}

/**
 * Fits directional SH1 + AO illumination parameters [b1, b2, b3, b4] via
 * chroma-centered Huber IRLS regression so dark boots / white shirts at different
 * heights do NOT corrupt the estimated studio light direction.
 */
function fitIntrinsicLightingModel(
    linR: Float32Array,
    linG: Float32Array,
    linB: Float32Array,
    gbuf: IRasterizedGBuffer,
    ao: Float32Array,
    width: number,
    height: number,
): { b1: number; b2: number; b3: number; b4: number } {
    const count = width * height;
    const stride = Math.max(1, Math.floor(Math.sqrt(count / 8000)));

    interface Sample {
        logL: number;
        nx: number;
        ny: number;
        nz: number;
        logAo: number;
        bucket: number;
    }

    const samples: Sample[] = [];
    const bucketSums = new Map<number, { sum: number; count: number }>();

    for (let y = 0; y < height; y += stride) {
        const row = y * width;
        for (let x = 0; x < width; x += stride) {
            const idx = row + x;
            if (!gbuf.mask[idx]) continue;
            const r = linR[idx];
            const g = linG[idx];
            const b = linB[idx];
            const l = linearLuma(r, g, b);
            // Skip near-zero blacks and clipped whites when fitting the light direction
            if (l < 0.03 || l > 0.96) continue;
            const sumC = r + g + b + EPS;
            const cr = Math.min(5, Math.floor((r / sumC) * 6));
            const cg = Math.min(5, Math.floor((g / sumC) * 6));
            const logL = Math.log(l + 0.01);
            // Coarse chromaticity + brightness bin prevents different materials from skewing direction
            const lBin = Math.min(3, Math.floor(l * 4));
            const bucket = cr * 24 + cg * 4 + lBin;

            const logAo = Math.log(Math.max(0.08, ao[idx]) + 0.15);
            samples.push({
                logL,
                nx: gbuf.normX[idx],
                ny: gbuf.normY[idx],
                nz: gbuf.normZ[idx],
                logAo,
                bucket,
            });
            const entry = bucketSums.get(bucket);
            if (entry) {
                entry.sum += logL;
                ++entry.count;
            } else {
                bucketSums.set(bucket, { sum: logL, count: 1 });
            }
        }
    }

    if (samples.length < 24) {
        return { b1: 0, b2: 0, b3: 0, b4: 0 };
    }

    // Filter to buckets with >= 8 samples so we only regress illumination *within* shared materials
    const usable = samples.filter((sp) => (bucketSums.get(sp.bucket)?.count ?? 0) >= 8);
    const activeSamples = usable.length >= 24 ? usable : samples;

    // Recompute bucket means for active set
    const means = new Map<number, number>();
    if (usable.length >= 24) {
        bucketSums.forEach((v, k) => {
            if (v.count >= 8) means.set(k, v.sum / v.count);
        });
    } else {
        const globalMean = activeSamples.reduce((a, b) => a + b.logL, 0) / activeSamples.length;
        for (const sp of activeSamples) means.set(sp.bucket, globalMean);
    }

    // Center normal/AO/logL per bucket so we fit pure intra-material shading gradients
    const bn = new Map<number, { nx: number; ny: number; nz: number; ao: number; c: number }>();
    for (const sp of activeSamples) {
        const e = bn.get(sp.bucket);
        if (e) {
            e.nx += sp.nx;
            e.ny += sp.ny;
            e.nz += sp.nz;
            e.ao += sp.logAo;
            ++e.c;
        } else {
            bn.set(sp.bucket, { nx: sp.nx, ny: sp.ny, nz: sp.nz, ao: sp.logAo, c: 1 });
        }
    }

    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    const ridge = 1e-2 * activeSamples.length;

    // 5 iterations of Huber IRLS
    const delta = 0.28;
    for (let iter = 0; iter < 5; ++iter) {
        const A: number[][] = [
            [ridge, 0, 0, 0],
            [0, ridge, 0, 0],
            [0, 0, ridge, 0],
            [0, 0, 0, ridge * 2.0],
        ];
        const rhs = [0, 0, 0, 0];

        for (let i = 0; i < activeSamples.length; ++i) {
            const sp = activeSamples[i];
            const bMean = bn.get(sp.bucket)!;
            const dL = sp.logL - (means.get(sp.bucket) ?? sp.logL);
            const x0 = sp.nx - bMean.nx / bMean.c;
            const x1 = sp.ny - bMean.ny / bMean.c;
            const x2 = sp.nz - bMean.nz / bMean.c;
            const x3 = sp.logAo - bMean.ao / bMean.c;

            let w = 1.0;
            if (iter > 0) {
                const pred = b1 * x0 + b2 * x1 + b3 * x2 + b4 * x3;
                const res = Math.abs(dL - pred);
                if (res > delta) w = delta / res;
            }

            const xs = [x0, x1, x2, x3];
            for (let r = 0; r < 4; ++r) {
                rhs[r] += w * xs[r] * dL;
                for (let c = 0; c < 4; ++c) {
                    A[r][c] += w * xs[r] * xs[c];
                }
            }
        }

        const sol = solveLinearSystem(A, rhs);
        if (!sol) break;
        b1 = clamp(sol[0], -0.75, 0.75);
        b2 = clamp(sol[1], -0.75, 0.75);
        b3 = clamp(sol[2], -0.75, 0.75);
        // AO only ever lifts shadowed crevices gently (non-negative exponent)
        b4 = clamp(sol[3], 0.0, 0.72);
    }

    return { b1, b2, b3, b4 };
}

function applyPostBrightness(
    linR: Float32Array,
    linG: Float32Array,
    linB: Float32Array,
    mask: Uint8Array,
    brightnessOffset: number,
): void {
    const k = clampDelightBrightness(brightnessOffset);
    if (Math.abs(k) < 1e-4) return;
    const gamma = k > 0 ? 1.0 / (1.0 + k * 0.9) : 1.0 + (-k) * 0.65;
    const gain = k > 0 ? 1.0 + k * 0.4 : 1.0 - (-k) * 0.45;
    for (let i = 0; i < linR.length; ++i) {
        if (!mask[i]) continue;
        linR[i] = clamp01(Math.pow(Math.max(linR[i], 0), gamma) * gain);
        linG[i] = clamp01(Math.pow(Math.max(linG[i], 0), gamma) * gain);
        linB[i] = clamp01(Math.pow(Math.max(linB[i], 0), gamma) * gain);
    }
}

/**
 * Main entry point: runs selected Delighting algorithm on an RGBA Uint8/Uint8ClampedArray texture.
 * Non-mutating: returns a fresh buffer so the caller always preserves the original texture.
 */
export function delightTextureRgba(
    srcRgba: Uint8Array | Uint8ClampedArray,
    width: number,
    height: number,
    options: IDelightOptions,
    geometry?: IDelightGeometryInput,
): IDelightResult {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const algorithm: TDelightAlgorithm = options.algorithm;
    const strength = clamp01(options.strength ?? 0.85);
    const specularRemoval = clamp01(options.specularRemoval ?? 0.75);
    const shadowLift = clamp01(options.shadowLift ?? 0.75);
    const aoRays = clamp(options.aoRays ?? 16, 4, 64);
    const brightnessOffset = clampDelightBrightness(options.brightnessOffset ?? 0);
    const count = width * height;
    const out = new Uint8ClampedArray(srcRgba.length);

    if (algorithm === 'fast') {
        for (let i = 0; i < count; ++i) {
            const o = i * 4;
            const [r, g, b] = delightRgb(
                srcRgba[o] / 255,
                srcRgba[o + 1] / 255,
                srcRgba[o + 2] / 255,
                brightnessOffset,
            );
            out[o] = Math.round(clamp01(r) * 255);
            out[o + 1] = Math.round(clamp01(g) * 255);
            out[o + 2] = Math.round(clamp01(b) * 255);
            out[o + 3] = srcRgba[o + 3];
        }
        options.onProgress?.(1);
        const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return {
            rgba: out,
            width,
            height,
            algorithm: 'fast',
            specularPixelsFixed: 0,
            meanIlluminationGain: 1.0,
            durationMs: Math.max(0, endMs - startMs),
        };
    }

    // Prepare linear RGB working buffers
    const linR = new Float32Array(count);
    const linG = new Float32Array(count);
    const linB = new Float32Array(count);
    for (let i = 0; i < count; ++i) {
        const o = i * 4;
        linR[i] = srgbToLinear(srcRgba[o] / 255);
        linG[i] = srgbToLinear(srcRgba[o + 1] / 255);
        linB[i] = srgbToLinear(srcRgba[o + 2] / 255);
        out[o + 3] = srcRgba[o + 3];
    }

    let fittedLightDir: [number, number, number] | undefined;
    let fittedAoStrength: number | undefined;
    let mask: Uint8Array;
    let meanGain = 1.0;

    if (algorithm === 'intrinsic' && geometry && geometry.positions.length >= 27) {
        options.onProgress?.(0.05);
        const gbuf = rasterizeUvGBuffer(geometry, width, height);
        mask = buildUvCoverageMask(
            srcRgba instanceof Uint8ClampedArray ? srcRgba : new Uint8ClampedArray(srcRgba),
            width,
            height,
            gbuf.mask,
        );

        // Compute AO on a capped working resolution for crisp speed, then bilinearly upsample
        const maxAoDim = 192;
        const aoScale = Math.min(1, maxAoDim / Math.max(width, height));
        const aoW = Math.max(16, Math.round(width * aoScale));
        const aoH = Math.max(16, Math.round(height * aoScale));
        const aoGbuf = (aoW === width && aoH === height) ? gbuf : rasterizeUvGBuffer(geometry, aoW, aoH);
        const bvh = new GeneralRayBvh(geometry.positions);

        const aoSmall = bakeUvAmbientOcclusion(bvh, aoGbuf, aoW, aoH, aoRays, (r) => {
            options.onProgress?.(0.1 + r * 0.45);
        });

        // Bilinearly upsample AO to full texture resolution
        const aoFull = new Float32Array(count).fill(1.0);
        if (aoW === width && aoH === height) {
            aoFull.set(aoSmall);
        } else {
            for (let y = 0; y < height; ++y) {
                const fy = (y / Math.max(1, height - 1)) * (aoH - 1);
                const y0 = Math.floor(fy);
                const y1 = Math.min(aoH - 1, y0 + 1);
                const ty = fy - y0;
                for (let x = 0; x < width; ++x) {
                    const fx = (x / Math.max(1, width - 1)) * (aoW - 1);
                    const x0 = Math.floor(fx);
                    const x1 = Math.min(aoW - 1, x0 + 1);
                    const tx = fx - x0;
                    const a00 = aoSmall[y0 * aoW + x0];
                    const a10 = aoSmall[y0 * aoW + x1];
                    const a01 = aoSmall[y1 * aoW + x0];
                    const a11 = aoSmall[y1 * aoW + x1];
                    aoFull[y * width + x] = (a00 * (1 - tx) + a10 * tx) * (1 - ty) + (a01 * (1 - tx) + a11 * tx) * ty;
                }
            }
        }

        options.onProgress?.(0.6);
        const fit = fitIntrinsicLightingModel(linR, linG, linB, gbuf, aoFull, width, height);
        const dirLen = Math.hypot(fit.b1, fit.b2, fit.b3);
        if (dirLen > 1e-4) {
            fittedLightDir = [fit.b1 / dirLen, fit.b2 / dirLen, fit.b3 / dirLen];
        }
        fittedAoStrength = fit.b4;

        // Divide out fitted directional SH1 + AO illumination (with robust clamping)
        const logShValues: number[] = [];
        const predLogSh = new Float32Array(count);
        for (let i = 0; i < count; ++i) {
            if (!mask[i]) continue;
            const val = clamp(
                fit.b1 * gbuf.normX[i] +
                fit.b2 * gbuf.normY[i] +
                fit.b3 * gbuf.normZ[i] +
                fit.b4 * Math.log(Math.max(0.28, aoFull[i]) + 0.15),
                -0.75,
                0.75,
            );
            predLogSh[i] = val;
            if ((i & 7) === 0) logShValues.push(val);
        }
        logShValues.sort((a, b) => a - b);
        const medianSh = logShValues.length > 0 ? logShValues[logShValues.length >> 1] : 0;

        let gainSum = 0;
        let gainCnt = 0;
        for (let i = 0; i < count; ++i) {
            if (!mask[i]) continue;
            const r = linR[i];
            const g = linG[i];
            const b = linB[i];
            const l = linearLuma(r, g, b);
            const sat = computeSaturation(r, g, b);
            // Protect very dark neutral features (eyebrows/pupils/ink)
            const darkProtect = (l < 0.03 && sat < 0.25) ? clamp01(l / 0.03) : 1.0;

            let delta = (medianSh - predLogSh[i]) * strength * darkProtect;
            if (delta > 0) delta *= (0.45 + 0.55 * shadowLift);
            const gain = clamp(Math.exp(delta), 0.65, 1.55);

            linR[i] = clamp01(r * gain);
            linG[i] = clamp01(g * gain);
            linB[i] = clamp01(b * gain);
            gainSum += gain;
            ++gainCnt;
        }
        meanGain = gainCnt > 0 ? gainSum / gainCnt : 1.0;

        // Secondary gentle broad-only Retinex pass removes residual studio bounce gradients cleanly
        options.onProgress?.(0.76);
        applyMultiScaleRetinex(linR, linG, linB, mask, width, height, strength * 0.35, shadowLift);
    } else {
        options.onProgress?.(0.2);
        mask = buildUvCoverageMask(
            srcRgba instanceof Uint8ClampedArray ? srcRgba : new Uint8ClampedArray(srcRgba),
            width,
            height,
        );
        meanGain = applyMultiScaleRetinex(linR, linG, linB, mask, width, height, strength, shadowLift);
    }

    options.onProgress?.(0.86);
    const specularPixelsFixed = suppressSpecularHighlights(linR, linG, linB, mask, width, height, specularRemoval);
    applyPostBrightness(linR, linG, linB, mask, brightnessOffset);

    // Encode back to sRGB Uint8ClampedArray
    for (let i = 0; i < count; ++i) {
        const o = i * 4;
        if (mask[i]) {
            out[o] = Math.round(linearToSrgb(linR[i]) * 255);
            out[o + 1] = Math.round(linearToSrgb(linG[i]) * 255);
            out[o + 2] = Math.round(linearToSrgb(linB[i]) * 255);
        } else {
            out[o] = srcRgba[o];
            out[o + 1] = srcRgba[o + 1];
            out[o + 2] = srcRgba[o + 2];
        }
        out[o + 3] = srcRgba[o + 3];
    }

    // Dilate 6px outward into empty UV gutters so mipmaps/linear sampling never bleed black borders
    if (geometry) {
        dilateGutterPixels(out, mask, width, height, 6);
    }

    options.onProgress?.(1.0);
    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
        rgba: out,
        width,
        height,
        algorithm,
        specularPixelsFixed,
        meanIlluminationGain: meanGain,
        fittedLightDir,
        fittedAoStrength,
        durationMs: Math.max(0, endMs - startMs),
    };
}
