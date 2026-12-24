import { getLocalizedBlockName } from '../res/block_names';
import ENTITIES_CATALOG from '../res/minecraft/catalog/entities.json';
import SLABS_CATALOG from '../res/minecraft/catalog/slabs.json';
import STAIRS_CATALOG from '../res/minecraft/catalog/stairs.json';
import MANIFEST from '../res/minecraft/manifest.json';
import { RGBA } from './colour';

export const MINECRAFT_ASSET_VERSION = MANIFEST.minecraftVersion;
export const DEFAULT_TEXTURE_ATLAS_ID = 'mc-26.4.1';

export type TAssetBlockCategory =
    | 'full_block'
    | 'slab'
    | 'stairs'
    | 'wall'
    | 'fence'
    | 'door'
    | 'redstone_control'
    | 'light'
    | 'decor'
    | 'leaves'
    | 'system'
    | 'other';

export interface IBlockFaceTextureRefs {
    up: string;
    down: string;
    north: string;
    south: string;
    east: string;
    west: string;
}

export interface ISlabCatalogEntry {
    id: string;
    en: string;
    ru: string;
    blockstate: string | null;
    models: {
        bottom: string | null;
        top: string | null;
        double: string | null;
    };
    faces: IBlockFaceTextureRefs | null;
    colour: RGBA | null;
}

export interface IStairCatalogEntry {
    id: string;
    en: string;
    ru: string;
    blockstate: string | null;
    models: {
        straight: string | null;
        inner: string | null;
        outer: string | null;
    };
    faces: IBlockFaceTextureRefs | null;
    colour: RGBA | null;
}

export interface IEntityCatalogEntry {
    id: string;
    en: string;
    ru: string;
    textures: string[];
}

export interface IBlockCatalogEntry {
    id: string;
    en: string;
    ru: string;
    category: TAssetBlockCategory;
    hasBlockstate: boolean;
    blockstate: string | null;
    isSystem: boolean;
    isSlab: boolean;
    isStairs: boolean;
    isFullCube: boolean;
    inAtlas: boolean;
}

const SLABS = SLABS_CATALOG as ReadonlyArray<ISlabCatalogEntry>;
const STAIRS = STAIRS_CATALOG as ReadonlyArray<IStairCatalogEntry>;
const ENTITIES = ENTITIES_CATALOG as ReadonlyArray<IEntityCatalogEntry>;

const _slabMap = new Map<string, ISlabCatalogEntry>(SLABS.map((s) => [s.id, s]));
const _stairMap = new Map<string, IStairCatalogEntry>(STAIRS.map((s) => [s.id, s]));
const _entityMap = new Map<string, IEntityCatalogEntry>(ENTITIES.map((e) => [e.id, e]));

function normalizeId(rawId: string): string {
    const base = rawId.replace(/\[.*\]$/, '').trim();
    return base.includes(':') ? base : `minecraft:${base}`;
}

export function resolveTextureAtlasId(rawAtlasId?: string): string {
    if (!rawAtlasId || rawAtlasId === 'vanilla' || rawAtlasId === DEFAULT_TEXTURE_ATLAS_ID || rawAtlasId === 'mc-26.3') {
        return DEFAULT_TEXTURE_ATLAS_ID;
    }
    return rawAtlasId;
}

export function getSupportedTextureAtlasIds(): string[] {
    return [DEFAULT_TEXTURE_ATLAS_ID, 'mc-26.3'];
}

export function getSlabCatalog(): ReadonlyArray<ISlabCatalogEntry> {
    return SLABS;
}

export function getStairCatalog(): ReadonlyArray<IStairCatalogEntry> {
    return STAIRS;
}

export function getEntityCatalog(): ReadonlyArray<IEntityCatalogEntry> {
    return ENTITIES;
}

export function getSlabInfo(blockId: string): ISlabCatalogEntry | undefined {
    return _slabMap.get(normalizeId(blockId));
}

export function getStairInfo(blockId: string): IStairCatalogEntry | undefined {
    return _stairMap.get(normalizeId(blockId));
}

export function getEntityInfo(entityId: string): IEntityCatalogEntry | undefined {
    return _entityMap.get(normalizeId(entityId));
}

export function isSlabBlockId(blockId: string): boolean {
    return _slabMap.has(normalizeId(blockId));
}

export function isStairBlockId(blockId: string): boolean {
    return _stairMap.has(normalizeId(blockId));
}

export function getAssetDisplayName(id: string, locale?: string): string {
    const norm = normalizeId(id);
    const entity = _entityMap.get(norm);
    if (entity) {
        return (locale ?? '').toLowerCase().startsWith('ru') ? entity.ru : entity.en;
    }
    return getLocalizedBlockName(norm, locale);
}

export function getAssetManifest() {
    return MANIFEST;
}
