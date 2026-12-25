/* eslint-disable no-console */
import fs from 'fs';
import JSZip from 'jszip';
import path from 'path';
import { PNG } from 'pngjs';

const ROOT_DIR = path.resolve(__dirname, '..');
const MC_DIR = path.join(ROOT_DIR, 'res', 'minecraft');
const ZIP_PATH = path.join(MC_DIR, 'archive', 'mc-26.4.1-assets.zip');
const COMPAT_263_DIR = path.join(MC_DIR, 'archive', 'mc-26.3-compat');
const CATALOG_DIR = path.join(MC_DIR, 'catalog');
const ATLAS_OUT_DIR = path.join(MC_DIR, 'atlases');
const MANIFEST_PATH = path.join(MC_DIR, 'manifest.json');

const TILE_SIZE = 16;
const PAD = 1;
const CELL_SIZE = TILE_SIZE + PAD * 2; // 18x18 per tile with clamped border

const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east'] as const;
const DIR_TO_IDX: Record<string, number> = {
    down: 0,
    up: 1,
    north: 2,
    south: 3,
    west: 4,
    east: 5,
};
const AXIS_TO_IDX: Record<string, number> = { x: 0, y: 1, z: 2 };

interface IRawModelFace {
    uv?: [number, number, number, number];
    texture?: string;
    rotation?: number;
    tintindex?: number;
    cullface?: string;
}

interface IRawModelRotation {
    origin?: [number, number, number];
    axis?: 'x' | 'y' | 'z';
    angle?: number;
    x?: number;
    y?: number;
    z?: number;
    rescale?: boolean;
}

interface IRawModelElement {
    from: [number, number, number];
    to: [number, number, number];
    rotation?: IRawModelRotation;
    faces?: Record<string, IRawModelFace>;
}

interface IRawModel {
    parent?: string;
    textures?: Record<string, string | { sprite?: string }>;
    elements?: IRawModelElement[];
}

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
    mode: 0 | 1, // 0 = axis/angle, 1 = euler xyz
    a0: number, // axisIdx or rx
    a1: number, // angle or ry
    a2: number, // rescale (0/1) or rz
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

function round3(n: number): number {
    return Math.round(n * 1000) / 1000;
}

function stripMcPrefix(ref: string): string {
    return ref.replace(/^minecraft:/, '');
}

function resampleToTile16(png: PNG, sx = 0, sy = 0, sw = png.width, sh = png.height): Uint8ClampedArray {
    const out = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
    const srcW = Math.max(1, sw);
    const srcH = Math.max(1, sh);
    for (let y = 0; y < TILE_SIZE; ++y) {
        const py = Math.min(png.height - 1, Math.max(0, sy + Math.floor((y * srcH) / TILE_SIZE)));
        for (let x = 0; x < TILE_SIZE; ++x) {
            const px = Math.min(png.width - 1, Math.max(0, sx + Math.floor((x * srcW) / TILE_SIZE)));
            const sIdx = (py * png.width + px) * 4;
            const dIdx = (y * TILE_SIZE + x) * 4;
            out[dIdx + 0] = png.data[sIdx + 0];
            out[dIdx + 1] = png.data[sIdx + 1];
            out[dIdx + 2] = png.data[sIdx + 2];
            out[dIdx + 3] = png.data[sIdx + 3];
        }
    }
    return out;
}

function extractEntityTile16(png: PNG, sx: number, sy: number, sw: number, sh: number): Uint8ClampedArray {
    const safeW = Math.max(1, Math.min(sw, png.width - sx));
    const safeH = Math.max(1, Math.min(sh, png.height - sy));
    return resampleToTile16(png, Math.max(0, sx), Math.max(0, sy), safeW, safeH);
}

function writePaddedTile(
    outPng: PNG,
    col: number,
    row: number,
    tile: Uint8ClampedArray,
    tileSize = TILE_SIZE,
    pad = PAD,
): void {
    const cell = tileSize + pad * 2;
    const baseX = col * cell;
    const baseY = row * cell;
    for (let dy = 0; dy < cell; ++dy) {
        const ty = Math.min(tileSize - 1, Math.max(0, dy - pad));
        for (let dx = 0; dx < cell; ++dx) {
            const tx = Math.min(tileSize - 1, Math.max(0, dx - pad));
            const sIdx = (ty * tileSize + tx) * 4;
            const dIdx = ((baseY + dy) * outPng.width + (baseX + dx)) * 4;
            outPng.data[dIdx + 0] = tile[sIdx + 0];
            outPng.data[dIdx + 1] = tile[sIdx + 1];
            outPng.data[dIdx + 2] = tile[sIdx + 2];
            outPng.data[dIdx + 3] = tile[sIdx + 3];
        }
    }
}

function resolveTextureRefString(
    rawVal: unknown,
    merged: Record<string, string | { sprite?: string }>,
    depth = 0,
): string | undefined {
    if (!rawVal || depth > 12) return undefined;
    let refStr: string | undefined;
    if (typeof rawVal === 'string') {
        refStr = rawVal;
    } else if (typeof rawVal === 'object' && rawVal !== null && 'sprite' in rawVal && typeof (rawVal as { sprite?: unknown }).sprite === 'string') {
        refStr = (rawVal as { sprite: string }).sprite;
    }
    if (!refStr) return undefined;
    if (refStr.startsWith('#')) {
        return resolveTextureRefString(merged[refStr.slice(1)], merged, depth + 1);
    }
    return stripMcPrefix(refStr);
}

function defaultFaceUv(dir: string, from: [number, number, number], to: [number, number, number]): [number, number, number, number] {
    switch (dir) {
        case 'down':
            return [from[0], 16 - to[2], to[0], 16 - from[2]];
        case 'up':
            return [from[0], from[2], to[0], to[2]];
        case 'north':
            return [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]];
        case 'south':
            return [from[0], 16 - to[1], to[0], 16 - from[1]];
        case 'west':
            return [from[2], 16 - to[1], to[2], 16 - from[1]];
        case 'east':
            return [16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]];
        default:
            return [0, 0, 16, 16];
    }
}

function pickEntityArchetype(id: string): { kind: string; w: number; h: number; d: number; color: number } {
    const s = stripMcPrefix(id);
    if (s.includes('villager') || s === 'wandering_trader' || s === 'witch' || s === 'evoker' || s === 'vindicator' || s === 'pillager' || s === 'illusioner') {
        return { kind: 'villager', w: 0.6, h: 1.95, d: 0.6, color: 0x9b6e4c };
    }
    if (s === 'armor_stand') {
        return { kind: 'armor_stand', w: 0.5, h: 1.95, d: 0.35, color: 0xb99d73 };
    }
    if (s === 'iron_golem' || s === 'warden') {
        return { kind: 'golem', w: 1.1, h: 2.7, d: 0.8, color: s === 'warden' ? 0x164e5a : 0xd5ccc4 };
    }
    if (s === 'enderman') {
        return { kind: 'biped', w: 0.6, h: 2.9, d: 0.45, color: 0x1b1521 };
    }
    if (s === 'zombie' || s === 'husk' || s === 'drowned' || s === 'skeleton' || s === 'stray' || s === 'bogged' || s === 'wither_skeleton' || s === 'piglin' || s === 'piglin_brute' || s === 'zombified_piglin' || s === 'player') {
        return { kind: 'biped', w: 0.6, h: s === 'wither_skeleton' ? 2.4 : 1.95, d: 0.4, color: 0x5c8b78 };
    }
    if (s === 'creeper') {
        return { kind: 'creeper', w: 0.6, h: 1.7, d: 0.5, color: 0x4fb34f };
    }
    if (s === 'spider' || s === 'cave_spider') {
        return { kind: 'spider', w: s === 'cave_spider' ? 0.7 : 1.4, h: 0.7, d: s === 'cave_spider' ? 0.7 : 1.4, color: 0x3b3430 };
    }
    if (s.includes('horse') || s === 'donkey' || s === 'mule' || s === 'llama' || s === 'trader_llama' || s === 'camel' || s === 'sniffer' || s === 'ravager') {
        return { kind: 'quadruped', w: 0.9, h: 1.5, d: 1.5, color: 0x8b6240 };
    }
    if (s === 'cow' || s === 'mooshroom' || s === 'sheep' || s === 'pig' || s === 'goat' || s === 'wolf' || s === 'cat' || s === 'ocelot' || s === 'fox' || s === 'panda' || s === 'polar_bear' || s === 'armadillo' || s === 'strider' || s === 'hoglin' || s === 'zoglin') {
        const small = s === 'wolf' || s === 'cat' || s === 'ocelot' || s === 'fox' || s === 'armadillo';
        return { kind: 'quadruped', w: small ? 0.5 : 0.9, h: small ? 0.65 : 1.25, d: small ? 0.85 : 1.25, color: s === 'pig' ? 0xeaa0a0 : s === 'sheep' ? 0xe5e5e5 : 0x7c5c43 };
    }
    if (s === 'chicken' || s === 'parrot' || s === 'duck') {
        return { kind: 'bird', w: 0.45, h: 0.7, d: 0.55, color: 0xf1f1f1 };
    }
    if (s === 'bee' || s === 'allay' || s === 'vex' || s === 'bat' || s === 'phantom' || s === 'blaze' || s === 'breeze' || s === 'ghast') {
        return { kind: 'flying', w: s === 'ghast' ? 3.5 : 0.55, h: s === 'ghast' ? 3.5 : 0.55, d: s === 'ghast' ? 3.5 : 0.65, color: s === 'bee' ? 0xf2c94c : 0xc4d4e0 };
    }
    if (s === 'slime' || s === 'magma_cube') {
        return { kind: 'cube', w: 0.9, h: 0.9, d: 0.9, color: s === 'slime' ? 0x72c664 : 0x5c2416 };
    }
    if (s.includes('boat') || s.includes('raft')) {
        return { kind: 'boat', w: 1.375, h: 0.5, d: 1.8, color: 0x9c7248 };
    }
    if (s.includes('minecart')) {
        return { kind: 'minecart', w: 0.98, h: 0.7, d: 1.2, color: 0x6f757b };
    }
    if (s === 'item_frame' || s === 'glow_item_frame') {
        return { kind: 'item_frame', w: 0.75, h: 0.75, d: 0.08, color: s === 'glow_item_frame' ? 0x8de0c8 : 0x8b6239 };
    }
    if (s === 'painting') {
        return { kind: 'painting', w: 1.0, h: 1.0, d: 0.08, color: 0x7e5a38 };
    }
    if (s === 'end_crystal') {
        return { kind: 'crystal', w: 0.9, h: 1.2, d: 0.9, color: 0xde6be8 };
    }
    if (s.includes('fish') || s === 'cod' || s === 'salmon' || s === 'axolotl' || s === 'squid' || s === 'glow_squid' || s === 'dolphin' || s === 'turtle' || s === 'frog' || s === 'tadpole') {
        return { kind: 'quadruped', w: 0.45, h: 0.4, d: 0.75, color: 0x6ea8c9 };
    }
    if (s === 'item' || s === 'experience_orb') {
        return { kind: 'item', w: 0.3, h: 0.3, d: 0.3, color: s === 'experience_orb' ? 0xb5ff59 : 0x70d0ff };
    }
    return { kind: 'marker', w: 0.5, h: 0.8, d: 0.5, color: 0xf4b942 };
}

function computeAverageOpaqueHex(tile: Uint8ClampedArray): number {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < tile.length; i += 4) {
        if (tile[i + 3] > 64) {
            r += tile[i];
            g += tile[i + 1];
            b += tile[i + 2];
            n++;
        }
    }
    if (n === 0) return 0xc8c8c8;
    const ri = Math.round(r / n) & 0xff;
    const gi = Math.round(g / n) & 0xff;
    const bi = Math.round(b / n) & 0xff;
    return (ri << 16) | (gi << 8) | bi;
}

function tryPickEntityFaceRegion(png: PNG, id: string): { sx: number; sy: number; sw: number; sh: number } {
    const s = stripMcPrefix(id);
    // Standard MC UV layouts (64x64 or 64x32)
    if (s === 'villager' || s === 'wandering_trader' || s === 'witch' || s === 'pillager' || s === 'evoker' || s === 'vindicator' || s === 'illusioner') {
        return { sx: 8, sy: 8, sw: 8, sh: 10 };
    }
    if (s === 'creeper' || s === 'zombie' || s === 'husk' || s === 'drowned' || s === 'skeleton' || s === 'stray' || s === 'wither_skeleton' || s === 'bogged' || s === 'enderman' || s === 'piglin' || s === 'zombified_piglin' || s === 'piglin_brute' || s === 'player') {
        return { sx: 8, sy: 8, sw: 8, sh: 8 };
    }
    if (s === 'cow' || s === 'mooshroom') return { sx: 6, sy: 6, sw: 8, sh: 8 };
    if (s === 'pig') return { sx: 8, sy: 8, sw: 8, sh: 8 };
    if (s === 'sheep') return { sx: 8, sy: 8, sw: 6, sh: 6 };
    if (s === 'chicken') return { sx: 4, sy: 4, sw: 4, sh: 6 };
    if (s === 'iron_golem') return { sx: 8, sy: 8, sw: 8, sh: 10 };
    if (s === 'slime' || s === 'magma_cube') return { sx: 8, sy: 8, sw: 8, sh: 8 };
    if (s === 'wolf') return { sx: 4, sy: 4, sw: 6, sh: 6 };
    if (s === 'bee') return { sx: 7, sy: 7, sw: 7, sh: 7 };
    if (s === 'spider' || s === 'cave_spider') return { sx: 40, sy: 12, sw: 8, sh: 8 };
    if (s === 'armor_stand') return { sx: 0, sy: 0, sw: 10, sh: 10 };
    if (s.includes('boat') || s.includes('raft')) return { sx: 0, sy: 16, sw: Math.min(16, png.width), sh: Math.min(16, png.height) };
    const size = Math.min(12, png.width, png.height);
    return { sx: 0, sy: 0, sw: size, sh: size };
}

function tryPickEntityBodyRegion(png: PNG, id: string): { sx: number; sy: number; sw: number; sh: number } {
    const s = stripMcPrefix(id);
    if (s === 'villager' || s === 'wandering_trader' || s === 'witch' || s === 'pillager' || s === 'evoker' || s === 'vindicator' || s === 'illusioner') {
        return { sx: 22, sy: 26, sw: 8, sh: 12 };
    }
    if (s === 'creeper' || s === 'zombie' || s === 'husk' || s === 'drowned' || s === 'skeleton' || s === 'stray' || s === 'wither_skeleton' || s === 'bogged' || s === 'enderman' || s === 'piglin' || s === 'zombified_piglin' || s === 'piglin_brute' || s === 'player') {
        return { sx: 20, sy: 20, sw: 8, sh: 12 };
    }
    if (s === 'cow' || s === 'mooshroom') return { sx: 30, sy: 14, sw: 12, sh: 10 };
    if (s === 'pig') return { sx: 36, sy: 16, sw: 10, sh: 8 };
    if (s === 'sheep') return { sx: 36, sy: 14, sw: 8, sh: 8 };
    if (s === 'chicken') return { sx: 6, sy: 16, sw: 6, sh: 6 };
    if (s === 'iron_golem') return { sx: 18, sy: 48, sw: 10, sh: 10 };
    if (s === 'armor_stand') return { sx: 0, sy: 0, sw: 10, sh: 10 };
    if (s.includes('boat') || s.includes('raft')) return { sx: 16, sy: 16, sw: Math.min(16, png.width), sh: Math.min(16, png.height) };
    return {
        sx: Math.min(20, Math.max(0, png.width - 12)),
        sy: Math.min(20, Math.max(0, png.height - 12)),
        sw: Math.min(12, png.width),
        sh: Math.min(12, png.height),
    };
}

function findBestNonEmptyRegion(png: PNG, preferred: { sx: number; sy: number; sw: number; sh: number }): { sx: number; sy: number; sw: number; sh: number } {
    const check = (r: { sx: number; sy: number; sw: number; sh: number }) => {
        let opaque = 0;
        const x1 = Math.min(png.width, r.sx + r.sw);
        const y1 = Math.min(png.height, r.sy + r.sh);
        for (let y = Math.max(0, r.sy); y < y1; ++y) {
            for (let x = Math.max(0, r.sx); x < x1; ++x) {
                if (png.data[(y * png.width + x) * 4 + 3] > 64) opaque++;
            }
        }
        return opaque;
    };
    if (check(preferred) >= 4) return preferred;
    const size = Math.min(16, png.width, png.height);
    for (let y = 0; y + size <= png.height; y += Math.max(4, Math.floor(size / 2))) {
        for (let x = 0; x + size <= png.width; x += Math.max(4, Math.floor(size / 2))) {
            const cand = { sx: x, sy: y, sw: size, sh: size };
            if (check(cand) >= 8) return cand;
        }
    }
    return { sx: 0, sy: 0, sw: Math.min(png.width, 32), sh: Math.min(png.height, 32) };
}

async function main() {
    console.log('Loading archive:', ZIP_PATH);
    const zipData = fs.readFileSync(ZIP_PATH);
    const zip = await JSZip.loadAsync(zipData);

    // 1. Collect all block PNG textures + key block-entity cropped tiles
    const texTiles = new Map<string, Uint8ClampedArray>();

    const blockTexFiles = Object.keys(zip.files)
        .filter((k) => !zip.files[k].dir && k.startsWith('assets/textures/block/') && k.endsWith('.png'))
        .sort();

    for (const fileKey of blockTexFiles) {
        const shortName = fileKey.slice('assets/textures/'.length, -4); // e.g. block/sugar_cane
        const buf = await zip.file(fileKey)!.async('nodebuffer');
        try {
            const png = PNG.sync.read(buf);
            // Animated textures are vertical strips (e.g. 16x512). Sample top square frame.
            const frameH = png.height > png.width && png.width >= 16 ? png.width : png.height;
            const tile = resampleToTile16(png, 0, 0, png.width, frameH);
            texTiles.set(shortName, tile);
        } catch (err) {
            console.warn('Skipping unreadable texture:', fileKey, (err as Error).message);
        }
    }

    // Add key block-entity face tiles extracted directly from real entity PNGs
    const readZipPng = async (rel: string): Promise<PNG | null> => {
        const f = zip.file(`assets/textures/${rel}`);
        if (!f) return null;
        try {
            return PNG.sync.read(await f.async('nodebuffer'));
        } catch {
            return null;
        }
    };

    const addEntitySubTile = async (key: string, rel: string, sx: number, sy: number, sw: number, sh: number) => {
        const png = await readZipPng(rel);
        if (!png) return;
        texTiles.set(key, extractEntityTile16(png, sx, sy, sw, sh));
    };

    // Chests (64x64 MC entity layout: (28,0,14,14) is outer lid top, (14,0,14,14) is dark inner wood)
    const chestVariants: Array<[string, string]> = [
        ['special/chest', 'entity/chest/normal.png'],
        ['special/trapped_chest', 'entity/chest/trapped.png'],
        ['special/ender_chest', 'entity/chest/ender.png'],
        ['special/copper_chest', 'entity/chest/copper.png'],
        ['special/exposed_copper_chest', 'entity/chest/copper_exposed.png'],
        ['special/weathered_copper_chest', 'entity/chest/copper_weathered.png'],
        ['special/oxidized_copper_chest', 'entity/chest/copper_oxidized.png'],
    ];
    for (const [keyPrefix, texRel] of chestVariants) {
        await addEntitySubTile(`${keyPrefix}_top`, texRel, 28, 0, 14, 14);
        await addEntitySubTile(`${keyPrefix}_side`, texRel, 0, 33, 14, 10);
        await addEntitySubTile(`${keyPrefix}_front`, texRel, 14, 33, 14, 10);
        await addEntitySubTile(`${keyPrefix}_lid_side`, texRel, 0, 14, 14, 5);
        await addEntitySubTile(`${keyPrefix}_lid_front`, texRel, 14, 14, 14, 5);
    }
    // Bell & Decorated Pot & Conduit & Banner
    await addEntitySubTile('special/bell', 'entity/bell/bell_body.png', 6, 6, 8, 8);
    await addEntitySubTile('special/decorated_pot', 'entity/decorated_pot/decorated_pot_base.png', 0, 16, 16, 16);
    await addEntitySubTile('special/conduit', 'entity/conduit/base.png', 6, 6, 6, 6);
    await addEntitySubTile('special/banner', 'entity/banner/base.png', 1, 1, 20, 40);

    // Shulker boxes
    const shulkerColors = ['', 'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
    for (const c of shulkerColors) {
        const fname = c ? `shulker_${c}.png` : 'shulker.png';
        const key = c ? `special/shulker_${c}` : 'special/shulker';
        await addEntitySubTile(key, `entity/shulker/${fname}`, 16, 16, 16, 16);
    }
    // Note: MC 26.4.1 beds and signs are native block models under assets/models/block/ & assets/textures/block/

    // Pack full_blocks.png
    const sortedTexKeys = Array.from(texTiles.keys()).sort();
    const texKeyToIdx = new Map<string, number>();
    const texGrid = Math.ceil(Math.sqrt(sortedTexKeys.length));
    const atlasW = texGrid * CELL_SIZE;
    const atlasH = texGrid * CELL_SIZE;
    const fullPng = new PNG({ width: atlasW, height: atlasH });
    const texCoords: Array<[string, number, number]> = [];

    for (let i = 0; i < sortedTexKeys.length; ++i) {
        const key = sortedTexKeys[i];
        const col = i % texGrid;
        const row = Math.floor(i / texGrid);
        texKeyToIdx.set(key, i);
        writePaddedTile(fullPng, col, row, texTiles.get(key)!, TILE_SIZE, PAD);
        texCoords.push([key, col, row]);
    }

    const fullBlocksPngPath = path.join(ATLAS_OUT_DIR, 'full_blocks.png');
    fs.writeFileSync(fullBlocksPngPath, PNG.sync.write(fullPng));
    console.log(`Wrote full_blocks.png: ${sortedTexKeys.length} tiles (${texGrid}x${texGrid} grid, ${atlasW}x${atlasH}px, ${(fs.statSync(fullBlocksPngPath).size / 1024).toFixed(1)} KB)`);

    // 2. Load ALL block models (including MC 26.3 compat cube_top.json)
    const rawModelCache = new Map<string, IRawModel>();
    const modelFiles = Object.keys(zip.files)
        .filter((k) => !zip.files[k].dir && k.startsWith('assets/models/block/') && k.endsWith('.json'))
        .sort();

    for (const fk of modelFiles) {
        const modelKey = fk.slice('assets/models/'.length, -5); // e.g. block/lever
        const txt = await zip.file(fk)!.async('text');
        rawModelCache.set(modelKey, JSON.parse(txt) as IRawModel);
    }

    // Add 26.3 removed model cube_top.json if present
    const cubeTopPath = path.join(COMPAT_263_DIR, 'models', 'block', 'cube_top.json');
    if (fs.existsSync(cubeTopPath) && !rawModelCache.has('block/cube_top')) {
        rawModelCache.set('block/cube_top', JSON.parse(fs.readFileSync(cubeTopPath, 'utf8')) as IRawModel);
    }

    const compiledModels: TCompiledElement[][] = [];
    const modelKeyToIdx = new Map<string, number>();

    const compileModel = (modelRef: string): number => {
        const norm = stripMcPrefix(modelRef);
        const key = norm.includes('/') ? norm : `block/${norm}`;
        const cached = modelKeyToIdx.get(key);
        if (cached !== undefined) return cached;

        const chain: IRawModel[] = [];
        const visited = new Set<string>();
        let cur: string | undefined = key;
        while (cur && !visited.has(cur)) {
            visited.add(cur);
            const raw = rawModelCache.get(cur);
            if (!raw) break;
            chain.push(raw);
            if (raw.parent) {
                const p = stripMcPrefix(raw.parent);
                cur = p.includes('/') ? p : `block/${p}`;
            } else {
                break;
            }
        }

        const mergedTextures: Record<string, string | { sprite?: string }> = {};
        let rawElements: IRawModelElement[] | undefined;
        // Walk root parent -> leaf child so children override textures and elements
        for (let i = chain.length - 1; i >= 0; --i) {
            const node = chain[i];
            if (node.textures) {
                for (const [tk, tv] of Object.entries(node.textures)) {
                    mergedTextures[tk] = tv;
                }
            }
            if (node.elements && node.elements.length > 0) {
                rawElements = node.elements;
            }
        }

        const elements: TCompiledElement[] = [];
        if (rawElements) {
            for (const el of rawElements) {
                if (!el.faces) continue;
                const faces: TCompiledFace[] = [];
                for (const dir of DIR_NAMES) {
                    const f = el.faces[dir];
                    if (!f || !f.texture) continue;
                    const texRef = resolveTextureRefString(f.texture, mergedTextures);
                    if (!texRef) continue;
                    const texIdx = texKeyToIdx.get(texRef);
                    if (texIdx === undefined) continue;
                    const uv = f.uv ?? defaultFaceUv(dir, el.from, el.to);
                    const uvRot = f.rotation ?? 0;
                    const tintIdx = typeof f.tintindex === 'number' ? f.tintindex : -1;
                    faces.push([
                        DIR_TO_IDX[dir],
                        texIdx,
                        round3(uv[0]),
                        round3(uv[1]),
                        round3(uv[2]),
                        round3(uv[3]),
                        uvRot,
                        tintIdx,
                    ]);
                }
                if (faces.length === 0) continue;

                const fx = round3(el.from[0]);
                const fy = round3(el.from[1]);
                const fz = round3(el.from[2]);
                const tx = round3(el.to[0]);
                const ty = round3(el.to[1]);
                const tz = round3(el.to[2]);

                if (el.rotation) {
                    const r = el.rotation;
                    const ox = round3(r.origin?.[0] ?? 8);
                    const oy = round3(r.origin?.[1] ?? 8);
                    const oz = round3(r.origin?.[2] ?? 8);
                    let rot: TCompiledRot | undefined;
                    if (r.axis && typeof r.angle === 'number' && r.angle !== 0) {
                        rot = [0, AXIS_TO_IDX[r.axis] ?? 1, round3(r.angle), r.rescale ? 1 : 0, ox, oy, oz];
                    } else if ((r.x ?? 0) !== 0 || (r.y ?? 0) !== 0 || (r.z ?? 0) !== 0) {
                        rot = [1, round3(r.x ?? 0), round3(r.y ?? 0), round3(r.z ?? 0), ox, oy, oz];
                    }
                    if (rot) {
                        elements.push([fx, fy, fz, tx, ty, tz, faces, rot]);
                    } else {
                        elements.push([fx, fy, fz, tx, ty, tz, faces]);
                    }
                } else {
                    elements.push([fx, fy, fz, tx, ty, tz, faces]);
                }
            }
        }

        const idx = compiledModels.length;
        compiledModels.push(elements);
        modelKeyToIdx.set(key, idx);
        return idx;
    };

    // 3. Compile ALL blockstates (variants + multipart)
    const blockstateFiles = Object.keys(zip.files)
        .filter((k) => !zip.files[k].dir && k.startsWith('assets/blockstates/') && k.endsWith('.json'))
        .sort();

    const compiledBlockstates: Record<string, ICompiledBlockstate> = {};
    const normalizeApply = (apply: unknown): TModelRef[] => {
        const list = Array.isArray(apply) ? [apply[0]] : [apply];
        const out: TModelRef[] = [];
        for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as { model?: string; x?: number; y?: number; uvlock?: boolean };
            if (!rec.model) continue;
            const mIdx = compileModel(rec.model);
            out.push([mIdx, rec.x ?? 0, rec.y ?? 0, rec.uvlock ? 1 : 0]);
        }
        return out;
    };

    let compiledCount = 0;
    let emptyModelCount = 0;
    for (const fk of blockstateFiles) {
        const blockName = fk.slice('assets/blockstates/'.length, -5);
        const raw = JSON.parse(await zip.file(fk)!.async('text')) as {
            variants?: Record<string, unknown>;
            multipart?: Array<{ when?: unknown; apply: unknown }>;
        };
        const entry: ICompiledBlockstate = {};
        let hasAnyGeometry = false;
        if (raw.variants) {
            const v: Record<string, TModelRef[]> = {};
            for (const [k, apply] of Object.entries(raw.variants)) {
                const refs = normalizeApply(apply);
                if (refs.length > 0) {
                    v[k] = refs;
                    if (refs.some((r) => compiledModels[r[0]].length > 0)) {
                        hasAnyGeometry = true;
                    }
                }
            }
            if (Object.keys(v).length > 0) {
                entry.v = v;
            }
        }
        if (raw.multipart) {
            const m: Array<{ w?: unknown; a: TModelRef[] }> = [];
            for (const part of raw.multipart) {
                const refs = normalizeApply(part.apply);
                if (refs.length === 0) continue;
                if (refs.some((r) => compiledModels[r[0]].length > 0)) {
                    hasAnyGeometry = true;
                }
                m.push(part.when !== undefined ? { w: part.when, a: refs } : { a: refs });
            }
            if (m.length > 0) {
                entry.m = m;
            }
        }
        if (entry.v || entry.m) {
            compiledBlockstates[blockName] = entry;
            compiledCount++;
            if (!hasAnyGeometry) emptyModelCount++;
        }
    }

    // Build compact model pack JSON
    const modelPack = {
        formatVersion: 1,
        minecraftVersion: '26.4.1',
        grid: texGrid,
        tile: TILE_SIZE,
        pad: PAD,
        cell: CELL_SIZE,
        textures: texCoords, // [name, col, row]
        models: compiledModels,
        blockstates: compiledBlockstates,
    };

    const modelsOutPath = path.join(ATLAS_OUT_DIR, 'mc_models.atlas');
    fs.writeFileSync(modelsOutPath, JSON.stringify(modelPack));
    console.log(
        `Wrote mc_models.atlas: ${compiledCount} blockstates (${emptyModelCount} special/entity-only), ` +
        `${compiledModels.length} compiled models, ${(fs.statSync(modelsOutPath).size / 1024).toFixed(1)} KB`,
    );

    // 4. Build entity atlas for all 169 entities from catalog/entities.json
    const entitiesCatalog = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'entities.json'), 'utf8')) as Array<{
        id: string;
        en: string;
        ru: string;
        textures: string[];
    }>;

    const entityEntries: Array<{
        id: string;
        kind: string;
        w: number;
        h: number;
        d: number;
        color: number;
        faceCol: number;
        faceRow: number;
        bodyCol: number;
        bodyRow: number;
    }> = [];

    const entityTiles: Uint8ClampedArray[] = [];
    const pickPrimaryEntityTex = (e: { id: string; textures: string[] }): string | null => {
        if (!e.textures || e.textures.length === 0) return null;
        const shortId = stripMcPrefix(e.id);
        const exact = e.textures.find((t) =>
            !t.includes('_baby') && !t.includes('saddle') && !t.includes('collar') &&
            !t.includes('armor') && !t.includes('eyes') && !t.includes('glow') && !t.includes('overlay') &&
            (t.endsWith(`/${shortId}.png`) || t.endsWith(`/${shortId}_temperate.png`) || t.endsWith('/normal.png') || t.endsWith('/plains.png') || t.endsWith('/temperate.png') || t.endsWith('/red.png') || t.endsWith('/oak.png')),
        );
        if (exact) return exact;
        const nonAux = e.textures.find((t) => !t.includes('_baby') && !t.includes('eyes') && !t.includes('saddle') && !t.includes('armor'));
        return nonAux ?? e.textures[0];
    };

    for (const ent of entitiesCatalog) {
        const arch = pickEntityArchetype(ent.id);
        const primaryRel = pickPrimaryEntityTex(ent);
        let faceCol = -1;
        const faceRow = -1;
        let bodyCol = -1;
        const bodyRow = -1;
        let color = arch.color;

        if (primaryRel) {
            const zipPath = primaryRel.startsWith('assets/') ? primaryRel : `assets/${primaryRel}`;
            const zf = zip.file(zipPath);
            if (zf) {
                try {
                    const png = PNG.sync.read(await zf.async('nodebuffer'));
                    const pref = tryPickEntityFaceRegion(png, ent.id);
                    const faceReg = findBestNonEmptyRegion(png, pref);
                    const faceTile = extractEntityTile16(png, faceReg.sx, faceReg.sy, faceReg.sw, faceReg.sh);
                    const bodyPref = tryPickEntityBodyRegion(png, ent.id);
                    const bodyReg = findBestNonEmptyRegion(png, bodyPref);
                    const bodyTile = extractEntityTile16(png, bodyReg.sx, bodyReg.sy, bodyReg.sw, bodyReg.sh);
                    color = computeAverageOpaqueHex(bodyTile);
                    faceCol = entityTiles.length;
                    entityTiles.push(faceTile);
                    bodyCol = entityTiles.length;
                    entityTiles.push(bodyTile);
                } catch {
                    // Keep archetype color fallback
                }
            }
        }

        // Convert linear indices to grid coords after packing
        entityEntries.push({
            id: ent.id,
            kind: arch.kind,
            w: arch.w,
            h: arch.h,
            d: arch.d,
            color,
            faceCol,
            faceRow,
            bodyCol,
            bodyRow,
        });
    }

    const eGrid = Math.max(1, Math.ceil(Math.sqrt(entityTiles.length)));
    const ePng = new PNG({ width: eGrid * CELL_SIZE, height: eGrid * CELL_SIZE });
    for (let i = 0; i < entityTiles.length; ++i) {
        writePaddedTile(ePng, i % eGrid, Math.floor(i / eGrid), entityTiles[i], TILE_SIZE, PAD);
    }

    const entitiesOut: Record<string, [string, number, number, number, number, number, number, number, number]> = {};
    for (const e of entityEntries) {
        const fc = e.faceCol >= 0 ? e.faceCol % eGrid : -1;
        const fr = e.faceCol >= 0 ? Math.floor(e.faceCol / eGrid) : -1;
        const bc = e.bodyCol >= 0 ? e.bodyCol % eGrid : -1;
        const br = e.bodyCol >= 0 ? Math.floor(e.bodyCol / eGrid) : -1;
        entitiesOut[e.id] = [e.kind, e.w, e.h, e.d, e.color, fc, fr, bc, br];
    }

    const entPngPath = path.join(ATLAS_OUT_DIR, 'entities_atlas.png');
    const entAtlasPath = path.join(ATLAS_OUT_DIR, 'entities.atlas');
    fs.writeFileSync(entPngPath, PNG.sync.write(ePng));
    fs.writeFileSync(entAtlasPath, JSON.stringify({
        formatVersion: 1,
        minecraftVersion: '26.4.1',
        grid: eGrid,
        tile: TILE_SIZE,
        pad: PAD,
        cell: CELL_SIZE,
        entities: entitiesOut,
    }));
    console.log(
        `Wrote entities_atlas.png: ${entityTiles.length} tiles (${eGrid}x${eGrid} grid, ${ePng.width}x${ePng.height}px, ${(fs.statSync(entPngPath).size / 1024).toFixed(1)} KB), ` +
        `entities.atlas: ${Object.keys(entitiesOut).length} entities (${(fs.statSync(entAtlasPath).size / 1024).toFixed(1)} KB)`,
    );

    // 5. Update manifest.json with full model pack + 26.3 compatibility note
    const oldManifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};
    oldManifest.counts = {
        ...(oldManifest.counts ?? {}),
        fullBlockAtlasTiles: sortedTexKeys.length,
        fullBlockAtlasSizePx: atlasW,
        compiledBlockstates: compiledCount,
        compiledModels: compiledModels.length,
        entityAtlasTiles: entityTiles.length,
        entityAtlasSizePx: ePng.width,
    };
    oldManifest.mc26_3Compat = {
        sharedWith: '26.4.1',
        notes: 'Verified against official Mojang 26.3 client.jar: 0 missing textures/blockstates; only models/block/cube_top.json was removed in 26.4.1 and is preserved in archive/mc-26.3-compat/.',
        removedIn26_4_1: ['models/block/cube_top.json'],
    };
    oldManifest.layout = {
        ...(oldManifest.layout ?? {}),
        fullBlocksPng: 'res/minecraft/atlases/full_blocks.png',
        mcModelsAtlas: 'res/minecraft/atlases/mc_models.atlas',
        entitiesAtlasPng: 'res/minecraft/atlases/entities_atlas.png',
        entitiesAtlas: 'res/minecraft/atlases/entities.atlas',
        mc26_3Compat: 'res/minecraft/archive/mc-26.3-compat/',
    };
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(oldManifest, null, 2));
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
