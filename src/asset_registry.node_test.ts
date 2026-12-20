import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
    DEFAULT_TEXTURE_ATLAS_ID,
    getAssetDisplayName,
    getAssetManifest,
    getEntityCatalog,
    getEntityInfo,
    getSlabCatalog,
    getSlabInfo,
    getStairCatalog,
    getStairInfo,
    isSlabBlockId,
    isStairBlockId,
    MINECRAFT_ASSET_VERSION,
    resolveTextureAtlasId,
} from './asset_registry';

const ROOT = process.cwd();
const MC_DIR = path.join(ROOT, 'res', 'minecraft');

test('Minecraft 26.4.1 asset directory layout is compact, intact, and free of duplicates', () => {
    assert.equal(MINECRAFT_ASSET_VERSION, '26.4.1');
    assert.equal(DEFAULT_TEXTURE_ATLAS_ID, 'mc-26.4.1');
    assert.equal(resolveTextureAtlasId('vanilla'), 'mc-26.4.1');
    assert.equal(resolveTextureAtlasId('mc-26.4.1'), 'mc-26.4.1');

    // Old duplicate/legacy atlas paths must be gone
    assert.equal(fs.existsSync(path.join(ROOT, 'res', 'atlases')), false, 'Old res/atlases/ should be removed');
    assert.equal(fs.existsSync(path.join(ROOT, 'res', 'minecraft_26.4.1')), false, 'Old res/minecraft_26.4.1/ should be removed');
    assert.equal(fs.existsSync(path.join(ROOT, 'res', 'block_ids.ts')), true, 'Legacy res/block_ids.ts must exist for .schematic support');

    // Compact organized runtime & archive files must exist
    for (const rel of [
        'manifest.json',
        'archive/mc-26.4.1-assets.zip',
        'atlases/blocks.atlas',
        'atlases/blocks.png',
        'assets/textures/block/torch.png',
        'catalog/blocks.json',
        'catalog/slabs.json',
        'catalog/stairs.json',
        'catalog/entities.json',
        'catalog/entity_textures.json',
    ]) {
        assert.equal(fs.existsSync(path.join(MC_DIR, rel)), true, `Missing asset file: res/minecraft/${rel}`);
    }

    const archiveStat = fs.statSync(path.join(MC_DIR, 'archive/mc-26.4.1-assets.zip'));
    assert.ok(archiveStat.size > 1_000_000, 'mc-26.4.1-assets.zip should contain full 26.4.1 asset archive');

    const manifest = getAssetManifest();
    assert.equal(manifest.minecraftVersion, '26.4.1');
});

test('Slab, stair, and entity catalogs are ready for Litematica expansion', () => {
    const slabs = getSlabCatalog();
    const stairs = getStairCatalog();
    const entities = getEntityCatalog();

    assert.ok(slabs.length >= 100, `Expected >=100 slabs, got ${slabs.length}`);
    assert.ok(stairs.length >= 95, `Expected >=95 stairs, got ${stairs.length}`);
    assert.ok(entities.length >= 150, `Expected >=150 entities, got ${entities.length}`);

    assert.equal(isSlabBlockId('minecraft:oak_slab[type=top]'), true);
    assert.equal(isStairBlockId('minecraft:oak_stairs[facing=north,half=bottom]'), true);
    assert.equal(isSlabBlockId('minecraft:oak_planks'), false);

    const oakSlab = getSlabInfo('minecraft:oak_slab');
    assert.ok(oakSlab && oakSlab.models.bottom && oakSlab.models.top);

    const oakStairs = getStairInfo('minecraft:oak_stairs');
    assert.ok(oakStairs && oakStairs.models.straight && oakStairs.models.inner && oakStairs.models.outer);

    const villager = getEntityInfo('minecraft:villager');
    assert.ok(villager && villager.textures.length > 0);

    assert.equal(getAssetDisplayName('minecraft:oak_slab', 'ru-RU'), 'Дубовая плита');
    assert.equal(getAssetDisplayName('minecraft:villager', 'ru-RU'), 'Крестьянин');
});
