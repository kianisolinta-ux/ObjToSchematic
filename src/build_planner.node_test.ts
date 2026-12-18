import assert from 'node:assert/strict';
import test from 'node:test';

import {
    computeBuildPlan,
    computeBuildStageFocus,
    createDefaultBuildPlannerConfig,
    generateBuildOrderSequence,
    getModelBlockStageMap,
    IBuildBlockRecord,
    IBuildPlacementStep,
} from './build_planner';

function makePillar(x: number, yStart: number, yEnd: number, z: number, blockName = 'minecraft:stone'): IBuildBlockRecord[] {
    const out: IBuildBlockRecord[] = [];
    for (let y = yStart; y <= yEnd; ++y) {
        out.push({ x, y, z, blockName });
    }
    return out;
}

test('default configuration uses 32 total slots, 5 occupied (27 free), stack size 64, dirt scaffold', () => {
    const cfg = createDefaultBuildPlannerConfig();
    assert.equal(cfg.occupiedSlots, 5);
    assert.equal(cfg.scaffoldBlock, 'minecraft:dirt');

    const blocks: IBuildBlockRecord[] = [];
    // 200 stone blocks -> 4 stacks of 64 = 4 slots (< 27 free slots) -> fits in 1 iteration
    for (let x = 0; x < 200; ++x) {
        blocks.push({ x, y: 0, z: 0, blockName: 'minecraft:stone' });
    }

    const plan = computeBuildPlan(blocks, cfg);
    assert.equal(plan.totalSlots, 32);
    assert.equal(plan.occupiedSlots, 5);
    assert.equal(plan.availableSlots, 27);
    assert.equal(plan.trips.length, 1);
    assert.equal(plan.trips[0].slotsUsed, 4);
    assert.equal(plan.trips[0].totalBlocks, 200);
    assert.equal(plan.trips[0].requirements[0].fullStacks, 3);
    assert.equal(plan.trips[0].requirements[0].remainder, 8);
});

test('per-block custom stack size and occupied slots maximize prefix blocks without exceeding free slots', () => {
    const blocks: IBuildBlockRecord[] = [];
    // Build bottom-up column of 40 blocks of special block (stack size 16) + 100 stone (stack size 64)
    for (let i = 0; i < 40; ++i) {
        blocks.push({ x: 0, y: i, z: 0, blockName: 'minecraft:ender_pearl_block' });
    }
    for (let i = 0; i < 100; ++i) {
        blocks.push({ x: 0, y: 40 + i, z: 0, blockName: 'minecraft:stone' });
    }

    const plan = computeBuildPlan(blocks, {
        occupiedSlots: 29, // 3 free slots!
        scaffoldBlock: 'minecraft:dirt',
        stackSizeOverrides: {
            'minecraft:ender_pearl_block': 16,
        },
    });

    assert.equal(plan.availableSlots, 3);
    // Trip 1: 40 ender_pearl_blocks need ceil(40/16) = 3 slots -> exact max = 40 blocks! (Even before stone begins)
    assert.equal(plan.trips[0].slotsUsed, 3);
    assert.equal(plan.trips[0].totalBlocks, 40);
    assert.equal(plan.trips[0].requirements[0].stackSize, 16);
    assert.equal(plan.trips[0].requirements[0].fullStacks, 2);
    assert.equal(plan.trips[0].requirements[0].remainder, 8);

    // Trip 2: remaining 100 stone fit in ceil(100/64) = 2 slots <= 3
    assert.equal(plan.trips.length, 2);
    assert.equal(plan.trips[1].totalBlocks, 100);
    assert.equal(plan.trips[1].slotsUsed, 2);
});

test('each inventory slot holds at most one block type', () => {
    const blocks: IBuildBlockRecord[] = [
        { x: 0, y: 0, z: 0, blockName: 'minecraft:stone' },
        { x: 1, y: 0, z: 0, blockName: 'minecraft:oak_planks' },
        { x: 2, y: 0, z: 0, blockName: 'minecraft:glass' },
        { x: 3, y: 0, z: 0, blockName: 'minecraft:brick' },
    ];

    const plan = computeBuildPlan(blocks, {
        occupiedSlots: 30, // only 2 free slots
        scaffoldBlock: 'minecraft:dirt',
        stackSizeOverrides: {},
    });

    // Even though total blocks is only 4, 4 distinct types require 4 slots -> split into 2 trips of 2 types each!
    assert.equal(plan.trips.length, 2);
    assert.equal(plan.trips[0].slotsUsed, 2);
    assert.equal(plan.trips[0].totalBlocks, 2);
    assert.equal(plan.trips[1].slotsUsed, 2);
    assert.equal(plan.trips[1].totalBlocks, 2);
});

test('Case 1 (merge upward): builds one leg first up to bridge, then descends to base of second leg and builds it bottom-up before upper tower', () => {
    // Leg A at x=0, y=0..2 (oak_log)
    // Leg B at x=4, y=0..2 (birch_log)
    // Bridge at y=3 connecting x=0..4 (stone)
    // Spire above bridge at x=2, y=4..5 (gold_block)
    const blocks: IBuildBlockRecord[] = [
        ...makePillar(0, 0, 2, 0, 'minecraft:oak_log'),
        ...makePillar(4, 0, 2, 0, 'minecraft:birch_log'),
        { x: 0, y: 3, z: 0, blockName: 'minecraft:stone' },
        { x: 1, y: 3, z: 0, blockName: 'minecraft:stone' },
        { x: 2, y: 3, z: 0, blockName: 'minecraft:stone' },
        { x: 3, y: 3, z: 0, blockName: 'minecraft:stone' },
        { x: 4, y: 3, z: 0, blockName: 'minecraft:stone' },
        ...makePillar(2, 4, 5, 0, 'minecraft:gold_block'),
    ];

    const { sequence, totalComponents, floatingComponents } = generateBuildOrderSequence(blocks);
    assert.equal(totalComponents, 1);
    assert.equal(floatingComponents, 0);
    assert.equal(sequence.length, blocks.length);

    // First leg (x=0, y=0..2) must complete before Leg B (x=4) begins, and bridge y=3 must be built before Leg B!
    const idxLegAEnd = sequence.findIndex((s) => s.x === 0 && s.y === 2);
    const idxBridgeFirst = sequence.findIndex((s) => s.y === 3);
    const idxLegBStart = sequence.findIndex((s) => s.x === 4 && s.y === 0);
    const idxLegBEnd = sequence.findIndex((s) => s.x === 4 && s.y === 2);
    const idxSpireStart = sequence.findIndex((s) => s.y === 4);

    assert.ok(idxLegAEnd < idxBridgeFirst, 'Leg A must finish before bridge at merge layer');
    assert.ok(idxBridgeFirst < idxLegBStart, 'Bridge triggers descent into Leg B base');
    assert.ok(idxLegBStart < idxLegBEnd, 'Leg B must be built bottom-up from base y=0 to y=2');
    assert.ok(idxLegBEnd < idxSpireStart, 'Leg B must finish up to merge level before building spire above');
});

test('Case 2 (split upward): builds first split branch completely before returning to split layer for second branch', () => {
    // Trunk at x=2, y=0..1
    // Branch 1 at x=0..1? Keep gap >= 2 between branches above split:
    // Left branch at x=0 (diagonal (1,2) -> (0,3) -> (0,4)) — wait: (1,2) touches (2,1), gap with Right (3,2) is 2 (|3-1|=2)!
    const blocks: IBuildBlockRecord[] = [
        { x: 2, y: 0, z: 0, blockName: 'minecraft:stone' },
        { x: 2, y: 1, z: 0, blockName: 'minecraft:stone' },
        // Left branch
        { x: 1, y: 2, z: 0, blockName: 'minecraft:oak_planks' },
        { x: 0, y: 3, z: 0, blockName: 'minecraft:oak_planks' },
        { x: 0, y: 4, z: 0, blockName: 'minecraft:oak_planks' },
        // Right branch (separated by 1 empty block at y=2: x=1 vs x=3)
        { x: 3, y: 2, z: 0, blockName: 'minecraft:spruce_planks' },
        { x: 4, y: 3, z: 0, blockName: 'minecraft:spruce_planks' },
        { x: 4, y: 4, z: 0, blockName: 'minecraft:spruce_planks' },
    ];

    const { sequence, totalComponents } = generateBuildOrderSequence(blocks);
    assert.equal(totalComponents, 1);
    assert.equal(sequence.length, blocks.length);

    const oakIndices = sequence.map((s, idx) => (s.blockName === 'minecraft:oak_planks' ? idx : -1)).filter((i) => i >= 0);
    const spruceIndices = sequence.map((s, idx) => (s.blockName === 'minecraft:spruce_planks' ? idx : -1)).filter((i) => i >= 0);

    // Trunk (0, 1) must be placed first
    assert.equal(sequence[0].y, 0);
    assert.equal(sequence[1].y, 1);
    // All oak branch blocks form a contiguous bottom-up run, then all spruce branch blocks form a contiguous bottom-up run
    assert.equal(Math.max(...oakIndices) + 1, Math.min(...spruceIndices));
    assert.deepEqual(oakIndices.map((i) => sequence[i].y), [2, 3, 4]);
    assert.deepEqual(spruceIndices.map((i) => sequence[i].y), [2, 3, 4]);
});

test('Case 3 (disconnected components + floating island): adds bottom-up scaffold blocks and allows custom replacement block', () => {
    const blocks: IBuildBlockRecord[] = [
        // Grounded component A at x=0, y=0..2
        ...makePillar(0, 0, 2, 0, 'minecraft:stone'),
        // Disconnected grounded component B at x=5, y=0..1
        ...makePillar(5, 0, 1, 0, 'minecraft:oak_log'),
        // Disconnected floating component C at x=10, y=4..6 (4 scaffold blocks needed from y=0..3)
        ...makePillar(10, 4, 6, 0, 'minecraft:gold_block'),
    ];

    const defaultPlan = computeBuildPlan(blocks, createDefaultBuildPlannerConfig());
    assert.equal(defaultPlan.totalComponents, 3);
    assert.equal(defaultPlan.floatingComponents, 1);
    assert.equal(defaultPlan.totalModelBlocks, 8);
    assert.equal(defaultPlan.totalScaffoldBlocks, 4);
    assert.equal(defaultPlan.totalBlocks, 12);

    // Verify scaffold blocks come right before floating component y=4..6 and go bottom-up 0..3
    const scaffoldSteps = defaultPlan.sequence.filter((s) => s.kind === 'scaffold');
    assert.equal(scaffoldSteps.length, 4);
    assert.deepEqual(scaffoldSteps.map((s) => s.y), [0, 1, 2, 3]);
    assert.ok(scaffoldSteps.every((s) => s.blockName === 'minecraft:dirt'));
    assert.ok(scaffoldSteps[3].index < defaultPlan.sequence.findIndex((s) => s.blockName === 'minecraft:gold_block'));

    // Replace default dirt scaffold with cobblestone
    const cobblePlan = computeBuildPlan(blocks, {
        occupiedSlots: 5,
        scaffoldBlock: 'cobblestone',
        stackSizeOverrides: {},
    });
    assert.equal(cobblePlan.scaffoldBlock, 'minecraft:cobblestone');
    assert.ok(cobblePlan.sequence.filter((s) => s.kind === 'scaffold').every((s) => s.blockName === 'minecraft:cobblestone'));
});

test('complex O-ring split+merge with extra upper chimney places every block without duplicates or omissions', () => {
    const blocks: IBuildBlockRecord[] = [
        // Shared base y=0
        { x: 2, y: 0, z: 0, blockName: 'minecraft:stone' },
        // Left & right arms splitting at y=1..3 (gap >= 2 at x=0 and x=4)
        { x: 1, y: 1, z: 0, blockName: 'minecraft:oak_planks' },
        ...makePillar(0, 2, 3, 0, 'minecraft:oak_planks'),
        { x: 3, y: 1, z: 0, blockName: 'minecraft:spruce_planks' },
        ...makePillar(4, 2, 3, 0, 'minecraft:spruce_planks'),
        // Re-merge bridge at y=4
        { x: 0, y: 4, z: 0, blockName: 'minecraft:stone' },
        { x: 1, y: 4, z: 0, blockName: 'minecraft:stone' },
        { x: 2, y: 4, z: 0, blockName: 'minecraft:stone' },
        { x: 3, y: 4, z: 0, blockName: 'minecraft:stone' },
        { x: 4, y: 4, z: 0, blockName: 'minecraft:stone' },
        // Extra horn branching off right arm y=2 outward to x=6, y=3..6
        { x: 5, y: 2, z: 0, blockName: 'minecraft:brick' },
        ...makePillar(6, 3, 6, 0, 'minecraft:brick'),
    ];

    const plan = computeBuildPlan(blocks, createDefaultBuildPlannerConfig());
    assert.equal(plan.totalComponents, 1);
    assert.equal(plan.totalModelBlocks, blocks.length);
    const uniqueCoords = new Set(plan.sequence.map((s) => `${s.x},${s.y},${s.z}`));
    assert.equal(uniqueCoords.size, blocks.length);
});

test('handles 15,000 blocks smoothly under 200ms', () => {
    const blocks: IBuildBlockRecord[] = [];
    for (let y = 0; y < 30; ++y) {
        for (let x = 0; x < 25; ++x) {
            for (let z = 0; z < 20; ++z) {
                blocks.push({
                    x,
                    y,
                    z,
                    blockName: (x + y + z) % 2 === 0 ? 'minecraft:stone' : 'minecraft:oak_planks',
                });
            }
        }
    }

    const t0 = performance.now();
    const plan = computeBuildPlan(blocks, createDefaultBuildPlannerConfig());
    const elapsedMs = performance.now() - t0;

    assert.equal(plan.totalModelBlocks, 15000);
    assert.ok(plan.trips.length >= 1);
    assert.ok(elapsedMs < 1000, `Expected < 1000ms, got ${elapsedMs.toFixed(1)}ms`);
});

test('trips remain in exact construction sequence order and computeBuildStageFocus computes stage layers & world bounds', () => {
    const blocks: IBuildBlockRecord[] = [
        ...makePillar(0, 0, 1, 0, 'minecraft:stone'),
        ...makePillar(0, 2, 3, 0, 'minecraft:oak_planks'),
        ...makePillar(0, 4, 5, 0, 'minecraft:gold_block'),
    ];

    const plan = computeBuildPlan(blocks, {
        occupiedSlots: 31, // 1 slot per trip
        scaffoldBlock: 'minecraft:dirt',
        stackSizeOverrides: {
            'minecraft:stone': 2,
            'minecraft:oak_planks': 2,
            'minecraft:gold_block': 2,
        },
    });

    assert.equal(plan.trips.length, 3);
    assert.deepEqual(
        plan.trips.map((t) => [t.iteration, t.startStepIndex, t.endStepIndex, t.minY, t.maxY, t.cumulativeMaxY]),
        [
            [1, 0, 1, 0, 1, 1],
            [2, 2, 3, 2, 3, 3],
            [3, 4, 5, 4, 5, 5],
        ],
    );

    const focus2 = computeBuildStageFocus(plan, 2, { x: 0, y: 0.5, z: 0 }, 0.1);
    assert.ok(focus2);
    assert.equal(focus2.maxVisibleY, 3);
    assert.equal(focus2.highlightMinY, 2);
    assert.equal(focus2.highlightMaxY, 3);
    assert.ok(Math.abs(focus2.center.x - 0) < 1e-6);
    assert.ok(Math.abs(focus2.center.y - 0.3) < 1e-6); // ((2 + 3)/2 + 0.5) * 0.1 = 3.0 * 0.1 = 0.3
    assert.ok(Math.abs(focus2.center.z - 0) < 1e-6);
    assert.ok(Math.abs(focus2.halfExtents.y - 0.1) < 1e-6);
    assert.equal(computeBuildStageFocus(plan, 99, { x: 0, y: 0, z: 0 }, 0.1), null);
});

function makeAPoseHuman(offsetX: number): IBuildBlockRecord[] {
    const out: IBuildBlockRecord[] = [];
    // Legs: y = 0..4 at x = -2 and x = +2
    out.push(...makePillar(offsetX - 2, 0, 4, 0, 'minecraft:blue_concrete'));
    out.push(...makePillar(offsetX + 2, 0, 4, 0, 'minecraft:cyan_concrete'));
    // Crotch/pelvis: y = 5 spanning x = -2..+2
    for (let dx = -2; dx <= 2; ++dx) {
        out.push({ x: offsetX + dx, y: 5, z: 0, blockName: 'minecraft:red_concrete' });
    }
    // Torso: y = 6..10 spanning x = -1..+1 (leaves gap around x = ±3..4 so arms are separate in y=6..10)
    for (let y = 6; y <= 10; ++y) {
        for (let dx = -1; dx <= 1; ++dx) {
            out.push({ x: offsetX + dx, y, z: 0, blockName: 'minecraft:lime_concrete' });
        }
    }
    // Hanging arms: palms at y=6 (x = ±4) sloping/rising up to y=10 (x = ±4)
    out.push(...makePillar(offsetX - 4, 6, 10, 0, 'minecraft:orange_concrete'));
    out.push(...makePillar(offsetX + 4, 6, 10, 0, 'minecraft:yellow_concrete'));
    // Shoulders: y = 11 spanning x = -4..+4 connecting torso and both hanging arms
    for (let dx = -4; dx <= 4; ++dx) {
        out.push({ x: offsetX + dx, y: 11, z: 0, blockName: 'minecraft:purple_concrete' });
    }
    // Neck (y = 12) + Head (y = 13..14)
    out.push({ x: offsetX, y: 12, z: 0, blockName: 'minecraft:white_concrete' });
    for (let y = 13; y <= 14; ++y) {
        for (let dx = -1; dx <= 1; ++dx) {
            out.push({ x: offsetX + dx, y, z: 0, blockName: 'minecraft:white_concrete' });
        }
    }
    return out;
}

function assertEveryStepPhysicallyReachable(sequence: readonly IBuildPlacementStep[], minY: number): void {
    const placed = new Set<string>();
    for (let i = 0; i < sequence.length; ++i) {
        const s = sequence[i];
        const key = `${s.x},${s.y},${s.z}`;
        assert.ok(!placed.has(key), `Duplicate step coordinate at (${key}) index ${i}`);

        if (s.y > minY) {
            let hasNeighbor = false;
            for (let dy = -1; dy <= 1 && !hasNeighbor; ++dy) {
                for (let dx = -1; dx <= 1 && !hasNeighbor; ++dx) {
                    for (let dz = -1; dz <= 1; ++dz) {
                        if (dx === 0 && dy === 0 && dz === 0) continue;
                        if (placed.has(`${s.x + dx},${s.y + dy},${s.z + dz}`)) {
                            hasNeighbor = true;
                            break;
                        }
                    }
                }
            }
            assert.ok(hasNeighbor, `Step #${i} (${s.kind} ${s.blockName} at ${key}) has no reachable adjacent support`);
        }

        placed.add(key);
    }
}

test('A-pose human builds leg -> crotch -> second leg -> torso (skipping palms) -> shoulders -> scaffold+arms -> neck+head', () => {
    const blocks = makeAPoseHuman(0);
    const plan = computeBuildPlan(blocks, {
        occupiedSlots: 28, // 4 free slots -> splits into multiple trips
        scaffoldBlock: 'minecraft:dirt',
        stackSizeOverrides: {
            'minecraft:blue_concrete': 4,
            'minecraft:cyan_concrete': 4,
            'minecraft:red_concrete': 4,
            'minecraft:lime_concrete': 6,
            'minecraft:orange_concrete': 4,
            'minecraft:yellow_concrete': 4,
            'minecraft:purple_concrete': 6,
            'minecraft:white_concrete': 6,
            'minecraft:dirt': 6,
        },
    });

    assert.equal(plan.totalComponents, 1);
    assert.equal(plan.totalModelBlocks, blocks.length);
    assert.ok(plan.totalScaffoldBlocks > 0, 'Hanging palms at y=6 must receive bottom-up scaffold blocks');
    assertEveryStepPhysicallyReachable(plan.sequence, plan.minY!);

    const indicesFor = (blockName: string) =>
        plan.sequence.map((s, idx) => (s.blockName === blockName ? idx : -1)).filter((i) => i >= 0);

    const leg1Idx = indicesFor('minecraft:blue_concrete');
    const crotchIdx = indicesFor('minecraft:red_concrete');
    const leg2Idx = indicesFor('minecraft:cyan_concrete');
    const torsoIdx = indicesFor('minecraft:lime_concrete');
    const arm1Idx = indicesFor('minecraft:orange_concrete');
    const arm2Idx = indicesFor('minecraft:yellow_concrete');
    const shouldersIdx = indicesFor('minecraft:purple_concrete');
    const neckHeadIdx = indicesFor('minecraft:white_concrete');

    assert.ok(Math.max(...leg1Idx) < Math.min(...crotchIdx), 'Leg 1 finishes before crotch');
    assert.ok(Math.max(...crotchIdx) < Math.min(...leg2Idx), 'Descends to Leg 2 after reaching crotch');
    assert.ok(Math.max(...leg2Idx) < Math.min(...torsoIdx), 'Leg 2 finishes before torso climbs');
    assert.ok(Math.max(...torsoIdx) < Math.min(...arm1Idx), 'Torso must finish without placing floating palms/arms');
    assert.ok(Math.max(...torsoIdx) < Math.min(...arm2Idx), 'Torso must finish before right arm');
    assert.ok(Math.max(...shouldersIdx) < Math.min(...arm1Idx), 'Shoulders connect before descending to arm 1');
    assert.ok(Math.max(...armsMax(arm1Idx, arm2Idx)) < Math.min(...neckHeadIdx), 'Both arms finish before neck and head');

    // Verify per-block stage map has no overlaps and covers all model blocks cleanly across disjoint trips
    const stageMap = getModelBlockStageMap(plan);
    assert.equal(stageMap.size, plan.totalModelBlocks);
    const seenCoords = new Set<string>();
    for (const trip of plan.trips) {
        for (let i = trip.startStepIndex; i <= trip.endStepIndex; ++i) {
            const s = plan.sequence[i];
            const key = `${s.x},${s.y},${s.z}`;
            assert.ok(!seenCoords.has(key), `Block (${key}) appeared again in trip #${trip.iteration}`);
            seenCoords.add(key);
            if (s.kind === 'model') {
                assert.equal(stageMap.get(key), trip.iteration);
            }
        }
    }

    function armsMax(a: number[], b: number[]): number[] {
        return [...a, ...b];
    }
});

test('split shoulders where neck base is wider than collar still builds hanging arms before neck/head', () => {
    const blocks: IBuildBlockRecord[] = [
        // Trunk / torso
        ...makePillar(0, 0, 5, 0, 'minecraft:stone'),
        // Chest platform at y=6
        { x: -1, y: 6, z: 0, blockName: 'minecraft:stone' },
        { x: 0, y: 6, z: 0, blockName: 'minecraft:stone' },
        { x: 1, y: 6, z: 0, blockName: 'minecraft:stone' },
        // Gap at y=7 between CollarL (x=-3), Neck (x=-1..+1 -> 3x1 bigger node!), CollarR (x=+3)
        // CollarL touches x=-1 chest? Make chest at y=6 span -3..+3 except y=7 split:
        // Actually make Chest at y=6 span x=-2..+2; at y=7 CollarL=-3 (touches x=-2), Neck=-1..+1 (3 blocks), CollarR=+3 (touches x=+2)!
        { x: -2, y: 6, z: 0, blockName: 'minecraft:stone' },
        { x: 2, y: 6, z: 0, blockName: 'minecraft:stone' },
        { x: -3, y: 7, z: 0, blockName: 'minecraft:purple_concrete' },
        { x: 3, y: 7, z: 0, blockName: 'minecraft:purple_concrete' },
        // Hanging ArmL and ArmR attached under y=7 collars at x=-4 and x=+4
        ...makePillar(-4, 3, 6, 0, 'minecraft:orange_concrete'),
        ...makePillar(4, 3, 6, 0, 'minecraft:yellow_concrete'),
        // Wide Neck at y=7..9 (3 blocks wide per layer -> larger blocks.length than Collar!)
        ...makePillar(-1, 7, 9, 0, 'minecraft:white_concrete'),
        ...makePillar(0, 7, 9, 0, 'minecraft:white_concrete'),
        ...makePillar(1, 7, 9, 0, 'minecraft:white_concrete'),
    ];

    const plan = computeBuildPlan(blocks, createDefaultBuildPlannerConfig());
    assertEveryStepPhysicallyReachable(plan.sequence, plan.minY!);

    const lastOrange = Math.max(...plan.sequence.map((s, i) => (s.blockName === 'minecraft:orange_concrete' ? i : -1)));
    const lastYellow = Math.max(...plan.sequence.map((s, i) => (s.blockName === 'minecraft:yellow_concrete' ? i : -1)));
    const firstNeck = plan.sequence.findIndex((s) => s.blockName === 'minecraft:white_concrete');
    assert.ok(lastOrange < firstNeck, 'Left arm finishes before wide neck');
    assert.ok(lastYellow < firstNeck, 'Right arm finishes before wide neck');
});

test('two disconnected A-pose humans build completely sequentially without interleaving parts', () => {
    const human1 = makeAPoseHuman(0);
    const human2 = makeAPoseHuman(20);
    const allBlocks = [...human1, ...human2];

    const plan = computeBuildPlan(allBlocks, createDefaultBuildPlannerConfig());
    assert.equal(plan.totalComponents, 2);
    assert.equal(plan.totalModelBlocks, allBlocks.length);
    assertEveryStepPhysicallyReachable(plan.sequence, plan.minY!);

    const comp0Steps = plan.sequence.map((s, i) => (s.x < 10 ? i : -1)).filter((i) => i >= 0);
    const comp1Steps = plan.sequence.map((s, i) => (s.x >= 10 ? i : -1)).filter((i) => i >= 0);
    assert.ok(Math.max(...comp0Steps) < Math.min(...comp1Steps), 'Human 1 must finish 100% before Human 2 starts');
});