import assert from 'node:assert/strict';
import test from 'node:test';

import {
    computeColorChartError,
    IColorChartBlockEntry,
    rankColorChartCandidates,
} from './color_chart_helpers';
import { RGBA } from './colour';

function rgb255(r: number, g: number, b: number): RGBA {
    return { r: r / 255, g: g / 255, b: b / 255, a: 1 };
}

test('white block on pale/sky/medium blue source is flagged as inaccurate (orange/red), never green', () => {
    const whiteConcrete = rgb255(207, 213, 214); // real vanilla.atlas white_concrete approx
    const paleBlue = rgb255(184, 208, 245); // #b8d0f5
    const skyBlue = rgb255(155, 192, 248);  // #9bc0f8
    const medBlue = rgb255(60, 120, 216);   // #3c78d8

    const paleRes = computeColorChartError(paleBlue, whiteConcrete);
    assert.ok(paleRes.error01 >= 0.70, `pale blue vs white_concrete must not be green/fair, got error01=${paleRes.error01}`);
    assert.ok(paleRes.quality === 'fair' || paleRes.quality === 'poor');

    const skyRes = computeColorChartError(skyBlue, whiteConcrete);
    assert.ok(skyRes.error01 >= 0.90, `sky blue vs white_concrete should be poor, got error01=${skyRes.error01}`);
    assert.equal(skyRes.quality, 'poor');

    const medRes = computeColorChartError(medBlue, whiteConcrete);
    assert.equal(medRes.error01, 1.0);
    assert.equal(medRes.quality, 'poor');
});

test('accurate block matches stay within excellent/green band', () => {
    const nearWhite = rgb255(212, 215, 216);
    const whiteConcrete = rgb255(207, 213, 214);
    const exactMatch = computeColorChartError(nearWhite, whiteConcrete);
    assert.ok(exactMatch.error01 < 0.24, `expected <0.24, got ${exactMatch.error01}`);
    assert.equal(exactMatch.quality, 'excellent');

    const graySource = rgb255(126, 126, 126);
    const stone = rgb255(125, 125, 125);
    const stoneMatch = computeColorChartError(graySource, stone);
    assert.ok(stoneMatch.error01 < 0.05);
    assert.equal(stoneMatch.quality, 'excellent');
});

test('rankColorChartCandidates strictly separates better and worse blocks relative to current block', () => {
    const sourceBlue = rgb255(95, 145, 225);
    const currentLightGrayWool = rgb255(142, 142, 134);

    const palette: IColorChartBlockEntry[] = [
        { name: 'minecraft:light_blue_concrete', colour: rgb255(36, 137, 199) },
        { name: 'minecraft:blue_ice', colour: rgb255(116, 167, 253) },
        { name: 'minecraft:packed_ice', colour: rgb255(141, 180, 250) },
        { name: 'minecraft:light_gray_wool', colour: currentLightGrayWool },
        { name: 'minecraft:white_concrete', colour: rgb255(207, 213, 214) },
        { name: 'minecraft:red_concrete', colour: rgb255(142, 33, 33) },
        { name: 'minecraft:black_concrete', colour: rgb255(8, 10, 15) },
    ];

    const ranked = rankColorChartCandidates(
        sourceBlue,
        'minecraft:light_gray_wool',
        currentLightGrayWool,
        palette,
        4,
    );

    assert.equal(ranked.current.name, 'minecraft:light_gray_wool');
    assert.ok(ranked.better.length >= 2, 'should find blue/ice blocks that match better');
    assert.ok(ranked.worse.length >= 2, 'should find red/black/white blocks that match worse');

    for (let i = 0; i < ranked.better.length; ++i) {
        assert.ok(ranked.better[i].comparison.rawScore < ranked.current.comparison.rawScore);
        if (i > 0) {
            assert.ok(ranked.better[i - 1].comparison.rawScore <= ranked.better[i].comparison.rawScore);
        }
    }
    for (let i = 0; i < ranked.worse.length; ++i) {
        assert.ok(ranked.worse[i].comparison.rawScore > ranked.current.comparison.rawScore);
        if (i > 0) {
            assert.ok(ranked.worse[i - 1].comparison.rawScore <= ranked.worse[i].comparison.rawScore);
        }
    }
    assert.equal(ranked.better[0].name, 'minecraft:blue_ice');
});

test('computeColorChartError penalizes semi-transparent glass blocks against solid opaque voxels', () => {
    const darkGreenOpaque = rgb255(16, 44, 16);
    const blackGlass = { r: 25 / 255, g: 25 / 255, b: 25 / 255, a: 0.46 };
    const blackConcrete = rgb255(8, 10, 15);

    const glassErr = computeColorChartError(darkGreenOpaque, blackGlass);
    assert.ok(glassErr.error01 >= 0.74, `transparent glass on opaque voxel must score poor, got ${glassErr.error01}`);

    // Matching translucent voxel with translucent glass does not suffer alpha penalty
    const translucentTarget = { r: 25 / 255, g: 25 / 255, b: 25 / 255, a: 0.46 };
    const matchedGlassErr = computeColorChartError(translucentTarget, blackGlass);
    assert.ok(matchedGlassErr.error01 < 0.05);

    // Opaque dark concrete beats translucent glass for opaque target
    assert.ok(computeColorChartError(darkGreenOpaque, blackConcrete).rawScore < glassErr.rawScore);
});

test('computeBlockColorChartRawScore rejects misleading multi-face average blocks when 2+ contrasting faces are exposed', () => {
    const tealTarget = rgb255(40, 100, 120);
    const warpedStemFaces = {
        up: { colour: rgb255(86, 130, 130) },
        down: { colour: rgb255(86, 130, 130) },
        north: { colour: rgb255(58, 59, 78) },
        east: { colour: rgb255(58, 59, 78) },
        south: { colour: rgb255(58, 59, 78) },
        west: { colour: rgb255(58, 59, 78) },
    };
    const cyanConcreteColour = rgb255(21, 119, 136);
    const cyanConcreteFaces = {
        up: { colour: cyanConcreteColour },
        down: { colour: cyanConcreteColour },
        north: { colour: cyanConcreteColour },
        east: { colour: cyanConcreteColour },
        south: { colour: cyanConcreteColour },
        west: { colour: cyanConcreteColour },
    };

    // When Up + North are exposed (bitmask 1 | 4 = 5), uniform cyan_concrete beats contrasting warped_stem
    const ranked = rankColorChartCandidates(
        tealTarget,
        'minecraft:cyan_concrete',
        cyanConcreteColour,
        [
            { name: 'minecraft:cyan_concrete', colour: cyanConcreteColour, faces: cyanConcreteFaces },
            { name: 'minecraft:warped_stem', colour: rgb255(67, 83, 95), faces: warpedStemFaces },
        ],
        5,
        1 | 4,
        cyanConcreteFaces,
    );
    assert.equal(ranked.better.length, 0);
    assert.equal(ranked.worse[0].name, 'minecraft:warped_stem');
});
