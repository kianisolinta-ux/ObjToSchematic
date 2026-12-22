import { getSlabCatalog, getStairCatalog, isSlabBlockId, isStairBlockId } from './asset_registry';
import { Atlas, TAtlasBlock } from './atlas';
import { RGBA, RGBAUtil } from './colour';
import { ciede2000DeltaEFromLab } from './colour_algorithms';
import { TBlockSelectionAlgorithm } from './util/type_util';
import { TVoxelisers } from './voxelisers/voxelisers';

export const SLAB_STAIR_ALGORITHM = 'slab-stair' as const;

export type TStairFacing = 'north' | 'south' | 'east' | 'west';
export type TStairHalf = 'bottom' | 'top';
export type TStairShape = 'straight' | 'inner_left' | 'inner_right' | 'outer_left' | 'outer_right';

export type TSubVoxelShapeKind = 'full' | 'slab_bottom' | 'slab_top' | 'stair';

export interface ISubVoxelShapeClassification {
    kind: TSubVoxelShapeKind;
    facing?: TStairFacing;
    half?: TStairHalf;
    stairShape?: TStairShape;
    canonicalMask: number;
    iou: number;
}

export interface IPrecomputedBlockEval {
    lab: readonly [number, number, number];
    alpha: number;
    facesAllSame: boolean;
    // Face order matching EFaceVisibility bits: Up(0), Down(1), North(2), East(3), South(4), West(5)
    faceLabs: ReadonlyArray<readonly [number, number, number]>;
    faceLinR: Float64Array;
    faceLinG: Float64Array;
    faceLinB: Float64Array;
    faceAlpha: Float64Array;
}

export interface ISlabStairFamily {
    key: string;
    fullBlock: TAtlasBlock;
    slabId?: string;
    stairId?: string;
    fullColour: RGBA;
    slabColour: RGBA;
    stairColour: RGBA;
    labFull: readonly [number, number, number];
    labSlab: readonly [number, number, number];
    labStair: readonly [number, number, number];
    evalFull: IPrecomputedBlockEval;
    evalSlab: IPrecomputedBlockEval;
    evalStair: IPrecomputedBlockEval;
}

export interface IRenderBox {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

// Octant bit convention matching src/voxelisers/voxel_algos_math.ts SUB_VOXEL_OFFSETS:
// bit = ox + (oy << 1) + (oz << 2)
// ox: 0 = -X (west),  1 = +X (east)
// oy: 0 = -Y (bottom), 1 = +Y (top)
// oz: 0 = -Z (north), 1 = +Z (south)
export const OCTANT_MASK_FULL = 0b11111111; // 0xFF
export const OCTANT_MASK_BOTTOM = 0b00110011; // 0x33
export const OCTANT_MASK_TOP = 0b11001100; // 0xCC
export const OCTANT_MASK_NORTH = 0b00001111; // 0x0F (-Z)
export const OCTANT_MASK_SOUTH = 0b11110000; // 0xF0 (+Z)
export const OCTANT_MASK_WEST = 0b01010101; // 0x55 (-X)
export const OCTANT_MASK_EAST = 0b10101010; // 0xAA (+X)

export const STAIR_FACINGS: ReadonlyArray<TStairFacing> = ['north', 'east', 'south', 'west'];
export const STAIR_HALVES: ReadonlyArray<TStairHalf> = ['bottom', 'top'];
export const STAIR_SHAPES: ReadonlyArray<TStairShape> = [
    'straight',
    'inner_left',
    'inner_right',
    'outer_left',
    'outer_right',
];

export function ccwDir(facing: TStairFacing): TStairFacing {
    switch (facing) {
        case 'north': return 'west';
        case 'west': return 'south';
        case 'south': return 'east';
        case 'east': return 'north';
    }
}

export function cwDir(facing: TStairFacing): TStairFacing {
    switch (facing) {
        case 'north': return 'east';
        case 'east': return 'south';
        case 'south': return 'west';
        case 'west': return 'north';
    }
}

export function oppDir(facing: TStairFacing): TStairFacing {
    switch (facing) {
        case 'north': return 'south';
        case 'south': return 'north';
        case 'east': return 'west';
        case 'west': return 'east';
    }
}

export function dirOffset(facing: TStairFacing): readonly [number, number] {
    switch (facing) {
        case 'north': return [0, -1];
        case 'south': return [0, 1];
        case 'east': return [1, 0];
        case 'west': return [-1, 0];
    }
}

export function dirMask(facing: TStairFacing): number {
    switch (facing) {
        case 'north': return OCTANT_MASK_NORTH;
        case 'south': return OCTANT_MASK_SOUTH;
        case 'east': return OCTANT_MASK_EAST;
        case 'west': return OCTANT_MASK_WEST;
    }
}

export function isPerpendicularFacing(a: TStairFacing, b: TStairFacing): boolean {
    return a !== b && a !== oppDir(b);
}

function computeStairMask(facing: TStairFacing, half: TStairHalf, stairShape: TStairShape): number {
    const base = half === 'top' ? OCTANT_MASK_TOP : OCTANT_MASK_BOTTOM;
    const step = half === 'top' ? OCTANT_MASK_BOTTOM : OCTANT_MASK_TOP;
    const fMask = dirMask(facing);
    switch (stairShape) {
        case 'outer_left':
            return base | (step & fMask & dirMask(ccwDir(facing)));
        case 'outer_right':
            return base | (step & fMask & dirMask(cwDir(facing)));
        case 'inner_left':
            return base | (step & (fMask | dirMask(ccwDir(facing))));
        case 'inner_right':
            return base | (step & (fMask | dirMask(cwDir(facing))));
        case 'straight':
        default:
            return base | (step & fMask);
    }
}

interface IShapeCandidate {
    kind: TSubVoxelShapeKind;
    facing?: TStairFacing;
    half?: TStairHalf;
    stairShape?: TStairShape;
    mask: number;
    priority: number;
}

// In Minecraft, stair `facing` points toward the full-height (back/ascending) side.
// Includes full (1), bottom/top slabs (2), and all 40 stair states (4 facings × 2 halves × 5 shapes).
const SHAPE_CANDIDATES: ReadonlyArray<IShapeCandidate> = (() => {
    const list: IShapeCandidate[] = [
        { kind: 'full', mask: OCTANT_MASK_FULL, priority: 4 },
        { kind: 'slab_bottom', mask: OCTANT_MASK_BOTTOM, priority: 3 },
        { kind: 'slab_top', mask: OCTANT_MASK_TOP, priority: 3 },
    ];
    for (const half of STAIR_HALVES) {
        for (const facing of STAIR_FACINGS) {
            for (const stairShape of STAIR_SHAPES) {
                list.push({
                    kind: 'stair',
                    facing,
                    half,
                    stairShape,
                    mask: computeStairMask(facing, half, stairShape),
                    priority: stairShape === 'straight' ? 2 : 1,
                });
            }
        }
    }
    return list;
})();

const STAIR_MASK_LOOKUP = new Map<string, number>();
for (const half of STAIR_HALVES) {
    for (const facing of STAIR_FACINGS) {
        for (const stairShape of STAIR_SHAPES) {
            STAIR_MASK_LOOKUP.set(`${facing}:${half}:${stairShape}`, computeStairMask(facing, half, stairShape));
        }
    }
}

const POPCOUNT_8 = new Uint8Array(256);
for (let i = 0; i < 256; ++i) {
    let v = i;
    let c = 0;
    while (v !== 0) {
        v &= v - 1;
        ++c;
    }
    POPCOUNT_8[i] = c;
}

export function stripBlockStateProperties(blockName: string): string {
    const idx = blockName.indexOf('[');
    return idx >= 0 ? blockName.slice(0, idx) : blockName;
}

export function isSlabOrStairBlockName(blockName: string): boolean {
    const base = stripBlockStateProperties(blockName).trim();
    const ns = base.includes(':') ? base : `minecraft:${base}`;
    if (ns.endsWith('_slab_double')) {
        return false;
    }
    return isSlabBlockId(ns) || isStairBlockId(ns) || ns.endsWith('_slab') || ns.endsWith('_stairs');
}

export function parseBlockStateProperties(blockName: string): { baseId: string; props: Record<string, string> } {
    const trimmed = blockName.trim();
    const openIdx = trimmed.indexOf('[');
    if (openIdx < 0 || !trimmed.endsWith(']')) {
        const ns = trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
        return { baseId: ns, props: {} };
    }
    const rawBase = trimmed.slice(0, openIdx);
    const baseId = rawBase.includes(':') ? rawBase : `minecraft:${rawBase}`;
    const propStr = trimmed.slice(openIdx + 1, -1);
    const props: Record<string, string> = {};
    if (propStr.length > 0) {
        for (const pair of propStr.split(',')) {
            const eq = pair.indexOf('=');
            if (eq > 0) {
                props[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
            }
        }
    }
    return { baseId, props };
}

export function parseSlabState(blockName: string): { baseId: string; type: 'bottom' | 'top' | 'double' } | null {
    const { baseId, props } = parseBlockStateProperties(blockName);
    if (baseId.endsWith('_slab_double')) {
        return null;
    }
    if (!isSlabBlockId(baseId) && !baseId.endsWith('_slab')) {
        return null;
    }
    const t = props.type;
    const type: 'bottom' | 'top' | 'double' = t === 'top' || t === 'double' ? t : 'bottom';
    return { baseId, type };
}

export function isValidStairShape(value: string | undefined): value is TStairShape {
    return (
        value === 'straight' ||
        value === 'inner_left' ||
        value === 'inner_right' ||
        value === 'outer_left' ||
        value === 'outer_right'
    );
}

export function parseStairState(blockName: string): { baseId: string; facing: TStairFacing; half: TStairHalf; shape: TStairShape } | null {
    const { baseId, props } = parseBlockStateProperties(blockName);
    if (!isStairBlockId(baseId) && !baseId.endsWith('_stairs')) {
        return null;
    }
    const rawFacing = props.facing;
    const facing: TStairFacing = (
        rawFacing === 'north' || rawFacing === 'south' || rawFacing === 'east' || rawFacing === 'west'
    ) ? rawFacing : 'north';
    const half: TStairHalf = props.half === 'top' ? 'top' : 'bottom';
    const shape: TStairShape = isValidStairShape(props.shape) ? props.shape : 'straight';
    return { baseId, facing, half, shape };
}

export function formatSlabBlockName(slabId: string, type: 'bottom' | 'top'): string {
    const base = stripBlockStateProperties(slabId);
    const ns = base.includes(':') ? base : `minecraft:${base}`;
    return `${ns}[type=${type}]`;
}

export function formatStairBlockName(
    stairId: string,
    facing: TStairFacing,
    half: TStairHalf,
    shape: TStairShape = 'straight',
): string {
    const base = stripBlockStateProperties(stairId);
    const ns = base.includes(':') ? base : `minecraft:${base}`;
    return `${ns}[facing=${facing},half=${half},shape=${shape}]`;
}

export function getCanonicalMaskForShape(
    kind: TSubVoxelShapeKind,
    facing?: TStairFacing,
    half?: TStairHalf,
    stairShape: TStairShape = 'straight',
): number {
    if (kind === 'full') return OCTANT_MASK_FULL;
    if (kind === 'slab_bottom') return OCTANT_MASK_BOTTOM;
    if (kind === 'slab_top') return OCTANT_MASK_TOP;
    if (!facing || !half) return OCTANT_MASK_FULL;
    return STAIR_MASK_LOOKUP.get(`${facing}:${half}:${stairShape}`) ?? OCTANT_MASK_FULL;
}

export interface IStairNeighborInfo {
    facing: TStairFacing;
    half: TStairHalf;
}

/**
 * Computes the exact stair `shape` rendered by Minecraft Java Edition's
 * `StairBlock.getStairsShape(state, world, pos)` given neighboring stair states:
 * - Side-by-side stairs facing the same direction remain `straight`.
 * - An isolated/first stair with no perpendicular same-half neighbor is ALWAYS `straight`.
 * - A perpendicular same-half neighbor behind (`pos + dir(facing)`) produces `outer_left` / `outer_right`
 *   (1 upper quadrant, 3 lower) unless locked by a same-facing/same-half neighbor on the opposite side.
 * - A perpendicular same-half neighbor in front (`pos - dir(facing)`) produces `inner_left` / `inner_right`
 *   (3 upper quadrants, 1 lower) unless locked by a same-facing/same-half neighbor along that direction.
 * - Works identically off straight OR already-turned neighbor stairs as long as `half` matches.
 */
export function resolveMinecraftStairShape(
    x: number,
    y: number,
    z: number,
    facing: TStairFacing,
    half: TStairHalf,
    getStairAt: (nx: number, ny: number, nz: number) => IStairNeighborInfo | undefined,
): TStairShape {
    const canTakeShape = (dir: TStairFacing): boolean => {
        const [dx, dz] = dirOffset(dir);
        const side = getStairAt(x + dx, y, z + dz);
        return !side || side.facing !== facing || side.half !== half;
    };

    const [bx, bz] = dirOffset(facing);
    const back = getStairAt(x + bx, y, z + bz);
    if (back && back.half === half && isPerpendicularFacing(back.facing, facing) && canTakeShape(oppDir(back.facing))) {
        return back.facing === ccwDir(facing) ? 'outer_left' : 'outer_right';
    }

    const [fx, fz] = dirOffset(oppDir(facing));
    const front = getStairAt(x + fx, y, z + fz);
    if (front && front.half === half && isPerpendicularFacing(front.facing, facing) && canTakeShape(front.facing)) {
        return front.facing === ccwDir(facing) ? 'inner_left' : 'inner_right';
    }

    return 'straight';
}

/**
 * Picks the stair `facing` (with matching `half`) whose real Minecraft-resolved `shape`
 * achieves the highest IoU against the cell's raw 8-bit sub-voxel octant mask.
 */
export function pickBestMinecraftFacingForStairMask(
    rawMask: number,
    x: number,
    y: number,
    z: number,
    half: TStairHalf,
    preferredFacing: TStairFacing,
    getStairAt: (nx: number, ny: number, nz: number) => IStairNeighborInfo | undefined,
): { facing: TStairFacing; shape: TStairShape; iou: number } {
    const mask = rawMask & 0xff;
    let bestFacing: TStairFacing = preferredFacing;
    let bestShape: TStairShape = resolveMinecraftStairShape(x, y, z, preferredFacing, half, getStairAt);
    const bestMask = getCanonicalMaskForShape('stair', bestFacing, half, bestShape);
    const bestInter = POPCOUNT_8[mask & bestMask];
    const bestUnion = POPCOUNT_8[mask | bestMask];
    let bestIou = bestUnion > 0 ? bestInter / bestUnion : 0;
    let bestHamming = POPCOUNT_8[mask ^ bestMask];

    for (let i = 0; i < STAIR_FACINGS.length; ++i) {
        const candFacing = STAIR_FACINGS[i];
        if (candFacing === preferredFacing) {
            continue;
        }
        const candShape = resolveMinecraftStairShape(x, y, z, candFacing, half, getStairAt);
        const candMask = getCanonicalMaskForShape('stair', candFacing, half, candShape);
        const inter = POPCOUNT_8[mask & candMask];
        const union = POPCOUNT_8[mask | candMask];
        const iou = union > 0 ? inter / union : 0;
        const hamming = POPCOUNT_8[mask ^ candMask];
        if (
            iou > bestIou + 1e-6 ||
            (Math.abs(iou - bestIou) <= 1e-6 && hamming < bestHamming)
        ) {
            bestFacing = candFacing;
            bestShape = candShape;
            bestIou = iou;
            bestHamming = hamming;
        }
    }

    return { facing: bestFacing, shape: bestShape, iou: bestIou };
}

/**
 * Classifies an 8-bit 2×2×2 octant occupancy mask into the best-matching full block,
 * bottom/top slab, or straight stair orientation using Intersection-over-Union (IoU).
 */
export function classifySubVoxelShape(
    rawMask: number,
    options?: { allowSlab?: boolean; allowStair?: boolean },
): ISubVoxelShapeClassification {
    const mask = rawMask & 0xff;
    const allowSlab = options?.allowSlab ?? true;
    const allowStair = options?.allowStair ?? true;

    if (mask === 0 || mask === OCTANT_MASK_FULL) {
        return { kind: 'full', canonicalMask: OCTANT_MASK_FULL, iou: mask === OCTANT_MASK_FULL ? 1 : 0 };
    }

    let best: IShapeCandidate = SHAPE_CANDIDATES[0];
    let bestIou = -1;
    let bestHamming = 99;

    for (let i = 0; i < SHAPE_CANDIDATES.length; ++i) {
        const cand = SHAPE_CANDIDATES[i];
        if ((cand.kind === 'slab_bottom' || cand.kind === 'slab_top') && !allowSlab) {
            continue;
        }
        if (cand.kind === 'stair' && !allowStair) {
            continue;
        }

        const inter = POPCOUNT_8[mask & cand.mask];
        const union = POPCOUNT_8[mask | cand.mask];
        const iou = union > 0 ? inter / union : 0;
        const hamming = POPCOUNT_8[mask ^ cand.mask];

        const better =
            iou > bestIou + 1e-6 ||
            (Math.abs(iou - bestIou) <= 1e-6 && hamming < bestHamming) ||
            (Math.abs(iou - bestIou) <= 1e-6 && hamming === bestHamming && cand.priority > best.priority);

        if (better) {
            best = cand;
            bestIou = iou;
            bestHamming = hamming;
        }
    }

    return {
        kind: best.kind,
        facing: best.facing,
        half: best.half,
        stairShape: best.stairShape,
        canonicalMask: best.mask,
        iou: bestIou,
    };
}

function makeHalfStepBox(facing: TStairFacing, stepMinY: number, stepMaxY: number): IRenderBox {
    switch (facing) {
        case 'east':
            return { minX: 0.0, minY: stepMinY, minZ: -0.5, maxX: 0.5, maxY: stepMaxY, maxZ: 0.5 };
        case 'west':
            return { minX: -0.5, minY: stepMinY, minZ: -0.5, maxX: 0.0, maxY: stepMaxY, maxZ: 0.5 };
        case 'south':
            return { minX: -0.5, minY: stepMinY, minZ: 0.0, maxX: 0.5, maxY: stepMaxY, maxZ: 0.5 };
        case 'north':
        default:
            return { minX: -0.5, minY: stepMinY, minZ: -0.5, maxX: 0.5, maxY: stepMaxY, maxZ: 0.0 };
    }
}

function makeQuarterStepBox(
    dirA: TStairFacing,
    dirB: TStairFacing,
    stepMinY: number,
    stepMaxY: number,
): IRenderBox {
    const minX = (dirA === 'east' || dirB === 'east') ? 0.0 : -0.5;
    const maxX = (dirA === 'west' || dirB === 'west') ? 0.0 : 0.5;
    const minZ = (dirA === 'south' || dirB === 'south') ? 0.0 : -0.5;
    const maxZ = (dirA === 'north' || dirB === 'north') ? 0.0 : 0.5;
    return { minX, minY: stepMinY, minZ, maxX, maxY: stepMaxY, maxZ };
}

/**
 * Returns the local unit-cell render boxes (centred at 0, spanning [-0.5, +0.5])
 * for a classified sub-voxel shape. Shared by both voxel-mesh and block-mesh rendering.
 * - Straight stairs: 2 boxes (6/8 volume)
 * - Outer corner stairs: 2 boxes (5/8 volume: 1 upper quadrant, 3 lower)
 * - Inner corner stairs: 3 non-overlapping boxes (7/8 volume: 3 upper quadrants, 1 lower)
 */
export function getRenderBoxesForShape(shape: ISubVoxelShapeClassification): ReadonlyArray<IRenderBox> {
    if (shape.kind === 'slab_bottom') {
        return [{ minX: -0.5, minY: -0.5, minZ: -0.5, maxX: 0.5, maxY: 0.0, maxZ: 0.5 }];
    }
    if (shape.kind === 'slab_top') {
        return [{ minX: -0.5, minY: 0.0, minZ: -0.5, maxX: 0.5, maxY: 0.5, maxZ: 0.5 }];
    }
    if (shape.kind === 'stair') {
        const isTop = shape.half === 'top';
        const baseBox: IRenderBox = isTop ?
            { minX: -0.5, minY: 0.0, minZ: -0.5, maxX: 0.5, maxY: 0.5, maxZ: 0.5 } :
            { minX: -0.5, minY: -0.5, minZ: -0.5, maxX: 0.5, maxY: 0.0, maxZ: 0.5 };
        const stepMinY = isTop ? -0.5 : 0.0;
        const stepMaxY = isTop ? 0.0 : 0.5;
        const facing: TStairFacing = shape.facing ?? 'north';
        const stairShape: TStairShape = shape.stairShape ?? 'straight';

        if (stairShape === 'outer_left') {
            return [baseBox, makeQuarterStepBox(facing, ccwDir(facing), stepMinY, stepMaxY)];
        }
        if (stairShape === 'outer_right') {
            return [baseBox, makeQuarterStepBox(facing, cwDir(facing), stepMinY, stepMaxY)];
        }
        if (stairShape === 'inner_left') {
            return [
                baseBox,
                makeHalfStepBox(facing, stepMinY, stepMaxY),
                makeQuarterStepBox(oppDir(facing), ccwDir(facing), stepMinY, stepMaxY),
            ];
        }
        if (stairShape === 'inner_right') {
            return [
                baseBox,
                makeHalfStepBox(facing, stepMinY, stepMaxY),
                makeQuarterStepBox(oppDir(facing), cwDir(facing), stepMinY, stepMaxY),
            ];
        }
        return [baseBox, makeHalfStepBox(facing, stepMinY, stepMaxY)];
    }

    return [{ minX: -0.5, minY: -0.5, minZ: -0.5, maxX: 0.5, maxY: 0.5, maxZ: 0.5 }];
}

/**
 * Returns the local unit-cell render boxes (centred at 0, spanning [-0.5, +0.5])
 * for a full block, slab, or any stair shape (straight, inner/outer corner).
 * Shared by WebGL buffer generation and tests.
 */
export function getBlockRenderBoxes(blockName: string): ReadonlyArray<IRenderBox> {
    const slab = parseSlabState(blockName);
    if (slab) {
        if (slab.type === 'bottom') {
            return getRenderBoxesForShape({ kind: 'slab_bottom', canonicalMask: OCTANT_MASK_BOTTOM, iou: 1 });
        }
        if (slab.type === 'top') {
            return getRenderBoxesForShape({ kind: 'slab_top', canonicalMask: OCTANT_MASK_TOP, iou: 1 });
        }
        return getRenderBoxesForShape({ kind: 'full', canonicalMask: OCTANT_MASK_FULL, iou: 1 });
    }

    const stair = parseStairState(blockName);
    if (stair) {
        return getRenderBoxesForShape({
            kind: 'stair',
            facing: stair.facing,
            half: stair.half,
            stairShape: stair.shape,
            canonicalMask: getCanonicalMaskForShape('stair', stair.facing, stair.half, stair.shape),
            iou: 1,
        });
    }

    return getRenderBoxesForShape({ kind: 'full', canonicalMask: OCTANT_MASK_FULL, iou: 1 });
}

function resolveFullBlockForVariant(
    variantId: string,
    atlasBlocks: Map<string, TAtlasBlock>,
): TAtlasBlock | undefined {
    const shortId = variantId.replace(/^minecraft:/, '');
    if (shortId === 'petrified_oak_slab' || shortId.startsWith('waxed_')) {
        return undefined;
    }
    const stem = shortId.replace(/_(slab|stairs)$/, '');
    const candidates = [
        `minecraft:${stem}`,
        `minecraft:${stem}_planks`,
        `minecraft:${stem}_block`,
        `minecraft:${stem}s`,
        `minecraft:${stem}_bricks`,
        `minecraft:${stem.replace(/brick$/, 'bricks')}`,
        `minecraft:${stem.replace(/tile$/, 'tiles')}`,
    ];
    for (const cand of candidates) {
        const block = atlasBlocks.get(cand);
        if (block) {
            return block;
        }
    }
    return undefined;
}

function rgbaToLab(c: RGBA): [number, number, number] {
    return RGBAUtil.toLab(c);
}

function buildPrecomputedEval(colour: RGBA, faces: TAtlasBlock['faces']): IPrecomputedBlockEval {
    const baseLab = rgbaToLab(colour);
    const ordered: RGBA[] = [
        faces?.up?.colour ?? colour,
        faces?.down?.colour ?? colour,
        faces?.north?.colour ?? colour,
        faces?.east?.colour ?? colour,
        faces?.south?.colour ?? colour,
        faces?.west?.colour ?? colour,
    ];

    const c0 = ordered[0];
    let facesAllSame = true;
    for (let i = 1; i < 6; ++i) {
        const ci = ordered[i];
        if (
            Math.abs(ci.r - c0.r) > 1e-4 ||
            Math.abs(ci.g - c0.g) > 1e-4 ||
            Math.abs(ci.b - c0.b) > 1e-4 ||
            Math.abs(ci.a - c0.a) > 1e-4
        ) {
            facesAllSame = false;
            break;
        }
    }

    const faceLabs: Array<readonly [number, number, number]> = new Array(6);
    const faceLinR = new Float64Array(6);
    const faceLinG = new Float64Array(6);
    const faceLinB = new Float64Array(6);
    const faceAlpha = new Float64Array(6);
    for (let i = 0; i < 6; ++i) {
        const ci = ordered[i];
        faceLabs[i] = facesAllSame ? baseLab : rgbaToLab(ci);
        faceLinR[i] = RGBAUtil.srgbToLinear(ci.r);
        faceLinG[i] = RGBAUtil.srgbToLinear(ci.g);
        faceLinB[i] = RGBAUtil.srgbToLinear(ci.b);
        faceAlpha[i] = ci.a;
    }

    return {
        lab: baseLab,
        alpha: colour.a,
        facesAllSame,
        faceLabs,
        faceLinR,
        faceLinG,
        faceLinB,
        faceAlpha,
    };
}

// In CIEDE2000 (kL=1), SL = 1 + 0.015*(L-50)^2 / sqrt(20+(L-50)^2) <= 1.7471.
// Thus |dL| * 0.571 is a mathematically sound lower bound on ΔE00.
const CIEDE2000_DL_LOWER_BOUND_SCALE = 0.571;

const _scratchAvgColour: RGBA = { r: 0, g: 0, b: 0, a: 1 };

function fastBlockColorChartRawScore(
    targetLab: readonly [number, number, number],
    targetAlpha: number,
    ev: IPrecomputedBlockEval,
    contextualAveraging: boolean,
    faceVisibility: number | undefined,
    bestLimit: number,
): number {
    const useFaces = contextualAveraging && !ev.facesAllSame && (faceVisibility === undefined || faceVisibility !== 0);
    if (!useFaces) {
        const alphaPenalty = Math.abs(targetAlpha - ev.alpha) * 36.0;
        const dL = targetLab[0] - ev.lab[0];
        if ((dL < 0 ? -dL : dL) * CIEDE2000_DL_LOWER_BOUND_SCALE + alphaPenalty >= bestLimit) {
            return Infinity;
        }
        const de = ciede2000DeltaEFromLab(targetLab, ev.lab);
        const raw = de + alphaPenalty;
        return raw > 0 ? raw : 0;
    }

    const mask = faceVisibility === undefined || faceVisibility === 0 ? 0b111111 : faceVisibility;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumA = 0;
    let count = 0;
    let maxFaceScore = 0;
    let sumSq = 0;

    for (let bit = 0; bit < 6; ++bit) {
        if ((mask & (1 << bit)) === 0) {
            continue;
        }
        sumR += ev.faceLinR[bit];
        sumG += ev.faceLinG[bit];
        sumB += ev.faceLinB[bit];
        sumA += ev.faceAlpha[bit];
        const fsRaw = ciede2000DeltaEFromLab(targetLab, ev.faceLabs[bit]) +
            Math.abs(targetAlpha - ev.faceAlpha[bit]) * 36.0;
        const fs = fsRaw > 0 ? fsRaw : 0;
        if (fs > maxFaceScore) {
            maxFaceScore = fs;
        }
        sumSq += fs * fs;
        ++count;
    }

    if (count === 0) {
        const alphaPenalty = Math.abs(targetAlpha - ev.alpha) * 36.0;
        const de = ciede2000DeltaEFromLab(targetLab, ev.lab);
        const raw = de + alphaPenalty;
        return raw > 0 ? raw : 0;
    }

    if (count === 1) {
        return maxFaceScore;
    }

    const inv = 1.0 / count;
    _scratchAvgColour.r = RGBAUtil.linearToSrgb(sumR * inv);
    _scratchAvgColour.g = RGBAUtil.linearToSrgb(sumG * inv);
    _scratchAvgColour.b = RGBAUtil.linearToSrgb(sumB * inv);
    _scratchAvgColour.a = sumA * inv;
    const avgLab = RGBAUtil.toLab(_scratchAvgColour);
    const avgRaw = ciede2000DeltaEFromLab(targetLab, avgLab) +
        Math.abs(targetAlpha - _scratchAvgColour.a) * 36.0;
    const avgScore = avgRaw > 0 ? avgRaw : 0;
    const rmsScore = Math.sqrt(sumSq * inv);
    return 0.35 * avgScore + 0.35 * rmsScore + 0.30 * maxFaceScore;
}

function isOpaqueMaterialBlock(block: TAtlasBlock): boolean {
    if (block.colour.a < 0.99) {
        return false;
    }
    const n = block.name;
    if (n.endsWith('_slab_double')) {
        return false;
    }
    return true;
}

const _familyCache = new WeakMap<Atlas, ISlabStairFamily[]>();
const _blockEvalCache = new WeakMap<TAtlasBlock, IPrecomputedBlockEval>();

function getOrBuildBlockEval(block: TAtlasBlock): IPrecomputedBlockEval {
    let ev = _blockEvalCache.get(block);
    if (!ev) {
        ev = buildPrecomputedEval(block.colour, block.faces);
        _blockEvalCache.set(block, ev);
    }
    return ev;
}

/**
 * Builds the curated list of material families where a full block in the texture atlas
 * has a matching slab and/or straight stairs in Minecraft 26.4.1.
 */
export function buildSlabStairFamilies(
    atlas: Atlas,
    allowedBlockNames?: ReadonlyArray<string>,
): ISlabStairFamily[] {
    let allFamilies = _familyCache.get(atlas);
    if (!allFamilies) {
        const atlasBlocks = atlas.getBlocks();
        const byFullName = new Map<string, ISlabStairFamily>();

        const ensureFamily = (fullBlock: TAtlasBlock): ISlabStairFamily => {
            let fam = byFullName.get(fullBlock.name);
            if (!fam) {
                const ev = getOrBuildBlockEval(fullBlock);
                fam = {
                    key: fullBlock.name,
                    fullBlock,
                    fullColour: fullBlock.colour,
                    slabColour: fullBlock.colour,
                    stairColour: fullBlock.colour,
                    labFull: ev.lab,
                    labSlab: ev.lab,
                    labStair: ev.lab,
                    evalFull: ev,
                    evalSlab: ev,
                    evalStair: ev,
                };
                byFullName.set(fullBlock.name, fam);
            }
            return fam;
        };

        for (const slab of getSlabCatalog()) {
            const fullBlock = resolveFullBlockForVariant(slab.id, atlasBlocks);
            if (!fullBlock || !isOpaqueMaterialBlock(fullBlock)) {
                continue;
            }
            const fam = ensureFamily(fullBlock);
            fam.slabId = slab.id;
            if (slab.colour && slab.colour.a >= 0.99) {
                fam.slabColour = slab.colour;
                fam.evalSlab = buildPrecomputedEval(slab.colour, fullBlock.faces);
                fam.labSlab = fam.evalSlab.lab;
            }
        }

        for (const stair of getStairCatalog()) {
            const fullBlock = resolveFullBlockForVariant(stair.id, atlasBlocks);
            if (!fullBlock || !isOpaqueMaterialBlock(fullBlock)) {
                continue;
            }
            const fam = ensureFamily(fullBlock);
            fam.stairId = stair.id;
            if (stair.colour && stair.colour.a >= 0.99) {
                fam.stairColour = stair.colour;
                fam.evalStair = buildPrecomputedEval(stair.colour, fullBlock.faces);
                fam.labStair = fam.evalStair.lab;
            }
        }

        allFamilies = Array.from(byFullName.values()).sort((a, b) => a.key.localeCompare(b.key));
        _familyCache.set(atlas, allFamilies);
    }

    if (!allowedBlockNames || allowedBlockNames.length === 0) {
        return allFamilies;
    }

    const allowedSet = new Set<string>();
    for (const raw of allowedBlockNames) {
        const base = stripBlockStateProperties(raw.trim());
        allowedSet.add(base.includes(':') ? base : `minecraft:${base}`);
    }

    const filtered = allFamilies.filter((fam) =>
        allowedSet.has(fam.key) ||
        (fam.slabId !== undefined && allowedSet.has(fam.slabId)) ||
        (fam.stairId !== undefined && allowedSet.has(fam.stairId)),
    );

    // Never collapse to an empty palette — fall back to all matched slab/stair families.
    return filtered.length > 0 ? filtered : allFamilies;
}

const _opaqueFullBlocksCache = new WeakMap<Atlas, TAtlasBlock[]>();

/**
 * Returns all opaque solid full blocks in the texture atlas (excluding synthetic `*_slab_double`
 * entries and translucent blocks). Used as colour-fidelity fallback for full-voxel cells.
 */
export function getAllOpaqueFullAtlasBlocks(
    atlas: Atlas,
    allowedBlockNames?: ReadonlyArray<string>,
): TAtlasBlock[] {
    let allOpaque = _opaqueFullBlocksCache.get(atlas);
    if (!allOpaque) {
        allOpaque = Array.from(atlas.getBlocks().values())
            .filter(isOpaqueMaterialBlock)
            .sort((a, b) => a.name.localeCompare(b.name));
        for (let i = 0; i < allOpaque.length; ++i) {
            getOrBuildBlockEval(allOpaque[i]);
        }
        _opaqueFullBlocksCache.set(atlas, allOpaque);
    }
    if (!allowedBlockNames || allowedBlockNames.length === 0) {
        return allOpaque;
    }
    const allowedSet = new Set<string>();
    for (const raw of allowedBlockNames) {
        const base = stripBlockStateProperties(raw.trim());
        allowedSet.add(base.includes(':') ? base : `minecraft:${base}`);
    }
    return allOpaque.filter((b) => allowedSet.has(b.name));
}

export interface ISelectSlabStairOptions {
    contextualAveraging?: boolean;
    faceVisibility?: number;
    /** Optional opaque full blocks from the atlas considered only for full-voxel cells. */
    fallbackFullBlocks?: ReadonlyArray<TAtlasBlock>;
    /** Optional precomputed set of family keys to avoid per-voxel Set allocations. */
    familyKeySet?: ReadonlySet<string>;
    /**
     * Preference bonus (in ΔE00 units) favouring slab/stair families over fallback full blocks
     * when colours are already close, keeping material cohesion without sacrificing colour accuracy.
     */
    fullFallbackCohesionBonus?: number;
}

export interface ISelectSlabStairResult {
    family?: ISlabStairFamily;
    blockName: string;
    blockInfo: TAtlasBlock;
    shape: ISubVoxelShapeClassification;
    rawScore: number;
    usedFallbackFullBlock: boolean;
}

/**
 * Selects the best slab/stair material family (or, for full-voxel cells, an opaque fallback
 * full block when provided and noticeably closer in colour) using a zero-allocation perceptual
 * CIEDE2000 + face-visibility evaluator identical in output to Color Chart Compare.
 */
export function selectBestSlabStairBlock(
    targetColour: RGBA,
    rawSubMask: number,
    families: ReadonlyArray<ISlabStairFamily>,
    options?: ISelectSlabStairOptions,
): ISelectSlabStairResult {
    const targetLab = rgbaToLab(targetColour);
    const targetAlpha = targetColour.a;
    const contextualAveraging = options?.contextualAveraging ?? false;
    const faceVisibility = options?.faceVisibility;
    const desiredShape = classifySubVoxelShape(rawSubMask, { allowSlab: true, allowStair: true });

    let bestFamily: ISlabStairFamily | undefined = families[0];
    let bestScore = Infinity;
    let bestRawScore = Infinity;
    let bestShape = desiredShape;
    let bestBlockName = families[0].fullBlock.name;
    let bestRefColour = families[0].fullColour;
    let bestFallbackBlock: TAtlasBlock | undefined;
    let usedFallbackFullBlock = false;

    const kind = desiredShape.kind;
    for (let i = 0; i < families.length; ++i) {
        const fam = families[i];

        let evalData = fam.evalFull;
        let refColour = fam.fullColour;
        let shapeTieBreak = 0;
        let pickedKind: TSubVoxelShapeKind = kind;

        if (kind === 'stair') {
            if (fam.stairId) {
                evalData = fam.evalStair;
                refColour = fam.stairColour;
            } else if (fam.slabId) {
                pickedKind = desiredShape.half === 'top' ? 'slab_top' : 'slab_bottom';
                evalData = fam.evalSlab;
                refColour = fam.slabColour;
                shapeTieBreak = 0.25;
            } else {
                pickedKind = 'full';
                shapeTieBreak = 0.5;
            }
        } else if (kind === 'slab_bottom' || kind === 'slab_top') {
            if (fam.slabId) {
                evalData = fam.evalSlab;
                refColour = fam.slabColour;
            } else {
                pickedKind = 'full';
                shapeTieBreak = 0.5;
            }
        }

        const rawScore = fastBlockColorChartRawScore(
            targetLab,
            targetAlpha,
            evalData,
            contextualAveraging,
            faceVisibility,
            bestScore - shapeTieBreak,
        );
        const score = rawScore + shapeTieBreak;
        if (score < bestScore) {
            bestScore = score;
            bestRawScore = rawScore;
            bestFamily = fam;
            bestRefColour = refColour;
            bestFallbackBlock = undefined;
            usedFallbackFullBlock = false;

            if (pickedKind === 'stair') {
                bestShape = desiredShape;
                bestBlockName = formatStairBlockName(
                    fam.stairId!,
                    desiredShape.facing ?? 'north',
                    desiredShape.half ?? 'bottom',
                    desiredShape.stairShape ?? 'straight',
                );
            } else if (pickedKind === 'slab_top' || pickedKind === 'slab_bottom') {
                const slabType = pickedKind === 'slab_top' ? 'top' : 'bottom';
                bestShape = pickedKind === kind ? desiredShape : {
                    kind: pickedKind,
                    canonicalMask: slabType === 'top' ? OCTANT_MASK_TOP : OCTANT_MASK_BOTTOM,
                    iou: desiredShape.iou,
                };
                bestBlockName = formatSlabBlockName(fam.slabId!, slabType);
            } else {
                bestShape = kind === 'full' ? desiredShape : {
                    kind: 'full',
                    canonicalMask: OCTANT_MASK_FULL,
                    iou: desiredShape.iou,
                };
                bestBlockName = fam.fullBlock.name;
            }
        }
    }

    // For full-voxel cells only, allow opaque full blocks from the wider atlas when they
    // provide a noticeably closer perceptual match than any slab/stair family.
    // Partial cells (slab/stair) strictly keep valid Minecraft slab/stair families.
    const fallbackFullBlocks = options?.fallbackFullBlocks;
    if (kind === 'full' && fallbackFullBlocks && fallbackFullBlocks.length > 0) {
        const cohesionPenalty = options?.fullFallbackCohesionBonus ?? 2.0;
        if (bestRawScore > cohesionPenalty) {
            const familyKeys = options?.familyKeySet;
            for (let i = 0; i < fallbackFullBlocks.length; ++i) {
                const blk = fallbackFullBlocks[i];
                if (familyKeys && familyKeys.has(blk.name)) {
                    continue;
                }
                const ev = getOrBuildBlockEval(blk);
                const rawScore = fastBlockColorChartRawScore(
                    targetLab,
                    targetAlpha,
                    ev,
                    contextualAveraging,
                    faceVisibility,
                    bestScore - cohesionPenalty,
                );
                if (rawScore + cohesionPenalty < bestScore) {
                    bestScore = rawScore + cohesionPenalty;
                    bestRawScore = rawScore;
                    bestFamily = undefined;
                    bestShape = desiredShape;
                    bestBlockName = blk.name;
                    bestRefColour = blk.colour;
                    bestFallbackBlock = blk;
                    usedFallbackFullBlock = true;
                }
            }
        }
    }

    const bestBlockInfo: TAtlasBlock = bestFallbackBlock ?? {
        name: bestBlockName,
        colour: bestRefColour,
        faces: bestFamily!.fullBlock.faces,
    };

    return {
        family: bestFamily,
        blockName: bestBlockName,
        blockInfo: bestBlockInfo,
        shape: bestShape,
        rawScore: bestRawScore,
        usedFallbackFullBlock,
    };
}

/**
 * Checks strict bidirectional compatibility between voxelisation and block selection.
 * `'slab-stair'` voxelisation can ONLY pair with `'slab-stair'` block selection, and vice versa.
 */
export function areVoxeliserAndAssignCompatible(
    voxeliser: TVoxelisers,
    blockSelectionAlgorithm: TBlockSelectionAlgorithm,
): boolean {
    const isSlabStairVox = voxeliser === SLAB_STAIR_ALGORITHM;
    const isSlabStairAssign = blockSelectionAlgorithm === SLAB_STAIR_ALGORITHM;
    return isSlabStairVox === isSlabStairAssign;
}

export function coerceBlockSelectionForVoxeliser(
    voxeliser: TVoxelisers,
    currentAlgorithm: TBlockSelectionAlgorithm,
    fallbackAlgorithm: TBlockSelectionAlgorithm = 'nearest-color',
): TBlockSelectionAlgorithm {
    if (voxeliser === SLAB_STAIR_ALGORITHM) {
        return SLAB_STAIR_ALGORITHM;
    }
    if (currentAlgorithm === SLAB_STAIR_ALGORITHM) {
        return fallbackAlgorithm === SLAB_STAIR_ALGORITHM ? 'nearest-color' : fallbackAlgorithm;
    }
    return currentAlgorithm;
}

export function coerceVoxeliserForBlockSelection(
    blockSelectionAlgorithm: TBlockSelectionAlgorithm,
    currentVoxeliser: TVoxelisers,
    fallbackVoxeliser: TVoxelisers = 'bvh-ray',
): TVoxelisers {
    if (blockSelectionAlgorithm === SLAB_STAIR_ALGORITHM) {
        return SLAB_STAIR_ALGORITHM;
    }
    if (currentVoxeliser === SLAB_STAIR_ALGORITHM) {
        return fallbackVoxeliser === SLAB_STAIR_ALGORITHM ? 'bvh-ray' : fallbackVoxeliser;
    }
    return currentVoxeliser;
}
