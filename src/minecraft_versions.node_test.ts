import assert from 'node:assert/strict';
import test from 'node:test';

import { getSupportedTextureAtlasIds, resolveTextureAtlasId } from './asset_registry';
import {
    countUnsupportedBlocksForVersion,
    DEFAULT_MINECRAFT_VERSION,
    filterBlockNamesForMinecraftVersion,
    getBlocksAddedIn2641,
    getMinecraftDataVersion,
    isBlockAvailableInMinecraftVersion,
    resolveMinecraftVersion,
} from './minecraft_versions';

test('Minecraft version registry defines exact DataVersions for 26.4.1 and 26.3', () => {
    assert.equal(DEFAULT_MINECRAFT_VERSION, '26.4.1');
    assert.equal(getMinecraftDataVersion('26.4.1'), 5141);
    assert.equal(getMinecraftDataVersion('26.3'), 5023);
    assert.equal(resolveMinecraftVersion('mc-26.3'), '26.3');
    assert.equal(resolveMinecraftVersion('26.3'), '26.3');
    assert.equal(resolveMinecraftVersion('vanilla'), '26.4.1');
    assert.equal(resolveTextureAtlasId('mc-26.3'), 'mc-26.4.1');
    assert.deepEqual(getSupportedTextureAtlasIds(), ['mc-26.4.1', 'mc-26.3']);
});

test('26.3 filtering excludes the exact 25 blocks added in 26.4.1 while preserving shared blocks', () => {
    const added = getBlocksAddedIn2641();
    assert.equal(added.length, 25);

    assert.equal(isBlockAvailableInMinecraftVersion('minecraft:stone', '26.3'), true);
    assert.equal(isBlockAvailableInMinecraftVersion('minecraft:oak_stairs[facing=north,half=bottom,shape=straight]', '26.3'), true);
    assert.equal(isBlockAvailableInMinecraftVersion('minecraft:calcite_slab[type=bottom]', '26.3'), false);
    assert.equal(isBlockAvailableInMinecraftVersion('minecraft:snow_bricks', '26.3'), false);
    assert.equal(isBlockAvailableInMinecraftVersion('calcite_stairs', '26.3'), false);
    assert.equal(isBlockAvailableInMinecraftVersion('minecraft:calcite_slab[type=bottom]', '26.4.1'), true);

    const sample = [
        'minecraft:stone',
        'minecraft:calcite_slab[type=bottom]',
        'minecraft:snow_bricks',
        'minecraft:oak_planks',
        'minecraft:brittle_ice',
    ];
    assert.deepEqual(filterBlockNamesForMinecraftVersion(sample, '26.3'), [
        'minecraft:stone',
        'minecraft:oak_planks',
    ]);
    assert.deepEqual(filterBlockNamesForMinecraftVersion(sample, '26.4.1'), sample);

    const unsupported = countUnsupportedBlocksForVersion(
        ['minecraft:stone', 'minecraft:snow_bricks', 'minecraft:snow_bricks', 'minecraft:icicle'],
        '26.3',
    );
    assert.equal(unsupported.count, 3);
    assert.deepEqual(unsupported.unique, ['minecraft:icicle', 'minecraft:snow_bricks']);
    assert.deepEqual(countUnsupportedBlocksForVersion(sample, '26.4.1'), { count: 0, unique: [] });
});
