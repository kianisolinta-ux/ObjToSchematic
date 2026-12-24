export type TMinecraftTargetVersion = '26.4.1' | '26.3';

export const DEFAULT_MINECRAFT_VERSION: TMinecraftTargetVersion = '26.4.1';

export const SUPPORTED_MINECRAFT_VERSIONS: ReadonlyArray<TMinecraftTargetVersion> = ['26.4.1', '26.3'];

export interface IMinecraftVersionInfo {
    id: TMinecraftTargetVersion;
    dataVersion: number;
    protocolVersion: number;
    resourcePackMajor: number;
    dataPackMajor: number;
    releaseDate: string;
    atlasPayload: string;
    /** Exact blocks present in 26.4.1 assets that do not exist in this version. */
    unavailableBlocks: ReadonlySet<string>;
}

/**
 * Verified directly by diffing assets/minecraft/blockstates/*.json between
 * official Minecraft Java Edition 26.3 (world_version 5023) and 26.4.1 (world_version 5141).
 */
const BLOCKS_ADDED_IN_26_4_1: ReadonlyArray<string> = [
    'minecraft:brittle_ice',
    'minecraft:calcite_pillar',
    'minecraft:calcite_slab',
    'minecraft:calcite_stairs',
    'minecraft:calcite_wall',
    'minecraft:chiseled_packed_ice',
    'minecraft:chiseled_soulshale',
    'minecraft:ice_crystal',
    'minecraft:icicle',
    'minecraft:packed_ice_brick_slab',
    'minecraft:packed_ice_brick_stairs',
    'minecraft:packed_ice_brick_wall',
    'minecraft:packed_ice_bricks',
    'minecraft:polished_calcite',
    'minecraft:polished_calcite_brick_slab',
    'minecraft:polished_calcite_brick_stairs',
    'minecraft:polished_calcite_brick_wall',
    'minecraft:polished_calcite_bricks',
    'minecraft:polished_calcite_slab',
    'minecraft:polished_calcite_stairs',
    'minecraft:polished_calcite_wall',
    'minecraft:snow_brick_slab',
    'minecraft:snow_brick_stairs',
    'minecraft:snow_brick_wall',
    'minecraft:snow_bricks',
];

const EMPTY_SET: ReadonlySet<string> = new Set<string>();
const UNAVAILABLE_IN_26_3: ReadonlySet<string> = new Set<string>(BLOCKS_ADDED_IN_26_4_1);

export const MINECRAFT_VERSION_INFO: Readonly<Record<TMinecraftTargetVersion, IMinecraftVersionInfo>> = {
    '26.4.1': {
        id: '26.4.1',
        dataVersion: 5141,
        protocolVersion: 779,
        resourcePackMajor: 104,
        dataPackMajor: 129,
        releaseDate: '2026-12-17',
        atlasPayload: 'mc-26.4.1',
        unavailableBlocks: EMPTY_SET,
    },
    '26.3': {
        id: '26.3',
        dataVersion: 5023,
        protocolVersion: 777,
        resourcePackMajor: 97,
        dataPackMajor: 121,
        releaseDate: '2026-09-15',
        atlasPayload: 'mc-26.3',
        unavailableBlocks: UNAVAILABLE_IN_26_3,
    },
};

function normalizeBlockBaseId(blockName: string): string {
    const base = blockName.split('[')[0].trim();
    return base.includes(':') ? base : `minecraft:${base}`;
}

export function isSupportedMinecraftVersion(value: string | undefined): value is TMinecraftTargetVersion {
    return value === '26.4.1' || value === '26.3';
}

export function resolveMinecraftVersion(value?: string): TMinecraftTargetVersion {
    if (value === '26.3' || value === 'mc-26.3') {
        return '26.3';
    }
    return DEFAULT_MINECRAFT_VERSION;
}

export function getMinecraftVersionInfo(version?: string): IMinecraftVersionInfo {
    return MINECRAFT_VERSION_INFO[resolveMinecraftVersion(version)];
}

export function getMinecraftDataVersion(version?: string): number {
    return getMinecraftVersionInfo(version).dataVersion;
}

export function getMinecraftVersionFromAtlasId(atlasId?: string): TMinecraftTargetVersion {
    return resolveMinecraftVersion(atlasId);
}

export function isBlockAvailableInMinecraftVersion(blockName: string, version?: string): boolean {
    const info = getMinecraftVersionInfo(version);
    if (info.unavailableBlocks.size === 0) {
        return true;
    }
    return !info.unavailableBlocks.has(normalizeBlockBaseId(blockName));
}

export function filterBlockNamesForMinecraftVersion(names: ReadonlyArray<string>, version?: string): string[] {
    const info = getMinecraftVersionInfo(version);
    if (info.unavailableBlocks.size === 0) {
        return names.slice();
    }
    return names.filter((name) => !info.unavailableBlocks.has(normalizeBlockBaseId(name)));
}

export function countUnsupportedBlocksForVersion(
    blockNames: ReadonlyArray<string>,
    version?: string,
): { count: number; unique: string[] } {
    const info = getMinecraftVersionInfo(version);
    if (info.unavailableBlocks.size === 0) {
        return { count: 0, unique: [] };
    }
    let count = 0;
    const uniqueSet = new Set<string>();
    for (let i = 0; i < blockNames.length; ++i) {
        const baseId = normalizeBlockBaseId(blockNames[i]);
        if (info.unavailableBlocks.has(baseId)) {
            ++count;
            uniqueSet.add(baseId);
        }
    }
    return { count, unique: Array.from(uniqueSet).sort() };
}

export function getBlocksAddedIn2641(): ReadonlyArray<string> {
    return BLOCKS_ADDED_IN_26_4_1;
}
