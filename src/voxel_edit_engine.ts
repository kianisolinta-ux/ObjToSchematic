import { RGBA } from './colour';
import { computeVoxelOutwardNormalFromFaceMask } from './scene_lights';

export const SPATIAL_CHUNK_SIZE = 16;

const KEY_OFFSET = 32768;
const KEY_STRIDE_Y = 65536;
const KEY_STRIDE_X = 4294967296;

const CHUNK_KEY_OFFSET = 2048;
const CHUNK_KEY_STRIDE_Y = 4096;
const CHUNK_KEY_STRIDE_X = 16777216;

export type TVoxelFaceIndex = 0 | 1 | 2 | 3 | 4 | 5;

export interface IVoxelCell {
    x: number;
    y: number;
    z: number;
    colour: RGBA;
}

export interface IVoxelBounds {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

export interface VoxelEditInput {
    x: number;
    y: number;
    z: number;
    colour: RGBA | null;
}

export interface VoxelDeltaOp {
    x: number;
    y: number;
    z: number;
    prevColour: RGBA | null;
    nextColour: RGBA | null;
}

export interface VoxelEditTransaction {
    label: string;
    ops: VoxelDeltaOp[];
    timestamp: number;
}

export interface IVoxelMeshBufferArrays {
    [key: string]: { numComponents: number; data: Float32Array | Uint32Array };
    position: { numComponents: 3; data: Float32Array };
    voxelPosition: { numComponents: 3; data: Float32Array };
    colour: { numComponents: 4; data: Float32Array };
    occlusion: { numComponents: 4; data: Float32Array };
    texcoord: { numComponents: 2; data: Float32Array };
    normal: { numComponents: 3; data: Float32Array };
    voxelSurfaceNormal: { numComponents: 3; data: Float32Array };
    monoWhite: { numComponents: 1; data: Float32Array };
    indices: { numComponents: 3; data: Uint32Array };
}

export interface ISpatialChunkMeshData {
    chunkKey: number;
    voxelCount: number;
    faceCount: number;
    numElements: number;
    faceVoxelKeys: Float64Array;
    monoWhiteData: Float32Array;
    buffer: IVoxelMeshBufferArrays;
}

export interface IVoxelRaycastHit {
    gridPos: [number, number, number];
    adjacentPos: [number, number, number];
    faceNormal: [number, number, number];
    faceIndex: TVoxelFaceIndex;
    center: { x: number; y: number; z: number };
    hitPoint: { x: number; y: number; z: number };
    distance: number;
}

export const FACE_NORMALS: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 0],   // 0: +X
    [-1, 0, 0],  // 1: -X
    [0, 1, 0],   // 2: +Y
    [0, -1, 0],  // 3: -Y
    [0, 0, 1],   // 4: +Z
    [0, 0, -1],  // 5: -Z
];

interface IFaceTemplate {
    normal: readonly [number, number, number];
    positions: readonly number[]; // 4 * 3 floats
    texcoords: readonly number[]; // 4 * 2 floats
}

// Matches twgl.primitives.createCubeVertices(1.0) and OcclusionManager exactly.
const FACE_TEMPLATES: readonly IFaceTemplate[] = [
    {
        // Face 0: +X
        normal: [1, 0, 0],
        positions: [
            0.5, 0.5, -0.5,
            0.5, 0.5, 0.5,
            0.5, -0.5, 0.5,
            0.5, -0.5, -0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
    {
        // Face 1: -X
        normal: [-1, 0, 0],
        positions: [
            -0.5, 0.5, 0.5,
            -0.5, 0.5, -0.5,
            -0.5, -0.5, -0.5,
            -0.5, -0.5, 0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
    {
        // Face 2: +Y
        normal: [0, 1, 0],
        positions: [
            -0.5, 0.5, 0.5,
            0.5, 0.5, 0.5,
            0.5, 0.5, -0.5,
            -0.5, 0.5, -0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
    {
        // Face 3: -Y
        normal: [0, -1, 0],
        positions: [
            -0.5, -0.5, -0.5,
            0.5, -0.5, -0.5,
            0.5, -0.5, 0.5,
            -0.5, -0.5, 0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
    {
        // Face 4: +Z
        normal: [0, 0, 1],
        positions: [
            0.5, 0.5, 0.5,
            -0.5, 0.5, 0.5,
            -0.5, -0.5, 0.5,
            0.5, -0.5, 0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
    {
        // Face 5: -Z
        normal: [0, 0, -1],
        positions: [
            -0.5, 0.5, -0.5,
            0.5, 0.5, -0.5,
            0.5, -0.5, -0.5,
            -0.5, -0.5, -0.5,
        ],
        texcoords: [1, 0, 0, 0, 0, 1, 1, 1],
    },
];

//Wait: verify OcclusionManager vertex slot assignment vs FACE_TEMPLATES vertex order!
// In OcclusionManager (src/occlusion.ts lines 87-135):
// Plus-X face (f=0):
//   v=0: [1,1,0],[1,0,-1],[1,1,-1] -> vertex (0.5, 0.5, -0.5) [twgl v=0]
//   v=1: [1,-1,0],[1,0,-1],[1,-1,-1] -> vertex (0.5, -0.5, -0.5) [twgl v=3!]
//   v=2: [1,1,0],[1,0,1],[1,1,1] -> vertex (0.5, 0.5, 0.5) [twgl v=1!]
//   v=3: [1,-1,0],[1,0,1],[1,-1,1] -> vertex (0.5, -0.5, 0.5) [twgl v=2!]
// Notice voxel_fragment.fs computes:
//   g = v*(u*b + (1-u)*d) + (1-v)*(u*a + (1-u)*c)
// where a = occlusion.x (Occ slot 0), b = occlusion.y (Occ slot 1),
//       c = occlusion.z (Occ slot 2), d = occlusion.w (Occ slot 3)!
// Look at twgl texcoords:
//   twgl v=0 has (u=1, v=0) -> g evaluates a (occlusion.x)
//   twgl v=1 has (u=0, v=0) -> g evaluates c (occlusion.z)
//   twgl v=2 has (u=0, v=1) -> g evaluates d (occlusion.w)
//   twgl v=3 has (u=1, v=1) -> g evaluates b (occlusion.y)
// So occlusion slot 0 MUST correspond to twgl v=0 (u=1,v=0),
//    occlusion slot 1 MUST correspond to twgl v=3 (u=1,v=1),
//    occlusion slot 2 MUST correspond to twgl v=1 (u=0,v=0),
//    occlusion slot 3 MUST correspond to twgl v=2 (u=0,v=1)!
// That's why OcclusionManager listed corners in order [v0, v3, v1, v2]!
// Let's preserve that EXACT OcclusionManager slot mapping `[slot0, slot1, slot2, slot3]`!
const OCCLUSION_SLOT_OFFSETS: ReadonlyArray<ReadonlyArray<readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
]>> = [
    [
        // +X
        [[1, 1, 0], [1, 0, -1], [1, 1, -1]],
        [[1, -1, 0], [1, 0, -1], [1, -1, -1]],
        [[1, 1, 0], [1, 0, 1], [1, 1, 1]],
        [[1, -1, 0], [1, 0, 1], [1, -1, 1]],
    ],
    [
        // -X
        [[-1, 1, 0], [-1, 0, 1], [-1, 1, 1]],
        [[-1, -1, 0], [-1, 0, 1], [-1, -1, 1]],
        [[-1, 1, 0], [-1, 0, -1], [-1, 1, -1]],
        [[-1, -1, 0], [-1, 0, -1], [-1, -1, -1]],
    ],
    [
        // +Y
        [[-1, 1, 0], [0, 1, 1], [-1, 1, 1]],
        [[-1, 1, 0], [0, 1, -1], [-1, 1, -1]],
        [[1, 1, 0], [0, 1, 1], [1, 1, 1]],
        [[1, 1, 0], [0, 1, -1], [1, 1, -1]],
    ],
    [
        // -Y
        [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]],
        [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]],
        [[1, -1, 0], [0, -1, -1], [1, -1, -1]],
        [[1, -1, 0], [0, -1, 1], [1, -1, 1]],
    ],
    [
        // +Z
        [[0, 1, 1], [1, 0, 1], [1, 1, 1]],
        [[0, -1, 1], [1, 0, 1], [1, -1, 1]],
        [[0, 1, 1], [-1, 0, 1], [-1, 1, 1]],
        [[0, -1, 1], [-1, 0, 1], [-1, -1, 1]],
    ],
    [
        // -Z
        [[0, 1, -1], [-1, 0, -1], [-1, 1, -1]],
        [[0, -1, -1], [-1, 0, -1], [-1, -1, -1]],
        [[0, 1, -1], [1, 0, -1], [1, 1, -1]],
        [[0, -1, -1], [1, 0, -1], [1, -1, -1]],
    ],
];

export function encodeVoxelKey(x: number, y: number, z: number): number {
    const ix = Math.round(x) + KEY_OFFSET;
    const iy = Math.round(y) + KEY_OFFSET;
    const iz = Math.round(z) + KEY_OFFSET;
    return (ix * KEY_STRIDE_X) + (iy * KEY_STRIDE_Y) + iz;
}

export function decodeVoxelKey(key: number): [number, number, number] {
    const iz = key % KEY_STRIDE_Y;
    const rem = (key - iz) / KEY_STRIDE_Y;
    const iy = rem % KEY_STRIDE_Y;
    const ix = (rem - iy) / KEY_STRIDE_Y;
    return [ix - KEY_OFFSET, iy - KEY_OFFSET, iz - KEY_OFFSET];
}

export function getChunkCoords(x: number, y: number, z: number): [number, number, number] {
    return [
        Math.floor(Math.round(x) / SPATIAL_CHUNK_SIZE),
        Math.floor(Math.round(y) / SPATIAL_CHUNK_SIZE),
        Math.floor(Math.round(z) / SPATIAL_CHUNK_SIZE),
    ];
}

export function encodeChunkKey(cx: number, cy: number, cz: number): number {
    const ix = cx + CHUNK_KEY_OFFSET;
    const iy = cy + CHUNK_KEY_OFFSET;
    const iz = cz + CHUNK_KEY_OFFSET;
    return (ix * CHUNK_KEY_STRIDE_X) + (iy * CHUNK_KEY_STRIDE_Y) + iz;
}

export function decodeChunkKey(chunkKey: number): [number, number, number] {
    const iz = chunkKey % CHUNK_KEY_STRIDE_Y;
    const rem = (chunkKey - iz) / CHUNK_KEY_STRIDE_Y;
    const iy = rem % CHUNK_KEY_STRIDE_Y;
    const ix = (rem - iy) / CHUNK_KEY_STRIDE_Y;
    return [ix - CHUNK_KEY_OFFSET, iy - CHUNK_KEY_OFFSET, iz - CHUNK_KEY_OFFSET];
}

function cloneColour(c: RGBA): RGBA {
    return { r: c.r, g: c.g, b: c.b, a: c.a };
}

export function coloursEqual(a: RGBA | null, b: RGBA | null, eps = 1e-5): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
        Math.abs(a.r - b.r) <= eps &&
        Math.abs(a.g - b.g) <= eps &&
        Math.abs(a.b - b.b) <= eps &&
        Math.abs(a.a - b.a) <= eps
    );
}

export class VoxelEditGrid {
    private _voxels: Map<number, IVoxelCell> = new Map();
    private _chunks: Map<number, Set<number>> = new Map();
    private _dirtyChunks: Set<number> = new Set();
    private _bounds: IVoxelBounds | null = null;
    private _boundsDirty = false;
    private _version = 0;

    public get size(): number {
        return this._voxels.size;
    }

    public get version(): number {
        return this._version;
    }

    public getChunkCount(): number {
        return this._chunks.size;
    }

    public clear(): void {
        this._voxels.clear();
        this._chunks.clear();
        this._dirtyChunks.clear();
        this._bounds = null;
        this._boundsDirty = false;
        ++this._version;
    }

    public has(x: number, y: number, z: number): boolean {
        return this._voxels.has(encodeVoxelKey(x, y, z));
    }

    public get(x: number, y: number, z: number): IVoxelCell | undefined {
        return this._voxels.get(encodeVoxelKey(x, y, z));
    }

    public getByKey(key: number): IVoxelCell | undefined {
        return this._voxels.get(key);
    }

    public isOpaqueAt(x: number, y: number, z: number): boolean {
        const cell = this._voxels.get(encodeVoxelKey(x, y, z));
        return cell !== undefined && cell.colour.a >= 0.999;
    }

    public hasChunk(cx: number, cy: number, cz: number): boolean {
        return this._chunks.has(encodeChunkKey(cx, cy, cz));
    }

    public getChunkKeys(): number[] {
        return Array.from(this._chunks.keys());
    }

    public getChunkVoxelKeys(chunkKey: number): ReadonlySet<number> | undefined {
        return this._chunks.get(chunkKey);
    }

    public setVoxel(x: number, y: number, z: number, colour: RGBA, markDirty = true): boolean {
        const ix = Math.round(x);
        const iy = Math.round(y);
        const iz = Math.round(z);
        const key = encodeVoxelKey(ix, iy, iz);
        const existing = this._voxels.get(key);

        if (existing) {
            if (coloursEqual(existing.colour, colour)) {
                return false;
            }
            existing.colour = cloneColour(colour);
        } else {
            this._voxels.set(key, {
                x: ix,
                y: iy,
                z: iz,
                colour: cloneColour(colour),
            });

            const cx = Math.floor(ix / SPATIAL_CHUNK_SIZE);
            const cy = Math.floor(iy / SPATIAL_CHUNK_SIZE);
            const cz = Math.floor(iz / SPATIAL_CHUNK_SIZE);
            const cKey = encodeChunkKey(cx, cy, cz);
            let chunkSet = this._chunks.get(cKey);
            if (!chunkSet) {
                chunkSet = new Set();
                this._chunks.set(cKey, chunkSet);
            }
            chunkSet.add(key);

            if (!this._boundsDirty) {
                if (!this._bounds) {
                    this._bounds = { minX: ix, minY: iy, minZ: iz, maxX: ix, maxY: iy, maxZ: iz };
                } else {
                    if (ix < this._bounds.minX) this._bounds.minX = ix;
                    if (iy < this._bounds.minY) this._bounds.minY = iy;
                    if (iz < this._bounds.minZ) this._bounds.minZ = iz;
                    if (ix > this._bounds.maxX) this._bounds.maxX = ix;
                    if (iy > this._bounds.maxY) this._bounds.maxY = iy;
                    if (iz > this._bounds.maxZ) this._bounds.maxZ = iz;
                }
            }
        }

        if (markDirty) {
            this.markVoxelNeighborhoodDirty(ix, iy, iz);
        }
        ++this._version;
        return true;
    }

    public deleteVoxel(x: number, y: number, z: number, markDirty = true): boolean {
        const ix = Math.round(x);
        const iy = Math.round(y);
        const iz = Math.round(z);
        const key = encodeVoxelKey(ix, iy, iz);
        const existing = this._voxels.get(key);
        if (!existing) {
            return false;
        }

        this._voxels.delete(key);

        const cx = Math.floor(ix / SPATIAL_CHUNK_SIZE);
        const cy = Math.floor(iy / SPATIAL_CHUNK_SIZE);
        const cz = Math.floor(iz / SPATIAL_CHUNK_SIZE);
        const cKey = encodeChunkKey(cx, cy, cz);
        const chunkSet = this._chunks.get(cKey);
        if (chunkSet) {
            chunkSet.delete(key);
            if (chunkSet.size === 0) {
                this._chunks.delete(cKey);
            }
        }

        if (this._voxels.size === 0) {
            this._bounds = null;
            this._boundsDirty = false;
        } else if (
            this._bounds &&
            !this._boundsDirty &&
            (ix === this._bounds.minX || ix === this._bounds.maxX ||
                iy === this._bounds.minY || iy === this._bounds.maxY ||
                iz === this._bounds.minZ || iz === this._bounds.maxZ)
        ) {
            this._boundsDirty = true;
        }

        if (markDirty) {
            this.markVoxelNeighborhoodDirty(ix, iy, iz);
        }
        ++this._version;
        return true;
    }

    public markVoxelNeighborhoodDirty(x: number, y: number, z: number, outSet?: Set<number>): void {
        const ix = Math.round(x);
        const iy = Math.round(y);
        const iz = Math.round(z);

        const cx0 = Math.floor((ix - 1) / SPATIAL_CHUNK_SIZE);
        const cx1 = Math.floor((ix + 1) / SPATIAL_CHUNK_SIZE);
        const cy0 = Math.floor((iy - 1) / SPATIAL_CHUNK_SIZE);
        const cy1 = Math.floor((iy + 1) / SPATIAL_CHUNK_SIZE);
        const cz0 = Math.floor((iz - 1) / SPATIAL_CHUNK_SIZE);
        const cz1 = Math.floor((iz + 1) / SPATIAL_CHUNK_SIZE);

        for (let cx = cx0; cx <= cx1; ++cx) {
            for (let cy = cy0; cy <= cy1; ++cy) {
                for (let cz = cz0; cz <= cz1; ++cz) {
                    const cKey = encodeChunkKey(cx, cy, cz);
                    this._dirtyChunks.add(cKey);
                    if (outSet) {
                        outSet.add(cKey);
                    }
                }
            }
        }
    }

    public consumeDirtyChunks(): number[] {
        const keys = Array.from(this._dirtyChunks);
        this._dirtyChunks.clear();
        return keys;
    }

    public getBounds(): IVoxelBounds | null {
        if (this._voxels.size === 0) {
            this._bounds = null;
            this._boundsDirty = false;
            return null;
        }
        if (this._boundsDirty || !this._bounds) {
            let minX = Infinity;
            let minY = Infinity;
            let minZ = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            let maxZ = -Infinity;
            this._voxels.forEach((cell) => {
                if (cell.x < minX) minX = cell.x;
                if (cell.y < minY) minY = cell.y;
                if (cell.z < minZ) minZ = cell.z;
                if (cell.x > maxX) maxX = cell.x;
                if (cell.y > maxY) maxY = cell.y;
                if (cell.z > maxZ) maxZ = cell.z;
            });
            this._bounds = { minX, minY, minZ, maxX, maxY, maxZ };
            this._boundsDirty = false;
        }
        return { ...this._bounds };
    }

    public getExposedFaceMask(x: number, y: number, z: number): number {
        let mask = 0;
        if (!this.isOpaqueAt(x + 1, y, z)) mask |= 1 << 0;
        if (!this.isOpaqueAt(x - 1, y, z)) mask |= 1 << 1;
        if (!this.isOpaqueAt(x, y + 1, z)) mask |= 1 << 2;
        if (!this.isOpaqueAt(x, y - 1, z)) mask |= 1 << 3;
        if (!this.isOpaqueAt(x, y, z + 1)) mask |= 1 << 4;
        if (!this.isOpaqueAt(x, y, z - 1)) mask |= 1 << 5;
        return mask;
    }

    public isSurfaceBoundaryVoxel(x: number, y: number, z: number): boolean {
        if (!this.has(x, y, z)) {
            return false;
        }
        return this.getExposedFaceMask(x, y, z) !== 0;
    }

    public getSurfaceBoundaryVoxels(): IVoxelCell[] {
        const result: IVoxelCell[] = [];
        this._voxels.forEach((cell) => {
            if (this.getExposedFaceMask(cell.x, cell.y, cell.z) !== 0) {
                result.push(cell);
            }
        });
        return result;
    }

    public forEachVoxel(cb: (cell: IVoxelCell) => void): void {
        this._voxels.forEach(cb);
    }

    public getVoxelCells(): IterableIterator<IVoxelCell> {
        return this._voxels.values();
    }

    public getRawMap(): ReadonlyMap<number, IVoxelCell> {
        return this._voxels;
    }

    public toPositionArray(): Array<{ position: [number, number, number] }> {
        const result: Array<{ position: [number, number, number] }> = new Array(this._voxels.size);
        let idx = 0;
        this._voxels.forEach((cell) => {
            result[idx++] = { position: [cell.x, cell.y, cell.z] };
        });
        return result;
    }
}

export function computeFaceCornerOcclusions(
    grid: VoxelEditGrid,
    x: number,
    y: number,
    z: number,
    faceIndex: number,
    overrideCorner = true,
): [number, number, number, number] {
    const slots = OCCLUSION_SLOT_OFFSETS[faceIndex];
    const values: [number, number, number, number] = [1, 1, 1, 1];
    for (let s = 0; s < 4; ++s) {
        const [e1, e2, corner] = slots[s];
        const hasE1 = grid.has(x + e1[0], y + e1[1], z + e1[2]) ? 1 : 0;
        const hasE2 = grid.has(x + e2[0], y + e2[1], z + e2[2]) ? 1 : 0;
        let numNeighbours = hasE1 + hasE2;
        if (numNeighbours === 2 && overrideCorner) {
            numNeighbours = 3;
        } else {
            numNeighbours += grid.has(x + corner[0], y + corner[1], z + corner[2]) ? 1 : 0;
        }
        values[s] = 1.0 - 0.2 * numNeighbours;
    }
    return values;
}

export function buildSpatialChunkMeshData(
    grid: VoxelEditGrid,
    chunkKey: number,
    options?: {
        enableAmbientOcclusion?: boolean;
        overrideCorner?: boolean;
        getVoxelMonoWhite?: (voxelKey: number) => 0 | 1;
    },
): ISpatialChunkMeshData | null {
    const voxelKeys = grid.getChunkVoxelKeys(chunkKey);
    if (!voxelKeys || voxelKeys.size === 0) {
        return null;
    }

    const enableAO = options?.enableAmbientOcclusion ?? true;
    const overrideCorner = options?.overrideCorner ?? true;
    const getVoxelMonoWhite = options?.getVoxelMonoWhite;

    const visibleCells: IVoxelCell[] = [];
    const visibleCellKeys: number[] = [];
    const visibleMasks: number[] = [];
    let totalFaces = 0;

    voxelKeys.forEach((vKey) => {
        const cell = grid.getByKey(vKey);
        if (!cell) return;
        const mask = grid.getExposedFaceMask(cell.x, cell.y, cell.z);
        if (mask === 0) return;
        visibleCells.push(cell);
        visibleCellKeys.push(vKey);
        visibleMasks.push(mask);
        for (let f = 0; f < 6; ++f) {
            if ((mask & (1 << f)) !== 0) {
                ++totalFaces;
            }
        }
    });

    if (totalFaces === 0) {
        return null;
    }

    const numVertices = totalFaces * 4;
    const numIndices = totalFaces * 6;

    const positions = new Float32Array(numVertices * 3);
    const voxelPositions = new Float32Array(numVertices * 3);
    const normals = new Float32Array(numVertices * 3);
    const voxelSurfaceNormals = new Float32Array(numVertices * 3);
    const colours = new Float32Array(numVertices * 4);
    const occlusions = new Float32Array(numVertices * 4);
    if (!enableAO) {
        occlusions.fill(1.0);
    }
    const texcoords = new Float32Array(numVertices * 2);
    const monoWhites = new Float32Array(numVertices);
    const faceVoxelKeys = new Float64Array(totalFaces);
    const indices = new Uint32Array(numIndices);

    let faceCursor = 0;
    for (let i = 0; i < visibleCells.length; ++i) {
        const cell = visibleCells[i];
        const cellKey = visibleCellKeys[i];
        const mask = visibleMasks[i];
        const { x, y, z, colour } = cell;
        const surfNorm = computeVoxelOutwardNormalFromFaceMask(mask);
        const monoVal = getVoxelMonoWhite ? getVoxelMonoWhite(cellKey) : 0;

        for (let f = 0; f < 6; ++f) {
            if ((mask & (1 << f)) === 0) continue;
            const tpl = FACE_TEMPLATES[f];
            const vBase = faceCursor * 4;
            const posBase = vBase * 3;
            const colBase = vBase * 4;
            const uvBase = vBase * 2;
            const idxBase = faceCursor * 6;

            faceVoxelKeys[faceCursor] = cellKey;

            for (let v = 0; v < 4; ++v) {
                const pOff = posBase + v * 3;
                const tOff = v * 3;
                positions[pOff + 0] = x + tpl.positions[tOff + 0];
                positions[pOff + 1] = y + tpl.positions[tOff + 1];
                positions[pOff + 2] = z + tpl.positions[tOff + 2];

                voxelPositions[pOff + 0] = x;
                voxelPositions[pOff + 1] = y;
                voxelPositions[pOff + 2] = z;

                normals[pOff + 0] = tpl.normal[0];
                normals[pOff + 1] = tpl.normal[1];
                normals[pOff + 2] = tpl.normal[2];

                voxelSurfaceNormals[pOff + 0] = surfNorm[0];
                voxelSurfaceNormals[pOff + 1] = surfNorm[1];
                voxelSurfaceNormals[pOff + 2] = surfNorm[2];

                const uvOff = uvBase + v * 2;
                texcoords[uvOff + 0] = tpl.texcoords[v * 2 + 0];
                texcoords[uvOff + 1] = tpl.texcoords[v * 2 + 1];

                const cOff = colBase + v * 4;
                colours[cOff + 0] = colour.r;
                colours[cOff + 1] = colour.g;
                colours[cOff + 2] = colour.b;
                colours[cOff + 3] = colour.a;

                monoWhites[vBase + v] = monoVal;
            }

            if (enableAO) {
                const [o0, o1, o2, o3] = computeFaceCornerOcclusions(grid, x, y, z, f, overrideCorner);
                for (let v = 0; v < 4; ++v) {
                    const oOff = colBase + v * 4;
                    occlusions[oOff + 0] = o0;
                    occlusions[oOff + 1] = o1;
                    occlusions[oOff + 2] = o2;
                    occlusions[oOff + 3] = o3;
                }
            }

            indices[idxBase + 0] = vBase + 0;
            indices[idxBase + 1] = vBase + 1;
            indices[idxBase + 2] = vBase + 2;
            indices[idxBase + 3] = vBase + 0;
            indices[idxBase + 4] = vBase + 2;
            indices[idxBase + 5] = vBase + 3;

            ++faceCursor;
        }
    }

    return {
        chunkKey,
        voxelCount: visibleCells.length,
        faceCount: totalFaces,
        numElements: numIndices,
        faceVoxelKeys,
        monoWhiteData: monoWhites,
        buffer: {
            position: { numComponents: 3, data: positions },
            voxelPosition: { numComponents: 3, data: voxelPositions },
            colour: { numComponents: 4, data: colours },
            occlusion: { numComponents: 4, data: occlusions },
            texcoord: { numComponents: 2, data: texcoords },
            normal: { numComponents: 3, data: normals },
            voxelSurfaceNormal: { numComponents: 3, data: voxelSurfaceNormals },
            monoWhite: { numComponents: 1, data: monoWhites },
            indices: { numComponents: 3, data: indices },
        },
    };
}

function normalToFaceIndex(nx: number, ny: number, nz: number): TVoxelFaceIndex {
    if (nx > 0) return 0;
    if (nx < 0) return 1;
    if (ny > 0) return 2;
    if (ny < 0) return 3;
    if (nz > 0) return 4;
    return 5;
}

export function raycastVoxelGrid(params: {
    grid: VoxelEditGrid;
    rayOrigin: { x: number; y: number; z: number };
    rayDir: { x: number; y: number; z: number };
    voxelSize: number;
    gridOffset: { x: number; y: number; z: number };
    maxDistance?: number;
    predicate?: (cell: IVoxelCell) => boolean;
}): IVoxelRaycastHit | null {
    const { grid, rayOrigin, rayDir, voxelSize, gridOffset, predicate } = params;
    const bounds = grid.getBounds();
    if (!bounds || voxelSize <= 0) {
        return null;
    }

    // Transform ray origin into normalized voxel cell space where cell (ix, iy, iz) spans [ix, ix+1).
    const u0x = rayOrigin.x / voxelSize - gridOffset.x + 0.5;
    const u0y = rayOrigin.y / voxelSize - gridOffset.y + 0.5;
    const u0z = rayOrigin.z / voxelSize - gridOffset.z + 0.5;

    const dx = rayDir.x;
    const dy = rayDir.y;
    const dz = rayDir.z;

    const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : (dx >= 0 ? 1e12 : -1e12);
    const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : (dy >= 0 ? 1e12 : -1e12);
    const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : (dz >= 0 ? 1e12 : -1e12);

    const bMinX = bounds.minX;
    const bMinY = bounds.minY;
    const bMinZ = bounds.minZ;
    const bMaxX = bounds.maxX + 1;
    const bMaxY = bounds.maxY + 1;
    const bMaxZ = bounds.maxZ + 1;

    let tx1 = (bMinX - u0x) * invDx;
    let tx2 = (bMaxX - u0x) * invDx;
    let tEnterAxis: 0 | 1 | 2 = 0;
    if (tx1 > tx2) {
        const tmp = tx1;
        tx1 = tx2;
        tx2 = tmp;
    }

    let ty1 = (bMinY - u0y) * invDy;
    let ty2 = (bMaxY - u0y) * invDy;
    if (ty1 > ty2) {
        const tmp = ty1;
        ty1 = ty2;
        ty2 = tmp;
    }

    let tEnter = tx1;
    let tExit = tx2;
    if (ty1 > tEnter) {
        tEnter = ty1;
        tEnterAxis = 1;
    }
    if (ty2 < tExit) {
        tExit = ty2;
    }
    if (tEnter > tExit) {
        return null;
    }

    let tz1 = (bMinZ - u0z) * invDz;
    let tz2 = (bMaxZ - u0z) * invDz;
    if (tz1 > tz2) {
        const tmp = tz1;
        tz1 = tz2;
        tz2 = tmp;
    }
    if (tz1 > tEnter) {
        tEnter = tz1;
        tEnterAxis = 2;
    }
    if (tz2 < tExit) {
        tExit = tz2;
    }

    if (tEnter > tExit || tExit < 0) {
        return null;
    }

    const maxTu = params.maxDistance !== undefined ? params.maxDistance / voxelSize : Infinity;
    const tStart = tEnter > 0 ? tEnter : 0;
    if (tStart > maxTu) {
        return null;
    }

    const stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    const stepY = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    const stepZ = dz > 0 ? 1 : (dz < 0 ? -1 : 0);

    const startUx = u0x + dx * tStart;
    const startUy = u0y + dy * tStart;
    const startUz = u0z + dz * tStart;

    let ix: number;
    let iy: number;
    let iz: number;

    if (tEnter > 0) {
        ix = tEnterAxis === 0 ?
            (dx >= 0 ? bMinX : bMaxX - 1) :
            Math.max(bMinX, Math.min(bMaxX - 1, Math.floor(startUx)));
        iy = tEnterAxis === 1 ?
            (dy >= 0 ? bMinY : bMaxY - 1) :
            Math.max(bMinY, Math.min(bMaxY - 1, Math.floor(startUy)));
        iz = tEnterAxis === 2 ?
            (dz >= 0 ? bMinZ : bMaxZ - 1) :
            Math.max(bMinZ, Math.min(bMaxZ - 1, Math.floor(startUz)));
    } else {
        ix = Math.max(bMinX, Math.min(bMaxX - 1, Math.floor(startUx)));
        iy = Math.max(bMinY, Math.min(bMaxY - 1, Math.floor(startUy)));
        iz = Math.max(bMinZ, Math.min(bMaxZ - 1, Math.floor(startUz)));
    }

    const tDeltaX = stepX !== 0 ? Math.abs(invDx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(invDy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(invDz) : Infinity;

    let tMaxX = stepX > 0 ? ((ix + 1 - startUx) * invDx + tStart) : (stepX < 0 ? ((ix - startUx) * invDx + tStart) : Infinity);
    let tMaxY = stepY > 0 ? ((iy + 1 - startUy) * invDy + tStart) : (stepY < 0 ? ((iy - startUy) * invDy + tStart) : Infinity);
    let tMaxZ = stepZ > 0 ? ((iz + 1 - startUz) * invDz + tStart) : (stepZ < 0 ? ((iz - startUz) * invDz + tStart) : Infinity);

    let lastStepAxis: 0 | 1 | 2 = tEnterAxis;
    let currentT = tStart;

    const maxSteps = ((bMaxX - bMinX) + (bMaxY - bMinY) + (bMaxZ - bMinZ) + 8) * 2;
    for (let s = 0; s < maxSteps; ++s) {
        if (currentT > maxTu) {
            break;
        }
        if (ix < bMinX || ix >= bMaxX || iy < bMinY || iy >= bMaxY || iz < bMinZ || iz >= bMaxZ) {
            if (currentT > tEnter) {
                break;
            }
        } else {
            const cell = grid.get(ix, iy, iz);
            if (cell && (!predicate || predicate(cell))) {
                let nx = 0;
                let ny = 0;
                let nz = 0;
                if (lastStepAxis === 0) {
                    nx = dx >= 0 ? -1 : 1;
                } else if (lastStepAxis === 1) {
                    ny = dy >= 0 ? -1 : 1;
                } else {
                    nz = dz >= 0 ? -1 : 1;
                }
                const distance = currentT * voxelSize;
                return {
                    gridPos: [ix, iy, iz],
                    adjacentPos: [ix + nx, iy + ny, iz + nz],
                    faceNormal: [nx, ny, nz],
                    faceIndex: normalToFaceIndex(nx, ny, nz),
                    center: {
                        x: (ix + gridOffset.x) * voxelSize,
                        y: (iy + gridOffset.y) * voxelSize,
                        z: (iz + gridOffset.z) * voxelSize,
                    },
                    hitPoint: {
                        x: rayOrigin.x + dx * distance,
                        y: rayOrigin.y + dy * distance,
                        z: rayOrigin.z + dz * distance,
                    },
                    distance,
                };
            }
        }

        if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
            currentT = tMaxX;
            ix += stepX;
            tMaxX += tDeltaX;
            lastStepAxis = 0;
        } else if (tMaxY <= tMaxZ) {
            currentT = tMaxY;
            iy += stepY;
            tMaxY += tDeltaY;
            lastStepAxis = 1;
        } else {
            currentT = tMaxZ;
            iz += stepZ;
            tMaxZ += tDeltaZ;
            lastStepAxis = 2;
        }

        if (currentT > tExit + 1e-6) {
            break;
        }
    }

    return null;
}

export function applyVoxelOps(
    grid: VoxelEditGrid,
    edits: readonly VoxelEditInput[],
    label = 'edit',
): {
    transaction: VoxelEditTransaction | null;
    dirtyChunks: number[];
    boundsChanged: boolean;
    addedCount: number;
    removedCount: number;
    recoloredCount: number;
} {
    if (edits.length === 0) {
        return {
            transaction: null,
            dirtyChunks: [],
            boundsChanged: false,
            addedCount: 0,
            removedCount: 0,
            recoloredCount: 0,
        };
    }

    const prevBounds = grid.getBounds();

    // Collapse repeated edits targeting the same coordinate within one batch.
    const collapsed = new Map<number, { x: number; y: number; z: number; nextColour: RGBA | null }>();
    for (let i = 0; i < edits.length; ++i) {
        const e = edits[i];
        const ix = Math.round(e.x);
        const iy = Math.round(e.y);
        const iz = Math.round(e.z);
        const key = encodeVoxelKey(ix, iy, iz);
        const nextColour = e.colour && e.colour.a > 0 ? cloneColour(e.colour) : null;
        collapsed.set(key, { x: ix, y: iy, z: iz, nextColour });
    }

    const ops: VoxelDeltaOp[] = [];
    const dirtySet = new Set<number>();
    let addedCount = 0;
    let removedCount = 0;
    let recoloredCount = 0;

    collapsed.forEach((entry, key) => {
        const existing = grid.getByKey(key);
        const prevColour = existing ? cloneColour(existing.colour) : null;
        const nextColour = entry.nextColour;

        if (coloursEqual(prevColour, nextColour)) {
            return;
        }

        if (nextColour === null) {
            grid.deleteVoxel(entry.x, entry.y, entry.z, false);
            ++removedCount;
        } else {
            grid.setVoxel(entry.x, entry.y, entry.z, nextColour, false);
            if (prevColour === null) {
                ++addedCount;
            } else {
                ++recoloredCount;
            }
        }

        grid.markVoxelNeighborhoodDirty(entry.x, entry.y, entry.z, dirtySet);
        ops.push({
            x: entry.x,
            y: entry.y,
            z: entry.z,
            prevColour,
            nextColour: nextColour ? cloneColour(nextColour) : null,
        });
    });

    if (ops.length === 0) {
        return {
            transaction: null,
            dirtyChunks: [],
            boundsChanged: false,
            addedCount: 0,
            removedCount: 0,
            recoloredCount: 0,
        };
    }

    const nextBounds = grid.getBounds();
    const boundsChanged = (
        (prevBounds === null) !== (nextBounds === null) ||
        (prevBounds !== null && nextBounds !== null && (
            prevBounds.minX !== nextBounds.minX ||
            prevBounds.minY !== nextBounds.minY ||
            prevBounds.minZ !== nextBounds.minZ ||
            prevBounds.maxX !== nextBounds.maxX ||
            prevBounds.maxY !== nextBounds.maxY ||
            prevBounds.maxZ !== nextBounds.maxZ
        ))
    );

    return {
        transaction: {
            label,
            ops,
            timestamp: Date.now(),
        },
        dirtyChunks: Array.from(dirtySet),
        boundsChanged,
        addedCount,
        removedCount,
        recoloredCount,
    };
}

export function revertVoxelTransaction(
    grid: VoxelEditGrid,
    tx: VoxelEditTransaction,
): {
    dirtyChunks: number[];
    boundsChanged: boolean;
    deltas: VoxelEditInput[];
} {
    const prevBounds = grid.getBounds();
    const dirtySet = new Set<number>();
    const deltas: VoxelEditInput[] = [];

    for (let i = tx.ops.length - 1; i >= 0; --i) {
        const op = tx.ops[i];
        if (op.prevColour === null) {
            grid.deleteVoxel(op.x, op.y, op.z, false);
        } else {
            grid.setVoxel(op.x, op.y, op.z, op.prevColour, false);
        }
        grid.markVoxelNeighborhoodDirty(op.x, op.y, op.z, dirtySet);
        deltas.push({
            x: op.x,
            y: op.y,
            z: op.z,
            colour: op.prevColour ? cloneColour(op.prevColour) : null,
        });
    }

    const nextBounds = grid.getBounds();
    const boundsChanged = (
        (prevBounds === null) !== (nextBounds === null) ||
        (prevBounds !== null && nextBounds !== null && (
            prevBounds.minX !== nextBounds.minX ||
            prevBounds.minY !== nextBounds.minY ||
            prevBounds.minZ !== nextBounds.minZ ||
            prevBounds.maxX !== nextBounds.maxX ||
            prevBounds.maxY !== nextBounds.maxY ||
            prevBounds.maxZ !== nextBounds.maxZ
        ))
    );

    return {
        dirtyChunks: Array.from(dirtySet),
        boundsChanged,
        deltas,
    };
}

export function reapplyVoxelTransaction(
    grid: VoxelEditGrid,
    tx: VoxelEditTransaction,
): {
    dirtyChunks: number[];
    boundsChanged: boolean;
    deltas: VoxelEditInput[];
} {
    const prevBounds = grid.getBounds();
    const dirtySet = new Set<number>();
    const deltas: VoxelEditInput[] = [];

    for (let i = 0; i < tx.ops.length; ++i) {
        const op = tx.ops[i];
        if (op.nextColour === null) {
            grid.deleteVoxel(op.x, op.y, op.z, false);
        } else {
            grid.setVoxel(op.x, op.y, op.z, op.nextColour, false);
        }
        grid.markVoxelNeighborhoodDirty(op.x, op.y, op.z, dirtySet);
        deltas.push({
            x: op.x,
            y: op.y,
            z: op.z,
            colour: op.nextColour ? cloneColour(op.nextColour) : null,
        });
    }

    const nextBounds = grid.getBounds();
    const boundsChanged = (
        (prevBounds === null) !== (nextBounds === null) ||
        (prevBounds !== null && nextBounds !== null && (
            prevBounds.minX !== nextBounds.minX ||
            prevBounds.minY !== nextBounds.minY ||
            prevBounds.minZ !== nextBounds.minZ ||
            prevBounds.maxX !== nextBounds.maxX ||
            prevBounds.maxY !== nextBounds.maxY ||
            prevBounds.maxZ !== nextBounds.maxZ
        ))
    );

    return {
        dirtyChunks: Array.from(dirtySet),
        boundsChanged,
        deltas,
    };
}

export class VoxelEditHistory {
    private _undoStack: VoxelEditTransaction[] = [];
    private _redoStack: VoxelEditTransaction[] = [];
    private readonly _maxDepth: number;

    public constructor(maxDepth = 100) {
        this._maxDepth = Math.max(1, maxDepth);
    }

    public get undoCount(): number {
        return this._undoStack.length;
    }

    public get redoCount(): number {
        return this._redoStack.length;
    }

    public canUndo(): boolean {
        return this._undoStack.length > 0;
    }

    public canRedo(): boolean {
        return this._redoStack.length > 0;
    }

    public clear(): void {
        this._undoStack = [];
        this._redoStack = [];
    }

    public push(tx: VoxelEditTransaction): void {
        if (tx.ops.length === 0) return;
        this._undoStack.push(tx);
        if (this._undoStack.length > this._maxDepth) {
            this._undoStack.shift();
        }
        this._redoStack = [];
    }

    public undo(grid: VoxelEditGrid): {
        transaction: VoxelEditTransaction;
        dirtyChunks: number[];
        boundsChanged: boolean;
        deltas: VoxelEditInput[];
    } | null {
        const tx = this._undoStack.pop();
        if (!tx) return null;
        const res = revertVoxelTransaction(grid, tx);
        this._redoStack.push(tx);
        return { transaction: tx, ...res };
    }

    public redo(grid: VoxelEditGrid): {
        transaction: VoxelEditTransaction;
        dirtyChunks: number[];
        boundsChanged: boolean;
        deltas: VoxelEditInput[];
    } | null {
        const tx = this._redoStack.pop();
        if (!tx) return null;
        const res = reapplyVoxelTransaction(grid, tx);
        this._undoStack.push(tx);
        return { transaction: tx, ...res };
    }
}

export class VoxelMaskSet {
    private _keys: Set<number> = new Set();
    private _version = 0;

    public get size(): number {
        return this._keys.size;
    }

    public get version(): number {
        return this._version;
    }

    public clear(): boolean {
        if (this._keys.size === 0) return false;
        this._keys.clear();
        ++this._version;
        return true;
    }

    public has(x: number, y: number, z: number): boolean {
        return this._keys.has(encodeVoxelKey(x, y, z));
    }

    public add(x: number, y: number, z: number): boolean {
        const key = encodeVoxelKey(x, y, z);
        if (this._keys.has(key)) return false;
        this._keys.add(key);
        ++this._version;
        return true;
    }

    public remove(x: number, y: number, z: number): boolean {
        const key = encodeVoxelKey(x, y, z);
        if (!this._keys.delete(key)) return false;
        ++this._version;
        return true;
    }

    public toggle(x: number, y: number, z: number): boolean {
        const key = encodeVoxelKey(x, y, z);
        if (this._keys.has(key)) {
            this._keys.delete(key);
            ++this._version;
            return false;
        }
        this._keys.add(key);
        ++this._version;
        return true;
    }

    public addPositions(positions: ReadonlyArray<{ x: number; y: number; z: number }>): number {
        let added = 0;
        for (let i = 0; i < positions.length; ++i) {
            const p = positions[i];
            const key = encodeVoxelKey(p.x, p.y, p.z);
            if (!this._keys.has(key)) {
                this._keys.add(key);
                ++added;
            }
        }
        if (added > 0) ++this._version;
        return added;
    }

    public removePositions(positions: ReadonlyArray<{ x: number; y: number; z: number }>): number {
        let removed = 0;
        for (let i = 0; i < positions.length; ++i) {
            const p = positions[i];
            if (this._keys.delete(encodeVoxelKey(p.x, p.y, p.z))) {
                ++removed;
            }
        }
        if (removed > 0) ++this._version;
        return removed;
    }

    public pruneMissing(grid: VoxelEditGrid): number {
        let removed = 0;
        this._keys.forEach((key) => {
            if (!grid.getByKey(key)) {
                this._keys.delete(key);
                ++removed;
            }
        });
        if (removed > 0) ++this._version;
        return removed;
    }

    public getPositions(): Array<[number, number, number]> {
        const out: Array<[number, number, number]> = new Array(this._keys.size);
        let idx = 0;
        this._keys.forEach((key) => {
            out[idx++] = decodeVoxelKey(key);
        });
        return out;
    }

    public invertSurface(grid: VoxelEditGrid): number {
        const surface = grid.getSurfaceBoundaryVoxels();
        const next = new Set<number>();
        for (let i = 0; i < surface.length; ++i) {
            const c = surface[i];
            const key = encodeVoxelKey(c.x, c.y, c.z);
            if (!this._keys.has(key)) {
                next.add(key);
            }
        }
        this._keys = next;
        ++this._version;
        return next.size;
    }
}

/**
 * Collects a connected exterior surface patch around a seed voxel within `radius`,
 * optionally constrained to voxels that expose a matching face direction.
 * Used as the core engine primitive for surface pull, compress, smooth, and surface masks.
 */
export function collectSurfaceRegion(
    grid: VoxelEditGrid,
    seed: { x: number; y: number; z: number },
    options: {
        radius: number;
        maxVoxels?: number;
        faceNormal?: readonly [number, number, number];
        connect26?: boolean;
    },
): Array<{ x: number; y: number; z: number; exposedMask: number }> {
    const sx = Math.round(seed.x);
    const sy = Math.round(seed.y);
    const sz = Math.round(seed.z);
    if (!grid.has(sx, sy, sz)) {
        return [];
    }

    const seedMask = grid.getExposedFaceMask(sx, sy, sz);
    if (seedMask === 0) {
        return [];
    }

    let requiredFaceBit = 0;
    if (options.faceNormal) {
        const [nx, ny, nz] = options.faceNormal;
        if (nx > 0) requiredFaceBit = 1 << 0;
        else if (nx < 0) requiredFaceBit = 1 << 1;
        else if (ny > 0) requiredFaceBit = 1 << 2;
        else if (ny < 0) requiredFaceBit = 1 << 3;
        else if (nz > 0) requiredFaceBit = 1 << 4;
        else if (nz < 0) requiredFaceBit = 1 << 5;
    }

    if (requiredFaceBit !== 0 && (seedMask & requiredFaceBit) === 0) {
        return [];
    }

    const radiusSq = options.radius * options.radius + 1e-6;
    const maxVoxels = options.maxVoxels ?? 50_000;
    const offsets: ReadonlyArray<readonly [number, number, number]> = options.connect26 ?
        (() => {
            const list: Array<[number, number, number]> = [];
            for (let ox = -1; ox <= 1; ++ox) {
                for (let oy = -1; oy <= 1; ++oy) {
                    for (let oz = -1; oz <= 1; ++oz) {
                        if (ox !== 0 || oy !== 0 || oz !== 0) {
                            list.push([ox, oy, oz]);
                        }
                    }
                }
            }
            return list;
        })() :
        FACE_NORMALS;

    const visited = new Set<number>();
    const seedKey = encodeVoxelKey(sx, sy, sz);
    visited.add(seedKey);

    const queue: Array<[number, number, number, number]> = [[sx, sy, sz, seedMask]];
    const result: Array<{ x: number; y: number; z: number; exposedMask: number }> = [];

    for (let head = 0; head < queue.length && result.length < maxVoxels; ++head) {
        const [cx, cy, cz, mask] = queue[head];
        result.push({ x: cx, y: cy, z: cz, exposedMask: mask });

        for (let i = 0; i < offsets.length; ++i) {
            const nx = cx + offsets[i][0];
            const ny = cy + offsets[i][1];
            const nz = cz + offsets[i][2];

            const dSq = (nx - sx) * (nx - sx) + (ny - sy) * (ny - sy) + (nz - sz) * (nz - sz);
            if (dSq > radiusSq) continue;

            const nKey = encodeVoxelKey(nx, ny, nz);
            if (visited.has(nKey)) continue;
            visited.add(nKey);

            if (!grid.has(nx, ny, nz)) continue;
            const nMask = grid.getExposedFaceMask(nx, ny, nz);
            if (nMask === 0) continue;
            if (requiredFaceBit !== 0 && (nMask & requiredFaceBit) === 0) continue;

            queue.push([nx, ny, nz, nMask]);
        }
    }

    return result;
}

/**
 * Multi-source BFS from exterior surface voxels inward to compute integer distance
 * from the model boundary (`1` = surface shell, `2` = depth 2, ...).
 * Supports Phase 2 wall thickness inspection and interior shell operations.
 */
export function computeSurfaceDepthMap(grid: VoxelEditGrid, maxDepth = 64): Map<number, number> {
    const depthMap = new Map<number, number>();
    const queue: Array<[number, number, number, number]> = [];

    grid.forEachVoxel((cell) => {
        if (grid.getExposedFaceMask(cell.x, cell.y, cell.z) !== 0) {
            const key = encodeVoxelKey(cell.x, cell.y, cell.z);
            depthMap.set(key, 1);
            queue.push([cell.x, cell.y, cell.z, 1]);
        }
    });

    for (let head = 0; head < queue.length; ++head) {
        const [cx, cy, cz, depth] = queue[head];
        if (depth >= maxDepth) continue;
        const nextDepth = depth + 1;
        for (let i = 0; i < FACE_NORMALS.length; ++i) {
            const nx = cx + FACE_NORMALS[i][0];
            const ny = cy + FACE_NORMALS[i][1];
            const nz = cz + FACE_NORMALS[i][2];
            const nKey = encodeVoxelKey(nx, ny, nz);
            if (!grid.getByKey(nKey) || depthMap.has(nKey)) {
                continue;
            }
            depthMap.set(nKey, nextDepth);
            queue.push([nx, ny, nz, nextDepth]);
        }
    }

    return depthMap;
}

/**
 * Computes edit ops to merge a simple geometric voxel primitive with the current grid:
 * adds non-overlapping primitive voxels and optionally removes enclosed interior voxels
 * across the merged result (seamless boolean union without internal overlapping walls).
 */
export function computePrimitiveMergeOps(
    grid: VoxelEditGrid,
    primitiveVoxels: readonly IVoxelCell[],
    options?: {
        stripEnclosedInterior?: boolean;
    },
): {
    ops: VoxelEditInput[];
    addedCount: number;
    removedInteriorCount: number;
    overlapCount: number;
} {
    const stripEnclosed = options?.stripEnclosedInterior ?? true;
    const ops: VoxelEditInput[] = [];
    const addedSet = new Map<number, IVoxelCell>();
    let addedCount = 0;
    let overlapCount = 0;

    for (let i = 0; i < primitiveVoxels.length; ++i) {
        const v = primitiveVoxels[i];
        const ix = Math.round(v.x);
        const iy = Math.round(v.y);
        const iz = Math.round(v.z);
        const key = encodeVoxelKey(ix, iy, iz);
        if (grid.getByKey(key)) {
            ++overlapCount;
        } else if (!addedSet.has(key)) {
            const cell: IVoxelCell = { x: ix, y: iy, z: iz, colour: cloneColour(v.colour) };
            addedSet.set(key, cell);
            ops.push({ x: ix, y: iy, z: iz, colour: cell.colour });
            ++addedCount;
        }
    }

    let removedInteriorCount = 0;
    if (stripEnclosed && overlapCount > 0) {
        // Any voxel in the union whose 6-neighbors are all opaque in the union is strictly interior.
        const isUnionOpaque = (x: number, y: number, z: number): boolean => {
            const key = encodeVoxelKey(x, y, z);
            const existing = grid.getByKey(key);
            if (existing && existing.colour.a >= 0.999) return true;
            const added = addedSet.get(key);
            return added !== undefined && added.colour.a >= 0.999;
        };

        const candidatesToCheck = new Set<number>();
        const markCandidatesAround = (cx: number, cy: number, cz: number) => {
            const k = encodeVoxelKey(cx, cy, cz);
            if (grid.getByKey(k) || addedSet.has(k)) {
                candidatesToCheck.add(k);
            }
            for (let f = 0; f < FACE_NORMALS.length; ++f) {
                const nx = cx + FACE_NORMALS[f][0];
                const ny = cy + FACE_NORMALS[f][1];
                const nz = cz + FACE_NORMALS[f][2];
                const nk = encodeVoxelKey(nx, ny, nz);
                if (grid.getByKey(nk) || addedSet.has(nk)) {
                    candidatesToCheck.add(nk);
                }
            }
        };

        for (let i = 0; i < primitiveVoxels.length; ++i) {
            const v = primitiveVoxels[i];
            markCandidatesAround(Math.round(v.x), Math.round(v.y), Math.round(v.z));
        }

        candidatesToCheck.forEach((key) => {
            const [cx, cy, cz] = decodeVoxelKey(key);
            const enclosed = (
                isUnionOpaque(cx + 1, cy, cz) &&
                isUnionOpaque(cx - 1, cy, cz) &&
                isUnionOpaque(cx, cy + 1, cz) &&
                isUnionOpaque(cx, cy - 1, cz) &&
                isUnionOpaque(cx, cy, cz + 1) &&
                isUnionOpaque(cx, cy, cz - 1)
            );
            if (enclosed) {
                if (grid.getByKey(key)) {
                    ops.push({ x: cx, y: cy, z: cz, colour: null });
                    ++removedInteriorCount;
                } else if (addedSet.has(key)) {
                    // Remove from ops instead of adding then deleting
                    const idx = ops.findIndex((o) => o.x === cx && o.y === cy && o.z === cz);
                    if (idx !== -1) {
                        ops.splice(idx, 1);
                        --addedCount;
                    }
                    ++removedInteriorCount;
                }
            }
        });
    }

    return {
        ops,
        addedCount,
        removedInteriorCount,
        overlapCount,
    };
}
