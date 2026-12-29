import MC_MODELS_RAW from '../res/minecraft/atlases/mc_models.atlas';
import { isOpaqueFullCubeShortName } from './mc_map_mesher';
import { encodeVoxelKey } from './voxel_edit_engine';

type TCompiledFace = [
    dirIdx: number,
    texIdx: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    uvRot: number,
    tintIdx: number,
];

type TCompiledRot = [
    mode: 0 | 1,
    a0: number,
    a1: number,
    a2: number,
    ox: number,
    oy: number,
    oz: number,
];

type TCompiledElement =
    | [fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, faces: TCompiledFace[]]
    | [fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, faces: TCompiledFace[], rot: TCompiledRot];

type TModelRef = [modelIdx: number, rx: number, ry: number, uvlock: 0 | 1];

interface ICompiledBlockstate {
    v?: Record<string, TModelRef[]>;
    m?: Array<{ w?: unknown; a: TModelRef[] }>;
}

interface ICompiledModelPack {
    formatVersion: number;
    minecraftVersion: string;
    grid: number;
    tile: number;
    pad: number;
    cell: number;
    textures: Array<[string, number, number]>;
    models: TCompiledElement[][];
    blockstates: Record<string, ICompiledBlockstate>;
}

export interface IMcExtraMeshBuffer {
    position: { numComponents: 3; data: Float32Array };
    normal: { numComponents: 3; data: Float32Array };
    texcoord: { numComponents: 2; data: Float32Array };
    tint: { numComponents: 4; data: Float32Array };
    blockPosition: { numComponents: 3; data: Float32Array };
    indices: { numComponents: 3; data: Uint32Array };
    numElements: number;
    blockCount: number;
}

export interface IBlockRecordInput {
    x: number;
    y: number;
    z: number;
    blockName: string;
}

export interface IMcExtraBuildOptions {
    /** Packed voxel keys (`encodeVoxelKey`) of all full opaque cubes across the scene for hidden-face culling. */
    opaqueNeighborKeys?: ReadonlySet<number>;
}

export interface IMcExtraSplitMeshBuffer {
    opaque: IMcExtraMeshBuffer | null;
    translucent: IMcExtraMeshBuffer | null;
}

let cachedPack: ICompiledModelPack | null = null;
let cachedTexIndexByName: Map<string, number> | null = null;

function getPack(): ICompiledModelPack {
    if (!cachedPack) {
        const rawText = typeof MC_MODELS_RAW === 'string' ?
            MC_MODELS_RAW :
            JSON.stringify(MC_MODELS_RAW);
        cachedPack = JSON.parse(rawText) as ICompiledModelPack;
        cachedTexIndexByName = new Map<string, number>();
        for (let i = 0; i < cachedPack.textures.length; ++i) {
            cachedTexIndexByName.set(cachedPack.textures[i][0], i);
        }
    }
    return cachedPack;
}

function getTexIdx(name: string): number {
    getPack();
    return cachedTexIndexByName?.get(name) ?? -1;
}

const INVISIBLE_BLOCKS = new Set([
    'air',
    'cave_air',
    'void_air',
    'barrier',
    'light',
    'structure_void',
    'moving_piston',
]);

// Full cubes that still need tinting or special visuals via the extra renderer
const FORCE_EXTRA_BLOCKS = new Set([
    'grass_block',
    'sugar_cane',
    'bamboo',
    'bamboo_sapling',
    'water',
    'bubble_column',
    'lava',
    'cactus',
    'vine',
    'lily_pad',
    'fern',
    'large_fern',
    'short_grass',
    'tall_grass',
    'bush',
    'firefly_bush',
    'leaf_litter',
    'pink_petals',
    'wildflowers',
    'redstone_wire',
    'chest',
    'trapped_chest',
    'ender_chest',
    'decorated_pot',
    'conduit',
    'heavy_core',
    'beacon',
    'slime_block',
    'honey_block',
    'spawner',
    'trial_spawner',
    'vault',
    'cake',
    'observer',
    'piston',
    'sticky_piston',
    'dispenser',
    'dropper',
    'furnace',
    'blast_furnace',
    'smoker',
    'crafter',
    'chiseled_bookshelf',
    'sculk_sensor',
    'calibrated_sculk_sensor',
    'sculk_shrieker',
    'sculk_catalyst',
    'tnt',
    'end_portal',
    'end_gateway',
    'nether_portal',
]);

const BANNER_COLOR_HEX: Record<string, [number, number, number]> = {
    white: [0.95, 0.95, 0.95],
    orange: [0.97, 0.50, 0.11],
    magenta: [0.78, 0.30, 0.74],
    light_blue: [0.23, 0.70, 0.85],
    yellow: [0.99, 0.85, 0.24],
    lime: [0.50, 0.78, 0.12],
    pink: [0.95, 0.55, 0.67],
    gray: [0.28, 0.31, 0.32],
    light_gray: [0.62, 0.62, 0.60],
    cyan: [0.09, 0.61, 0.61],
    purple: [0.54, 0.20, 0.72],
    blue: [0.24, 0.27, 0.67],
    brown: [0.51, 0.33, 0.20],
    green: [0.37, 0.49, 0.09],
    red: [0.69, 0.18, 0.15],
    black: [0.11, 0.11, 0.13],
};

export function parseBlockStateString(rawName: string): {
    shortName: string;
    props: Record<string, string>;
} {
    const trimmed = rawName.trim();
    const bracketIdx = trimmed.indexOf('[');
    const fullBase = (bracketIdx === -1 ? trimmed : trimmed.slice(0, bracketIdx)).trim();
    const shortName = fullBase.replace(/^minecraft:/, '');
    const props: Record<string, string> = {};
    if (bracketIdx !== -1 && trimmed.endsWith(']')) {
        const inner = trimmed.slice(bracketIdx + 1, -1);
        if (inner.length > 0) {
            const parts = inner.split(',');
            for (let i = 0; i < parts.length; ++i) {
                const eq = parts[i].indexOf('=');
                if (eq > 0) {
                    props[parts[i].slice(0, eq).trim()] = parts[i].slice(eq + 1).trim();
                }
            }
        }
    }
    return { shortName, props };
}

/**
 * Returns true if the block should be rendered by the full MC 26.4.1 model mesher
 * instead of the legacy 426-cube opaque atlas renderer.
 */
export function shouldRenderAsMcExtraBlock(
    rawBlockName: string,
    legacyAtlasHasBase: boolean,
): boolean {
    const { shortName } = parseBlockStateString(rawBlockName);
    if (INVISIBLE_BLOCKS.has(shortName)) {
        return true; // handled as invisible (emits 0 triangles)
    }
    if (FORCE_EXTRA_BLOCKS.has(shortName)) {
        return true;
    }
    if (
        shortName.endsWith('_leaves') ||
        shortName.endsWith('_copper_chest') ||
        shortName.endsWith('_copper_golem_statue') ||
        shortName.endsWith('_shulker_box') ||
        shortName.endsWith('_banner') ||
        shortName.endsWith('_head') ||
        shortName.endsWith('_skull') ||
        shortName.endsWith('_bed') ||
        shortName.endsWith('_sign') ||
        shortName.endsWith('_slab') ||
        shortName.endsWith('_stairs') ||
        shortName.endsWith('_glass') ||
        shortName.endsWith('_pane') ||
        shortName === 'glass' ||
        shortName === 'tinted_glass' ||
        shortName === 'ice'
    ) {
        return true;
    }
    return !legacyAtlasHasBase;
}

export function isInvisibleMcBlock(rawBlockName: string): boolean {
    return INVISIBLE_BLOCKS.has(parseBlockStateString(rawBlockName).shortName);
}

function getBlockTint(shortName: string, props: Record<string, string>, tintIdx: number): [number, number, number, number] {
    if (shortName === 'water' || shortName === 'bubble_column') {
        return [0.247, 0.463, 0.894, 0.72];
    }
    if (tintIdx < 0) {
        return [1.0, 1.0, 1.0, 1.0];
    }
    if (shortName === 'redstone_wire') {
        const power = Math.max(0, Math.min(15, parseInt(props.power ?? '0', 10) || 0));
        const f = power / 15;
        const r = f * 0.6 + (f > 0 ? 0.4 : 0.3);
        const g = Math.max(0, Math.min(1, f * f * 0.7 - 0.5));
        const b = Math.max(0, Math.min(1, f * f * 0.6 - 0.7));
        return [r, g, b, 1.0];
    }
    if (shortName === 'spruce_leaves') return [0.38, 0.60, 0.38, 1.0];
    if (shortName === 'birch_leaves') return [0.50, 0.66, 0.33, 1.0];
    if (shortName === 'lily_pad') return [0.125, 0.50, 0.19, 1.0];
    if (shortName === 'melon_stem' || shortName === 'pumpkin_stem') {
        const age = Math.max(0, Math.min(7, parseInt(props.age ?? '0', 10) || 0));
        return [(age * 32) / 255, (255 - age * 8) / 255, (age * 4) / 255, 1.0];
    }
    if (shortName === 'attached_melon_stem' || shortName === 'attached_pumpkin_stem') {
        return [0.878, 0.78, 0.063, 1.0];
    }
    if (shortName === 'cherry_leaves') return [1.0, 1.0, 1.0, 1.0];
    if (shortName === 'azalea_leaves' || shortName === 'flowering_azalea_leaves') return [1.0, 1.0, 1.0, 1.0];
    // Standard plains grass/foliage tint for grass_block, short_grass, tall_grass, fern, sugar_cane, vine, oak/jungle/acacia/dark_oak/mangrove leaves, bamboo leaves
    if (
        shortName === 'grass_block' ||
        shortName === 'short_grass' ||
        shortName === 'tall_grass' ||
        shortName === 'fern' ||
        shortName === 'large_fern' ||
        shortName === 'bush' ||
        shortName === 'sugar_cane' ||
        shortName === 'vine' ||
        shortName === 'bamboo' ||
        shortName === 'bamboo_sapling' ||
        shortName === 'oak_leaves' ||
        shortName === 'jungle_leaves' ||
        shortName === 'dark_oak_leaves' ||
        shortName === 'acacia_leaves' ||
        shortName === 'mangrove_leaves' ||
        shortName === 'pink_petals' ||
        shortName === 'wildflowers' ||
        shortName === 'potted_fern'
    ) {
        return [0.49, 0.74, 0.34, 1.0];
    }
    return [1.0, 1.0, 1.0, 1.0];
}

function matchSimpleWhen(cond: Record<string, unknown>, props: Record<string, string>): boolean {
    for (const [k, raw] of Object.entries(cond)) {
        if (k === 'OR' && Array.isArray(raw)) {
            let anyOk = false;
            for (let i = 0; i < raw.length; ++i) {
                if (raw[i] && typeof raw[i] === 'object' && matchSimpleWhen(raw[i] as Record<string, unknown>, props)) {
                    anyOk = true;
                    break;
                }
            }
            if (!anyOk) return false;
            continue;
        }
        if (k === 'AND' && Array.isArray(raw)) {
            for (let i = 0; i < raw.length; ++i) {
                if (!raw[i] || typeof raw[i] !== 'object' || !matchSimpleWhen(raw[i] as Record<string, unknown>, props)) {
                    return false;
                }
            }
            continue;
        }
        const expected = String(raw);
        const actual = props[k];
        if (actual === undefined) {
            return false;
        }
        if (expected.includes('|')) {
            if (!expected.split('|').includes(actual)) return false;
        } else if (actual !== expected) {
            return false;
        }
    }
    return true;
}

function resolveBlockstateModels(shortName: string, props: Record<string, string>): TModelRef[] {
    const pack = getPack();
    const bs = pack.blockstates[shortName];
    if (!bs) return [];

    if (bs.v) {
        const entries = Object.entries(bs.v);
        if (entries.length === 1 && entries[0][0] === '') {
            return entries[0][1];
        }
        // Best match scoring: exact matches get +2, mismatched explicit keys disqualify
        let bestRefs: TModelRef[] | null = null;
        let bestScore = -1;
        for (let i = 0; i < entries.length; ++i) {
            const [key, refs] = entries[i];
            if (key === '') {
                if (bestScore < 0) {
                    bestScore = 0;
                    bestRefs = refs;
                }
                continue;
            }
            const kvs = key.split(',');
            let ok = true;
            let score = 0;
            for (let j = 0; j < kvs.length; ++j) {
                const eq = kvs[j].indexOf('=');
                if (eq <= 0) continue;
                const pk = kvs[j].slice(0, eq);
                const pv = kvs[j].slice(eq + 1);
                const actual = props[pk];
                if (actual === undefined) {
                    score += 0.1;
                } else if (actual === pv) {
                    score += 2;
                } else {
                    ok = false;
                    break;
                }
            }
            if (ok && score > bestScore) {
                bestScore = score;
                bestRefs = refs;
            }
        }
        return bestRefs ?? entries[0][1];
    }

    if (bs.m) {
        const out: TModelRef[] = [];
        for (let i = 0; i < bs.m.length; ++i) {
            const part = bs.m[i];
            if (!part.w || (typeof part.w === 'object' && matchSimpleWhen(part.w as Record<string, unknown>, props))) {
                for (let j = 0; j < part.a.length; ++j) {
                    out.push(part.a[j]);
                }
            }
        }
        return out;
    }

    return [];
}

function getSpecialBlockElements(shortName: string, props: Record<string, string>): TCompiledElement[] | null {
    const mkBox = (
        fx: number, fy: number, fz: number,
        tx: number, ty: number, tz: number,
        tex: { all?: number; up?: number; down?: number; north?: number; south?: number; west?: number; east?: number },
        tint = -1,
    ): TCompiledElement => {
        const faces: TCompiledFace[] = [];
        const add = (dirIdx: number, t: number | undefined, u0: number, v0: number, u1: number, v1: number) => {
            const ti = t ?? tex.all ?? -1;
            if (ti < 0) return;
            faces.push([dirIdx, ti, u0, v0, u1, v1, 0, tint]);
        };
        add(0, tex.down, 0, 0, 16, 16);
        add(1, tex.up, 0, 0, 16, 16);
        add(2, tex.north, 0, 0, 16, 16);
        add(3, tex.south, 0, 0, 16, 16);
        add(4, tex.west, 0, 0, 16, 16);
        add(5, tex.east, 0, 0, 16, 16);
        return [fx, fy, fz, tx, ty, tz, faces];
    };

    if (shortName === 'water' || shortName === 'bubble_column') {
        const level = Math.max(0, Math.min(7, parseInt(props.level ?? '0', 10) || 0));
        const h = level === 0 ? 14 : Math.max(2, 14 - level * 1.5);
        const tex = getTexIdx('block/water_still');
        if (tex < 0) return null;
        return [mkBox(0, 0, 0, 16, h, 16, { all: tex }, 0)];
    }

    if (shortName === 'lava') {
        const tex = getTexIdx('block/lava_still');
        if (tex < 0) return null;
        return [mkBox(0, 0, 0, 16, 14.5, 16, { all: tex })];
    }

    if (shortName === 'chest' || shortName === 'trapped_chest' || shortName === 'ender_chest' || shortName.endsWith('_copper_chest') || shortName === 'copper_chest') {
        let prefix = 'special/chest';
        if (shortName === 'trapped_chest') prefix = 'special/trapped_chest';
        else if (shortName === 'ender_chest') prefix = 'special/ender_chest';
        else if (shortName === 'oxidized_copper_chest') prefix = 'special/oxidized_copper_chest';
        else if (shortName === 'weathered_copper_chest') prefix = 'special/weathered_copper_chest';
        else if (shortName === 'exposed_copper_chest') prefix = 'special/exposed_copper_chest';
        else if (shortName === 'copper_chest' || shortName.endsWith('_copper_chest')) prefix = 'special/copper_chest';
        const fallback = getTexIdx('block/oak_planks');
        const t = getTexIdx(`${prefix}_top`) >= 0 ? getTexIdx(`${prefix}_top`) : fallback;
        const s = getTexIdx(`${prefix}_side`) >= 0 ? getTexIdx(`${prefix}_side`) : fallback;
        const f = getTexIdx(`${prefix}_front`) >= 0 ? getTexIdx(`${prefix}_front`) : s;
        const ls = getTexIdx(`${prefix}_lid_side`) >= 0 ? getTexIdx(`${prefix}_lid_side`) : s;
        const lf = getTexIdx(`${prefix}_lid_front`) >= 0 ? getTexIdx(`${prefix}_lid_front`) : f;
        const latchTex = getTexIdx('block/iron_block') >= 0 ? getTexIdx('block/iron_block') : s;
        return [
            // Base
            mkBox(1, 0, 1, 15, 10, 15, { up: t, down: t, north: f, south: s, west: s, east: s }),
            // Lid
            mkBox(1, 10, 1, 15, 14, 15, { up: t, down: t, north: lf, south: ls, west: ls, east: ls }),
            // Latch
            mkBox(7, 7, 0, 9, 11, 1, { all: latchTex }),
        ];
    }

    if (shortName === 'shulker_box' || shortName.endsWith('_shulker_box')) {
        const key = shortName === 'shulker_box' ? 'special/shulker' : `special/shulker_${shortName.replace(/_shulker_box$/, '')}`;
        const t = getTexIdx(key);
        const fallback = getTexIdx('block/purple_terracotta');
        return [mkBox(0, 0, 0, 16, 16, 16, { all: t >= 0 ? t : fallback })];
    }

    if (shortName.endsWith('_banner')) {
        const isWall = shortName.endsWith('_wall_banner');
        const woodTex = getTexIdx('block/oak_planks');
        const bannerTex = getTexIdx('special/banner');
        const cloth = bannerTex >= 0 ? bannerTex : getTexIdx('block/white_wool');
        const els: TCompiledElement[] = [];
        if (isWall) {
            els.push(mkBox(1, 14, 13.5, 15, 16, 16, { all: woodTex }));
            els.push(mkBox(1, -12, 14, 15, 15, 15, { all: cloth }, 0));
        } else {
            els.push(mkBox(7, 0, 7, 9, 28, 9, { all: woodTex }));
            els.push(mkBox(1, 26, 7, 15, 28, 9, { all: woodTex }));
            els.push(mkBox(1, 0, 9, 15, 27, 10, { all: cloth }, 0));
        }
        return els;
    }

    if (shortName.endsWith('_head') || shortName.endsWith('_skull')) {
        const isWall = shortName.includes('_wall_');
        let texName = 'block/bone_block_side';
        if (shortName.includes('creeper')) texName = 'block/lime_terracotta';
        else if (shortName.includes('zombie')) texName = 'block/green_terracotta';
        else if (shortName.includes('wither')) texName = 'block/coal_block';
        else if (shortName.includes('dragon')) texName = 'block/obsidian';
        else if (shortName.includes('piglin')) texName = 'block/terracotta';
        const tex = getTexIdx(texName);
        if (isWall) {
            return [mkBox(4, 4, 8, 12, 12, 16, { all: tex })];
        }
        return [mkBox(4, 0, 4, 12, 8, 12, { all: tex })];
    }

    if (shortName === 'decorated_pot') {
        const tex = getTexIdx('special/decorated_pot');
        const fallback = getTexIdx('block/terracotta');
        const t = tex >= 0 ? tex : fallback;
        return [
            mkBox(1, 0, 1, 15, 16, 15, { all: t }),
            mkBox(4, 16, 4, 12, 19, 12, { all: t }),
        ];
    }

    if (shortName === 'conduit') {
        const t = getTexIdx('special/conduit');
        return [mkBox(5, 5, 5, 11, 11, 11, { all: t >= 0 ? t : getTexIdx('block/prismarine') })];
    }

    if (shortName === 'heavy_core') {
        const t = getTexIdx('block/heavy_core');
        return [mkBox(4, 0, 4, 12, 8, 12, { all: t >= 0 ? t : getTexIdx('block/deepslate') })];
    }

    if (shortName === 'end_portal' || shortName === 'end_gateway') {
        return [mkBox(0, 0, 0, 16, 12, 16, { all: getTexIdx('block/obsidian') })];
    }

    if (shortName === 'nether_portal') {
        const t = getTexIdx('block/nether_portal');
        const axis = props.axis ?? 'x';
        if (axis === 'z') {
            return [mkBox(6, 0, 0, 10, 16, 16, { all: t })];
        }
        return [mkBox(0, 0, 6, 16, 16, 10, { all: t })];
    }

    return null;
}

function getSpecialFacingYRot(shortName: string, props: Record<string, string>): number {
    if (
        shortName === 'chest' ||
        shortName === 'trapped_chest' ||
        shortName === 'ender_chest' ||
        shortName.endsWith('_copper_chest') ||
        shortName.endsWith('_wall_banner') ||
        shortName.includes('_wall_head') ||
        shortName.includes('_wall_skull')
    ) {
        switch (props.facing) {
            case 'south': return 180;
            case 'west': return 270;
            case 'east': return 90;
            default: return 0;
        }
    }
    if (shortName.endsWith('_banner') || shortName.endsWith('_head') || shortName.endsWith('_skull')) {
        const rot = parseInt(props.rotation ?? '0', 10) || 0;
        return rot * 22.5;
    }
    return 0;
}

// Corner definitions for each face dir (0=down, 1=up, 2=north, 3=south, 4=west, 5=east)
// Vertex order corresponds to UV corners: (u0,v1), (u1,v1), (u1,v0), (u0,v0)
const FACE_NORMALS: ReadonlyArray<[number, number, number]> = [
    [0, -1, 0],  // down
    [0, 1, 0],   // up
    [0, 0, -1],  // north
    [0, 0, 1],   // south
    [-1, 0, 0],  // west
    [1, 0, 0],   // east
];

function getFaceCorners(
    dirIdx: number,
    fx: number, fy: number, fz: number,
    tx: number, ty: number, tz: number,
): [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] {
    switch (dirIdx) {
        case 0: // down (-Y)
            return [[fx, fy, fz], [tx, fy, fz], [tx, fy, tz], [fx, fy, tz]];
        case 1: // up (+Y)
            return [[fx, ty, tz], [tx, ty, tz], [tx, ty, fz], [fx, ty, fz]];
        case 2: // north (-Z)
            return [[tx, fy, fz], [fx, fy, fz], [fx, ty, fz], [tx, ty, fz]];
        case 3: // south (+Z)
            return [[fx, fy, tz], [tx, fy, tz], [tx, ty, tz], [fx, ty, tz]];
        case 4: // west (-X)
            return [[fx, fy, fz], [fx, fy, tz], [fx, ty, tz], [fx, ty, fz]];
        case 5: // east (+X)
        default:
            return [[tx, fy, tz], [tx, fy, fz], [tx, ty, fz], [tx, ty, tz]];
    }
}

function rotatePointAxis(
    p: [number, number, number],
    axisIdx: number,
    angleDeg: number,
    ox: number, oy: number, oz: number,
    rescale: boolean,
): void {
    const rad = (angleDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    let x = p[0] - ox;
    let y = p[1] - oy;
    let z = p[2] - oz;
    const scale = rescale && Math.abs(c) > 0.05 ? 1 / Math.abs(c) : 1;
    if (axisIdx === 0) {
        const ny = (y * c - z * s) * scale;
        const nz = (y * s + z * c) * scale;
        y = ny;
        z = nz;
    } else if (axisIdx === 1) {
        const nx = (x * c + z * s) * scale;
        const nz = (-x * s + z * c) * scale;
        x = nx;
        z = nz;
    } else {
        const nx = (x * c - y * s) * scale;
        const ny = (x * s + y * c) * scale;
        x = nx;
        y = ny;
    }
    p[0] = x + ox;
    p[1] = y + oy;
    p[2] = z + oz;
}

function rotateVecAxis(v: [number, number, number], axisIdx: number, angleDeg: number): void {
    const rad = (angleDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const x = v[0];
    const y = v[1];
    const z = v[2];
    if (axisIdx === 0) {
        v[1] = y * c - z * s;
        v[2] = y * s + z * c;
    } else if (axisIdx === 1) {
        v[0] = x * c + z * s;
        v[2] = -x * s + z * c;
    } else {
        v[0] = x * c - y * s;
        v[1] = x * s + y * c;
    }
}

function applyBlockstateRotation(p: [number, number, number], n: [number, number, number], rx: number, ry: number): void {
    if (rx !== 0) {
        const rad = (rx * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const y = p[1] - 8;
        const z = p[2] - 8;
        p[1] = y * c - z * s + 8;
        p[2] = y * s + z * c + 8;
        const ny = n[1];
        const nz = n[2];
        n[1] = ny * c - nz * s;
        n[2] = ny * s + nz * c;
    }
    if (ry !== 0) {
        const rad = (ry * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const x = p[0] - 8;
        const z = p[2] - 8;
        p[0] = x * c - z * s + 8;
        p[2] = x * s + z * c + 8;
        const nx = n[0];
        const nz = n[2];
        n[0] = nx * c - nz * s;
        n[2] = nx * s + nz * c;
    }
}

function computeRotatedUvs(u0: number, v0: number, u1: number, v1: number, uvRot: number): [[number, number], [number, number], [number, number], [number, number]] {
    // Bottom-left, bottom-right, top-right, top-left (WebGL v=0 is top of image)
    const base: [[number, number], [number, number], [number, number], [number, number]] = [
        [u0, v1],
        [u1, v1],
        [u1, v0],
        [u0, v0],
    ];
    const steps = (((uvRot % 360) + 360) % 360) / 90 | 0;
    if (steps === 0) return base;
    return [
        base[(4 - steps) % 4],
        base[(5 - steps) % 4],
        base[(6 - steps) % 4],
        base[(7 - steps) % 4],
    ];
}

function getBannerTint(shortName: string): [number, number, number, number] {
    const color = shortName.replace(/_(wall_)?banner$/, '');
    const rgb = BANNER_COLOR_HEX[color] ?? [0.95, 0.95, 0.95];
    return [rgb[0], rgb[1], rgb[2], 1.0];
}

interface IMeshWriter {
    pos: Float32Array;
    norm: Float32Array;
    uv: Float32Array;
    tint: Float32Array;
    bpos: Float32Array;
    idx: Uint32Array;
    quadCount: number;
    quadCap: number;
    blockCount: number;
}

function createMeshWriter(initialQuads: number): IMeshWriter {
    const cap = Math.max(64, initialQuads);
    return {
        pos: new Float32Array(cap * 12),
        norm: new Float32Array(cap * 12),
        uv: new Float32Array(cap * 8),
        tint: new Float32Array(cap * 16),
        bpos: new Float32Array(cap * 12),
        idx: new Uint32Array(cap * 6),
        quadCount: 0,
        quadCap: cap,
        blockCount: 0,
    };
}

function ensureWriterCapacity(w: IMeshWriter): void {
    if (w.quadCount < w.quadCap) {
        return;
    }
    const nextCap = w.quadCap * 2;
    const growF32 = (old: Float32Array, stride: number) => {
        const next = new Float32Array(nextCap * stride);
        next.set(old);
        return next;
    };
    const nextIdx = new Uint32Array(nextCap * 6);
    nextIdx.set(w.idx);
    w.pos = growF32(w.pos, 12);
    w.norm = growF32(w.norm, 12);
    w.uv = growF32(w.uv, 8);
    w.tint = growF32(w.tint, 16);
    w.bpos = growF32(w.bpos, 12);
    w.idx = nextIdx;
    w.quadCap = nextCap;
}

function finalizeWriter(w: IMeshWriter): IMcExtraMeshBuffer | null {
    if (w.quadCount === 0) {
        return null;
    }
    const q = w.quadCount;
    return {
        position: { numComponents: 3, data: w.pos.subarray(0, q * 12) },
        normal: { numComponents: 3, data: w.norm.subarray(0, q * 12) },
        texcoord: { numComponents: 2, data: w.uv.subarray(0, q * 8) },
        tint: { numComponents: 4, data: w.tint.subarray(0, q * 16) },
        blockPosition: { numComponents: 3, data: w.bpos.subarray(0, q * 12) },
        indices: { numComponents: 3, data: w.idx.subarray(0, q * 6) },
        numElements: q * 6,
        blockCount: w.blockCount,
    };
}

function isWaterShortName(s: string): boolean {
    return s === 'water' || s === 'bubble_column';
}

function isTranslucentExtraShortName(s: string): boolean {
    return (
        isWaterShortName(s) ||
        s === 'lava' ||
        s === 'ice' ||
        s === 'tinted_glass' ||
        s.endsWith('_stained_glass') ||
        s.endsWith('_stained_glass_pane') ||
        s === 'slime_block' ||
        s === 'honey_block' ||
        s === 'nether_portal'
    );
}

function isGlassLikeCullShortName(s: string): boolean {
    return s === 'glass' || s === 'tinted_glass' || s === 'ice' || s.endsWith('_stained_glass');
}

const DUMMY_NORMAL: [number, number, number] = [0, 1, 0];

const DIR_OFFSETS: ReadonlyArray<[number, number, number]> = [
    [0, -1, 0], // down
    [0, 1, 0],  // up
    [0, 0, -1], // north
    [0, 0, 1],  // south
    [-1, 0, 0], // west
    [1, 0, 0],  // east
];

function buildExtraInternal(
    records: ReadonlyArray<IBlockRecordInput>,
    splitOutput: boolean,
    options?: IMcExtraBuildOptions,
): { opaque: IMcExtraMeshBuffer | null; translucent: IMcExtraMeshBuffer | null } {
    if (records.length === 0) {
        return { opaque: null, translucent: null };
    }

    const pack = getPack();
    const invAtlasSize = 1 / (pack.grid * pack.cell);
    const opaqueNeighbors = options?.opaqueNeighborKeys;

    const metaCache = new Map<string, { shortName: string; props: Record<string, string> }>();
    const getCachedMeta = (raw: string) => {
        let m = metaCache.get(raw);
        if (!m) {
            m = parseBlockStateString(raw);
            metaCache.set(raw, m);
        }
        return m;
    };

    const modelRefCache = new Map<string, TModelRef[]>();
    const getCachedModelRefs = (raw: string, shortName: string, props: Record<string, string>) => {
        let refs = modelRefCache.get(raw);
        if (!refs) {
            refs = resolveBlockstateModels(shortName, props);
            modelRefCache.set(raw, refs);
        }
        return refs;
    };

    const liquidByPos = new Map<number, 'water' | 'lava'>();
    const glassByPos = new Map<number, string>();
    const solidOrder: number[] = [];
    const translucentOrder: number[] = [];
    const parsedMeta: Array<{ shortName: string; props: Record<string, string> }> = new Array(records.length);

    for (let r = 0; r < records.length; ++r) {
        const rec = records[r];
        const meta = getCachedMeta(rec.blockName);
        parsedMeta[r] = meta;
        const sn = meta.shortName;
        if (INVISIBLE_BLOCKS.has(sn)) {
            continue;
        }
        if (isWaterShortName(sn)) {
            liquidByPos.set(encodeVoxelKey(rec.x, rec.y, rec.z), 'water');
        } else if (sn === 'lava') {
            liquidByPos.set(encodeVoxelKey(rec.x, rec.y, rec.z), 'lava');
        } else if (isGlassLikeCullShortName(sn)) {
            glassByPos.set(encodeVoxelKey(rec.x, rec.y, rec.z), sn);
        }
        if (isTranslucentExtraShortName(sn)) {
            translucentOrder.push(r);
        } else {
            solidOrder.push(r);
        }
    }

    const opaqueWriter = createMeshWriter(Math.max(64, solidOrder.length * 2));
    const translucentWriter = splitOutput ?
        createMeshWriter(Math.max(64, translucentOrder.length * 2)) :
        opaqueWriter;

    const emitGroup = (order: number[], writer: IMeshWriter) => {
        for (let oi = 0; oi < order.length; ++oi) {
            const r = order[oi];
            const rec = records[r];
            const bx = rec.x;
            const by = rec.y;
            const bz = rec.z;
            const { shortName, props } = parsedMeta[r];
            const liquidKind: 'water' | 'lava' | null = isWaterShortName(shortName) ?
                'water' :
                (shortName === 'lava' ? 'lava' : null);
            const glassLike = !liquidKind && isGlassLikeCullShortName(shortName);
            const canCullAgainstOpaque = opaqueNeighbors !== undefined && (
                liquidKind !== null ||
                glassLike ||
                shortName.endsWith('_leaves') ||
                isOpaqueFullCubeShortName(shortName)
            );

            // Fast skip when a full-cube block is completely surrounded by opaque neighbors.
            if (canCullAgainstOpaque && opaqueNeighbors && !liquidKind && !glassLike) {
                if (
                    opaqueNeighbors.has(encodeVoxelKey(bx + 1, by, bz)) &&
                    opaqueNeighbors.has(encodeVoxelKey(bx - 1, by, bz)) &&
                    opaqueNeighbors.has(encodeVoxelKey(bx, by + 1, bz)) &&
                    opaqueNeighbors.has(encodeVoxelKey(bx, by - 1, bz)) &&
                    opaqueNeighbors.has(encodeVoxelKey(bx, by, bz + 1)) &&
                    opaqueNeighbors.has(encodeVoxelKey(bx, by, bz - 1))
                ) {
                    continue;
                }
            }

            const specialEls = getSpecialBlockElements(shortName, props);
            let modelInstances: Array<{ els: TCompiledElement[]; rx: number; ry: number }>;

            if (specialEls) {
                if (liquidKind) {
                    const hasAbove = liquidByPos.get(encodeVoxelKey(bx, by + 1, bz)) === liquidKind;
                    if (hasAbove) {
                        for (let e = 0; e < specialEls.length; ++e) {
                            specialEls[e] = [
                                specialEls[e][0], specialEls[e][1], specialEls[e][2],
                                specialEls[e][3], 16, specialEls[e][5],
                                specialEls[e][6],
                            ];
                        }
                    }
                }
                modelInstances = [{
                    els: specialEls,
                    rx: 0,
                    ry: getSpecialFacingYRot(shortName, props),
                }];
            } else {
                const refs = getCachedModelRefs(rec.blockName, shortName, props);
                if (refs.length === 0) {
                    continue;
                }
                modelInstances = [];
                for (let m = 0; m < refs.length; ++m) {
                    const ref = refs[m];
                    const els = pack.models[ref[0]];
                    if (els && els.length > 0) {
                        modelInstances.push({ els, rx: ref[1], ry: ref[2] });
                    }
                }
            }

            if (modelInstances.length === 0) {
                continue;
            }

            let blockEmittedAny = false;

            for (let m = 0; m < modelInstances.length; ++m) {
                const inst = modelInstances[m];
                const els = inst.els;
                const bRx = inst.rx;
                const bRy = inst.ry;

                for (let e = 0; e < els.length; ++e) {
                    const el = els[e];
                    const fx = el[0];
                    const fy = el[1];
                    const fz = el[2];
                    const tx = el[3];
                    const ty = el[4];
                    const tz = el[5];
                    const faces = el[6];
                    const rot = el.length > 7 ? el[7] : undefined;
                    const isFullUnitEl = !rot && fx <= 0 && fy <= 0 && fz <= 0 && tx >= 16 && ty >= 16 && tz >= 16;

                    for (let f = 0; f < faces.length; ++f) {
                        const face = faces[f];
                        const dirIdx = face[0];
                        if (liquidKind) {
                            const off = DIR_OFFSETS[dirIdx];
                            const nk = encodeVoxelKey(bx + off[0], by + off[1], bz + off[2]);
                            if (liquidByPos.get(nk) === liquidKind) {
                                continue;
                            }
                            if (opaqueNeighbors && opaqueNeighbors.has(nk)) {
                                continue;
                            }
                        } else if (glassLike && isFullUnitEl && bRx === 0 && bRy === 0) {
                            const off = DIR_OFFSETS[dirIdx];
                            const nk = encodeVoxelKey(bx + off[0], by + off[1], bz + off[2]);
                            if (glassByPos.get(nk) === shortName) {
                                continue;
                            }
                            if (opaqueNeighbors && opaqueNeighbors.has(nk)) {
                                continue;
                            }
                        }

                        const texIdx = face[1];
                        const texEntry = pack.textures[texIdx];
                        if (!texEntry) continue;

                        const nBase = FACE_NORMALS[dirIdx];
                        const normal: [number, number, number] = [nBase[0], nBase[1], nBase[2]];

                        // Early neighbor cull for full-cube extra blocks (e.g. grass_block, leaves, mud, new MC blocks)
                        if (!liquidKind && !glassLike && canCullAgainstOpaque && opaqueNeighbors && isFullUnitEl) {
                            let rnx = normal[0];
                            let rny = normal[1];
                            let rnz = normal[2];
                            if (bRx !== 0) {
                                const rad = (bRx * Math.PI) / 180;
                                const c = Math.cos(rad);
                                const s = Math.sin(rad);
                                const ny = rny * c - rnz * s;
                                const nz = rny * s + rnz * c;
                                rny = ny;
                                rnz = nz;
                            }
                            if (bRy !== 0) {
                                const rad = (bRy * Math.PI) / 180;
                                const c = Math.cos(rad);
                                const s = Math.sin(rad);
                                const nx = rnx * c - rnz * s;
                                const nz = rnx * s + rnz * c;
                                rnx = nx;
                                rnz = nz;
                            }
                            const ix = Math.round(rnx);
                            const iy = Math.round(rny);
                            const iz = Math.round(rnz);
                            if (
                                (Math.abs(ix) + Math.abs(iy) + Math.abs(iz)) === 1 &&
                                opaqueNeighbors.has(encodeVoxelKey(bx + ix, by + iy, bz + iz))
                            ) {
                                continue;
                            }
                        }

                        const corners = getFaceCorners(dirIdx, fx, fy, fz, tx, ty, tz);

                        if (rot) {
                            if (rot[0] === 0) {
                                const axisIdx = rot[1];
                                const angle = rot[2];
                                const rescale = rot[3] === 1;
                                const ox = rot[4];
                                const oy = rot[5];
                                const oz = rot[6];
                                for (let c = 0; c < 4; ++c) {
                                    rotatePointAxis(corners[c], axisIdx, angle, ox, oy, oz, rescale);
                                }
                                rotateVecAxis(normal, axisIdx, angle);
                            } else {
                                const ox = rot[4];
                                const oy = rot[5];
                                const oz = rot[6];
                                for (let c = 0; c < 4; ++c) {
                                    if (rot[1] !== 0) rotatePointAxis(corners[c], 0, rot[1], ox, oy, oz, false);
                                    if (rot[2] !== 0) rotatePointAxis(corners[c], 1, rot[2], ox, oy, oz, false);
                                    if (rot[3] !== 0) rotatePointAxis(corners[c], 2, rot[3], ox, oy, oz, false);
                                }
                                if (rot[1] !== 0) rotateVecAxis(normal, 0, rot[1]);
                                if (rot[2] !== 0) rotateVecAxis(normal, 1, rot[2]);
                                if (rot[3] !== 0) rotateVecAxis(normal, 2, rot[3]);
                            }
                        }

                        if (bRx !== 0 || bRy !== 0) {
                            for (let c = 0; c < 4; ++c) {
                                applyBlockstateRotation(corners[c], c === 0 ? normal : DUMMY_NORMAL, bRx, bRy);
                            }
                        }

                        const nLen = Math.hypot(normal[0], normal[1], normal[2]);
                        if (nLen > 1e-6) {
                            normal[0] /= nLen;
                            normal[1] /= nLen;
                            normal[2] /= nLen;
                        }

                        const col = texEntry[1];
                        const row = texEntry[2];
                        const tilePxX = col * pack.cell + pack.pad;
                        const tilePxY = row * pack.cell + pack.pad;
                        const uvs = computeRotatedUvs(face[2], face[3], face[4], face[5], face[6]);

                        const tintIdx = face[7];
                        const tint = shortName.endsWith('_banner') && tintIdx >= 0 ?
                            getBannerTint(shortName) :
                            getBlockTint(shortName, props, tintIdx);

                        ensureWriterCapacity(writer);
                        const q = writer.quadCount;
                        const baseVert = q * 4;
                        const pOff = q * 12;
                        const tOff = q * 8;
                        const cOff = q * 16;
                        const iOff = q * 6;
                        const nx = normal[0];
                        const ny = normal[1];
                        const nz = normal[2];
                        const tr = tint[0];
                        const tg = tint[1];
                        const tb = tint[2];
                        const ta = tint[3];

                        for (let c = 0; c < 4; ++c) {
                            const p3 = pOff + c * 3;
                            const pt = corners[c];
                            writer.pos[p3 + 0] = bx + pt[0] / 16 - 0.5;
                            writer.pos[p3 + 1] = by + pt[1] / 16 - 0.5;
                            writer.pos[p3 + 2] = bz + pt[2] / 16 - 0.5;

                            writer.norm[p3 + 0] = nx;
                            writer.norm[p3 + 1] = ny;
                            writer.norm[p3 + 2] = nz;

                            writer.bpos[p3 + 0] = bx;
                            writer.bpos[p3 + 1] = by;
                            writer.bpos[p3 + 2] = bz;

                            const t2 = tOff + c * 2;
                            writer.uv[t2 + 0] = (tilePxX + uvs[c][0]) * invAtlasSize;
                            writer.uv[t2 + 1] = (tilePxY + uvs[c][1]) * invAtlasSize;

                            const c4 = cOff + c * 4;
                            writer.tint[c4 + 0] = tr;
                            writer.tint[c4 + 1] = tg;
                            writer.tint[c4 + 2] = tb;
                            writer.tint[c4 + 3] = ta;
                        }

                        writer.idx[iOff + 0] = baseVert;
                        writer.idx[iOff + 1] = baseVert + 1;
                        writer.idx[iOff + 2] = baseVert + 2;
                        writer.idx[iOff + 3] = baseVert;
                        writer.idx[iOff + 4] = baseVert + 2;
                        writer.idx[iOff + 5] = baseVert + 3;
                        writer.quadCount = q + 1;
                        blockEmittedAny = true;
                    }
                }
            }

            if (blockEmittedAny) {
                writer.blockCount++;
            }
        }
    };

    emitGroup(solidOrder, opaqueWriter);
    emitGroup(translucentOrder, translucentWriter);

    return {
        opaque: finalizeWriter(opaqueWriter),
        translucent: splitOutput ? finalizeWriter(translucentWriter) : null,
    };
}

/**
 * Builds separate opaque-cutout and translucent indexed WebGL buffers for extra
 * MC 26.4.1 blocks so opaque geometry can render without alpha blending.
 */
export function buildMcExtraBlocksSplitMesh(
    records: ReadonlyArray<IBlockRecordInput>,
    options?: IMcExtraBuildOptions,
): IMcExtraSplitMeshBuffer {
    return buildExtraInternal(records, true, options);
}

/**
 * Builds an indexed, alpha-cutout, tinted WebGL buffer containing the exact
 * Minecraft 26.4.1 3D geometry for all supplied extra/special block records.
 */
export function buildMcExtraBlocksMesh(
    records: ReadonlyArray<IBlockRecordInput>,
    options?: IMcExtraBuildOptions,
): IMcExtraMeshBuffer | null {
    return buildExtraInternal(records, false, options).opaque;
}
