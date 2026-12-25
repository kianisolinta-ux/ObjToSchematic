import { RGBA, RGBAUtil } from './colour';

export type TMorphMode = 'none' | 'close' | 'smooth' | 'bevel' | 'fill-cavities' | 'dilate' | 'erode';
export type TMorphStepMode = Exclude<TMorphMode, 'none'>;
export type TVoxelMirrorAxis = 'none' | 'x' | 'z' | 'xz';

export interface IMorphModifierStep {
    id: string;
    mode: TMorphStepMode;
    passes: number;
    enabled: boolean;
}

export interface ICylindricalPlinthOptions {
    /** Manual cylinder radius in voxels; 0 or undefined uses auto-calculated radius + extraPadding. */
    radius?: number;
    /** Extra padding blocks added to the auto-calculated minimum footprint radius (default 2). */
    extraPadding?: number;
    /** Height (thickness) of the cylinder in voxel layers (default 2). */
    thickness?: number;
    /** Vertical lift/embed in voxel layers so uneven feet stand solidly inside the top of the plinth (default 0). */
    embed?: number;
}

export interface VoxelColourRecord {
    x: number;
    y: number;
    z: number;
    colour: RGBA;
}

const MAX_GRID_CELLS = 36_000_000;

function cloneColour(c: RGBA): RGBA {
    return { r: c.r, g: c.g, b: c.b, a: c.a };
}

function hashCoord(x: number, y: number, z: number): number {
    return (x + 65536) * 17179869184 + (y + 65536) * 131072 + (z + 65536);
}

function getBounds(voxels: readonly VoxelColourRecord[]) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < voxels.length; ++i) {
        const p = voxels[i];
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.z < minZ) minZ = p.z;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
        if (p.z > maxZ) maxZ = p.z;
    }
    return { minX, minY, minZ, maxX, maxY, maxZ };
}

interface SparseSpatialIndex {
    readonly dense: Int32Array | null;
    readonly map: Map<number, number> | null;
    readonly ox: number;
    readonly oy: number;
    readonly oz: number;
    readonly sx: number;
    readonly sy: number;
    readonly sz: number;
    readonly strideZ: number;
    readonly strideY: number;
}

function buildSpatialIndex(
    voxels: readonly VoxelColourRecord[],
    pad = 0,
): SparseSpatialIndex {
    const bounds = getBounds(voxels);
    const ox = bounds.minX - pad;
    const oy = bounds.minY - pad;
    const oz = bounds.minZ - pad;
    const sx = (bounds.maxX - bounds.minX) + 1 + pad * 2;
    const sy = (bounds.maxY - bounds.minY) + 1 + pad * 2;
    const sz = (bounds.maxZ - bounds.minZ) + 1 + pad * 2;
    const totalCells = sx * sy * sz;

    if (Number.isFinite(totalCells) && totalCells > 0 && totalCells <= MAX_GRID_CELLS) {
        const strideZ = sx;
        const strideY = sx * sz;
        const dense = new Int32Array(totalCells);
        dense.fill(-1);
        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            dense[(v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox)] = i;
        }
        return { dense, map: null, ox, oy, oz, sx, sy, sz, strideZ, strideY };
    }

    const map = new Map<number, number>();
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        map.set(hashCoord(v.x, v.y, v.z), i);
    }
    return { dense: null, map, ox, oy, oz, sx, sy, sz, strideZ: 0, strideY: 0 };
}

function resolveAveragedColourFromMasks(
    voxels: readonly VoxelColourRecord[],
    idx0: number,
    idx1: number,
    idx2: number,
    idx3: number,
    idx4: number,
    idx5: number,
): RGBA {
    let lr = 0;
    let lg = 0;
    let lb = 0;
    let alphaSum = 0;
    let count = 0;

    if (idx0 >= 0) {
        const c = voxels[idx0].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }
    if (idx1 >= 0) {
        const c = voxels[idx1].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }
    if (idx2 >= 0) {
        const c = voxels[idx2].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }
    if (idx3 >= 0) {
        const c = voxels[idx3].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }
    if (idx4 >= 0) {
        const c = voxels[idx4].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }
    if (idx5 >= 0) {
        const c = voxels[idx5].colour;
        const w = c.a <= 0 ? 0 : (c.a >= 1 ? 1 : c.a);
        lr += RGBAUtil.srgbToLinear(c.r) * w;
        lg += RGBAUtil.srgbToLinear(c.g) * w;
        lb += RGBAUtil.srgbToLinear(c.b) * w;
        alphaSum += w;
        ++count;
    }

    if (count === 0 || alphaSum <= 1e-6) {
        return { r: 0, g: 0, b: 0, a: 0 };
    }
    return {
        r: RGBAUtil.linearToSrgb(lr / alphaSum),
        g: RGBAUtil.linearToSrgb(lg / alphaSum),
        b: RGBAUtil.linearToSrgb(lb / alphaSum),
        a: alphaSum / count,
    };
}

const NEIGHBOURS_6: ReadonlyArray<readonly [number, number, number]> = [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
];

function applySingleMorphologyPass(
    voxels: readonly VoxelColourRecord[],
    mode: TMorphMode,
): { voxels: VoxelColourRecord[]; addedCount: number; removedCount: number } {
    if (voxels.length === 0 || mode === 'none') {
        return {
            voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
            addedCount: 0,
            removedCount: 0,
        };
    }

    // Pad by 1 on all 6 sides so every candidate neighbour stays inside the dense grid
    const index = buildSpatialIndex(voxels, 1);
    const keepMask = new Uint8Array(voxels.length);
    keepMask.fill(1);
    const additions: VoxelColourRecord[] = [];
    const dense = index.dense;

    if (dense !== null) {
        const { ox, oy, oz, strideZ, strideY } = index;

        if (mode === 'smooth' || mode === 'erode' || mode === 'bevel') {
            // For shell-safe erode, precompute which voxels are solid interior core cells (nbCount === 6).
            // Only remove an exposed voxel if it sits against a thick core (an interior neighbour or >= 5 solid neighbours),
            // so 1-voxel-thick shells, capes, plates, and limbs are preserved intact instead of disintegrating.
            const isCore = mode === 'erode' ? new Uint8Array(voxels.length) : null;
            if (isCore) {
                for (let i = 0; i < voxels.length; ++i) {
                    const v = voxels[i];
                    const cell = (v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox);
                    const c =
                        (dense[cell - 1] >= 0 ? 1 : 0) +
                        (dense[cell + 1] >= 0 ? 1 : 0) +
                        (dense[cell - strideY] >= 0 ? 1 : 0) +
                        (dense[cell + strideY] >= 0 ? 1 : 0) +
                        (dense[cell - strideZ] >= 0 ? 1 : 0) +
                        (dense[cell + strideZ] >= 0 ? 1 : 0);
                    if (c === 6) {
                        isCore[i] = 1;
                    }
                }
            }

            let keptCount = 0;
            for (let i = 0; i < voxels.length; ++i) {
                const v = voxels[i];
                const cell = (v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox);
                const i0 = dense[cell - 1];
                const i1 = dense[cell + 1];
                const i2 = dense[cell - strideY];
                const i3 = dense[cell + strideY];
                const i4 = dense[cell - strideZ];
                const i5 = dense[cell + strideZ];
                const p0 = i0 >= 0 ? 1 : 0;
                const p1 = i1 >= 0 ? 1 : 0;
                const p2 = i2 >= 0 ? 1 : 0;
                const p3 = i3 >= 0 ? 1 : 0;
                const p4 = i4 >= 0 ? 1 : 0;
                const p5 = i5 >= 0 ? 1 : 0;
                const nbCount = p0 + p1 + p2 + p3 + p4 + p5;
                const hasOpposingPair = (p0 & p1) !== 0 || (p2 & p3) !== 0 || (p4 & p5) !== 0;

                let shouldRemove = false;
                if (mode === 'smooth') {
                    shouldRemove = nbCount <= 1;
                } else if (mode === 'erode') {
                    if (nbCount < 6 && isCore) {
                        const touchesCore =
                            (i0 >= 0 && isCore[i0] === 1) ||
                            (i1 >= 0 && isCore[i1] === 1) ||
                            (i2 >= 0 && isCore[i2] === 1) ||
                            (i3 >= 0 && isCore[i3] === 1) ||
                            (i4 >= 0 && isCore[i4] === 1) ||
                            (i5 >= 0 && isCore[i5] === 1);
                        shouldRemove = touchesCore || nbCount === 5;
                    }
                } else if (mode === 'bevel') {
                    shouldRemove = nbCount <= 1 || (nbCount <= 3 && !hasOpposingPair);
                }

                if (shouldRemove) {
                    keepMask[i] = 0;
                } else {
                    ++keptCount;
                }
            }
            if (keptCount === 0) {
                keepMask.fill(1);
                return {
                    voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
                    addedCount: 0,
                    removedCount: 0,
                };
            }
        }

        if (mode === 'close' || mode === 'smooth' || mode === 'dilate' || mode === 'fill-cavities') {
            const offsets = [-1, 1, -strideY, strideY, -strideZ, strideZ];
            for (let i = 0; i < voxels.length; ++i) {
                const v = voxels[i];
                const baseCell = (v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox);
                for (let k = 0; k < 6; ++k) {
                    const nc = baseCell + offsets[k];
                    // -1 = unvisited empty; -2 = already tested empty; >=0 = occupied voxel
                    if (dense[nc] !== -1) {
                        continue;
                    }
                    dense[nc] = -2;

                    const idx0 = dense[nc - 1];
                    const idx1 = dense[nc + 1];
                    const idx2 = dense[nc - strideY];
                    const idx3 = dense[nc + strideY];
                    const idx4 = dense[nc - strideZ];
                    const idx5 = dense[nc + strideZ];

                    const p0 = idx0 >= 0 ? 1 : 0;
                    const p1 = idx1 >= 0 ? 1 : 0;
                    const p2 = idx2 >= 0 ? 1 : 0;
                    const p3 = idx3 >= 0 ? 1 : 0;
                    const p4 = idx4 >= 0 ? 1 : 0;
                    const p5 = idx5 >= 0 ? 1 : 0;
                    const nCount = p0 + p1 + p2 + p3 + p4 + p5;
                    const hasOpposingPair = (p0 & p1) !== 0 || (p2 & p3) !== 0 || (p4 & p5) !== 0;

                    let shouldFill = false;
                    if (mode === 'dilate') {
                        shouldFill = nCount >= 1;
                    } else if (mode === 'close') {
                        shouldFill = nCount >= 4 || (hasOpposingPair && nCount >= 3);
                    } else if (mode === 'smooth') {
                        shouldFill = nCount >= 5;
                    } else if (mode === 'fill-cavities') {
                        shouldFill = nCount >= 4 || (nCount === 3 && !hasOpposingPair);
                    }

                    if (shouldFill) {
                        const d = NEIGHBOURS_6[k];
                        additions.push({
                            x: v.x + d[0],
                            y: v.y + d[1],
                            z: v.z + d[2],
                            colour: resolveAveragedColourFromMasks(voxels, idx0, idx1, idx2, idx3, idx4, idx5),
                        });
                    }
                }
            }
        }
    } else {
        const map = index.map!;
        const seenCandidates = new Set<number>();

        if (mode === 'smooth' || mode === 'erode' || mode === 'bevel') {
            const isCore = mode === 'erode' ? new Uint8Array(voxels.length) : null;
            if (isCore) {
                for (let i = 0; i < voxels.length; ++i) {
                    const v = voxels[i];
                    const c =
                        (map.has(hashCoord(v.x - 1, v.y, v.z)) ? 1 : 0) +
                        (map.has(hashCoord(v.x + 1, v.y, v.z)) ? 1 : 0) +
                        (map.has(hashCoord(v.x, v.y - 1, v.z)) ? 1 : 0) +
                        (map.has(hashCoord(v.x, v.y + 1, v.z)) ? 1 : 0) +
                        (map.has(hashCoord(v.x, v.y, v.z - 1)) ? 1 : 0) +
                        (map.has(hashCoord(v.x, v.y, v.z + 1)) ? 1 : 0);
                    if (c === 6) {
                        isCore[i] = 1;
                    }
                }
            }

            let keptCount = 0;
            for (let i = 0; i < voxels.length; ++i) {
                const v = voxels[i];
                const i0 = map.get(hashCoord(v.x - 1, v.y, v.z)) ?? -1;
                const i1 = map.get(hashCoord(v.x + 1, v.y, v.z)) ?? -1;
                const i2 = map.get(hashCoord(v.x, v.y - 1, v.z)) ?? -1;
                const i3 = map.get(hashCoord(v.x, v.y + 1, v.z)) ?? -1;
                const i4 = map.get(hashCoord(v.x, v.y, v.z - 1)) ?? -1;
                const i5 = map.get(hashCoord(v.x, v.y, v.z + 1)) ?? -1;
                const p0 = i0 >= 0 ? 1 : 0;
                const p1 = i1 >= 0 ? 1 : 0;
                const p2 = i2 >= 0 ? 1 : 0;
                const p3 = i3 >= 0 ? 1 : 0;
                const p4 = i4 >= 0 ? 1 : 0;
                const p5 = i5 >= 0 ? 1 : 0;
                const nbCount = p0 + p1 + p2 + p3 + p4 + p5;
                const hasOpposingPair = (p0 & p1) !== 0 || (p2 & p3) !== 0 || (p4 & p5) !== 0;

                let shouldRemove = false;
                if (mode === 'smooth') {
                    shouldRemove = nbCount <= 1;
                } else if (mode === 'erode') {
                    if (nbCount < 6 && isCore) {
                        const touchesCore =
                            (i0 >= 0 && isCore[i0] === 1) ||
                            (i1 >= 0 && isCore[i1] === 1) ||
                            (i2 >= 0 && isCore[i2] === 1) ||
                            (i3 >= 0 && isCore[i3] === 1) ||
                            (i4 >= 0 && isCore[i4] === 1) ||
                            (i5 >= 0 && isCore[i5] === 1);
                        shouldRemove = touchesCore || nbCount === 5;
                    }
                } else if (mode === 'bevel') {
                    shouldRemove = nbCount <= 1 || (nbCount <= 3 && !hasOpposingPair);
                }

                if (shouldRemove) {
                    keepMask[i] = 0;
                } else {
                    ++keptCount;
                }
            }
            if (keptCount === 0) {
                keepMask.fill(1);
                return {
                    voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
                    addedCount: 0,
                    removedCount: 0,
                };
            }
        }

        if (mode === 'close' || mode === 'smooth' || mode === 'dilate' || mode === 'fill-cavities') {
            for (let i = 0; i < voxels.length; ++i) {
                const v = voxels[i];
                for (let k = 0; k < 6; ++k) {
                    const d = NEIGHBOURS_6[k];
                    const nx = v.x + d[0];
                    const ny = v.y + d[1];
                    const nz = v.z + d[2];
                    const cHash = hashCoord(nx, ny, nz);
                    if (map.has(cHash) || seenCandidates.has(cHash)) {
                        continue;
                    }
                    seenCandidates.add(cHash);

                    const idx0 = map.get(hashCoord(nx - 1, ny, nz)) ?? -1;
                    const idx1 = map.get(hashCoord(nx + 1, ny, nz)) ?? -1;
                    const idx2 = map.get(hashCoord(nx, ny - 1, nz)) ?? -1;
                    const idx3 = map.get(hashCoord(nx, ny + 1, nz)) ?? -1;
                    const idx4 = map.get(hashCoord(nx, ny, nz - 1)) ?? -1;
                    const idx5 = map.get(hashCoord(nx, ny, nz + 1)) ?? -1;

                    const p0 = idx0 >= 0 ? 1 : 0;
                    const p1 = idx1 >= 0 ? 1 : 0;
                    const p2 = idx2 >= 0 ? 1 : 0;
                    const p3 = idx3 >= 0 ? 1 : 0;
                    const p4 = idx4 >= 0 ? 1 : 0;
                    const p5 = idx5 >= 0 ? 1 : 0;
                    const nCount = p0 + p1 + p2 + p3 + p4 + p5;
                    const hasOpposingPair = (p0 & p1) !== 0 || (p2 & p3) !== 0 || (p4 & p5) !== 0;

                    let shouldFill = false;
                    if (mode === 'dilate') {
                        shouldFill = nCount >= 1;
                    } else if (mode === 'close') {
                        shouldFill = nCount >= 4 || (hasOpposingPair && nCount >= 3);
                    } else if (mode === 'smooth') {
                        shouldFill = nCount >= 5;
                    } else if (mode === 'fill-cavities') {
                        shouldFill = nCount >= 4 || (nCount === 3 && !hasOpposingPair);
                    }
                    if (shouldFill) {
                        additions.push({
                            x: nx,
                            y: ny,
                            z: nz,
                            colour: resolveAveragedColourFromMasks(voxels, idx0, idx1, idx2, idx3, idx4, idx5),
                        });
                    }
                }
            }
        }
    }

    const out: VoxelColourRecord[] = [];
    let removedCount = 0;
    for (let i = 0; i < voxels.length; ++i) {
        if (keepMask[i] === 1) {
            const v = voxels[i];
            out.push({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) });
        } else {
            ++removedCount;
        }
    }
    for (let i = 0; i < additions.length; ++i) {
        out.push(additions[i]);
    }

    return {
        voxels: out,
        addedCount: additions.length,
        removedCount,
    };
}

/**
 * Applies morphological 3D voxel filtering over 1..3 iterative passes:
 * - 'close': fills 1-voxel pinholes & thin surface gaps with neighbour-averaged colour.
 * - 'smooth': prunes isolated 1-neighbour spikes and fills 5/6-enclosed pockets.
 * - 'bevel': rounds off sharp protruding 90-degree outer corners & tips.
 * - 'fill-cavities': fills 3-way inside corner steps & concave pockets cleanly.
 * - 'dilate': expands outer shell by +1 block along 6-neighbours.
 * - 'erode': trims exposed outer 1-layer skin (with safety guard against wiping thin shells).
 */
export function applyVoxelMorphology(
    voxels: readonly VoxelColourRecord[],
    mode: TMorphMode,
    passes = 1,
): { voxels: VoxelColourRecord[]; addedCount: number; removedCount: number } {
    if (voxels.length === 0 || mode === 'none') {
        return {
            voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
            addedCount: 0,
            removedCount: 0,
        };
    }

    const safePasses = Number.isFinite(passes) ? Math.max(1, Math.min(3, Math.floor(passes))) : 1;
    let current: readonly VoxelColourRecord[] = voxels;
    let totalAdded = 0;
    let totalRemoved = 0;

    for (let p = 0; p < safePasses; ++p) {
        const step = applySingleMorphologyPass(current, mode);
        current = step.voxels;
        totalAdded += step.addedCount;
        totalRemoved += step.removedCount;
        if (step.addedCount === 0 && step.removedCount === 0) {
            break;
        }
    }

    const finalOut = current === voxels ?
        voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })) :
        current as VoxelColourRecord[];

    return {
        voxels: finalOut,
        addedCount: totalAdded,
        removedCount: totalRemoved,
    };
}

/**
 * Executes a sequential stack of morphology modifiers in order.
 * Disabled steps are skipped cleanly.
 */
export function applyVoxelMorphologyStack(
    voxels: readonly VoxelColourRecord[],
    steps: readonly IMorphModifierStep[],
): { voxels: VoxelColourRecord[]; addedCount: number; removedCount: number } {
    if (voxels.length === 0 || !steps || steps.length === 0) {
        return {
            voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
            addedCount: 0,
            removedCount: 0,
        };
    }

    let current: VoxelColourRecord[] = voxels.map((v) => ({
        x: v.x,
        y: v.y,
        z: v.z,
        colour: cloneColour(v.colour),
    }));
    let totalAdded = 0;
    let totalRemoved = 0;

    for (let i = 0; i < steps.length; ++i) {
        const step = steps[i];
        if (!step || !step.enabled || (step.mode as TMorphMode) === 'none') {
            continue;
        }
        const res = applyVoxelMorphology(current, step.mode, step.passes);
        current = res.voxels;
        totalAdded += res.addedCount;
        totalRemoved += res.removedCount;
    }

    return {
        voxels: current,
        addedCount: totalAdded,
        removedCount: totalRemoved,
    };
}

/**
 * Mirrors existing voxels across the model bounding-box center along X, Z, or both axes,
 * filling only missing symmetric cells while preserving all original voxels.
 */
export function computeMirroredVoxels(
    voxels: readonly VoxelColourRecord[],
    axis: TVoxelMirrorAxis,
): { voxels: VoxelColourRecord[]; addedCount: number } {
    if (voxels.length === 0 || axis === 'none') {
        return {
            voxels: voxels.map((v) => ({ x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) })),
            addedCount: 0,
        };
    }

    const bounds = getBounds(voxels);
    const out: VoxelColourRecord[] = voxels.map((v) => ({
        x: v.x,
        y: v.y,
        z: v.z,
        colour: cloneColour(v.colour),
    }));

    const ox = bounds.minX;
    const oy = bounds.minY;
    const oz = bounds.minZ;
    const sx = (bounds.maxX - ox) + 1;
    const sy = (bounds.maxY - oy) + 1;
    const sz = (bounds.maxZ - oz) + 1;
    const totalCells = sx * sy * sz;

    const sumX = bounds.minX + bounds.maxX;
    const sumZ = bounds.minZ + bounds.maxZ;
    let addedCount = 0;

    if (Number.isFinite(totalCells) && totalCells > 0 && totalCells <= MAX_GRID_CELLS) {
        const strideZ = sx;
        const strideY = sx * sz;
        const occupied = new Uint8Array(totalCells);
        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            occupied[(v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox)] = 1;
        }

        const tryAdd = (x: number, y: number, z: number, colour: RGBA) => {
            const idx = (y - oy) * strideY + (z - oz) * strideZ + (x - ox);
            if (occupied[idx] !== 0) {
                return;
            }
            occupied[idx] = 1;
            out.push({ x, y, z, colour: cloneColour(colour) });
            ++addedCount;
        };

        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            const mx = sumX - v.x;
            const mz = sumZ - v.z;
            if (axis === 'x') {
                tryAdd(mx, v.y, v.z, v.colour);
            } else if (axis === 'z') {
                tryAdd(v.x, v.y, mz, v.colour);
            } else if (axis === 'xz') {
                tryAdd(mx, v.y, v.z, v.colour);
                tryAdd(v.x, v.y, mz, v.colour);
                tryAdd(mx, v.y, mz, v.colour);
            }
        }
    } else {
        const occupied = new Set<number>();
        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            occupied.add(hashCoord(v.x, v.y, v.z));
        }

        const tryAdd = (x: number, y: number, z: number, colour: RGBA) => {
            const h = hashCoord(x, y, z);
            if (occupied.has(h)) {
                return;
            }
            occupied.add(h);
            out.push({ x, y, z, colour: cloneColour(colour) });
            ++addedCount;
        };

        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            const mx = sumX - v.x;
            const mz = sumZ - v.z;
            if (axis === 'x') {
                tryAdd(mx, v.y, v.z, v.colour);
            } else if (axis === 'z') {
                tryAdd(v.x, v.y, mz, v.colour);
            } else if (axis === 'xz') {
                tryAdd(mx, v.y, v.z, v.colour);
                tryAdd(v.x, v.y, mz, v.colour);
                tryAdd(mx, v.y, mz, v.colour);
            }
        }
    }

    return { voxels: out, addedCount };
}

/**
 * Computes the recommended cylindrical plinth radius and footprint center from the model's
 * lower stance region (bottom 35% of height, or at least 2 layers from minY).
 */
export function computeRecommendedPlinthRadius(
    voxels: readonly VoxelColourRecord[],
    extraPadding: number = 2,
): { autoMinRadius: number; recommendedRadius: number; cx: number; cz: number; minY: number; maxY: number } {
    if (voxels.length === 0) {
        return { autoMinRadius: 1, recommendedRadius: 1 + Math.max(0, Math.round(extraPadding)), cx: 0, cz: 0, minY: 0, maxY: 0 };
    }

    const bounds = getBounds(voxels);
    const height = Math.max(1, bounds.maxY - bounds.minY + 1);
    const footCutoffY = bounds.minY + Math.max(1, Math.floor(height * 0.35));

    let minFootX = Infinity;
    let maxFootX = -Infinity;
    let minFootZ = Infinity;
    let maxFootZ = -Infinity;
    let footCount = 0;

    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        if (v.y <= footCutoffY) {
            if (v.x < minFootX) minFootX = v.x;
            if (v.x > maxFootX) maxFootX = v.x;
            if (v.z < minFootZ) minFootZ = v.z;
            if (v.z > maxFootZ) maxFootZ = v.z;
            ++footCount;
        }
    }

    const cx = footCount > 0 ? (minFootX + maxFootX) * 0.5 : (bounds.minX + bounds.maxX) * 0.5;
    const cz = footCount > 0 ? (minFootZ + maxFootZ) * 0.5 : (bounds.minZ + bounds.maxZ) * 0.5;

    let maxDist = 0;
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        if (v.y <= footCutoffY || footCount === 0) {
            const dist = Math.hypot(v.x - cx, v.z - cz);
            if (dist > maxDist) {
                maxDist = dist;
            }
        }
    }

    const autoMinRadius = Math.max(1, Math.ceil(maxDist));
    const safePadding = Number.isFinite(extraPadding) ? Math.max(0, Math.min(16, Math.round(extraPadding))) : 2;
    return {
        autoMinRadius,
        recommendedRadius: autoMinRadius + safePadding,
        cx,
        cz,
        minY: bounds.minY,
        maxY: bounds.maxY,
    };
}

/**
 * Generates a solid cylindrical pedestal beneath the model.
 * - `radius`: manual radius in blocks; 0/undefined auto-computes min footprint radius + extraPadding.
 * - `thickness`: cylinder height in blocks (1..12).
 * - `embed`: lifts the cylinder upward into the model bottom so uneven feet both rest solidly on the base.
 * Existing model voxels are NEVER overwritten.
 */
export function computeCylindricalPlinthVoxels(
    voxels: readonly VoxelColourRecord[],
    options: ICylindricalPlinthOptions = {},
): { voxels: VoxelColourRecord[]; addedCount: number; radius: number; autoMinRadius: number; topY: number; bottomY: number } {
    if (voxels.length === 0) {
        return { voxels: [], addedCount: 0, radius: 0, autoMinRadius: 0, topY: 0, bottomY: 0 };
    }

    const extraPadding = options.extraPadding ?? 2;
    const rec = computeRecommendedPlinthRadius(voxels, extraPadding);
    const radius = (options.radius !== undefined && Number.isFinite(options.radius) && options.radius > 0) ?
        Math.max(1, Math.min(256, Math.round(options.radius))) :
        rec.recommendedRadius;
    const safeThickness = Number.isFinite(options.thickness) ?
        Math.max(1, Math.min(12, Math.floor(options.thickness!))) :
        2;
    const safeEmbed = Number.isFinite(options.embed) ?
        Math.max(0, Math.min(32, Math.floor(options.embed!))) :
        0;

    // topY = minY + embed - 1 (embed=0 sits flush beneath minY; embed=k overlaps k lowest layers)
    const topY = rec.minY + safeEmbed - 1;
    const bottomY = topY - safeThickness + 1;

    // Use a cohesive dark pedestal stone tone derived slightly from the model's lower average
    const baseColour: RGBA = { r: 0.36, g: 0.38, b: 0.41, a: 1.0 };

    const occupied = new Set<number>();
    const out: VoxelColourRecord[] = new Array(voxels.length);
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        occupied.add(hashCoord(v.x, v.y, v.z));
        out[i] = { x: v.x, y: v.y, z: v.z, colour: cloneColour(v.colour) };
    }

    const minX = Math.floor(rec.cx - radius);
    const maxX = Math.ceil(rec.cx + radius);
    const minZ = Math.floor(rec.cz - radius);
    const maxZ = Math.ceil(rec.cz + radius);
    const rSq = (radius + 0.35) * (radius + 0.35);

    let addedCount = 0;
    for (let y = bottomY; y <= topY; ++y) {
        for (let z = minZ; z <= maxZ; ++z) {
            const dz = z - rec.cz;
            for (let x = minX; x <= maxX; ++x) {
                const dx = x - rec.cx;
                if (dx * dx + dz * dz > rSq) {
                    continue;
                }
                const h = hashCoord(x, y, z);
                if (occupied.has(h)) {
                    continue;
                }
                occupied.add(h);
                out.push({ x, y, z, colour: cloneColour(baseColour) });
                ++addedCount;
            }
        }
    }

    return {
        voxels: out,
        addedCount,
        radius,
        autoMinRadius: rec.autoMinRadius,
        topY,
        bottomY,
    };
}

/**
 * Extrudes a flat structural plinth of `thickness` layers beneath the lowest footprint (`minY`),
 * inheriting each base column's colour.
 */
export function computeBasePlinthVoxels(
    voxels: readonly VoxelColourRecord[],
    thickness: number = 1,
): { voxels: VoxelColourRecord[]; addedCount: number } {
    const safeThickness = Number.isFinite(thickness) ? Math.max(1, Math.min(8, Math.floor(thickness))) : 1;
    if (voxels.length === 0) {
        return { voxels: [], addedCount: 0 };
    }

    let minY = Infinity;
    for (let i = 0; i < voxels.length; ++i) {
        if (voxels[i].y < minY) {
            minY = voxels[i].y;
        }
    }

    const out: VoxelColourRecord[] = voxels.map((v) => ({
        x: v.x,
        y: v.y,
        z: v.z,
        colour: cloneColour(v.colour),
    }));

    let addedCount = 0;
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        if (v.y !== minY) {
            continue;
        }
        // Cells below minY cannot be occupied yet since minY is the global minimum Y
        for (let dy = 1; dy <= safeThickness; ++dy) {
            out.push({ x: v.x, y: minY - dy, z: v.z, colour: cloneColour(v.colour) });
            ++addedCount;
        }
    }

    return { voxels: out, addedCount };
}

/**
 * Given a watertight boundary shell, flood-fills exterior air in a padded 3D grid,
 * then propagates surface colours inward layer-by-layer to fill every enclosed interior voxel.
 * Returns only the newly generated interior voxels.
 */
export function computeFloodSolidInterior(shellVoxels: readonly VoxelColourRecord[]): VoxelColourRecord[] {
    if (shellVoxels.length === 0) {
        return [];
    }

    const { minX, minY, minZ, maxX, maxY, maxZ } = getBounds(shellVoxels);
    const ox = minX - 1;
    const oy = minY - 1;
    const oz = minZ - 1;
    const sx = (maxX - minX) + 3;
    const sy = (maxY - minY) + 3;
    const sz = (maxZ - minZ) + 3;
    const totalCells = sx * sy * sz;

    if (!Number.isFinite(totalCells) || totalCells <= 0 || totalCells > MAX_GRID_CELLS) {
        return [];
    }

    // 0 = unvisited / interior, 1 = shell or resolved interior, 2 = exterior air
    const state = new Uint8Array(totalCells);
    const colR = new Float32Array(totalCells);
    const colG = new Float32Array(totalCells);
    const colB = new Float32Array(totalCells);
    const colA = new Float32Array(totalCells);

    const strideY = sx * sz;
    const strideZ = sx;

    const shellQueue = new Int32Array(totalCells);
    let fillHead = 0;
    let fillTail = 0;

    for (let i = 0; i < shellVoxels.length; ++i) {
        const v = shellVoxels[i];
        const c = (v.y - oy) * strideY + (v.z - oz) * strideZ + (v.x - ox);
        state[c] = 1;
        colR[c] = v.colour.r;
        colG[c] = v.colour.g;
        colB[c] = v.colour.b;
        colA[c] = v.colour.a;
        shellQueue[fillTail++] = c;
    }

    // 1. Exterior 6-connected air flood-fill from padded corner (0, 0, 0)
    const airQueue = new Int32Array(totalCells);
    let airHead = 0;
    let airTail = 0;
    state[0] = 2;
    airQueue[airTail++] = 0;

    while (airHead < airTail) {
        const c = airQueue[airHead++];
        const gx = c % sx;
        const rem = (c - gx) / sx;
        const gz = rem % sz;
        const gy = (rem - gz) / sz;

        if (gx > 0 && state[c - 1] === 0) { state[c - 1] = 2; airQueue[airTail++] = c - 1; }
        if (gx + 1 < sx && state[c + 1] === 0) { state[c + 1] = 2; airQueue[airTail++] = c + 1; }
        if (gz > 0 && state[c - strideZ] === 0) { state[c - strideZ] = 2; airQueue[airTail++] = c - strideZ; }
        if (gz + 1 < sz && state[c + strideZ] === 0) { state[c + strideZ] = 2; airQueue[airTail++] = c + strideZ; }
        if (gy > 0 && state[c - strideY] === 0) { state[c - strideY] = 2; airQueue[airTail++] = c - strideY; }
        if (gy + 1 < sy && state[c + strideY] === 0) { state[c + strideY] = 2; airQueue[airTail++] = c + strideY; }
    }

    // 2. Multi-source BFS inward from shell into remaining state === 0 interior cells
    const addedInterior: VoxelColourRecord[] = [];
    const resolveCell = (nc: number, fallbackCell: number) => {
        const ngx = nc % sx;
        const nrem = (nc - ngx) / sx;
        const ngz = nrem % sz;
        const ngy = (nrem - ngz) / sz;

        let lr = 0;
        let lg = 0;
        let lb = 0;
        let alphaSum = 0;
        let nbCount = 0;

        if (ngx > 0 && state[nc - 1] === 1) {
            const nb = nc - 1;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }
        if (ngx + 1 < sx && state[nc + 1] === 1) {
            const nb = nc + 1;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }
        if (ngz > 0 && state[nc - strideZ] === 1) {
            const nb = nc - strideZ;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }
        if (ngz + 1 < sz && state[nc + strideZ] === 1) {
            const nb = nc + strideZ;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }
        if (ngy > 0 && state[nc - strideY] === 1) {
            const nb = nc - strideY;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }
        if (ngy + 1 < sy && state[nc + strideY] === 1) {
            const nb = nc + strideY;
            const a = colA[nb];
            const w = a <= 0 ? 0 : (a >= 1 ? 1 : a);
            lr += RGBAUtil.srgbToLinear(colR[nb]) * w;
            lg += RGBAUtil.srgbToLinear(colG[nb]) * w;
            lb += RGBAUtil.srgbToLinear(colB[nb]) * w;
            alphaSum += w;
            ++nbCount;
        }

        let resolvedColour: RGBA;
        if (nbCount === 0) {
            resolvedColour = {
                r: colR[fallbackCell],
                g: colG[fallbackCell],
                b: colB[fallbackCell],
                a: colA[fallbackCell],
            };
        } else if (alphaSum <= 1e-6) {
            resolvedColour = { r: 0, g: 0, b: 0, a: 0 };
        } else {
            resolvedColour = {
                r: RGBAUtil.linearToSrgb(lr / alphaSum),
                g: RGBAUtil.linearToSrgb(lg / alphaSum),
                b: RGBAUtil.linearToSrgb(lb / alphaSum),
                a: alphaSum / nbCount,
            };
        }

        state[nc] = 1;
        colR[nc] = resolvedColour.r;
        colG[nc] = resolvedColour.g;
        colB[nc] = resolvedColour.b;
        colA[nc] = resolvedColour.a;
        shellQueue[fillTail++] = nc;

        addedInterior.push({
            x: ngx + ox,
            y: ngy + oy,
            z: ngz + oz,
            colour: resolvedColour,
        });
    };

    while (fillHead < fillTail) {
        const c = shellQueue[fillHead++];
        const gx = c % sx;
        const rem = (c - gx) / sx;
        const gz = rem % sz;
        const gy = (rem - gz) / sz;

        if (gx > 0 && state[c - 1] === 0) resolveCell(c - 1, c);
        if (gx + 1 < sx && state[c + 1] === 0) resolveCell(c + 1, c);
        if (gz > 0 && state[c - strideZ] === 0) resolveCell(c - strideZ, c);
        if (gz + 1 < sz && state[c + strideZ] === 0) resolveCell(c + strideZ, c);
        if (gy > 0 && state[c - strideY] === 0) resolveCell(c - strideY, c);
        if (gy + 1 < sy && state[c + strideY] === 0) resolveCell(c + strideY, c);
    }

    return addedInterior;
}
