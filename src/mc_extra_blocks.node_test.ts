import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import test from 'node:test';

// Allow Node's tsx runner to load webpack raw-loader `.atlas` files as UTF-8 strings
const modAny = Module as unknown as { _extensions: Record<string, (m: { _compile: (c: string, f: string) => void }, f: string) => void> };
modAny._extensions['.atlas'] = (m, filename) => {
    const content = fs.readFileSync(filename, 'utf8');
    m._compile(`module.exports = ${JSON.stringify(content)};`, filename);
};

test('MC 26.4.1 extra-blocks mesher emits valid 3D geometry, UVs, and tints for sugar cane, bamboo, buttons, levers, redstone, doors, fences, crops, water, chests, signs, beds', async () => {
    const {
        buildMcExtraBlocksMesh,
        isInvisibleMcBlock,
        shouldRenderAsMcExtraBlock,
    } = await import('./mc_extra_blocks');

    const extraTestBlocks = [
        'minecraft:sugar_cane[age=0]',
        'minecraft:bamboo[age=1,leaves=large,stage=0]',
        'minecraft:oak_button[face=wall,facing=north,powered=false]',
        'minecraft:stone_button[face=floor,facing=east,powered=true]',
        'minecraft:lever[face=wall,facing=south,powered=true]',
        'minecraft:redstone_wire[east=side,north=none,power=15,south=side,west=none]',
        'minecraft:repeater[delay=1,facing=north,locked=false,powered=true]',
        'minecraft:torch',
        'minecraft:wall_torch[facing=west]',
        'minecraft:oak_fence[east=true,north=false,south=true,waterlogged=false,west=false]',
        'minecraft:cobblestone_wall[east=low,north=none,south=low,up=true,waterlogged=false,west=none]',
        'minecraft:glass_pane[east=true,north=false,south=false,waterlogged=false,west=true]',
        'minecraft:oak_door[facing=east,half=lower,hinge=left,open=false,powered=false]',
        'minecraft:oak_trapdoor[facing=north,half=bottom,open=true,powered=false,waterlogged=false]',
        'minecraft:short_grass',
        'minecraft:tall_grass[half=upper]',
        'minecraft:poppy',
        'minecraft:wheat[age=7]',
        'minecraft:lantern[hanging=false,waterlogged=false]',
        'minecraft:ladder[facing=east,waterlogged=false]',
        'minecraft:vine[east=false,north=true,south=false,up=false,west=false]',
        'minecraft:rail[shape=north_south,waterlogged=false]',
        'minecraft:grass_block[snowy=false]',
        'minecraft:oak_leaves[distance=1,persistent=true,waterlogged=false]',
        'minecraft:water[level=0]',
        'minecraft:chest[facing=north,type=single,waterlogged=false]',
        'minecraft:red_bed[facing=east,occupied=false,part=head]',
        'minecraft:oak_sign[rotation=4,waterlogged=false]',
        'minecraft:white_banner[rotation=0]',
    ];

    for (let i = 0; i < extraTestBlocks.length; ++i) {
        const name = extraTestBlocks[i];
        assert.equal(shouldRenderAsMcExtraBlock(name, false), true, `${name} should route to extra mesher`);
        const built = buildMcExtraBlocksMesh([{ x: i, y: 0, z: 0, blockName: name }]);
        assert.ok(built && built.numElements > 0, `${name} should emit triangles`);
        assert.equal(built.blockCount, 1, `${name} should count as 1 emitted block`);

        // Verify all positions finite and UVs inside [0, 1]
        for (let k = 0; k < built.position.data.length; ++k) {
            assert.ok(Number.isFinite(built.position.data[k]), `${name} has non-finite position`);
        }
        for (let k = 0; k < built.texcoord.data.length; ++k) {
            const uv = built.texcoord.data[k];
            assert.ok(uv >= 0 && uv <= 1, `${name} has out-of-range UV ${uv}`);
        }
    }

    // Redstone wire power=15 should be bright red tinted
    const redstone = buildMcExtraBlocksMesh([
        { x: 0, y: 0, z: 0, blockName: 'minecraft:redstone_wire[east=side,north=none,power=15,south=none,west=side]' },
    ]);
    assert.ok(redstone);
    let maxRedOverGreen = 0;
    for (let i = 0; i < redstone.tint.data.length; i += 4) {
        maxRedOverGreen = Math.max(maxRedOverGreen, redstone.tint.data[i] - redstone.tint.data[i + 1]);
    }
    assert.ok(maxRedOverGreen > 0.5, 'Powered redstone wire must carry red tint');

    // Sugar cane should carry green biome tint
    const cane = buildMcExtraBlocksMesh([{ x: 0, y: 0, z: 0, blockName: 'minecraft:sugar_cane[age=0]' }]);
    assert.ok(cane);
    let foundGreenTint = false;
    for (let i = 0; i < cane.tint.data.length; i += 4) {
        if (cane.tint.data[i + 1] > cane.tint.data[i] && cane.tint.data[i + 1] > cane.tint.data[i + 2]) {
            foundGreenTint = true;
            break;
        }
    }
    assert.ok(foundGreenTint, 'Sugar cane must carry green foliage tint');

    // Invisible system blocks emit 0 geometry
    assert.equal(isInvisibleMcBlock('minecraft:barrier'), true);
    assert.equal(buildMcExtraBlocksMesh([{ x: 0, y: 0, z: 0, blockName: 'minecraft:barrier' }]), null);

    // Adjacent water blocks cull internal shared face (2 blocks = 10 faces * 6 indices = 60, not 72)
    const twoWater = buildMcExtraBlocksMesh([
        { x: 0, y: 0, z: 0, blockName: 'minecraft:water[level=0]' },
        { x: 1, y: 0, z: 0, blockName: 'minecraft:water[level=0]' },
    ]);
    assert.ok(twoWater);
    assert.equal(twoWater.numElements, 60, 'Adjacent water blocks must cull their shared internal face');

    // Chest emits 3 parts (base + lid + latch = 18 faces * 6 = 108 indices)
    const chest = buildMcExtraBlocksMesh([{ x: 0, y: 0, z: 0, blockName: 'minecraft:chest[facing=north,type=single,waterlogged=false]' }]);
    assert.ok(chest);
    assert.equal(chest.numElements, 108, 'Chest must emit base, lid, and latch boxes');
});

test('MC 26.4.1 entities mesh builder emits textured 3D geometry for villager, cow, creeper, armor_stand, oak_boat', async () => {
    const { buildMcEntitiesMesh } = await import('./mc_entities_render');
    const built = buildMcEntitiesMesh([
        { id: 'minecraft:villager', x: 0, y: 1, z: 0, yRot: 90, xRot: 0 },
        { id: 'minecraft:cow', x: 2, y: 1, z: 0, yRot: 0, xRot: 0 },
        { id: 'minecraft:creeper', x: 4, y: 1, z: 0, yRot: 180, xRot: 0 },
        { id: 'minecraft:armor_stand', x: 6, y: 1, z: 0, yRot: 45, xRot: 0 },
        { id: 'minecraft:oak_boat', x: 8, y: 1, z: 0, yRot: 0, xRot: 0 },
    ]);
    assert.ok(built && built.numElements > 0);
    assert.equal(built.entityCount, 5);
    for (let k = 0; k < built.position.data.length; ++k) {
        assert.ok(Number.isFinite(built.position.data[k]));
    }
    const stand = buildMcEntitiesMesh([{ id: 'minecraft:armor_stand', x: 0, y: 0, z: 0, yRot: 0, xRot: 0 }]);
    assert.ok(stand && stand.numElements === 8 * 36, 'Armor stand must emit multi-part silhouette (8 boxes)');
    const boat = buildMcEntitiesMesh([{ id: 'minecraft:oak_boat', x: 0, y: 0, z: 0, yRot: 0, xRot: 0 }]);
    assert.ok(boat && boat.numElements === 5 * 36, 'Boat must emit open-hull silhouette (floor + 4 walls)');
});
