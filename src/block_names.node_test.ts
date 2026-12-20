import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { BLOCK_NAMES, getLocalizedBlockName } from '../res/block_names';

test('BLOCK_NAMES covers 100% of blocks in Minecraft 26.4.1 blocks.atlas with both EN and RU names', () => {
    const atlasPath = path.resolve(process.cwd(), 'res/minecraft/atlases/blocks.atlas');
    const atlas = JSON.parse(fs.readFileSync(atlasPath, 'utf8')) as {
        formatVersion: number;
        minecraftVersion: string;
        blocks: Array<{ name: string }>;
    };

    assert.equal(atlas.formatVersion, 4);
    assert.equal(atlas.minecraftVersion, '26.4.1');

    const missing: string[] = [];
    for (const block of atlas.blocks) {
        const entry = BLOCK_NAMES[block.name];
        if (!entry || !entry.en.trim() || !entry.ru.trim()) {
            missing.push(block.name);
        }
    }

    assert.deepEqual(missing, [], `Missing block names for: ${missing.join(', ')}`);
});

test('getLocalizedBlockName resolves Russian, English, and graceful fallbacks', () => {
    assert.equal(getLocalizedBlockName('minecraft:oak_log', 'ru-RU'), 'Дубовое бревно');
    assert.equal(getLocalizedBlockName('minecraft:oak_log', 'en-GB'), 'Oak Log');
    assert.equal(getLocalizedBlockName('minecraft:oak_log', 'ja-JP'), 'Oak Log');
    assert.equal(getLocalizedBlockName('ochre_froglight', 'ru-RU'), 'Охристая квампа');
    assert.equal(getLocalizedBlockName('minecraft:light_gray_wool', 'ru-RU'), 'Светло-серая шерсть');
    assert.equal(getLocalizedBlockName('minecraft:blue_stained_glass', 'ru-RU'), 'Синее стекло');
    assert.equal(getLocalizedBlockName('minecraft:pale_oak_planks', 'ru-RU'), 'Доски из бледного дуба');
    assert.equal(getLocalizedBlockName('minecraft:custom_mod_block', 'ru-RU'), 'Custom Mod Block');
});
