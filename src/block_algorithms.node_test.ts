import assert from 'node:assert/strict';
import test from 'node:test';

import {
    computeBlockColorChartRawScore,
    computeColorChartError,
    rankColorChartCandidates,
} from './color_chart_helpers';
import {
    ciede2000Distance,
    computeLuminanceStretchParams,
    remapVoxelLuminance,
    selectSpatialCoherentCandidate,
} from './colour_algorithms';

test('ciede2000Distance satisfies symmetry, zero identity, and perceptual ordering', () => {
    const red = { r: 0.9, g: 0.15, b: 0.15, a: 1 };
    const warmRed = { r: 0.85, g: 0.2, b: 0.15, a: 1 };
    const blue = { r: 0.1, g: 0.2, b: 0.9, a: 1 };

    assert.equal(ciede2000Distance(red, red), 0);
    assert.ok(Math.abs(ciede2000Distance(red, blue) - ciede2000Distance(blue, red)) < 1e-9);
    assert.ok(ciede2000Distance(red, warmRed) < ciede2000Distance(red, blue));
});

test('computeLuminanceStretchParams expands narrow dark model toward brighter palette range', () => {
    const darkVoxels = Array.from({ length: 20 }, (_, i) => ({
        r: 0.1 + i * 0.01,
        g: 0.1 + i * 0.01,
        b: 0.1 + i * 0.01,
        a: 1,
    }));
    const palette = [
        { r: 0.15, g: 0.15, b: 0.15, a: 1 },
        { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    ];

    const params = computeLuminanceStretchParams(darkVoxels, palette, 1.0);
    assert.ok(params !== null);

    const brightestRemapped = remapVoxelLuminance(darkVoxels[19], params);
    assert.ok(brightestRemapped.r > 0.75);
});

test('selectSpatialCoherentCandidate favors cohesive neighbor without overriding big colour mismatch', () => {
    const candidates = [
        { name: 'minecraft:white_concrete', colourError: 0.03, stdPenalty: 0.01 },
        { name: 'minecraft:light_gray_wool', colourError: 0.04, stdPenalty: 0.01 },
        { name: 'minecraft:black_wool', colourError: 0.50, stdPenalty: 0.01 },
    ];
    const similarNeighbors = [
        { name: 'minecraft:light_gray_wool', colourSimilarity: 0.95 },
        { name: 'minecraft:light_gray_wool', colourSimilarity: 0.95 },
        { name: 'minecraft:light_gray_wool', colourSimilarity: 0.95 },
    ];

    const winner = selectSpatialCoherentCandidate(candidates, similarNeighbors, 0.2, 0.065);
    assert.equal(winner.name, 'minecraft:light_gray_wool');

    // Even if black_wool had neighbors, big colour error prevents choosing black
    const extremeNeighbors = [
        { name: 'minecraft:black_wool', colourSimilarity: 1.0 },
        { name: 'minecraft:black_wool', colourSimilarity: 1.0 },
    ];
    const safeWinner = selectSpatialCoherentCandidate(candidates, extremeNeighbors, 0.2, 0.065);
    assert.equal(safeWinner.name, 'minecraft:white_concrete');
});

test('CIEDE2000 block scoring and Inspector ranking agree at smoothness=0 without glass or multi-face red-dot traps', () => {
    const target = { r: 16 / 255, g: 100 / 255, b: 128 / 255, a: 1 };
    const darkPrismarineColour = { r: 51 / 255, g: 91 / 255, b: 75 / 255, a: 1 };
    const cyanConcreteColour = { r: 21 / 255, g: 119 / 255, b: 136 / 255, a: 1 };
    const warpedStemFaces = {
        up: { colour: { r: 43 / 255, g: 114 / 255, b: 101 / 255, a: 1 } },
        down: { colour: { r: 43 / 255, g: 114 / 255, b: 101 / 255, a: 1 } },
        north: { colour: { r: 58 / 255, g: 59 / 255, b: 78 / 255, a: 1 } },
        east: { colour: { r: 58 / 255, g: 59 / 255, b: 78 / 255, a: 1 } },
        south: { colour: { r: 58 / 255, g: 59 / 255, b: 78 / 255, a: 1 } },
        west: { colour: { r: 58 / 255, g: 59 / 255, b: 78 / 255, a: 1 } },
    };
    const cyanFaces = {
        up: { colour: cyanConcreteColour },
        down: { colour: cyanConcreteColour },
        north: { colour: cyanConcreteColour },
        east: { colour: cyanConcreteColour },
        south: { colour: cyanConcreteColour },
        west: { colour: cyanConcreteColour },
    };
    const cyanGlassColour = { r: 76 / 255, g: 127 / 255, b: 153 / 255, a: 0.46 };
    const cyanGlassFaces = {
        up: { colour: cyanGlassColour },
        down: { colour: cyanGlassColour },
        north: { colour: cyanGlassColour },
        east: { colour: cyanGlassColour },
        south: { colour: cyanGlassColour },
        west: { colour: cyanGlassColour },
    };

    const cyanScore = computeBlockColorChartRawScore(target, cyanConcreteColour, [cyanConcreteColour, cyanConcreteColour]);
    const warpedScore = computeBlockColorChartRawScore(
        target,
        { r: 50 / 255, g: 86 / 255, b: 89 / 255, a: 1 },
        [warpedStemFaces.up.colour, warpedStemFaces.north.colour],
    );
    const glassScore = computeBlockColorChartRawScore(target, cyanGlassColour, [cyanGlassColour, cyanGlassColour]);

    assert.ok(cyanScore < warpedScore, 'uniform cyan_concrete must beat contrasting warped_stem');
    assert.ok(cyanScore < glassScore, 'opaque cyan_concrete must beat translucent cyan_stained_glass');
    assert.ok(computeColorChartError(target, cyanConcreteColour).error01 < 0.48);

    const ranking = rankColorChartCandidates(
        target,
        'minecraft:cyan_concrete',
        cyanConcreteColour,
        [
            { name: 'minecraft:cyan_concrete', colour: cyanConcreteColour, faces: cyanFaces },
            { name: 'minecraft:dark_prismarine', colour: darkPrismarineColour },
            { name: 'minecraft:warped_stem', colour: { r: 53 / 255, g: 77 / 255, b: 86 / 255, a: 1 }, faces: warpedStemFaces },
            { name: 'minecraft:cyan_stained_glass', colour: cyanGlassColour, faces: cyanGlassFaces },
        ],
        5,
        1 | 4,
        cyanFaces,
    );
    assert.equal(ranking.better.length, 0);
});

test('Real Minecraft 26.4.1 blocks.atlas CIEDE2000 assignment leaves ZERO better blocks in Color Chart Inspector across colours, visibilities, and contextual modes', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { PALETTE_ALL_RELEASE } = await import('../res/palettes/all');
    const { AtlasPalette, EFaceVisibility } = await import('./block_assigner');
    const { evaluateBlockColorChartMatch } = await import('./color_chart_helpers');
    const { RGBAUtil } = await import('./colour');
    const { AppUtil, UV } = await import('./util');

    const rawAtlas = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'res/minecraft/atlases/blocks.atlas'), 'utf8'));
    const atlasSize = rawAtlas.atlasSize ?? 16;
    const getUV = (name: string) => {
        const tex = rawAtlas.textures[name];
        return new UV(
            (3 * tex.atlasColumn + 1) / (atlasSize * 3),
            (3 * tex.atlasRow + 1) / (atlasSize * 3),
        );
    };

    const blocksMap = new Map<string, any>();
    for (const block of rawAtlas.blocks) {
        blocksMap.set(block.name, {
            name: block.name,
            colour: block.colour,
            faces: {
                up: { name: block.faces.up, texcoord: getUV(block.faces.up), std: rawAtlas.textures[block.faces.up].std, colour: rawAtlas.textures[block.faces.up].colour },
                down: { name: block.faces.down, texcoord: getUV(block.faces.down), std: rawAtlas.textures[block.faces.down].std, colour: rawAtlas.textures[block.faces.down].colour },
                north: { name: block.faces.north, texcoord: getUV(block.faces.north), std: rawAtlas.textures[block.faces.north].std, colour: rawAtlas.textures[block.faces.north].colour },
                east: { name: block.faces.east, texcoord: getUV(block.faces.east), std: rawAtlas.textures[block.faces.east].std, colour: rawAtlas.textures[block.faces.east].colour },
                south: { name: block.faces.south, texcoord: getUV(block.faces.south), std: rawAtlas.textures[block.faces.south].std, colour: rawAtlas.textures[block.faces.south].colour },
                west: { name: block.faces.west, texcoord: getUV(block.faces.west), std: rawAtlas.textures[block.faces.west].std, colour: rawAtlas.textures[block.faces.west].colour },
            },
        });
    }

    const mockAtlas = {
        getBlocks: () => blocksMap,
        hasBlock: (name: string) => blocksMap.has(name),
    };

    const paletteNames = PALETTE_ALL_RELEASE
        .map((n) => AppUtil.Text.namespaceBlock(n))
        .filter((n) => blocksMap.has(n));
    const mockPalette = {
        getBlocks: () => paletteNames,
        removeMissingAtlasBlocks: () => {},
    };
    const atlasPalette = new AtlasPalette(mockAtlas as any, mockPalette as any);
    const collection = atlasPalette.createBlockCollection([]);
    const paletteEntries = Array.from(collection.blocks.values());

    // Diverse colours including subtle near-ties between white/gray/bone/sand/concrete/terracotta/wool/copper/blue/skin
    const testColours = [
        { r: 0.996, g: 0.994, b: 0.991, a: 1 },
        { r: 0.882, g: 0.871, b: 0.842, a: 1 },
        { r: 0.725, g: 0.731, b: 0.738, a: 1 },
        { r: 0.502, g: 0.498, b: 0.505, a: 1 },
        { r: 0.191, g: 0.194, b: 0.201, a: 1 },
        { r: 0.055, g: 0.059, b: 0.078, a: 1 },
        { r: 0.721, g: 0.816, b: 0.961, a: 1 },
        { r: 0.235, g: 0.471, b: 0.847, a: 1 },
        { r: 0.082, g: 0.467, b: 0.533, a: 1 },
        { r: 0.588, g: 0.212, b: 0.196, a: 1 },
        { r: 0.847, g: 0.694, b: 0.541, a: 1 },
        { r: 0.431, g: 0.584, b: 0.247, a: 1 },
        { r: 0.898, g: 0.788, b: 0.294, a: 1 },
        { r: 0.549, g: 0.341, b: 0.690, a: 1 },
    ];
    const visibilities = [
        EFaceVisibility.Up,
        EFaceVisibility.North | EFaceVisibility.East,
        EFaceVisibility.Up | EFaceVisibility.North | EFaceVisibility.South | EFaceVisibility.East | EFaceVisibility.West,
    ];

    for (const contextualAveraging of [true, false]) {
        for (const vis of visibilities) {
            for (const src of testColours) {
                const binned = RGBAUtil.bin(src, 256);
                const chosen = atlasPalette.getBlock(
                    binned,
                    collection,
                    vis,
                    0,
                    'ciede2000',
                    src,
                    contextualAveraging,
                );
                const ranking = rankColorChartCandidates(
                    src,
                    chosen.name,
                    chosen.colour,
                    paletteEntries,
                    5,
                    contextualAveraging ? vis : 0,
                    chosen.faces,
                    { contextualAveraging },
                );
                assert.equal(
                    ranking.better.length,
                    0,
                    `Expected 0 better blocks for ${chosen.name} (contextual=${contextualAveraging}, vis=${vis}), found: ${ranking.better.map((b) => `${b.name}(${b.comparison.rawScore.toFixed(4)})`).join(', ')} vs current(${ranking.current.comparison.rawScore.toFixed(4)})`,
                );
                const evalMatch = evaluateBlockColorChartMatch(
                    src,
                    chosen,
                    contextualAveraging,
                    contextualAveraging ? vis : 0,
                );
                assert.ok(Math.abs(evalMatch.comparison.error01 - ranking.current.comparison.error01) < 1e-9);
            }
        }
    }
});

