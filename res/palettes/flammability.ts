import SLABS_CATALOG from '../minecraft/catalog/slabs.json';
import STAIRS_CATALOG from '../minecraft/catalog/stairs.json';
import { PALETTE_ALL_RELEASE } from './all';

export type TFlammabilityFilter = 'all' | 'flammable' | 'non-flammable';

const FLAMMABLE_OVERWORLD_WOOD_STEMS = new Set<string>([
    'acacia',
    'birch',
    'cherry',
    'dark_oak',
    'jungle',
    'mangrove',
    'oak',
    'pale_oak',
    'poplar',
    'spruce',
    'bamboo',
    'bamboo_mosaic',
]);

const FLAMMABLE_MISC_BLOCKS = new Set<string>([
    'bamboo',
    'bamboo_block',
    'bamboo_mosaic',
    'bee_nest',
    'beehive',
    'bookshelf',
    'coal_block',
    'composter',
    'dried_kelp_block',
    'hay_block',
    'lectern',
    'mangrove_roots',
    'scaffolding',
    'stripped_bamboo_block',
    'target',
    'tnt',
]);

const NON_FLAMMABLE_PREFIXES = ['crimson_', 'warped_', 'stripped_crimson_', 'stripped_warped_', 'petrified_oak'];

/**
 * Returns true if the block is flammable in Minecraft Java Edition (can catch fire / burn).
 * Nether wood (crimson/warped), petrified oak, muddy mangrove roots, stones, concretes,
 * terracottas, metals, ores, glass, copper, and utility wood tables (crafting table, barrel,
 * note block, etc.) are strictly non-flammable.
 */
export function isFlammableMinecraftBlock(blockName: string): boolean {
    const trimmed = blockName.trim();
    if (trimmed.length === 0) {
        return false;
    }
    const noState = trimmed.replace(/\[.*\]$/, '');
    const shortId = noState.replace(/^minecraft:/, '');

    for (let i = 0; i < NON_FLAMMABLE_PREFIXES.length; ++i) {
        if (shortId.startsWith(NON_FLAMMABLE_PREFIXES[i])) {
            return false;
        }
    }

    if (FLAMMABLE_MISC_BLOCKS.has(shortId)) {
        return true;
    }

    if (
        shortId.endsWith('_wool') ||
        shortId.endsWith('_wool_slab') ||
        shortId.endsWith('_wool_stairs') ||
        shortId.endsWith('_carpet') ||
        shortId.endsWith('_leaves')
    ) {
        return true;
    }

    if (
        shortId.endsWith('_planks') ||
        shortId.endsWith('_log') ||
        shortId.endsWith('_wood')
    ) {
        return true;
    }

    if (shortId.endsWith('_slab') || shortId.endsWith('_stairs')) {
        const stem = shortId.replace(/_(slab|stairs)$/, '');
        return FLAMMABLE_OVERWORLD_WOOD_STEMS.has(stem);
    }

    return false;
}

function buildSlabStairCapableFullBlockSet(): Set<string> {
    const set = new Set<string>();
    const catalogIds = [
        ...(SLABS_CATALOG as ReadonlyArray<{ id: string }>).map((e) => e.id),
        ...(STAIRS_CATALOG as ReadonlyArray<{ id: string }>).map((e) => e.id),
    ];
    for (const rawId of catalogIds) {
        const shortId = rawId.replace(/^minecraft:/, '');
        if (shortId === 'petrified_oak_slab' || shortId.startsWith('waxed_')) {
            continue;
        }
        const stem = shortId.replace(/_(slab|stairs)$/, '');
        set.add(`minecraft:${stem}`);
        set.add(`minecraft:${stem}_planks`);
        set.add(`minecraft:${stem}_block`);
        set.add(`minecraft:${stem}s`);
        set.add(`minecraft:${stem}_bricks`);
        set.add(`minecraft:${stem.replace(/brick$/, 'bricks')}`);
        set.add(`minecraft:${stem.replace(/tile$/, 'tiles')}`);
    }
    return set;
}

const SLAB_STAIR_FULL_BLOCK_SET = buildSlabStairCapableFullBlockSet();

/** All flammable blocks available for standard (non-stair) algorithms. */
export const PALETTE_FLAMMABLE: string[] = PALETTE_ALL_RELEASE.filter(isFlammableMinecraftBlock);

/** All non-flammable blocks available for standard (non-stair) algorithms. */
export const PALETTE_NON_FLAMMABLE: string[] = PALETTE_ALL_RELEASE.filter((b) => !isFlammableMinecraftBlock(b));

/** Flammable full blocks in the standard palette that have matching slabs/stairs. */
export const PALETTE_SLAB_STAIR_FLAMMABLE: string[] = PALETTE_ALL_RELEASE.filter(
    (b) => SLAB_STAIR_FULL_BLOCK_SET.has(b) && isFlammableMinecraftBlock(b),
);

/** Non-flammable full blocks in the standard palette that have matching slabs/stairs. */
export const PALETTE_SLAB_STAIR_NON_FLAMMABLE: string[] = PALETTE_ALL_RELEASE.filter(
    (b) => SLAB_STAIR_FULL_BLOCK_SET.has(b) && !isFlammableMinecraftBlock(b),
);
