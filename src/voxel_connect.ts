import { RGBA, RGBAUtil } from './colour';
import {
    classifySubVoxelShape,
    OCTANT_MASK_BOTTOM,
    OCTANT_MASK_FULL,
    OCTANT_MASK_TOP,
} from './slab_stair';
import { Voxel, VoxelMesh } from './voxel_mesh';

const FACE_NEIGHBOURS: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
];

const MAX_SMALL_COMPONENT_SIZE = 24;
const MAX_BRIDGE_DISTANCE = 3.5;
const MAX_BRIDGE_DIST_SQ = MAX_BRIDGE_DISTANCE * MAX_BRIDGE_DISTANCE;
const MAX_BRIDGE_PASSES = 4;

interface IVoxelNode {
    x: number;
    y: number;
    z: number;
    hash: number;
    colour: RGBA;
    mask: number;
}

class UnionFind {
    private _parent: number[];
    private _size: number[];

    constructor(n: number) {
        this._parent = new Array<number>(n);
        this._size = new Array<number>(n);
        for (let i = 0; i < n; ++i) {
            this._parent[i] = i;
            this._size[i] = 1;
        }
    }

    public add(): number {
        const idx = this._parent.length;
        this._parent.push(idx);
        this._size.push(1);
        return idx;
    }

    public find(x: number): number {
        let r = x;
        while (this._parent[r] !== r) {
            r = this._parent[r];
        }
        let cur = x;
        while (cur !== r) {
            const next = this._parent[cur];
            this._parent[cur] = r;
            cur = next;
        }
        return r;
    }

    public union(a: number, b: number): number {
        let ra = this.find(a);
        let rb = this.find(b);
        if (ra === rb) {
            return ra;
        }
        if (this._size[ra] < this._size[rb]) {
            const tmp = ra;
            ra = rb;
            rb = tmp;
        }
        this._parent[rb] = ra;
        this._size[ra] += this._size[rb];
        return ra;
    }

    public size(x: number): number {
        return this._size[this.find(x)];
    }
}

/**
 * Generates strictly 6-connected (face-to-face) integer lattice steps from (ax, ay, az)
 * to (bx, by, bz), excluding both endpoints. Zero floating diagonal corners.
 */
function buildSixConnectedBridgeCoords(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
): Array<[number, number, number]> {
    const out: Array<[number, number, number]> = [];
    const dx = Math.abs(bx - ax);
    const dy = Math.abs(by - ay);
    const dz = Math.abs(bz - az);
    const sx = bx >= ax ? 1 : -1;
    const sy = by >= ay ? 1 : -1;
    const sz = bz >= az ? 1 : -1;

    let x = ax;
    let y = ay;
    let z = az;

    // Normalized DDA progress along each axis so steps hug the true 3D line closely
    // while advancing strictly ONE axis per step (guarantees 6-connected face contact).
    let tx = dx > 0 ? 0.5 / dx : Infinity;
    let ty = dy > 0 ? 0.5 / dy : Infinity;
    let tz = dz > 0 ? 0.5 / dz : Infinity;
    const stepX = dx > 0 ? 1.0 / dx : Infinity;
    const stepY = dy > 0 ? 1.0 / dy : Infinity;
    const stepZ = dz > 0 ? 1.0 / dz : Infinity;

    const totalSteps = dx + dy + dz;
    for (let s = 1; s < totalSteps; ++s) {
        if (tx <= ty && tx <= tz) {
            x += sx;
            tx += stepX;
        } else if (ty <= tz) {
            y += sy;
            ty += stepY;
        } else {
            z += sz;
            tz += stepZ;
        }
        if (x === bx && y === by && z === bz) {
            break;
        }
        out.push([x, y, z]);
    }
    return out;
}

function chooseBridgeSubVoxelMask(maskA: number, maskB: number): number {
    const shapeA = classifySubVoxelShape(maskA, { allowSlab: true, allowStair: true });
    const shapeB = classifySubVoxelShape(maskB, { allowSlab: true, allowStair: true });
    if (shapeA.kind === 'slab_bottom' && shapeB.kind === 'slab_bottom') {
        return OCTANT_MASK_BOTTOM;
    }
    if (shapeA.kind === 'slab_top' && shapeB.kind === 'slab_top') {
        return OCTANT_MASK_TOP;
    }
    return OCTANT_MASK_FULL;
}

export interface IConnectThinOptions {
    /** Skip on tiny synthetic meshes unless explicitly lowered in unit tests. */
    minTotalVoxels?: number;
    /** Maximum voxel count of a disconnected fragment eligible for bridging. */
    maxFragmentSize?: number;
    /** Maximum Euclidean gap (in voxel units) across which to stitch thin fragments. */
    maxBridgeDistance?: number;
}

/**
 * Connects thin elongated broken details (such as cat whiskers, antennae, thin wires,
 * or diagonal corner-only floating beads) into continuous 6-connected face-touching lines.
 * Preserves large separated parts untouched. Works for every voxeliser including `'slab-stair'`.
 */
export function connectThinDisconnectedVoxels(
    voxelMesh: VoxelMesh,
    options?: IConnectThinOptions,
): number {
    const voxels: Voxel[] = voxelMesh.getVoxels();
    const minTotalVoxels = options?.minTotalVoxels ?? 12;
    if (voxels.length < minTotalVoxels) {
        return 0;
    }

    const maxFragmentSize = options?.maxFragmentSize ?? MAX_SMALL_COMPONENT_SIZE;
    const maxDist = options?.maxBridgeDistance ?? MAX_BRIDGE_DISTANCE;
    const maxDistSq = maxDist === MAX_BRIDGE_DISTANCE ? MAX_BRIDGE_DIST_SQ : maxDist * maxDist;
    const searchRadius = Math.max(1, Math.min(4, Math.ceil(maxDist)));
    const hasSubVoxels = typeof voxelMesh.hasSubVoxelData === 'function' && voxelMesh.hasSubVoxelData();

    const hashToIdx = new Map<number, number>();
    const nodes: IVoxelNode[] = new Array(voxels.length);
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        const gx = Math.round(v.position.x);
        const gy = Math.round(v.position.y);
        const gz = Math.round(v.position.z);
        const h = VoxelMesh.hashCoords(gx, gy, gz);
        hashToIdx.set(h, i);
        nodes[i] = {
            x: gx,
            y: gy,
            z: gz,
            hash: h,
            colour: v.colour,
            mask: hasSubVoxels ? (voxelMesh.getSubVoxelMaskAtCoords(gx, gy, gz) ?? OCTANT_MASK_FULL) : OCTANT_MASK_FULL,
        };
    }

    // Group initial voxels by 6-connected (face-to-face) adjacency.
    const uf = new UnionFind(nodes.length);
    for (let i = 0; i < nodes.length; ++i) {
        const n = nodes[i];
        for (let f = 0; f < 6; ++f) {
            const off = FACE_NEIGHBOURS[f];
            const nbIdx = hashToIdx.get(VoxelMesh.hashCoords(n.x + off[0], n.y + off[1], n.z + off[2]));
            if (nbIdx !== undefined) {
                uf.union(i, nbIdx);
            }
        }
    }

    // Collect component members.
    const compMembers = new Map<number, number[]>();
    let largestRoot = 0;
    let largestSize = 0;
    for (let i = 0; i < nodes.length; ++i) {
        const r = uf.find(i);
        let arr = compMembers.get(r);
        if (!arr) {
            arr = [];
            compMembers.set(r, arr);
        }
        arr.push(i);
        if (arr.length > largestSize) {
            largestSize = arr.length;
            largestRoot = r;
        }
    }

    if (compMembers.size <= 1) {
        return 0;
    }

    // Only small detached fragments (whiskers, tips, corner-only beads) are candidates.
    const smallRoots: number[] = [];
    compMembers.forEach((members, root) => {
        if (root !== largestRoot && members.length <= maxFragmentSize) {
            smallRoots.push(root);
        }
    });
    if (smallRoots.length === 0) {
        return 0;
    }

    // Precompute pre-offset list sorted by squared distance for fast early-exit nearest search.
    const searchOffsets: Array<[number, number, number, number]> = [];
    for (let dx = -searchRadius; dx <= searchRadius; ++dx) {
        for (let dy = -searchRadius; dy <= searchRadius; ++dy) {
            for (let dz = -searchRadius; dz <= searchRadius; ++dz) {
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 === 0 || d2 > maxDistSq) continue;
                searchOffsets.push([dx, dy, dz, d2]);
            }
        }
    }
    searchOffsets.sort((a, b) => a[3] - b[3]);

    let addedCount = 0;

    for (let pass = 0; pass < MAX_BRIDGE_PASSES; ++pass) {
        let bridgedThisPass = false;

        // Sort smallest fragments first so isolated tips connect into their chain smoothly.
        smallRoots.sort((a, b) => uf.size(a) - uf.size(b));

        for (let s = 0; s < smallRoots.length; ++s) {
            const rootA = uf.find(smallRoots[s]);
            if (rootA === uf.find(largestRoot)) {
                continue;
            }
            if (uf.size(rootA) > maxFragmentSize) {
                continue;
            }
            const members = compMembers.get(rootA);
            if (!members || members.length === 0) {
                continue;
            }

            let bestA = -1;
            let bestB = -1;
            let bestDistSq = maxDistSq + 1e-6;
            let bestTargetIsMain = false;
            const mainRoot = uf.find(largestRoot);

            for (let m = 0; m < members.length; ++m) {
                const idxA = members[m];
                const na = nodes[idxA];

                for (let k = 0; k < searchOffsets.length; ++k) {
                    const off = searchOffsets[k];
                    const d2 = off[3];
                    if (d2 > bestDistSq + 1e-6) {
                        break;
                    }
                    const nbIdx = hashToIdx.get(VoxelMesh.hashCoords(na.x + off[0], na.y + off[1], na.z + off[2]));
                    if (nbIdx === undefined) {
                        continue;
                    }
                    const rootB = uf.find(nbIdx);
                    if (rootB === rootA) {
                        continue;
                    }
                    const targetIsMain = rootB === mainRoot;
                    const strictlyCloser = d2 < bestDistSq - 1e-6;
                    const tiePreferMain = Math.abs(d2 - bestDistSq) <= 1e-6 && targetIsMain && !bestTargetIsMain;
                    if (strictlyCloser || tiePreferMain) {
                        bestDistSq = d2;
                        bestA = idxA;
                        bestB = nbIdx;
                        bestTargetIsMain = targetIsMain;
                        if (d2 <= 2 && targetIsMain) {
                            break;
                        }
                    }
                }
            }

            if (bestA < 0 || bestB < 0) {
                continue;
            }

            const nodeA = nodes[bestA];
            const nodeB = nodes[bestB];
            const bridgeCoords = buildSixConnectedBridgeCoords(
                nodeA.x, nodeA.y, nodeA.z,
                nodeB.x, nodeB.y, nodeB.z,
            );
            const bridgeMask = hasSubVoxels ? chooseBridgeSubVoxelMask(nodeA.mask, nodeB.mask) : OCTANT_MASK_FULL;

            let prevIdx = bestA;
            for (let b = 0; b < bridgeCoords.length; ++b) {
                const [bx, by, bz] = bridgeCoords[b];
                const h = VoxelMesh.hashCoords(bx, by, bz);
                const existing = hashToIdx.get(h);
                if (existing !== undefined) {
                    uf.union(prevIdx, existing);
                    prevIdx = existing;
                    continue;
                }
                const t = (b + 1) / (bridgeCoords.length + 1);
                const col = RGBAUtil.lerpLinear(nodeA.colour, nodeB.colour, t);
                voxelMesh.addVoxelAtCoords(bx, by, bz, col);
                if (hasSubVoxels) {
                    voxelMesh.setSubVoxelMaskAtCoords(bx, by, bz, bridgeMask);
                }

                // Register the bridge voxel as its own node so later passes measure
                // distance from the actual bridge cell rather than the old endpoint.
                const newIdx = uf.add();
                nodes.push({ x: bx, y: by, z: bz, hash: h, colour: col, mask: bridgeMask });
                hashToIdx.set(h, newIdx);
                uf.union(prevIdx, newIdx);
                prevIdx = newIdx;
                ++addedCount;
            }

            const mergedRoot = uf.union(prevIdx, bestB);
            if (mergedRoot === uf.find(largestRoot)) {
                largestRoot = mergedRoot;
            } else {
                const targetMembers = compMembers.get(mergedRoot);
                const srcMembers = compMembers.get(mergedRoot === rootA ? uf.find(bestB) : rootA);
                if (targetMembers && srcMembers && targetMembers !== srcMembers) {
                    for (let m = 0; m < srcMembers.length; ++m) {
                        targetMembers.push(srcMembers[m]);
                    }
                    srcMembers.length = 0;
                }
            }
            bridgedThisPass = true;
        }

        if (!bridgedThisPass) {
            break;
        }
    }

    return addedCount;
}
