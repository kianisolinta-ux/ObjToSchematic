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
        version: 1,
        dimension: 'minecraft:overworld',
        mcVersion: '1.21.4',
        minY: -64,
        maxY: 320,
        chunks: [chunkA, chunkB],
    };

    for (const compress of [true, false]) {
        const encoded = encodeOtsChunksBuffer(archive, compress);
        const decoded = parseOtsChunksBuffer(encoded);
        assert.equal(decoded.version, 1);
        assert.equal(decoded.dimension, 'minecraft:overworld');
        assert.equal(decoded.mcVersion, '1.21.4');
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

        assert.equal(decoded.chunks[1].chunkX, -2);
        assert.equal(decoded.chunks[1].palette.length, 261);
        assert.equal(decoded.chunks[1].sections[0].indices[idx(2, 3, 4)], 259);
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
        mcVersion: '1.21.4',
        minY: 0,
        maxY: 16,
        chunks: [chunk0, chunk1],
    });

    const culled = parseOtsChunksToBlockRecords(encoded, {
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
        cullHiddenInterior: false,
        normalizeOrigin: false,
    });
    assert.equal(unculled.records.length, OTSCHUNKS_SECTION_VOLUME * 2);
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
        mcVersion: '1.21.4',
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
