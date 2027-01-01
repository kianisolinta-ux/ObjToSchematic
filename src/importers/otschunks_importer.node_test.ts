import assert from 'node:assert/strict';
import test from 'node:test';

import {
    encodeOtsChunksBuffer,
    IOtsChunkData,
    IOtsChunksArchive,
    OTSCHUNKS_PREVIEW_BYTES,
    OTSCHUNKS_SECTION_VOLUME,
    parseOtsChunksBuffer,
    parseOtsChunksToBlockRecords,
} from './otschunks_importer';

function idx(lx: number, ly: number, lz: number): number {
    return (ly << 8) | (lz << 4) | lx;
}

function makePreview(r: number, g: number, b: number): Uint8Array {
    const out = new Uint8Array(OTSCHUNKS_PREVIEW_BYTES);
    for (let i = 0; i < OTSCHUNKS_PREVIEW_BYTES; i += 3) {
        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
    }
    return out;
}

function makeSolidSection(sectionY: number, fillPaletteIdx: number): { sectionY: number; indices: Uint16Array } {
    const indices = new Uint16Array(OTSCHUNKS_SECTION_VOLUME);
    indices.fill(fillPaletteIdx);
    return { sectionY, indices };
}

test('encodeOtsChunksBuffer and parseOtsChunksBuffer round-trip gzipped and raw archives including 16-bit palettes', () => {
    const largePalette: string[] = ['minecraft:air'];
    for (let i = 1; i <= 260; ++i) {
        largePalette.push(`minecraft:stone_${i}`);
    }
    const secIndices = new Uint16Array(OTSCHUNKS_SECTION_VOLUME);
    secIndices[idx(2, 3, 4)] = 259;

    const chunkA: IOtsChunkData = {
        chunkX: -3,
        chunkZ: 7,
        previewRgb: makePreview(10, 120, 45),
        palette: ['minecraft:air', 'minecraft:stone', 'minecraft:oak_stairs[facing=north,half=bottom,shape=straight]'],
        sections: [{ sectionY: -1, indices: new Uint16Array(OTSCHUNKS_SECTION_VOLUME) }],
        blockEntities: [
            { x: -46, y: 64, z: 114, id: 'minecraft:chest', nbt: new Uint8Array([0x0a, 0x00, 0x00, 0x00]) },
        ],
        entities: [
            { id: 'minecraft:villager', x: -45.5, y: 64.0, z: 115.25, yRot: 90.0, xRot: -5.5, nbt: new Uint8Array([0x0a, 0x00, 0x00, 0x01, 0x00]) },
        ],
    };
    chunkA.sections[0].indices[idx(0, 15, 0)] = 1;
    chunkA.sections[0].indices[idx(1, 15, 0)] = 2;

    const chunkB: IOtsChunkData = {
        chunkX: -2,
        chunkZ: 7,
        previewRgb: makePreview(200, 100, 50),
        palette: largePalette,
        sections: [{ sectionY: 4, indices: secIndices }],
    };

    const archive: IOtsChunksArchive = {
        version: 2,
        dimension: 'minecraft:overworld',
        mcVersion: '26.4.1',
        minY: -64,
        maxY: 320,
        chunks: [chunkA, chunkB],
    };

    for (const compress of [true, false]) {
        const encoded = encodeOtsChunksBuffer(archive, compress);
        const decoded = parseOtsChunksBuffer(encoded);
        assert.equal(decoded.version, 2);
        assert.equal(decoded.dimension, 'minecraft:overworld');
        assert.equal(decoded.mcVersion, '26.4.1');
        assert.equal(decoded.minY, -64);
        assert.equal(decoded.maxY, 320);
        assert.equal(decoded.chunks.length, 2);

        assert.equal(decoded.chunks[0].chunkX, -3);
        assert.equal(decoded.chunks[0].chunkZ, 7);
        assert.equal(decoded.chunks[0].palette[2], 'minecraft:oak_stairs[facing=north,half=bottom,shape=straight]');
        assert.equal(decoded.chunks[0].sections[0].sectionY, -1);
        assert.equal(decoded.chunks[0].sections[0].indices[idx(1, 15, 0)], 2);
        assert.equal(decoded.chunks[0].previewRgb[0], 10);
        assert.equal(decoded.chunks[0].previewRgb[1], 120);
        assert.equal(decoded.chunks[0].previewRgb[2], 45);
        assert.equal(decoded.chunks[0].blockEntities?.length, 1);
        assert.equal(decoded.chunks[0].blockEntities?.[0].id, 'minecraft:chest');
        assert.deepEqual(decoded.chunks[0].blockEntities?.[0].nbt, new Uint8Array([0x0a, 0x00, 0x00, 0x00]));
        assert.equal(decoded.chunks[0].entities?.length, 1);
        assert.equal(decoded.chunks[0].entities?.[0].id, 'minecraft:villager');
        assert.equal(decoded.chunks[0].entities?.[0].x, -45.5);
        assert.equal(decoded.chunks[0].entities?.[0].yRot, 90.0);
        assert.deepEqual(decoded.chunks[0].entities?.[0].nbt, new Uint8Array([0x0a, 0x00, 0x00, 0x01, 0x00]));

        assert.equal(decoded.chunks[1].chunkX, -2);
        assert.equal(decoded.chunks[1].palette.length, 261);
        assert.equal(decoded.chunks[1].sections[0].indices[idx(2, 3, 4)], 259);
        assert.equal(decoded.chunks[1].blockEntities?.length, 0);
        assert.equal(decoded.chunks[1].entities?.length, 0);
    }
});

test('parseOtsChunksToBlockRecords culls hidden interior across chunk boundaries and preserves non-opaque neighbors', () => {
    const chunk0: IOtsChunkData = {
        chunkX: 0,
        chunkZ: 0,
        previewRgb: makePreview(120, 120, 120),
        palette: ['minecraft:air', 'minecraft:stone', 'minecraft:glass', 'minecraft:oak_slab[type=bottom]'],
        sections: [makeSolidSection(0, 1)],
    };
    const chunk1: IOtsChunkData = {
        chunkX: 1,
        chunkZ: 0,
        previewRgb: makePreview(120, 120, 120),
        palette: ['minecraft:air', 'minecraft:stone'],
        sections: [makeSolidSection(0, 1)],
    };

    // Punch a glass block inside chunk0 next to chunk0's stone -> adjacent stone blocks must remain exposed
    chunk0.sections[0].indices[idx(5, 5, 5)] = 2;
    // Place an oak slab inside chunk0 -> it must remain kept and expose its neighbors
    chunk0.sections[0].indices[idx(10, 10, 10)] = 3;

    const encoded = encodeOtsChunksBuffer({
        version: 1,
        dimension: 'minecraft:overworld',
        mcVersion: '26.4.1',
        minY: 0,
        maxY: 16,
        chunks: [chunk0, chunk1],
    });

    const culled = parseOtsChunksToBlockRecords(encoded, {
        loadMode: 'full',
        cullHiddenInterior: true,
        normalizeOrigin: false,
    });
    assert.equal(culled.totalSolidBlocks, OTSCHUNKS_SECTION_VOLUME * 2);
    assert.equal(culled.truncated, false);

    const byCoord = new Map(culled.records.map((r) => [`${r.x},${r.y},${r.z}`, r.blockName]));

    // Seam blocks at x=15 (chunk0) and x=16 (chunk1) surrounded on all 6 sides by stone should be culled
    assert.equal(byCoord.has('15,8,8'), false);
    assert.equal(byCoord.has('16,8,8'), false);

    // Outer boundary faces must be kept
    assert.equal(byCoord.get('0,8,8'), 'minecraft:stone');
    assert.equal(byCoord.get('31,8,8'), 'minecraft:stone');

    // Non-opaque glass and slab + their adjacent stone neighbors must be kept
    assert.equal(byCoord.get('5,5,5'), 'minecraft:glass');
    assert.equal(byCoord.get('4,5,5'), 'minecraft:stone');
    assert.equal(byCoord.get('10,10,10'), 'minecraft:oak_slab[type=bottom]');
    assert.equal(byCoord.get('10,11,10'), 'minecraft:stone');

    // Without culling, all solid blocks are returned
    const unculled = parseOtsChunksToBlockRecords(encoded, {
        loadMode: 'full',
        cullHiddenInterior: false,
        normalizeOrigin: false,
    });
    assert.equal(unculled.records.length, OTSCHUNKS_SECTION_VOLUME * 2);
});

test('parseOtsChunksToBlockRecords surface mode drops sealed caves/bedrock/border walls and keeps island surface & cliffs', () => {
    const chunk: IOtsChunkData = {
        chunkX: 0,
        chunkZ: 0,
        previewRgb: makePreview(80, 160, 80),
        palette: ['minecraft:air', 'minecraft:bedrock', 'minecraft:stone', 'minecraft:amethyst_block', 'minecraft:grass_block', 'minecraft:oak_leaves'],
        sections: [
            makeSolidSection(-4, 1), // bedrock at y=-64..-49
            { sectionY: 3, indices: new Uint16Array(OTSCHUNKS_SECTION_VOLUME) }, // y=48..63
            { sectionY: 4, indices: new Uint16Array(OTSCHUNKS_SECTION_VOLUME) }, // y=64..79
        ],
    };
    const secLow = chunk.sections[1];
    const secTop = chunk.sections[2];

    // Fill underground stone y=48..63 with a sealed cave + amethyst geode at y=52
    secLow.indices.fill(2);
    secLow.indices[idx(8, 4, 8)] = 0; // cave air pocket at y=52
    secLow.indices[idx(7, 4, 8)] = 3; // amethyst geode wall

    // Build grass plateau at y=64 for x=0..7, dropping down to y=60 for x=8..15 (a cliff at x=7/8)
    for (let z = 0; z < 16; ++z) {
        for (let x = 0; x < 16; ++x) {
            if (x <= 7) {
                secTop.indices[idx(x, 0, z)] = 4; // grass at y=64
            } else {
                // Carve down to y=60 (stone top at y=60 = localY 12 in section 3)
                for (let ly = 13; ly < 16; ++ly) {
                    secLow.indices[idx(x, ly, z)] = 0;
                }
                secLow.indices[idx(x, 12, z)] = 4;
            }
        }
    }
    // Add tree leaf canopy above plateau at (3, 68, 3)
    secTop.indices[idx(3, 4, 3)] = 5;

    const encoded = encodeOtsChunksBuffer({
        version: 1,
        dimension: 'minecraft:overworld',
        mcVersion: '26.3',
        minY: -64,
        maxY: 320,
        chunks: [chunk],
    });

    const surface = parseOtsChunksToBlockRecords(encoded, {
        loadMode: 'surface',
        cullHiddenInterior: true,
        normalizeOrigin: false,
    });
    const byCoord = new Map(surface.records.map((r) => [`${r.x},${r.y},${r.z}`, r.blockName]));

    // Surface grass, tree leaves, lower terrace, and cliff wall between x=7 and x=8 must be kept
    assert.equal(byCoord.get('3,64,3'), 'minecraft:grass_block');
    assert.equal(byCoord.get('3,68,3'), 'minecraft:oak_leaves');
    assert.equal(byCoord.get('10,60,3'), 'minecraft:grass_block');
    assert.equal(byCoord.get('7,62,3'), 'minecraft:stone');

    // Deep bedrock, underground cave geode, AND outer capture-rectangle border walls must be dropped
    assert.equal(byCoord.has('8,-64,8'), false);
    assert.equal(byCoord.has('0,-64,0'), false);
    assert.equal(byCoord.has('7,52,8'), false);
    assert.equal(byCoord.has('0,50,8'), false);

    // Even in 'full' mode with a tiny maxRecords cap, top sections must be kept before bedrock
    const cappedFull = parseOtsChunksToBlockRecords(encoded, {
        loadMode: 'full',
        cullHiddenInterior: true,
        normalizeOrigin: false,
        maxRecords: 20,
    });
    assert.equal(cappedFull.truncated, true);
    assert.equal(cappedFull.records.length, 20);
    assert.equal(cappedFull.records.every((r) => r.y >= 60), true);
});

test('parseOtsChunksToBlockRecords normalizes origin to archive XZ center and Y=0 base', () => {
    const chunk: IOtsChunkData = {
        chunkX: 2,
        chunkZ: -1,
        previewRgb: makePreview(80, 160, 80),
        palette: ['minecraft:air', 'minecraft:grass_block'],
        sections: [{ sectionY: 4, indices: new Uint16Array(OTSCHUNKS_SECTION_VOLUME) }],
    };
    chunk.sections[0].indices[idx(8, 2, 8)] = 1; // world (40, 66, -8)

    const encoded = encodeOtsChunksBuffer({
        version: 1,
        dimension: 'minecraft:overworld',
        mcVersion: '26.4.1',
        minY: -64,
        maxY: 320,
        chunks: [chunk],
    });

    const parsed = parseOtsChunksToBlockRecords(encoded, { normalizeOrigin: true });
    assert.deepEqual(parsed.originOffset, { x: 40, y: 66, z: -8 });
    assert.equal(parsed.records.length, 1);
    assert.deepEqual(parsed.records[0], { x: 0, y: 0, z: 0, blockName: 'minecraft:grass_block' });
});

test('parseOtsChunksBuffer rejects invalid magic headers and truncated buffers', () => {
    assert.throws(() => parseOtsChunksBuffer(new TextEncoder().encode('BADMAGIC12345')), /Invalid \.otschunks magic header/);
    assert.throws(() => parseOtsChunksBuffer(new Uint8Array([1, 2, 3])), /Unexpected end of \.otschunks file/);
});

test('otschunks encode/parse works without global TextEncoder/TextDecoder (jsdom fallback)', () => {
    const g = globalThis as { TextEncoder?: typeof TextEncoder; TextDecoder?: typeof TextDecoder };
    const origEncoder = g.TextEncoder;
    const origDecoder = g.TextDecoder;
    try {
        g.TextEncoder = undefined;
        g.TextDecoder = undefined;
        const encoded = encodeOtsChunksBuffer({
            version: 2,
            dimension: 'minecraft:overworld',
            mcVersion: '26.4.1',
            minY: 0,
            maxY: 16,
            chunks: [],
        }, false);
        const parsed = parseOtsChunksBuffer(encoded);
        assert.equal(parsed.dimension, 'minecraft:overworld');
        assert.equal(parsed.mcVersion, '26.4.1');
        assert.equal(parsed.chunks.length, 0);
    } finally {
        g.TextEncoder = origEncoder;
        g.TextDecoder = origDecoder;
    }
});

test('parseOtsChunksBuffer handles corrupt huge chunkCount without RangeError', () => {
    const header = encodeOtsChunksBuffer({
        version: 2,
        dimension: 'minecraft:overworld',
        mcVersion: '26.4.1',
        minY: 0,
        maxY: 16,
        chunks: [],
    }, false);
    // chunkCount is the final uint32 in an empty-archive buffer
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    view.setUint32(header.byteLength - 4, 0xffffffff, true);
    assert.throws(() => parseOtsChunksBuffer(header), /Unexpected end of \.otschunks file/);
});
