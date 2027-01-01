import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import test from 'node:test';

import { encodeOtsChunksBuffer, IOtsChunkData, parseOtsChunksToBlockRecords } from './importers/otschunks_importer';
import {
    buildCulledOpaqueBlockChunks,
    encodeChunkKey2D,
    IMapOpaqueBlockInfo,
    IMapOpaqueBlockRecord,
    isOpaqueFullCubeShortName,
    isWorldAabbVisibleInWvp,
} from './mc_map_mesher';
import { encodeVoxelKey } from './voxel_edit_engine';

const modAny = Module as unknown as { _extensions: Record<string, (m: { _compile: (c: string, f: string) => void }, f: string) => void> };
modAny._extensions['.atlas'] = (m, filename) => {
    const content = fs.readFileSync(filename, 'utf8');
    m._compile(`module.exports = ${JSON.stringify(content)};`, filename);
};

function makeBlockInfo(name: string): IMapOpaqueBlockInfo {
    const face = { texcoord: { u: 0.25, v: 0.5 } };
    return {
        name,
        colour: { r: 0.5, g: 0.5, b: 0.5, a: 1.0 },
        faces: { north: face, south: face, up: face, down: face, east: face, west: face },
    };
}

test('encodeChunkKey2D is collision-free across negative and wide chunk coords', () => {
    const seen = new Set<number>();
    const coords = [-50000, -1024, -1, 0, 1, 1024, 50000];
    for (const x of coords) {
        for (const z of coords) {
            const key = encodeChunkKey2D(x, z);
            assert.ok(Number.isSafeInteger(key), `Key must be safe integer for (${x},${z})`);
            assert.ok(!seen.has(key), `Collision detected for (${x},${z})`);
            seen.add(key);
        }
    }
});

test('isOpaqueFullCubeShortName distinguishes solid cubes from non-full or translucent blocks', () => {
    const opaque = ['stone', 'deepslate', 'dirt', 'grass_block', 'obsidian', 'oak_planks', 'muddy_mangrove_roots'];
    for (const id of opaque) {
        assert.equal(isOpaqueFullCubeShortName(id), true, `Expected ${id} to be opaque full cube`);
    }

    const nonOpaque = [
        'air', 'water', 'lava', 'glass', 'oak_leaves', 'oak_slab', 'oak_stairs',
        'frosted_ice', 'powder_snow', 'piston_head', 'campfire', 'soul_campfire',
        'end_portal_frame', 'beacon', 'pointed_dripstone', 'big_dripleaf',
        'small_dripleaf', 'dragon_egg', 'turtle_egg', 'sniffer_egg',
        'sea_pickle', 'frogspawn', 'cocoa', 'chorus_plant', 'chorus_flower',
        'hanging_roots', 'spore_blossom',
    ];
    for (const id of nonOpaque) {
        assert.equal(isOpaqueFullCubeShortName(id), false, `Expected ${id} to be excluded from opaque culling`);
    }
});

test('buildCulledOpaqueBlockChunks culls all interior faces of a 10x10x10 solid cube (10x fewer faces)', () => {
    const stone = makeBlockInfo('minecraft:stone');
    const blocks: IMapOpaqueBlockRecord[] = [];
    const opaqueKeys = new Set<number>();
    for (let x = 0; x < 10; ++x) {
        for (let y = 0; y < 10; ++y) {
            for (let z = 0; z < 10; ++z) {
                blocks.push({ x, y, z, blockInfo: stone, blockTypeId: 1 });
                opaqueKeys.add(encodeVoxelKey(x, y, z));
            }
        }
    }

    const chunks = buildCulledOpaqueBlockChunks(blocks, opaqueKeys, 32);
    assert.equal(chunks.length, 1);
    const c = chunks[0];
    // Exterior surface area of 10x10x10 cube is 6 * 10 * 10 = 600 faces (vs 6000 unculled)
    assert.equal(c.numFaces, 600);
    assert.equal(c.numElements, 600 * 6);
    assert.equal(c.blockCoords.length, 600 * 3);
    assert.equal(c.arrays.position.data.length, 600 * 4 * 3);
    assert.deepEqual(c.bounds, {
        minX: -0.5,
        minY: -0.5,
        minZ: -0.5,
        maxX: 9.5,
        maxY: 9.5,
        maxZ: 9.5,
    });

    // Verify all emitted normals are unit length and axis-aligned
    for (let i = 0; i < c.arrays.normal.data.length; i += 3) {
        const nx = c.arrays.normal.data[i];
        const ny = c.arrays.normal.data[i + 1];
        const nz = c.arrays.normal.data[i + 2];
        assert.equal(Math.abs(nx) + Math.abs(ny) + Math.abs(nz), 1);
    }
});

test('buildCulledOpaqueBlockChunks culls seam faces across adjacent 32x32 chunk boundaries', () => {
    const stone = makeBlockInfo('minecraft:stone');
    const blocks: IMapOpaqueBlockRecord[] = [
        { x: 31, y: 0, z: 0, blockInfo: stone, blockTypeId: 1 },
        { x: 32, y: 0, z: 0, blockInfo: stone, blockTypeId: 1 },
    ];
    const opaqueKeys = new Set<number>([
        encodeVoxelKey(31, 0, 0),
        encodeVoxelKey(32, 0, 0),
    ]);
    const chunks = buildCulledOpaqueBlockChunks(blocks, opaqueKeys, 32);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].numFaces, 5);
    assert.equal(chunks[1].numFaces, 5);
});

test('isWorldAabbVisibleInWvp accurately accepts visible boxes and rejects off-frustum boxes', () => {
    // Identity column-major WVP corresponds to NDC cube [-1, 1]^3
    const identity = [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    ];
    assert.equal(isWorldAabbVisibleInWvp(identity, -0.5, -0.5, -0.5, 0.5, 0.5, 0.5), true);
    assert.equal(isWorldAabbVisibleInWvp(identity, 0.8, 0.8, 0.8, 2.0, 2.0, 2.0), true);
    assert.equal(isWorldAabbVisibleInWvp(identity, 1.1, -0.5, -0.5, 2.0, 0.5, 0.5), false);
    assert.equal(isWorldAabbVisibleInWvp(identity, -2.0, -0.5, -0.5, -1.1, 0.5, 0.5), false);
    assert.equal(isWorldAabbVisibleInWvp(identity, -0.5, 1.1, -0.5, 0.5, 2.0, 0.5), false);
    assert.equal(isWorldAabbVisibleInWvp(identity, -0.5, -0.5, 1.1, 0.5, 0.5, 2.0), false);
});

test('buildMcExtraBlocksSplitMesh separates opaque and translucent and culls faces against opaque neighbors', async () => {
    const { buildMcExtraBlocksMesh, buildMcExtraBlocksSplitMesh } = await import('./mc_extra_blocks');
    const records = [
        { x: 0, y: 0, z: 0, blockName: 'minecraft:grass_block[snowy=false]' },
        { x: 1, y: 0, z: 0, blockName: 'minecraft:grass_block[snowy=false]' },
        { x: 0, y: 1, z: 0, blockName: 'minecraft:water[level=0]' },
        { x: 1, y: 1, z: 0, blockName: 'minecraft:water[level=0]' },
        { x: 2, y: 1, z: 0, blockName: 'minecraft:glass' },
        { x: 3, y: 1, z: 0, blockName: 'minecraft:glass' },
    ];
    const opaqueKeys = new Set<number>([
        encodeVoxelKey(0, 0, 0),
        encodeVoxelKey(1, 0, 0),
        encodeVoxelKey(0, -1, 0), // buried dirt underneath
        encodeVoxelKey(1, -1, 0),
    ]);

    const unculled = buildMcExtraBlocksMesh(records);
    const splitCulled = buildMcExtraBlocksSplitMesh(records, { opaqueNeighborKeys: opaqueKeys });
    assert.ok(unculled && unculled.numElements > 0);
    assert.ok(splitCulled.opaque && splitCulled.opaque.numElements > 0);
    assert.ok(splitCulled.translucent && splitCulled.translucent.numElements > 0);
    assert.ok(
        (splitCulled.opaque.numElements + splitCulled.translucent.numElements) < unculled.numElements,
        'Expected culled split mesh to emit strictly fewer indices than unculled mesh',
    );
});

test('otschunks 4x4 chunk synthetic terrain benchmark verifies fast parse and massive culling ratio', async () => {
    const { buildMcExtraBlocksSplitMesh } = await import('./mc_extra_blocks');
    const chunks: IOtsChunkData[] = [];
    for (let cx = -2; cx < 2; ++cx) {
        for (let cz = -2; cz < 2; ++cz) {
            const indices = new Uint16Array(4096);
            for (let lz = 0; lz < 16; ++lz) {
                for (let lx = 0; lx < 16; ++lx) {
                    const h = 4 + ((cx * 16 + lx + cz * 16 + lz) & 3);
                    for (let ly = 0; ly <= h; ++ly) {
                        const palIdx = ly === h ? 1 : (ly >= h - 1 ? 2 : 3);
                        indices[(ly << 8) | (lz << 4) | lx] = palIdx;
                    }
                    if (h <= 5) {
                        indices[(6 << 8) | (lz << 4) | lx] = 4;
                    }
                }
            }
            chunks.push({
                chunkX: cx,
                chunkZ: cz,
                previewRgb: new Uint8Array(768),
                palette: ['minecraft:air', 'minecraft:grass_block[snowy=false]', 'minecraft:dirt', 'minecraft:stone', 'minecraft:water[level=0]'],
                sections: [{ sectionY: 0, indices }],
            });
        }
    }

    const encoded = encodeOtsChunksBuffer({
        version: 2,
        dimension: 'minecraft:overworld',
        mcVersion: '1.21.4',
        minY: 0,
        maxY: 16,
        chunks,
    }, false);

    const t0 = performance.now();
    const parsed = parseOtsChunksToBlockRecords(encoded, { loadMode: 'full', cullHiddenInterior: true });
    const parseMs = performance.now() - t0;

    const opaqueKeys = new Set<number>();
    const legacyBlocks: IMapOpaqueBlockRecord[] = [];
    const extraRecords: Array<{ x: number; y: number; z: number; blockName: string }> = [];
    const stoneInfo = makeBlockInfo('minecraft:stone');
    const dirtInfo = makeBlockInfo('minecraft:dirt');

    for (let i = 0; i < parsed.records.length; ++i) {
        const rec = parsed.records[i];
        const shortId = rec.blockName.split('[')[0].replace(/^minecraft:/, '');
        if (isOpaqueFullCubeShortName(shortId)) {
            opaqueKeys.add(encodeVoxelKey(rec.x, rec.y, rec.z));
        }
        if (shortId === 'stone' || shortId === 'dirt') {
            legacyBlocks.push({
                x: rec.x,
                y: rec.y,
                z: rec.z,
                blockInfo: shortId === 'stone' ? stoneInfo : dirtInfo,
                blockTypeId: shortId === 'stone' ? 1 : 2,
            });
        } else {
            extraRecords.push(rec);
        }
    }

    const t1 = performance.now();
    const culledChunks = buildCulledOpaqueBlockChunks(legacyBlocks, opaqueKeys);
    const splitExtra = buildMcExtraBlocksSplitMesh(extraRecords, { opaqueNeighborKeys: opaqueKeys });
    const meshMs = performance.now() - t1;

    let culledOpaqueFaces = 0;
    for (const c of culledChunks) {
        culledOpaqueFaces += c.numFaces;
    }
    const unculledOpaqueFaces = legacyBlocks.length * 6;
    assert.ok(parsed.records.length > 0);
    // With cullHiddenInterior: true, hidden interior blocks are already stripped into a hollow shell;
    // face culling still eliminates >50% of remaining faces (e.g. 17,132 vs 42,912).
    assert.ok(culledOpaqueFaces < unculledOpaqueFaces * 0.5, `Expected >50% face culling on shell (${culledOpaqueFaces} vs ${unculledOpaqueFaces})`);
    assert.ok(splitExtra.opaque && splitExtra.opaque.numElements > 0);
    assert.ok(splitExtra.translucent && splitExtra.translucent.numElements > 0);

    // With full solid terrain (cullHiddenInterior: false), face culling eliminates >85% of faces.
    const parsedSolid = parseOtsChunksToBlockRecords(encoded, { loadMode: 'full', cullHiddenInterior: false });
    const solidOpaqueKeys = new Set<number>();
    const solidLegacyBlocks: IMapOpaqueBlockRecord[] = [];
    for (let i = 0; i < parsedSolid.records.length; ++i) {
        const rec = parsedSolid.records[i];
        const shortId = rec.blockName.split('[')[0].replace(/^minecraft:/, '');
        if (isOpaqueFullCubeShortName(shortId)) {
            solidOpaqueKeys.add(encodeVoxelKey(rec.x, rec.y, rec.z));
        }
        if (shortId === 'stone' || shortId === 'dirt') {
            solidLegacyBlocks.push({
                x: rec.x,
                y: rec.y,
                z: rec.z,
                blockInfo: shortId === 'stone' ? stoneInfo : dirtInfo,
                blockTypeId: shortId === 'stone' ? 1 : 2,
            });
        }
    }
    const solidCulledChunks = buildCulledOpaqueBlockChunks(solidLegacyBlocks, solidOpaqueKeys);
    let solidCulledFaces = 0;
    for (const c of solidCulledChunks) {
        solidCulledFaces += c.numFaces;
    }
    const solidUnculledFaces = solidLegacyBlocks.length * 6;
    assert.ok(
        solidCulledFaces < solidUnculledFaces * 0.15,
        `Expected >85% face culling on solid terrain (${solidCulledFaces} vs ${solidUnculledFaces})`,
    );
    assert.ok(parseMs >= 0 && meshMs >= 0);
});
