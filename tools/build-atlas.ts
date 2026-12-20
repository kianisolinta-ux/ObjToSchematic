/* eslint-disable no-console */
import fs from 'fs';
import path from 'path';
import { PNG } from 'pngjs';

import { RGBA, RGBAUtil } from '../src/colour';
import { getAverageColour, getStandardDeviation } from './misc';

const ROOT_DIR = path.resolve(__dirname, '..');
const MC_DIR = path.join(ROOT_DIR, 'res', 'minecraft');
const ASSETS_DIR = path.join(MC_DIR, 'assets');
const MODELS_BLOCK_DIR = path.join(ASSETS_DIR, 'models', 'block');
const BLOCKSTATES_DIR = path.join(ASSETS_DIR, 'blockstates');
const TEXTURES_BLOCK_DIR = path.join(ASSETS_DIR, 'textures', 'block');
const CATALOG_DIR = path.join(MC_DIR, 'catalog');
const ATLAS_OUT_DIR = path.join(MC_DIR, 'atlases');
const LANG_DIR = path.join(MC_DIR, 'lang');
const MANIFEST_PATH = path.join(MC_DIR, 'manifest.json');
const BLOCK_NAMES_OUT = path.join(ROOT_DIR, 'res', 'block_names.ts');

const TILE_SIZE = 16;
const TILE_PAD_COPIES = 3; // 3x3 tiled cell = 48x48px per texture to prevent bleed

const TINTED_LEAVES_MODELS = new Set([
    'acacia_leaves',
    'azalea_leaves',
    'birch_leaves',
    'dark_oak_leaves',
    'flowering_azalea_leaves',
    'jungle_leaves',
    'mangrove_leaves',
    'oak_leaves',
    'spruce_leaves',
]);

const IGNORED_ATLAS_MODELS = new Set([
    'structure_block',
    'structure_block_data',
    'structure_block_save',
    'structure_block_corner',
    'structure_block_load',
    'structure_void',
    'command_block',
    'chain_command_block',
    'repeating_command_block',
    'jigsaw',
    'test_block',
    'test_instance_block',
    'test_instance_block_active',
    'spawner',
    'trial_spawner',
    'trial_spawner_active',
    'trial_spawner_ejecting_reward',
    'trial_spawner_inactive',
    'vault',
    'vault_active',
    'vault_ejecting_reward',
    'vault_inactive',
    'redstone_lamp_on',
    'barrel_open',
    'respawn_anchor_0',
    'respawn_anchor_1',
    'respawn_anchor_2',
    'respawn_anchor_3',
    'respawn_anchor_4',
    'sculk_catalyst',
    'sculk_catalyst_bloom',
    'tnt',
    'grass_block_snow',
    'grass_block',
    'bedrock_mirrored',
    'mud_bricks_north_west_mirrored',
    'mushroom_block_inside',
    'beacon',
    'slime_block',
    'honey_block',
    'frosted_ice_0', // keep variant check below
    'dried_ghast_hydration_0',
    'dried_ghast_hydration_1',
    'dried_ghast_hydration_2',
    'dried_ghast_hydration_3',
    'chiseled_bookshelf',
    'calibrated_sculk_sensor',
    'sculk_shrieker',
    'crafter',
    'observer',
    'observer_on',
    'piston',
    'piston_sticky',
    'sticky_piston',
    'dispenser',
    'dispenser_vertical',
    'dropper',
    'dropper_vertical',
    'furnace',
    'furnace_on',
    'blast_furnace',
    'blast_furnace_on',
    'smoker',
    'smoker_on',
    'bee_nest',
    'bee_nest_honey',
    'beehive',
    'beehive_honey',
    'creaking_heart_awake',
    'creaking_heart_dormant',
    'creaking_heart_awake_horizontal',
    'creaking_heart_dormant_horizontal',
    'creaking_heart_horizontal',
    'creaking_heart_top',
    'heavy_core',
    'cake',
    'copper_bulb_lit',
    'copper_bulb_lit_powered',
    'copper_bulb_powered',
    'exposed_copper_bulb_lit',
    'exposed_copper_bulb_lit_powered',
    'exposed_copper_bulb_powered',
    'weathered_copper_bulb_lit',
    'weathered_copper_bulb_lit_powered',
    'weathered_copper_bulb_powered',
    'oxidized_copper_bulb_lit',
    'oxidized_copper_bulb_lit_powered',
    'oxidized_copper_bulb_powered',
    'waxed_copper_bulb_lit',
    'waxed_copper_bulb_lit_powered',
    'waxed_copper_bulb_powered',
    'waxed_exposed_copper_bulb_lit',
    'waxed_exposed_copper_bulb_lit_powered',
    'waxed_exposed_copper_bulb_powered',
    'waxed_weathered_copper_bulb_lit',
    'waxed_weathered_copper_bulb_lit_powered',
    'waxed_weathered_copper_bulb_powered',
    'waxed_oxidized_copper_bulb_lit',
    'waxed_oxidized_copper_bulb_lit_powered',
    'waxed_oxidized_copper_bulb_powered',
]);

// Keep frosted_ice_0..3 so existing schematics and palettes resolve cleanly
IGNORED_ATLAS_MODELS.delete('frosted_ice_0');

type FaceMap = {
    up: string;
    down: string;
    north: string;
    south: string;
    east: string;
    west: string;
};

interface RawModel {
    parent?: string;
    textures?: Record<string, string>;
}

const modelCache = new Map<string, RawModel | null>();

function normalizeRef(ref: string): string {
    const trimmed = ref.replace(/^minecraft:/, '');
    return trimmed;
}

function loadModel(modelRef: string): RawModel | null {
    const key = normalizeRef(modelRef).replace(/^block\//, '');
    if (modelCache.has(key)) {
        return modelCache.get(key) ?? null;
    }
    const filePath = path.join(MODELS_BLOCK_DIR, `${key}.json`);
    if (!fs.existsSync(filePath)) {
        modelCache.set(key, null);
        return null;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RawModel;
    modelCache.set(key, parsed);
    return parsed;
}

function resolveModelChain(modelName: string): {
    parents: string[];
    textures: Record<string, string>;
} {
    const parents: string[] = [];
    const mergedTextures: Record<string, string> = {};
    const visited = new Set<string>();
    let currentRef: string | undefined = modelName;
    const chain: RawModel[] = [];

    while (currentRef && !visited.has(currentRef)) {
        visited.add(currentRef);
        const mod = loadModel(currentRef);
        if (!mod) break;
        chain.push(mod);
        if (mod.parent) {
            const normParent = 'minecraft:' + normalizeRef(mod.parent);
            parents.push(normParent);
            currentRef = mod.parent;
        } else {
            break;
        }
    }

    // Apply textures from base parent down to leaf model
    for (let i = chain.length - 1; i >= 0; --i) {
        const tex = chain[i].textures;
        if (tex) {
            for (const [k, v] of Object.entries(tex)) {
                mergedTextures[k] = v;
            }
        }
    }

    const resolveTexVar = (val: unknown, depth = 0): string | undefined => {
        if (!val || depth > 8) return undefined;
        let rawStr: string | undefined;
        if (typeof val === 'string') {
            rawStr = val;
        } else if (typeof val === 'object' && val !== null && 'sprite' in val && typeof (val as { sprite: unknown }).sprite === 'string') {
            rawStr = (val as { sprite: string }).sprite;
        } else {
            return undefined;
        }
        if (rawStr.startsWith('#')) {
            return resolveTexVar(mergedTextures[rawStr.slice(1)], depth + 1);
        }
        return 'minecraft:' + normalizeRef(rawStr);
    };

    const resolved: Record<string, string> = {};
    for (const [k, v] of Object.entries(mergedTextures)) {
        const r = resolveTexVar(v);
        if (r) resolved[k] = r;
    }

    return { parents, textures: resolved };
}

function extractCubeFaces(modelName: string): { faces: FaceMap; parent: string } | null {
    const { parents, textures } = resolveModelChain(modelName);
    const directParent = parents[0];
    if (!directParent) return null;

    const ok = (f: Partial<FaceMap>): FaceMap | null => {
        if (f.up && f.down && f.north && f.south && f.east && f.west) {
            return f as FaceMap;
        }
        return null;
    };

    let faces: FaceMap | null = null;
    switch (directParent) {
        case 'minecraft:block/cube_all':
        case 'minecraft:block/leaves':
        case 'minecraft:block/cube_all_inner_faces':
        case 'minecraft:block/cube_mirrored_all':
        case 'minecraft:block/cube_north_west_mirrored_all':
            faces = ok({
                up: textures.all,
                down: textures.all,
                north: textures.all,
                south: textures.all,
                east: textures.all,
                west: textures.all,
            });
            break;
        case 'minecraft:block/cube_column':
            faces = ok({
                up: textures.end,
                down: textures.end,
                north: textures.side,
                south: textures.side,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/cube_column_horizontal':
            faces = ok({
                up: textures.side,
                down: textures.side,
                north: textures.end,
                south: textures.end,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/cube_bottom_top':
            faces = ok({
                up: textures.top,
                down: textures.bottom,
                north: textures.side,
                south: textures.side,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/cube_top':
            faces = ok({
                up: textures.top,
                down: textures.side,
                north: textures.side,
                south: textures.side,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/cube':
            faces = ok({
                up: textures.up,
                down: textures.down,
                north: textures.north,
                south: textures.south,
                east: textures.east,
                west: textures.west,
            });
            break;
        case 'minecraft:block/template_single_face':
            faces = ok({
                up: textures.texture,
                down: textures.texture,
                north: textures.texture,
                south: textures.texture,
                east: textures.texture,
                west: textures.texture,
            });
            break;
        case 'minecraft:block/template_glazed_terracotta':
            faces = ok({
                up: textures.pattern,
                down: textures.pattern,
                north: textures.pattern,
                south: textures.pattern,
                east: textures.pattern,
                west: textures.pattern,
            });
            break;
        case 'minecraft:block/orientable':
            faces = ok({
                up: textures.top,
                down: textures.top,
                north: textures.front,
                south: textures.side,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/orientable_with_bottom':
            faces = ok({
                up: textures.top,
                down: textures.bottom,
                north: textures.front,
                south: textures.side,
                east: textures.side,
                west: textures.side,
            });
            break;
        case 'minecraft:block/slab':
        case 'minecraft:block/slab_top':
        case 'minecraft:block/stairs':
        case 'minecraft:block/inner_stairs':
        case 'minecraft:block/outer_stairs':
            faces = ok({
                up: textures.top ?? textures.all,
                down: textures.bottom ?? textures.all,
                north: textures.side ?? textures.all,
                south: textures.side ?? textures.all,
                east: textures.side ?? textures.all,
                west: textures.side ?? textures.all,
            });
            break;
        default:
            return null;
    }

    if (!faces) return null;
    return { faces, parent: directParent };
}

function textureRefToFilePath(texRef: string): string | null {
    const clean = normalizeRef(texRef);
    if (!clean.startsWith('block/')) return null;
    const file = path.join(TEXTURES_BLOCK_DIR, `${clean.slice('block/'.length)}.png`);
    return fs.existsSync(file) ? file : null;
}

function readTile16(filePath: string): Uint8ClampedArray | null {
    const buf = fs.readFileSync(filePath);
    const png = PNG.sync.read(buf);
    if (png.width < TILE_SIZE || png.height < TILE_SIZE) {
        return null;
    }
    const tile = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
    for (let y = 0; y < TILE_SIZE; ++y) {
        for (let x = 0; x < TILE_SIZE; ++x) {
            const srcIdx = (png.width * y + x) * 4;
            const dstIdx = (TILE_SIZE * y + x) * 4;
            tile[dstIdx + 0] = png.data[srcIdx + 0];
            tile[dstIdx + 1] = png.data[srcIdx + 1];
            tile[dstIdx + 2] = png.data[srcIdx + 2];
            tile[dstIdx + 3] = png.data[srcIdx + 3];
        }
    }
    return tile;
}

function categorizeBlock(id: string, meta: { isSystem: boolean; isSlab: boolean; isStairs: boolean; inAtlas: boolean }): string {
    const short = id.replace(/^minecraft:/, '');
    if (meta.isSystem) return 'system';
    if (meta.isSlab) return 'slab';
    if (meta.isStairs) return 'stairs';
    if (short.endsWith('_wall') || short.includes('_wall_')) return 'wall';
    if (short.endsWith('_fence') || short.endsWith('_fence_gate')) return 'fence';
    if (short.endsWith('_door') || short.endsWith('_trapdoor')) return 'door';
    if (short.endsWith('_button') || short.endsWith('_pressure_plate') || short.endsWith('_lever')) return 'redstone_control';
    if (short.includes('torch') || short.includes('lantern') || short === 'glowstone' || short === 'shroomlight' || short.includes('froglight') || short.includes('copper_bulb') || short.includes('campfire') || short.includes('candle')) return 'light';
    if (short.endsWith('_sign') || short.includes('_banner') || short.includes('_bed') || short.includes('_carpet')) return 'decor';
    if (short.endsWith('_leaves')) return 'leaves';
    if (meta.inAtlas) return 'full_block';
    return 'other';
}

function sanitizeRuName(raw: string | null | undefined, fallback?: string | null): string {
    if (typeof raw === 'string' && raw.trim()) {
        return raw.trim();
    }
    if (typeof fallback === 'string' && fallback.trim()) {
        return fallback.trim();
    }
    return '';
}

function main() {
    fs.mkdirSync(ATLAS_OUT_DIR, { recursive: true });
    fs.mkdirSync(CATALOG_DIR, { recursive: true });

    const enLang = JSON.parse(fs.readFileSync(path.join(LANG_DIR, 'en_us.json'), 'utf8')) as Record<string, string>;
    const ruLang = JSON.parse(fs.readFileSync(path.join(LANG_DIR, 'ru_ru.json'), 'utf8')) as Record<string, string>;

    const rawBlocks = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'blocks.json'), 'utf8')) as Array<{
        id: string;
        en: string;
        ru: string;
        hasBlockstate: boolean;
        blockstate: string | null;
        isSystem: boolean;
        isSlab: boolean;
        isStairs: boolean;
    }>;

    const rawEntities = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'entities.json'), 'utf8')) as Array<{
        id: string;
        en: string;
        ru: string;
        textures: string[];
    }>;

    const rawEntityTextures = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, 'entity_textures.json'), 'utf8')) as string[];

    const normalizeAssetPath = (p: string | null): string | null => {
        if (!p) return null;
        return p.replace(/^assets\/minecraft\//, 'assets/');
    };

    const allModelFiles = fs.readdirSync(MODELS_BLOCK_DIR)
        .filter((f) => f.endsWith('.json'))
        .sort();

    // 1. Collect full-cube models for the block atlas
    const atlasEntries: Array<{ name: string; modelName: string; faces: FaceMap; parent: string }> = [];
    for (const fileName of allModelFiles) {
        const modelName = fileName.slice(0, -5);
        if (modelName.endsWith('_inventory') || modelName.endsWith('_on')) continue;
        if (IGNORED_ATLAS_MODELS.has(modelName) || TINTED_LEAVES_MODELS.has(modelName)) continue;

        const extracted = extractCubeFaces(modelName);
        if (!extracted) continue;

        // Only full cube parents go in the full-block atlas
        if (
            extracted.parent === 'minecraft:block/slab' ||
            extracted.parent === 'minecraft:block/slab_top' ||
            extracted.parent === 'minecraft:block/stairs' ||
            extracted.parent === 'minecraft:block/inner_stairs' ||
            extracted.parent === 'minecraft:block/outer_stairs'
        ) {
            continue;
        }

        // Verify all 6 textures exist on disk as block PNGs
        const faceRefs = Object.values(extracted.faces);
        if (!faceRefs.every((ref) => textureRefToFilePath(ref) !== null)) continue;

        // Filter out suspicious_*/frosted_ice_*? No, keep them for full backwards compatibility!
        // Skip internal sub-models like `*_outer`, `*_inner`, `*_top` (except real block names)
        if (modelName === 'cube_all' || modelName === 'cube_column' || modelName === 'cube_column_horizontal' || modelName === 'cube_bottom_top' || modelName === 'cube' || modelName === 'cube_top' || modelName === 'orientable' || modelName === 'orientable_with_bottom') {
            continue;
        }
        // Skip *_2, *_3 side models for non-compatibility blocks
        if (modelName === 'snow_height2' || modelName === 'snow_height4' || modelName === 'snow_height6' || modelName === 'snow_height8' || modelName === 'snow_height10' || modelName === 'snow_height12' || modelName === 'snow_height14') {
            continue;
        }
        if (modelName === 'dried_ghast_hydration_0' || modelName === 'honey_block' || modelName === 'slime_block') {
            continue;
        }
        // Skip copper_golem_statue, lectern, etc. — none use cube parents anyway

        atlasEntries.push({
            name: `minecraft:${modelName}`,
            modelName,
            faces: extracted.faces,
            parent: extracted.parent,
        });
    }

    // Add minecraft:smooth_stone_slab_double explicitly for legacy compatibility if missing
    if (!atlasEntries.some((e) => e.name === 'minecraft:smooth_stone_slab_double')) {
        const extracted = extractCubeFaces('smooth_stone_slab_double');
        if (extracted && Object.values(extracted.faces).every((ref) => textureRefToFilePath(ref) !== null)) {
            atlasEntries.push({
                name: 'minecraft:smooth_stone_slab_double',
                modelName: 'smooth_stone_slab_double',
                faces: extracted.faces,
                parent: extracted.parent,
            });
        }
    }

    atlasEntries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    // 2. Gather unique textures used by atlasEntries
    const uniqueTextures = new Set<string>();
    for (const entry of atlasEntries) {
        Object.values(entry.faces).forEach((tex) => uniqueTextures.add(tex));
    }

    const sortedTextures = Array.from(uniqueTextures).sort();
    const textureDataMap = new Map<string, {
        atlasColumn: number;
        atlasRow: number;
        colour: RGBA;
        std: number;
        tile: Uint8ClampedArray;
    }>();

    const atlasSize = Math.ceil(Math.sqrt(sortedTextures.length));
    const cellSize = TILE_SIZE * TILE_PAD_COPIES;
    const outPng = new PNG({
        width: atlasSize * cellSize,
        height: atlasSize * cellSize,
    });

    let col = 0;
    let row = 0;
    for (const texRef of sortedTextures) {
        const filePath = textureRefToFilePath(texRef);
        if (!filePath) continue;
        const tile = readTile16(filePath);
        if (!tile) continue;

        const avg = getAverageColour(tile);
        const std = getStandardDeviation(tile, avg);

        // Guard against fully transparent tiles (NaN)
        const safeAvg: RGBA = {
            r: Number.isFinite(avg.r) ? avg.r : 0,
            g: Number.isFinite(avg.g) ? avg.g : 0,
            b: Number.isFinite(avg.b) ? avg.b : 0,
            a: Number.isFinite(avg.a) ? avg.a : 1,
        };
        const safeStd = Number.isFinite(std) ? std : 0;

        textureDataMap.set(texRef, {
            atlasColumn: col,
            atlasRow: row,
            colour: safeAvg,
            std: safeStd,
            tile,
        });

        // Paint 3x3 tiled cell into atlas PNG
        for (let ci = 0; ci < TILE_PAD_COPIES; ++ci) {
            for (let cj = 0; cj < TILE_PAD_COPIES; ++cj) {
                const baseX = col * cellSize + ci * TILE_SIZE;
                const baseY = row * cellSize + cj * TILE_SIZE;
                for (let y = 0; y < TILE_SIZE; ++y) {
                    for (let x = 0; x < TILE_SIZE; ++x) {
                        const srcIdx = (y * TILE_SIZE + x) * 4;
                        const dstIdx = ((baseY + y) * outPng.width + (baseX + x)) * 4;
                        outPng.data[dstIdx + 0] = tile[srcIdx + 0];
                        outPng.data[dstIdx + 1] = tile[srcIdx + 1];
                        outPng.data[dstIdx + 2] = tile[srcIdx + 2];
                        outPng.data[dstIdx + 3] = tile[srcIdx + 3];
                    }
                }
            }
        }

        col++;
        if (col >= atlasSize) {
            col = 0;
            row++;
        }
    }

    const atlasBlocks = atlasEntries
        .filter((entry) => Object.values(entry.faces).every((ref) => textureDataMap.has(ref)))
        .map((entry) => {
            const faceColours = Object.values(entry.faces).map((ref) => textureDataMap.get(ref)!.colour);
            return {
                name: entry.name,
                faces: entry.faces,
                colour: RGBAUtil.average(...faceColours),
            };
        });

    const atlasBlockSet = new Set(atlasBlocks.map((b) => b.name));

    const texturesJson: Record<string, { atlasColumn: number; atlasRow: number; colour: RGBA; std: number }> = {};
    textureDataMap.forEach((value, key) => {
        texturesJson[key] = {
            atlasColumn: value.atlasColumn,
            atlasRow: value.atlasRow,
            colour: value.colour,
            std: value.std,
        };
    });

    const atlasFile = {
        formatVersion: 4,
        minecraftVersion: '26.4.1',
        atlasSize,
        tileSize: TILE_SIZE,
        tilePadding: TILE_SIZE,
        blocks: atlasBlocks,
        textures: texturesJson,
        specialModels: {
            torch: {
                texture: 'assets/textures/block/torch.png',
                model: 'assets/models/block/template_torch.json',
                wallModel: 'assets/models/block/template_torch_wall.json',
            },
        },
    };

    fs.writeFileSync(path.join(ATLAS_OUT_DIR, 'blocks.png'), PNG.sync.write(outPng));
    fs.writeFileSync(path.join(ATLAS_OUT_DIR, 'blocks.atlas'), JSON.stringify(atlasFile, null, 2));

    // 3. Build structured slab & stair catalogs for future Litematica slab/stair/entity support
    const computeModelColour = (faces: FaceMap): RGBA => {
        const colours: RGBA[] = [];
        for (const ref of Object.values(faces)) {
            const cached = textureDataMap.get(ref);
            if (cached) {
                colours.push(cached.colour);
                continue;
            }
            const filePath = textureRefToFilePath(ref);
            if (filePath) {
                const tile = readTile16(filePath);
                if (tile) {
                    const avg = getAverageColour(tile);
                    if (Number.isFinite(avg.r)) {
                        colours.push(avg);
                    }
                }
            }
        }
        return colours.length > 0 ? RGBAUtil.average(...colours) : { r: 0.5, g: 0.5, b: 0.5, a: 1 };
    };

    const slabsCatalog = rawBlocks
        .filter((b) => b.isSlab)
        .map((b) => {
            const short = b.id.replace(/^minecraft:/, '');
            const bottom = extractCubeFaces(short);
            const topExists = fs.existsSync(path.join(MODELS_BLOCK_DIR, `${short}_top.json`));
            const doubleExists = fs.existsSync(path.join(MODELS_BLOCK_DIR, `${short}_double.json`));
            const baseFaces = bottom?.faces ?? null;
            return {
                id: b.id,
                en: b.en ?? b.id.replace(/^minecraft:/, ''),
                ru: sanitizeRuName(b.ru, b.en),
                blockstate: normalizeAssetPath(b.blockstate),
                models: {
                    bottom: bottom ? `assets/models/block/${short}.json` : null,
                    top: topExists ? `assets/models/block/${short}_top.json` : null,
                    double: doubleExists ? `assets/models/block/${short}_double.json` : null,
                },
                faces: baseFaces,
                colour: baseFaces ? computeModelColour(baseFaces) : null,
            };
        });

    const stairsCatalog = rawBlocks
        .filter((b) => b.isStairs)
        .map((b) => {
            const short = b.id.replace(/^minecraft:/, '');
            const straight = extractCubeFaces(short);
            const innerExists = fs.existsSync(path.join(MODELS_BLOCK_DIR, `${short}_inner.json`));
            const outerExists = fs.existsSync(path.join(MODELS_BLOCK_DIR, `${short}_outer.json`));
            const baseFaces = straight?.faces ?? null;
            return {
                id: b.id,
                en: b.en ?? b.id.replace(/^minecraft:/, ''),
                ru: sanitizeRuName(b.ru, b.en),
                blockstate: normalizeAssetPath(b.blockstate),
                models: {
                    straight: straight ? `assets/models/block/${short}.json` : null,
                    inner: innerExists ? `assets/models/block/${short}_inner.json` : null,
                    outer: outerExists ? `assets/models/block/${short}_outer.json` : null,
                },
                faces: baseFaces,
                colour: baseFaces ? computeModelColour(baseFaces) : null,
            };
        });

    // 4. Normalize & enrich blocks.json, entities.json, entity_textures.json
    const enrichedBlocks = rawBlocks.map((b) => {
        const inAtlas = atlasBlockSet.has(b.id);
        const category = categorizeBlock(b.id, {
            isSystem: b.isSystem,
            isSlab: b.isSlab,
            isStairs: b.isStairs,
            inAtlas,
        });
        return {
            id: b.id,
            en: b.en ?? b.id.replace(/^minecraft:/, ''),
            ru: sanitizeRuName(b.ru, b.en),
            category,
            hasBlockstate: b.hasBlockstate,
            blockstate: normalizeAssetPath(b.blockstate),
            isSystem: b.isSystem,
            isSlab: b.isSlab,
            isStairs: b.isStairs,
            isFullCube: inAtlas,
            inAtlas,
        };
    });

    const normalizedEntities = rawEntities.map((e) => ({
        id: e.id,
        en: e.en ?? e.id.replace(/^minecraft:/, ''),
        ru: sanitizeRuName(e.ru, e.en),
        textures: e.textures.map((t) => normalizeAssetPath(t)!).filter(Boolean),
    }));

    const normalizedEntityTextures = rawEntityTextures.map((t) => normalizeAssetPath(t)!).filter(Boolean);

    fs.writeFileSync(path.join(CATALOG_DIR, 'blocks.json'), JSON.stringify(enrichedBlocks, null, 2));
    fs.writeFileSync(path.join(CATALOG_DIR, 'slabs.json'), JSON.stringify(slabsCatalog, null, 2));
    fs.writeFileSync(path.join(CATALOG_DIR, 'stairs.json'), JSON.stringify(stairsCatalog, null, 2));
    fs.writeFileSync(path.join(CATALOG_DIR, 'entities.json'), JSON.stringify(normalizedEntities, null, 2));
    fs.writeFileSync(path.join(CATALOG_DIR, 'entity_textures.json'), JSON.stringify(normalizedEntityTextures, null, 2));

    // 5. Generate res/block_names.ts from official 26.4.1 lang + catalog + atlas variants
    const namesMap = new Map<string, { en: string; ru: string }>();
    const addBlockName = (id: string, en: string | null | undefined, ru: string | null | undefined) => {
        const cleanEn = typeof en === 'string' ? en.trim() : '';
        const cleanRu = typeof ru === 'string' ? ru.trim() : '';
        if (!cleanEn && !cleanRu) return;
        namesMap.set(id, { en: cleanEn || cleanRu, ru: cleanRu || cleanEn });
    };

    for (const b of enrichedBlocks) {
        addBlockName(b.id, b.en, b.ru);
    }

    // Extra variant names present in blocks.atlas or schematic exports
    const horizontalSuffix = (baseId: string, en: string, ru: string) => {
        addBlockName(baseId, en, ru);
    };
    for (const b of atlasBlocks) {
        if (namesMap.has(b.name)) continue;
        const short = b.name.replace(/^minecraft:/, '');
        if (short.endsWith('_horizontal')) {
            const baseId = `minecraft:${short.slice(0, -'_horizontal'.length)}`;
            const base = namesMap.get(baseId);
            if (base) {
                horizontalSuffix(b.name, `${base.en} (Horizontal)`, `${base.ru} (горизонт.)`);
                continue;
            }
        }
        const stageMatch = short.match(/^(frosted_ice|suspicious_sand|suspicious_gravel)_([0-3])$/);
        if (stageMatch) {
            const base = namesMap.get(`minecraft:${stageMatch[1]}`);
            if (base) {
                addBlockName(b.name, `${base.en} (${stageMatch[2]})`, `${base.ru} (${stageMatch[2]})`);
                continue;
            }
        }
        if (short === 'smooth_stone_slab_double') {
            addBlockName(b.name, 'Double Smooth Stone Slab', 'Двойная плита из гладкого камня');
            continue;
        }
        const enKey = `block.minecraft.${short}`;
        if (enLang[enKey] && ruLang[enKey]) {
            addBlockName(b.name, enLang[enKey], ruLang[enKey]);
            continue;
        }
        // Fallback humanized name
        const enPretty = short.split('_').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
        addBlockName(b.name, enPretty, enPretty);
    }

    // Ensure common non-atlas schematic blocks have localized names
    const extras: Array<[string, string, string]> = [
        ['minecraft:torch', 'Torch', 'Факел'],
        ['minecraft:wall_torch', 'Wall Torch', 'Настенный факел'],
        ['minecraft:redstone_lamp', 'Redstone Lamp', 'Редстоуновый фонарь'],
        ['minecraft:sculk', 'Sculk', 'Скалк'],
        ['minecraft:ochre_froglight', 'Ochre Froglight', 'Охристая квампа'],
        ['minecraft:pearlescent_froglight', 'Pearlescent Froglight', 'Перламутровая квампа'],
        ['minecraft:verdant_froglight', 'Verdant Froglight', 'Малахитовая квампа'],
    ];
    for (const [id, en, ru] of extras) {
        if (!namesMap.has(id)) {
            addBlockName(id, en, ru);
        }
    }

    const sortedNames = Array.from(namesMap.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const lines: string[] = [
        '/**',
        ' * Official English and Russian block names generated from Minecraft Java Edition 26.4.1.',
        ' * Covers all blocks, slabs, stairs, system blocks, and atlas variants.',
        ' * Regenerate via: npx tsx tools/build-atlas.ts',
        ' */',
        'export interface ILocalizedBlockName {',
        '    en: string;',
        '    ru: string;',
        '}',
        '',
        'export const BLOCK_NAMES: Readonly<Record<string, ILocalizedBlockName>> = {',
    ];
    for (const [id, entry] of sortedNames) {
        const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, '\\\'');
        lines.push(`    '${id}': { en: '${esc(entry.en)}', ru: '${esc(entry.ru)}' },`);
    }
    lines.push(
        '};',
        '',
        'function humanizeBlockId(rawId: string): string {',
        '    const stripped = rawId.replace(/^minecraft:/, \'\').replace(/\\[.*\\]$/, \'\');',
        '    return stripped',
        '        .split(\'_\')',
        '        .filter((part) => part.length > 0)',
        '        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))',
        '        .join(\' \');',
        '}',
        '',
        'export function getLocalizedBlockName(blockName: string, locale?: string): string {',
        '    const baseRaw = blockName.replace(/\\[.*\\]$/, \'\').trim();',
        '    const normalized = baseRaw.includes(\':\') ? baseRaw : `minecraft:${baseRaw}`;',
        '    const entry = BLOCK_NAMES[normalized];',
        '    const isRussian = (locale ?? \'\').toLowerCase().startsWith(\'ru\');',
        '    if (entry) {',
        '        return isRussian ? entry.ru : entry.en;',
        '    }',
        '    return humanizeBlockId(normalized);',
        '}',
        '',
    );
    fs.writeFileSync(BLOCK_NAMES_OUT, lines.join('\n'));

    // 6. Update manifest.json with clean directory structure and counts
    const oldManifest = fs.existsSync(MANIFEST_PATH) ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) : {};
    const manifest = {
        ...oldManifest,
        minecraftVersion: '26.4.1',
        layout: {
            atlases: 'res/minecraft/atlases/',
            assets: 'res/minecraft/assets/',
            catalog: 'res/minecraft/catalog/',
            lang: 'res/minecraft/lang/',
            legacy: 'res/minecraft/legacy/',
        },
        counts: {
            ...(oldManifest.counts ?? {}),
            blocksTotal: enrichedBlocks.length,
            atlasBlocks: atlasBlocks.length,
            atlasTextures: sortedTextures.length,
            atlasSizePx: outPng.width,
            slabsTotal: slabsCatalog.length,
            stairsTotal: stairsCatalog.length,
            entitiesTotal: normalizedEntities.length,
            entityTextures: normalizedEntityTextures.length,
            blockNamesTotal: sortedNames.length,
            blockstates: fs.existsSync(BLOCKSTATES_DIR) ? fs.readdirSync(BLOCKSTATES_DIR).length : 0,
        },
    };
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

    console.log('Atlas & catalogs generated successfully:');
    console.log(`  Atlas blocks:   ${atlasBlocks.length}`);
    console.log(`  Atlas textures: ${sortedTextures.length} (${atlasSize}x${atlasSize} grid, ${outPng.width}x${outPng.height}px)`);
    console.log(`  Catalog blocks: ${enrichedBlocks.length}`);
    console.log(`  Slabs catalog:  ${slabsCatalog.length}`);
    console.log(`  Stairs catalog: ${stairsCatalog.length}`);
    console.log(`  Entities:       ${normalizedEntities.length}`);
    console.log(`  Block names:    ${sortedNames.length}`);
}

main();
