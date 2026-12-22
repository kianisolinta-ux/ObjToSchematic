jest.mock('../res/minecraft/atlases/blocks.atlas', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const path = require('path');
    return fs.readFileSync(path.join(__dirname, '../res/minecraft/atlases/blocks.atlas'), 'utf8');
});

import { PALETTE_ALL_RELEASE } from '../res/palettes/all';
import {
    isFlammableMinecraftBlock,
    PALETTE_SLAB_STAIR_FLAMMABLE,
    PALETTE_SLAB_STAIR_NON_FLAMMABLE,
} from '../res/palettes/flammability';
import { Atlas } from '../src/atlas';
import { BlockMesh } from '../src/block_mesh';
import { ChunkedBufferGenerator } from '../src/buffer';
import { evaluateBlockColorChartMatch } from '../src/color_chart_helpers';
import { executeAssignBlocksNode } from '../src/experimental_pipeline';
import { rotateBlockNameFacingY } from '../src/exporters/litematic_transform';
import { GeometryTemplates } from '../src/geometry';
import { MaterialMap, MaterialType, Mesh, Tri } from '../src/mesh';
import {
    areVoxeliserAndAssignCompatible,
    buildSlabStairFamilies,
    classifySubVoxelShape,
    coerceBlockSelectionForVoxeliser,
    coerceVoxeliserForBlockSelection,
    formatSlabBlockName,
    formatStairBlockName,
    getAllOpaqueFullAtlasBlocks,
    getBlockRenderBoxes,
    getCanonicalMaskForShape,
    isSlabOrStairBlockName,
    OCTANT_MASK_BOTTOM,
    OCTANT_MASK_FULL,
    OCTANT_MASK_TOP,
    parseSlabState,
    parseStairState,
    resolveMinecraftStairShape,
    selectBestSlabStairBlock,
    STAIR_FACINGS,
    STAIR_HALVES,
    STAIR_SHAPES,
    TStairFacing,
    TStairHalf,
} from '../src/slab_stair';
import { ColourSpace, UV } from '../src/util';
import { Vector3 } from '../src/vector';
import { connectThinDisconnectedVoxels } from '../src/voxel_connect';
import { VoxelMesh } from '../src/voxel_mesh';
import { VoxeliserFactory } from '../src/voxelisers/voxelisers';
import { AssignParams } from '../src/worker_types';

function makeAssignParams(
    algo: AssignParams.Input['blockSelectionAlgorithm'],
    overrides?: Partial<AssignParams.Input>,
): AssignParams.Input {
    return {
        textureAtlas: 'mc-26.4.1',
        blockPalette: [],
        blockSelectionAlgorithm: algo,
        dichromeToneBias: 0,
        dithering: 'off',
        ditheringMagnitude: 0,
        blockFilter: false,
        blockFilterThreshold: 0,
        colourSpace: ColourSpace.RGB,
        fallable: 'do-nothing',
        resolution: 256,
        calculateLighting: false,
        lightThreshold: 8,
        lightingPlacement: 'ordered',
        lightingScope: 'darkness',
        lightingLightBlock: 'auto',
        contextualAveraging: false,
        errorWeight: 0,
        ...overrides,
    };
}

function buildTestMesh(
    triVerts: ReadonlyArray<readonly [Vector3, Vector3, Vector3]>,
    colour = { r: 0.68, g: 0.48, b: 0.27, a: 1.0 },
): Mesh {
    const vertices: Vector3[] = [];
    const normals: Vector3[] = [];
    const uvs: UV[] = [];
    const tris: Tri[] = [];
    for (let i = 0; i < triVerts.length; ++i) {
        const [a, b, c] = triVerts[i];
        const base = i * 3;
        vertices.push(a, b, c);
        const n = Vector3.cross(Vector3.sub(b, a), Vector3.sub(c, a)).normalise();
        normals.push(n, n, n);
        uvs.push(new UV(0, 0), new UV(1, 0), new UV(1, 1));
        tris.push({
            positionIndices: { x: base, y: base + 1, z: base + 2 },
            normalIndices: { x: base, y: base + 1, z: base + 2 },
            texcoordIndices: { x: base, y: base + 1, z: base + 2 },
            material: 'wood',
        });
    }
    const materials: MaterialMap = new Map([
        ['wood', {
            type: MaterialType.solid,
            colour,
            transparency: { type: 'UseAlpha', alpha: 1.0 },
            needsAttention: false,
            canBeTextured: false,
        }],
    ]);
    return new Mesh(vertices, normals, uvs, tris, materials);
}

describe('Slab and stair detailed build pipeline', () => {
    test('buildSlabStairFamilies matches Minecraft 26.4.1 full blocks with slabs and stairs without duplicates', () => {
        const atlas = Atlas.load('mc-26.4.1');
        expect(atlas).toBeDefined();
        const families = buildSlabStairFamilies(atlas!);
        expect(families.length).toBeGreaterThanOrEqual(90);
        const oak = families.find((f) => f.key === 'minecraft:oak_planks');
        expect(oak?.slabId).toBe('minecraft:oak_slab');
        expect(oak?.stairId).toBe('minecraft:oak_stairs');
        const stone = families.find((f) => f.key === 'minecraft:stone');
        expect(stone?.slabId).toBe('minecraft:stone_slab');
        expect(stone?.stairId).toBe('minecraft:stone_stairs');
        expect(families.every((f) => !f.slabId?.includes('waxed_'))).toBe(true);
        expect(families.every((f) => !f.stairId?.includes('waxed_'))).toBe(true);
    });

    test('classifySubVoxelShape recovers full, both slabs, and all 8 straight stair orientations exactly', () => {
        expect(classifySubVoxelShape(OCTANT_MASK_FULL).kind).toBe('full');
        expect(classifySubVoxelShape(OCTANT_MASK_BOTTOM).kind).toBe('slab_bottom');
        expect(classifySubVoxelShape(OCTANT_MASK_TOP).kind).toBe('slab_top');

        const facings: TStairFacing[] = ['north', 'south', 'east', 'west'];
        const halves: TStairHalf[] = ['bottom', 'top'];
        for (const half of halves) {
            for (const facing of facings) {
                const mask = getCanonicalMaskForShape('stair', facing, half);
                const cls = classifySubVoxelShape(mask);
                expect(cls.kind).toBe('stair');
                expect(cls.half).toBe(half);
                expect(cls.facing).toBe(facing);
                expect(cls.iou).toBe(1);
            }
        }

        expect(classifySubVoxelShape(0b00000001).kind).toBe('slab_bottom');
        expect(classifySubVoxelShape(0b00000100).kind).toBe('slab_top');
    });

    test('SlabStairVoxeliser records 8-bit sub-voxel masks and assigns slab/stair blockstates', () => {
        const mesh = buildTestMesh([
            [new Vector3(-1, -0.25, -1), new Vector3(1, -0.25, -1), new Vector3(1, -0.25, 1)],
            [new Vector3(-1, -0.25, -1), new Vector3(1, -0.25, 1), new Vector3(-1, -0.25, 1)],
        ], { r: 0.65, g: 0.50, b: 0.30, a: 1.0 });

        const vox = VoxeliserFactory.GetVoxeliser('slab-stair');
        const voxelMesh = vox.voxelise(mesh, {
            voxeliser: 'slab-stair',
            size: 5,
            constraintAxis: 'x',
            voxelOverlapRule: 'average',
            useMultisampleColouring: false,
            enableAmbientOcclusion: false,
        });

        expect(voxelMesh.getVoxelCount()).toBeGreaterThan(0);
        expect(voxelMesh.hasSubVoxelData()).toBe(true);

        const blockMesh = BlockMesh.createFromVoxelMesh(voxelMesh, makeAssignParams('slab-stair'));
        const blocks = blockMesh.getBlocks();
        expect(blocks.length).toBeGreaterThan(0);
        expect(blocks.every((b) => typeof b.blockInfo.name === 'string')).toBe(true);
    });

    test('Strict compatibility is enforced bidirectionally in BlockMesh, experimental pipeline, and helpers', () => {
        expect(areVoxeliserAndAssignCompatible('slab-stair', 'slab-stair')).toBe(true);
        expect(areVoxeliserAndAssignCompatible('bvh-ray', 'nearest-color')).toBe(true);
        expect(areVoxeliserAndAssignCompatible('slab-stair', 'nearest-color')).toBe(false);
        expect(areVoxeliserAndAssignCompatible('bvh-ray', 'slab-stair')).toBe(false);
        expect(coerceBlockSelectionForVoxeliser('slab-stair', 'ciede2000')).toBe('slab-stair');
        expect(coerceBlockSelectionForVoxeliser('bvh-ray', 'slab-stair', 'ciede2000')).toBe('ciede2000');
        expect(coerceVoxeliserForBlockSelection('slab-stair', 'bvh-ray')).toBe('slab-stair');
        expect(coerceVoxeliserForBlockSelection('nearest-color', 'slab-stair', 'hybrid-sat-ray')).toBe('hybrid-sat-ray');

        const standardVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        standardVM.addVoxelAtCoords(0, 0, 0, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
        expect(() => {
            BlockMesh.createFromVoxelMesh(standardVM, makeAssignParams('slab-stair'));
        }).toThrow();

        const subVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        subVM.addVoxelAtCoords(0, 0, 0, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
        subVM.setSubVoxelMaskAtCoords(0, 0, 0, OCTANT_MASK_BOTTOM);
        expect(() => {
            BlockMesh.createFromVoxelMesh(subVM, makeAssignParams('nearest-color'));
        }).toThrow();
        expect(() => {
            executeAssignBlocksNode(subVM, {
                blockSelectionAlgorithm: 'nearest-color',
                palettePreset: 'all',
                dichromeDarkBlock: 'minecraft:black_concrete',
                dichromeLightBlock: 'minecraft:white_concrete',
                dichromeToneBias: 0,
                dithering: 'off',
                ditheringMagnitude: 0,
                blockFilter: false,
                blockFilterThreshold: 0,
                fallable: 'do-nothing',
                colourAccuracy: 8,
                calculateLighting: false,
                lightThreshold: 8,
                lightingPlacement: 'ordered',
                lightingScope: 'darkness',
                lightingLightBlock: 'auto',
                contextualAveraging: false,
                errorWeight: 0,
                brightnessOffset: 0,
                saturationOffset: 0,
                contrastOffset: 0,
                temperatureOffset: 0,
                colourStyle: 'none',
                colourStyleStrength: 0,
                materialFilter: 'all',
                maxBlockTypes: 0,
            });
        }).toThrow();
    });

    test('Slab/stair lighting never places torches on slabs/stairs and never replaces them with emissive blocks', () => {
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        for (let x = -2; x <= 2; ++x) {
            for (let z = -2; z <= 2; ++z) {
                vm.addVoxelAtCoords(x, 0, z, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
                vm.setSubVoxelMaskAtCoords(x, 0, z, (x === 0 && z === 0) ? OCTANT_MASK_FULL : OCTANT_MASK_BOTTOM);
                vm.addVoxelAtCoords(x, 3, z, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
                vm.setSubVoxelMaskAtCoords(x, 3, z, OCTANT_MASK_FULL);
            }
        }
        vm.addVoxelAtCoords(1, 1, 0, { r: 0.6, g: 0.4, b: 0.2, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(1, 1, 0, getCanonicalMaskForShape('stair', 'east', 'bottom'));

        const torchMesh = BlockMesh.createFromVoxelMesh(vm, makeAssignParams('slab-stair', {
            calculateLighting: true,
            lightThreshold: 12,
            lightingScope: 'all_surface',
            lightingLightBlock: 'minecraft:torch',
        }));

        for (const blk of torchMesh.getBlocks()) {
            const name = blk.blockInfo.name;
            if (name === 'minecraft:torch') {
                const below = torchMesh.getBlockAt(new Vector3(blk.voxel.position.x, blk.voxel.position.y - 1, blk.voxel.position.z));
                if (below) {
                    expect(isSlabOrStairBlockName(below.blockInfo.name)).toBe(false);
                }
            } else if (name.startsWith('minecraft:wall_torch[facing=')) {
                const facing = name.slice('minecraft:wall_torch[facing='.length, -1);
                const dx = facing === 'east' ? -1 : facing === 'west' ? 1 : 0;
                const dz = facing === 'south' ? -1 : facing === 'north' ? 1 : 0;
                const support = torchMesh.getBlockAt(new Vector3(blk.voxel.position.x + dx, blk.voxel.position.y, blk.voxel.position.z + dz));
                if (support) {
                    expect(isSlabOrStairBlockName(support.blockInfo.name)).toBe(false);
                }
            }
        }

        const emissiveMesh = BlockMesh.createFromVoxelMesh(vm, makeAssignParams('slab-stair', {
            calculateLighting: true,
            lightThreshold: 12,
            lightingScope: 'all_surface',
            lightingLightBlock: 'minecraft:glowstone',
        }));

        const stairCell = emissiveMesh.getBlockAt(new Vector3(1, 1, 0));
        const slabCell = emissiveMesh.getBlockAt(new Vector3(-1, 0, 0));
        if (stairCell && isSlabOrStairBlockName(stairCell.blockInfo.name)) {
            expect(emissiveMesh.setSpecificEmissiveBlock(new Vector3(1, 1, 0), 'minecraft:glowstone')).toBe(false);
            expect(emissiveMesh.setLightBlock(new Vector3(1, 1, 0), 'minecraft:torch').placed).toBe(false);
            expect(emissiveMesh.isTransparentBlock(stairCell)).toBe(true);
        }
        if (slabCell && isSlabOrStairBlockName(slabCell.blockInfo.name)) {
            expect(emissiveMesh.setSpecificEmissiveBlock(new Vector3(-1, 0, 0), 'minecraft:glowstone')).toBe(false);
            expect(emissiveMesh.isTransparentBlock(slabCell)).toBe(true);
        }
    });

    test('Real 3D slab/stair render boxes and Litematica facing rotation work accurately', () => {
        const bottomSlabName = formatSlabBlockName('minecraft:oak_slab', 'bottom');
        const topSlabName = formatSlabBlockName('minecraft:oak_slab', 'top');
        const eastStairName = formatStairBlockName('minecraft:oak_stairs', 'east', 'bottom');

        const bBoxes = getBlockRenderBoxes(bottomSlabName);
        expect(bBoxes).toHaveLength(1);
        expect(bBoxes[0].minY).toBe(-0.5);
        expect(bBoxes[0].maxY).toBe(0.0);

        const tBoxes = getBlockRenderBoxes(topSlabName);
        expect(tBoxes).toHaveLength(1);
        expect(tBoxes[0].minY).toBe(0.0);
        expect(tBoxes[0].maxY).toBe(0.5);

        const sBoxes = getBlockRenderBoxes(eastStairName);
        expect(sBoxes).toHaveLength(2);
        expect(sBoxes[1].minX).toBe(0.0);
        expect(sBoxes[1].maxX).toBe(0.5);

        expect(rotateBlockNameFacingY(eastStairName, 90)).toBe('minecraft:oak_stairs[facing=south,half=bottom,shape=straight]');
        expect(rotateBlockNameFacingY(eastStairName, 180)).toBe('minecraft:oak_stairs[facing=west,half=bottom,shape=straight]');
        expect(rotateBlockNameFacingY(eastStairName, 270)).toBe('minecraft:oak_stairs[facing=north,half=bottom,shape=straight]');

        expect(parseSlabState(bottomSlabName)?.type).toBe('bottom');
        expect(parseSlabState(topSlabName)?.type).toBe('top');
        expect(parseStairState(eastStairName)?.facing).toBe('east');

        // Verify direct multi-box chunk expansion with explicit slab & stair blockInfo
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        vm.addVoxelAtCoords(0, 0, 0, { r: 0.65, g: 0.48, b: 0.28, a: 1.0 });
        vm.addVoxelAtCoords(1, 0, 0, { r: 0.65, g: 0.48, b: 0.28, a: 1.0 });
        vm.addVoxelAtCoords(2, 0, 0, { r: 0.65, g: 0.48, b: 0.28, a: 1.0 });

        const bm = BlockMesh.createFromBlockRecords([
            { x: 0, y: 0, z: 0, blockName: 'minecraft:stone' },
            { x: 1, y: 0, z: 0, blockName: bottomSlabName },
            { x: 2, y: 0, z: 0, blockName: eastStairName },
        ], 'mc-26.4.1');
        const chunk = ChunkedBufferGenerator.fromBlockMesh(bm, 0);
        expect(chunk.numElements).toBe(4 * 36);
        expect(chunk.buffer.position.data.length).toBe(4 * 72);
        expect(chunk.buffer.texcoord.data.length).toBe(4 * 48);

        // Verify perceptual selector works cleanly with mock or real atlas families
        const atlas = Atlas.load('mc-26.4.1')!;
        const families = buildSlabStairFamilies(atlas);
        if (families.some((f) => f.slabId)) {
            const pick = selectBestSlabStairBlock({ r: 0.72, g: 0.35, b: 0.22, a: 1.0 }, OCTANT_MASK_BOTTOM, families);
            expect(parseSlabState(pick.blockName)?.type).toBe('bottom');
        }
        void vm;
    });

    test('Voxel mesh buffer renders true slab, 2-box stair, and full-block relief when sub-voxel data is present', () => {
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        vm.addVoxelAtCoords(0, 0, 0, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(0, 0, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(1, 0, 0, { r: 0.65, g: 0.48, b: 0.28, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(1, 0, 0, OCTANT_MASK_BOTTOM);
        vm.addVoxelAtCoords(2, 0, 0, { r: 0.72, g: 0.40, b: 0.30, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(2, 0, 0, getCanonicalMaskForShape('stair', 'east', 'bottom'));

        const chunk = ChunkedBufferGenerator.fromVoxelMesh(vm, { enableAmbientOcclusion: false, desiredHeight: 5 }, 0);
        // 1 full (1 box) + 1 bottom slab (1 box) + 1 stair (2 boxes) = 4 boxes
        expect(chunk.numElements).toBe(4 * 36);
        expect(chunk.buffer.position.data.length).toBe(4 * 72);
        expect(chunk.buffer.texcoord.data.length).toBe(4 * 48);

        // Box 1 (at x=1) is a bottom slab: Y bounds must span [-0.5, 0.0]
        let slabMinY = Infinity;
        let slabMaxY = -Infinity;
        for (let v = 0; v < 24; ++v) {
            const y = chunk.buffer.position.data[1 * 72 + v * 3 + 1];
            slabMinY = Math.min(slabMinY, y);
            slabMaxY = Math.max(slabMaxY, y);
        }
        expect(slabMinY).toBeCloseTo(-0.5, 5);
        expect(slabMaxY).toBeCloseTo(0.0, 5);

        // Boxes 2 & 3 (at x=2) form an east-facing bottom stair L-shape
        let stepMinX = Infinity;
        let stepMaxX = -Infinity;
        let stepMinY = Infinity;
        let stepMaxY = -Infinity;
        for (let v = 0; v < 24; ++v) {
            const x = chunk.buffer.position.data[3 * 72 + v * 3 + 0];
            const y = chunk.buffer.position.data[3 * 72 + v * 3 + 1];
            stepMinX = Math.min(stepMinX, x);
            stepMaxX = Math.max(stepMaxX, x);
            stepMinY = Math.min(stepMinY, y);
            stepMaxY = Math.max(stepMaxY, y);
        }
        expect(stepMinX).toBeCloseTo(2.0, 5);
        expect(stepMaxX).toBeCloseTo(2.5, 5);
        expect(stepMinY).toBeCloseTo(0.0, 5);
        expect(stepMaxY).toBeCloseTo(0.5, 5);
    });

    test('Default full palette unlocks all 26.4.1 families, matches Color Chart Compare, and falls back on full-block colour gaps', () => {
        const atlas = Atlas.load('mc-26.4.1')!;
        const families = buildSlabStairFamilies(atlas);
        expect(families.length).toBeGreaterThanOrEqual(100);
        expect(families.some((f) => f.key === 'minecraft:cherry_planks')).toBe(true);
        expect(families.some((f) => f.key === 'minecraft:packed_ice_bricks')).toBe(true);
        expect(families.some((f) => f.key === 'minecraft:resin_bricks')).toBe(true);
        expect(families.some((f) => f.key === 'minecraft:cinnabar')).toBe(true);

        const opaqueFull = getAllOpaqueFullAtlasBlocks(atlas);
        expect(opaqueFull.length).toBeGreaterThan(380);
        expect(opaqueFull.every((b) => !b.name.endsWith('_slab_double'))).toBe(true);

        // Full-block cell with vivid lime green (huge gap in slab/stair families) uses opaque full block fallback
        const limeColour = { r: 0.25, g: 0.78, b: 0.15, a: 1.0 };
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        vm.addVoxelAtCoords(0, 0, 0, limeColour);
        vm.setSubVoxelMaskAtCoords(0, 0, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(1, 0, 0, limeColour);
        vm.setSubVoxelMaskAtCoords(1, 0, 0, OCTANT_MASK_BOTTOM);
        vm.addVoxelAtCoords(2, 0, 0, { r: 0.89, g: 0.70, b: 0.68, a: 1.0 }); // cherry planks skin/pink tone
        vm.setSubVoxelMaskAtCoords(2, 0, 0, OCTANT_MASK_BOTTOM);

        const bm = BlockMesh.createFromVoxelMesh(vm, makeAssignParams('slab-stair', {
            blockPalette: PALETTE_ALL_RELEASE.slice(),
            contextualAveraging: true,
        }));

        const fullBlock = bm.getBlockAt(new Vector3(0, 0, 0))!;
        const limeEval = evaluateBlockColorChartMatch(limeColour, fullBlock.blockInfo, true, bm.getBlockInspectMeta(new Vector3(0, 0, 0).hash())?.faceVisibility);
        expect(limeEval.comparison.deltaE00).toBeLessThan(10);
        expect(isSlabOrStairBlockName(fullBlock.blockInfo.name)).toBe(false);

        // Partial slab cell strictly keeps a valid Minecraft bottom slab
        const slabBlock = bm.getBlockAt(new Vector3(1, 0, 0))!;
        expect(parseSlabState(slabBlock.blockInfo.name)?.type).toBe('bottom');

        // Cherry planks slab must NOT be dropped by PALETTE_ALL_RELEASE
        const pinkSlab = bm.getBlockAt(new Vector3(2, 0, 0))!;
        expect(pinkSlab.blockInfo.name).toBe('minecraft:cherry_slab[type=bottom]');

        // Direct selector rawScore matches evaluateBlockColorChartMatch identically
        const directPick = selectBestSlabStairBlock(limeColour, OCTANT_MASK_FULL, families, {
            contextualAveraging: false,
            fallbackFullBlocks: opaqueFull,
        });
        const directEval = evaluateBlockColorChartMatch(limeColour, directPick.blockInfo, false);
        expect(directPick.rawScore).toBeCloseTo(directEval.comparison.rawScore, 6);

        // Also check contextualAveraging=true parity with multi-face blocks
        const familyKeySet = new Set(families.map((f) => f.key));
        const brownColour = { r: 0.45, g: 0.34, b: 0.22, a: 1.0 };
        const ctxPick = selectBestSlabStairBlock(brownColour, OCTANT_MASK_FULL, families, {
            contextualAveraging: true,
            faceVisibility: 0b001111,
            fallbackFullBlocks: opaqueFull,
            familyKeySet,
        });
        const ctxEval = evaluateBlockColorChartMatch(brownColour, ctxPick.blockInfo, true, 0b001111);
        expect(ctxPick.rawScore).toBeCloseTo(ctxEval.comparison.rawScore, 4);
    });

    test('connectThinDisconnectedVoxels stitches broken whiskers and diagonal floating beads face-to-face', () => {
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        // Main cat head (3x3x3 = 27 voxels centered around origin)
        for (let x = -1; x <= 1; ++x) {
            for (let y = -1; y <= 1; ++y) {
                for (let z = -1; z <= 1; ++z) {
                    vm.addVoxelAtCoords(x, y, z, { r: 0.8, g: 0.7, b: 0.6, a: 1.0 });
                }
            }
        }
        // Broken whisker with empty-cell gaps along +X
        vm.addVoxelAtCoords(3, 0, 0, { r: 1.0, g: 1.0, b: 1.0, a: 1.0 });
        vm.addVoxelAtCoords(5, 1, 0, { r: 1.0, g: 1.0, b: 1.0, a: 1.0 });
        // Corner-only diagonal floating whisker along -X
        vm.addVoxelAtCoords(-2, 1, 0, { r: 1.0, g: 1.0, b: 1.0, a: 1.0 });
        vm.addVoxelAtCoords(-3, 2, 0, { r: 1.0, g: 1.0, b: 1.0, a: 1.0 });

        const added = connectThinDisconnectedVoxels(vm);
        expect(added).toBeGreaterThanOrEqual(4);

        // Every voxel must now form a SINGLE 6-connected (face-to-face) component
        const all = vm.getVoxels();
        const visited = new Set<number>();
        const stack = [all[0].position];
        visited.add(VoxelMesh.hashCoords(all[0].position.x, all[0].position.y, all[0].position.z));
        const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        while (stack.length > 0) {
            const p = stack.pop()!;
            for (const [dx, dy, dz] of dirs) {
                const nx = p.x + dx;
                const ny = p.y + dy;
                const nz = p.z + dz;
                const h = VoxelMesh.hashCoords(nx, ny, nz);
                if (!visited.has(h) && vm.isVoxelAtCoords(nx, ny, nz)) {
                    visited.add(h);
                    stack.push(new Vector3(nx, ny, nz));
                }
            }
        }
        expect(visited.size).toBe(all.length);
    });

    test('Sub-voxel ambient occlusion never leaks zero/stale values to slabs or stairs and preserves corner UVs', () => {
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: true });
        // Slab FIRST (previously got all 0.0 = pitch black!)
        vm.addVoxelAtCoords(0, 0, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(0, 0, 0, OCTANT_MASK_BOTTOM);
        // Full cube with occluded full-cube neighbours
        vm.addVoxelAtCoords(2, 0, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(2, 0, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(3, 1, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(3, 1, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(2, 1, 1, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(2, 1, 1, OCTANT_MASK_FULL);
        // Stair AFTER the occluded full cube (previously inherited stale dark AO!)
        vm.addVoxelAtCoords(5, 0, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(5, 0, 0, getCanonicalMaskForShape('stair', 'east', 'bottom'));
        // Full cube adjacent ONLY to a slab (should cast soft contact AO, never harsh black)
        vm.addVoxelAtCoords(10, 0, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(10, 0, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(11, 1, 0, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(11, 1, 0, OCTANT_MASK_BOTTOM);
        vm.addVoxelAtCoords(10, 1, 1, { r: 0.7, g: 0.7, b: 0.7, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(10, 1, 1, OCTANT_MASK_BOTTOM);
        vm.calculateNeighbours();

        const chunk = ChunkedBufferGenerator.fromVoxelMesh(vm, { enableAmbientOcclusion: true, desiredHeight: 10 }, 0);
        const occ = chunk.buffer.occlusion.data;
        const uv = chunk.buffer.texcoord.data;
        const expectedUv = GeometryTemplates.getBoxBufferData(new Vector3(0, 0, 0)).custom.texcoord;

        // Box 0: leading slab must be strictly 1.0 everywhere
        for (let i = 0; i < 96; ++i) {
            expect(occ[i]).toBe(1.0);
        }

        // Box 1: full cube with full-cube neighbours has dark AO (< 0.9)
        let fullMinOcc = 1.0;
        for (let i = 0; i < 96; ++i) {
            fullMinOcc = Math.min(fullMinOcc, occ[96 + i]);
        }
        expect(fullMinOcc).toBeLessThan(0.9);

        // Boxes 4 & 5: stair following occluded full cube must be strictly 1.0 everywhere
        for (let b = 4; b <= 5; ++b) {
            for (let i = 0; i < 96; ++i) {
                expect(occ[b * 96 + i]).toBe(1.0);
            }
        }

        // Box 6: full cube next only to slabs gets strictly softer AO than full-cube neighbours
        let softMinOcc = 1.0;
        for (let i = 0; i < 96; ++i) {
            softMinOcc = Math.min(softMinOcc, occ[6 * 96 + i]);
        }
        expect(softMinOcc).toBeGreaterThan(fullMinOcc);
        expect(softMinOcc).toBeGreaterThan(0.75);

        // Every box preserves exact cube texcoord order matching OcclusionManager
        const numBoxes = uv.length / 48;
        for (let b = 0; b < numBoxes; ++b) {
            for (let k = 0; k < 48; ++k) {
                expect(uv[b * 48 + k]).toBeCloseTo(expectedUv[k], 6);
            }
        }
    });

    test('All 40 stair states (straight, inner_left/right, outer_left/right) round-trip geometry, buffer expansion, and rotation', () => {
        const boxVolume = (b: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }) =>
            (b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ);
        const pop8 = (v: number) => {
            let c = 0;
            let x = v & 0xff;
            while (x !== 0) {
                x &= x - 1;
                ++c;
            }
            return c;
        };

        for (const half of STAIR_HALVES) {
            for (const facing of STAIR_FACINGS) {
                for (const shape of STAIR_SHAPES) {
                    const mask = getCanonicalMaskForShape('stair', facing, half, shape);
                    const cls = classifySubVoxelShape(mask);
                    expect(cls.kind).toBe('stair');
                    expect(cls.half).toBe(half);
                    expect(cls.iou).toBe(1);
                    // Inner/outer corner masks are symmetric between 2 (facing, shape) pairs;
                    // the classified canonical mask must match bit-for-bit.
                    expect(cls.canonicalMask).toBe(mask);

                    const name = formatStairBlockName('minecraft:oak_stairs', facing, half, shape);
                    const parsed = parseStairState(name);
                    expect(parsed?.facing).toBe(facing);
                    expect(parsed?.half).toBe(half);
                    expect(parsed?.shape).toBe(shape);

                    const boxes = getBlockRenderBoxes(name);
                    const totalVol = boxes.reduce((acc, b) => acc + boxVolume(b), 0);
                    if (shape === 'straight') {
                        expect(pop8(mask)).toBe(6);
                        expect(boxes).toHaveLength(2);
                        expect(totalVol).toBeCloseTo(6 / 8, 6);
                    } else if (shape === 'outer_left' || shape === 'outer_right') {
                        expect(pop8(mask)).toBe(5);
                        expect(boxes).toHaveLength(2);
                        expect(totalVol).toBeCloseTo(5 / 8, 6);
                    } else {
                        expect(pop8(mask)).toBe(7);
                        expect(boxes).toHaveLength(3);
                        expect(totalVol).toBeCloseTo(7 / 8, 6);
                    }
                }
            }
        }

        // Verify Y-rotation preserves inner/outer shape parity accurately
        expect(rotateBlockNameFacingY('minecraft:oak_stairs[facing=north,half=bottom,shape=inner_left]', 90))
            .toBe('minecraft:oak_stairs[facing=east,half=bottom,shape=inner_left]');
        expect(rotateBlockNameFacingY('minecraft:oak_stairs[facing=east,half=top,shape=outer_right]', 180))
            .toBe('minecraft:oak_stairs[facing=west,half=top,shape=outer_right]');
        expect(rotateBlockNameFacingY('minecraft:oak_stairs[facing=south,half=bottom,shape=inner_right]', 270))
            .toBe('minecraft:oak_stairs[facing=east,half=bottom,shape=inner_right]');

        // Verify 3-box inner corner & 2-box outer corner expansion in both voxel & block buffers
        const innerMask = getCanonicalMaskForShape('stair', 'east', 'bottom', 'inner_left');
        const outerMask = getCanonicalMaskForShape('stair', 'west', 'bottom', 'outer_right');
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: true });
        vm.addVoxelAtCoords(0, 0, 0, { r: 0.7, g: 0.5, b: 0.3, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(0, 0, 0, innerMask);
        vm.addVoxelAtCoords(3, 0, 0, { r: 0.7, g: 0.5, b: 0.3, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(3, 0, 0, outerMask);
        vm.calculateNeighbours();

        const vChunk = ChunkedBufferGenerator.fromVoxelMesh(vm, { enableAmbientOcclusion: true, desiredHeight: 5 }, 0);
        // 3 boxes (inner) + 2 boxes (outer) = 5 boxes
        expect(vChunk.numElements).toBe(5 * 36);
        for (let i = 0; i < 5 * 96; ++i) {
            expect(vChunk.buffer.occlusion.data[i]).toBe(1.0);
        }

        const bm = BlockMesh.createFromBlockRecords([
            { x: 0, y: 0, z: 0, blockName: 'minecraft:oak_stairs[facing=east,half=bottom,shape=inner_left]' },
            { x: 3, y: 0, z: 0, blockName: 'minecraft:oak_stairs[facing=west,half=bottom,shape=outer_right]' },
        ], 'mc-26.4.1');
        const bChunk = ChunkedBufferGenerator.fromBlockMesh(bm, 0);
        expect(bChunk.numElements).toBe(5 * 36);
        expect(bChunk.buffer.position.data.length).toBe(5 * 72);
    });

    test('Minecraft corner stair neighbor rules (1.1, 1.2, 1.3) and BlockMesh Pass 2 solver work faithfully', () => {
        const oakColour = { r: 0.65, g: 0.50, b: 0.30, a: 1.0 };

        // Rule 1.3: An isolated single stair is ALWAYS straight even if its raw octant mask is a corner
        const isolatedVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        isolatedVM.addVoxelAtCoords(0, 0, 0, oakColour);
        isolatedVM.setSubVoxelMaskAtCoords(0, 0, 0, getCanonicalMaskForShape('stair', 'east', 'bottom', 'inner_left'));
        const isolatedBM = BlockMesh.createFromVoxelMesh(isolatedVM, makeAssignParams('slab-stair'));
        expect(parseStairState(isolatedBM.getBlockAt(new Vector3(0, 0, 0))!.blockInfo.name)?.shape).toBe('straight');

        // Rule 1.1: Two side-by-side stairs facing the same direction stay straight
        const sideVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        sideVM.addVoxelAtCoords(0, 0, 0, oakColour);
        sideVM.setSubVoxelMaskAtCoords(0, 0, 0, getCanonicalMaskForShape('stair', 'north', 'bottom', 'straight'));
        sideVM.addVoxelAtCoords(1, 0, 0, oakColour);
        sideVM.setSubVoxelMaskAtCoords(1, 0, 0, getCanonicalMaskForShape('stair', 'north', 'bottom', 'straight'));
        const sideBM = BlockMesh.createFromVoxelMesh(sideVM, makeAssignParams('slab-stair'));
        expect(parseStairState(sideBM.getBlockAt(new Vector3(0, 0, 0))!.blockInfo.name)?.shape).toBe('straight');
        expect(parseStairState(sideBM.getBlockAt(new Vector3(1, 0, 0))!.blockInfo.name)?.shape).toBe('straight');

        // Rule 1.2 (inner): Straight north stair at (0,0,0) + inner corner mask at (1,0,0)
        // resolves to straight at (0,0,0) and inner_left (facing=east) at (1,0,0) — even though
        // the symmetric mask initially classifies as facing=north, shape=inner_right!
        const innerVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        innerVM.addVoxelAtCoords(0, 0, 0, oakColour);
        innerVM.setSubVoxelMaskAtCoords(0, 0, 0, getCanonicalMaskForShape('stair', 'north', 'bottom', 'straight'));
        innerVM.addVoxelAtCoords(1, 0, 0, oakColour);
        innerVM.setSubVoxelMaskAtCoords(1, 0, 0, getCanonicalMaskForShape('stair', 'east', 'bottom', 'inner_left'));
        const innerBM = BlockMesh.createFromVoxelMesh(innerVM, makeAssignParams('slab-stair'));
        const firstInner = parseStairState(innerBM.getBlockAt(new Vector3(0, 0, 0))!.blockInfo.name)!;
        const secondInner = parseStairState(innerBM.getBlockAt(new Vector3(1, 0, 0))!.blockInfo.name)!;
        expect(firstInner.facing).toBe('north');
        expect(firstInner.shape).toBe('straight');
        expect(secondInner.facing).toBe('east');
        expect(secondInner.shape).toBe('inner_left');

        // Rule 1.2 (outer): Straight north stair at (0,0,0) + outer corner mask at (1,0,0)
        // resolves to straight at (0,0,0) and outer_right (facing=west) at (1,0,0)
        const outerVM = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        outerVM.addVoxelAtCoords(0, 0, 0, oakColour);
        outerVM.setSubVoxelMaskAtCoords(0, 0, 0, getCanonicalMaskForShape('stair', 'north', 'bottom', 'straight'));
        outerVM.addVoxelAtCoords(1, 0, 0, oakColour);
        outerVM.setSubVoxelMaskAtCoords(1, 0, 0, getCanonicalMaskForShape('stair', 'west', 'bottom', 'outer_right'));
        const outerBM = BlockMesh.createFromVoxelMesh(outerVM, makeAssignParams('slab-stair'));
        const firstOuter = parseStairState(outerBM.getBlockAt(new Vector3(0, 0, 0))!.blockInfo.name)!;
        const secondOuter = parseStairState(outerBM.getBlockAt(new Vector3(1, 0, 0))!.blockInfo.name)!;
        expect(firstOuter.facing).toBe('north');
        expect(firstOuter.shape).toBe('straight');
        expect(secondOuter.facing).toBe('west');
        expect(secondOuter.shape).toBe('outer_right');

        // Rule 1.3: Chaining off an already-turned stair works ONLY when `half` matches
        const map = new Map<string, { facing: TStairFacing; half: TStairHalf }>([
            ['0,0,0', { facing: 'north', half: 'bottom' }],
            ['1,0,0', { facing: 'east', half: 'bottom' }], // inner_left off (0,0,0)
            ['1,0,1', { facing: 'south', half: 'bottom' }], // chains off turned (1,0,0)
            ['2,0,0', { facing: 'south', half: 'top' }], // mismatched half — must NOT turn
        ]);
        const lookup = (nx: number, ny: number, nz: number) => map.get(`${nx},${ny},${nz}`);
        expect(resolveMinecraftStairShape(0, 0, 0, 'north', 'bottom', lookup)).toBe('straight');
        expect(resolveMinecraftStairShape(1, 0, 0, 'east', 'bottom', lookup)).toBe('inner_left');
        expect(resolveMinecraftStairShape(1, 0, 1, 'south', 'bottom', lookup)).toBe('inner_left');
        expect(resolveMinecraftStairShape(2, 0, 0, 'south', 'top', lookup)).toBe('straight');
        // Different half directly adjacent does NOT connect either
        const diffHalfLookup = (nx: number, ny: number, nz: number) =>
            (nx === 0 && ny === 0 && nz === 0) ? { facing: 'north' as TStairFacing, half: 'top' as TStairHalf } : undefined;
        expect(resolveMinecraftStairShape(1, 0, 0, 'east', 'bottom', diffHalfLookup)).toBe('straight');
    });

    test('Slab/stair flammable and non-flammable palettes strictly filter families and full-block fallbacks', () => {
        const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: false });
        // Stone-like grey full block, cherry-like pink slab, oak-like brown stair, red wool colour
        vm.addVoxelAtCoords(0, 0, 0, { r: 0.5, g: 0.5, b: 0.5, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(0, 0, 0, OCTANT_MASK_FULL);
        vm.addVoxelAtCoords(1, 0, 0, { r: 0.89, g: 0.70, b: 0.68, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(1, 0, 0, OCTANT_MASK_BOTTOM);
        vm.addVoxelAtCoords(2, 0, 0, { r: 0.65, g: 0.50, b: 0.30, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(2, 0, 0, getCanonicalMaskForShape('stair', 'north', 'bottom'));
        vm.addVoxelAtCoords(3, 0, 0, { r: 0.65, g: 0.15, b: 0.15, a: 1.0 });
        vm.setSubVoxelMaskAtCoords(3, 0, 0, OCTANT_MASK_TOP);

        // Flammable only (inferred from preset palette without explicit flammabilityFilter)
        const flamBM = BlockMesh.createFromVoxelMesh(vm, makeAssignParams('slab-stair', {
            blockPalette: PALETTE_SLAB_STAIR_FLAMMABLE.slice(),
        }));
        for (const blk of flamBM.getBlocks()) {
            expect(isFlammableMinecraftBlock(blk.blockInfo.name)).toBe(true);
        }
        // Unlocks newer 26.4.1 flammable cherry slab even though cherry_planks isn't in PALETTE_ALL_RELEASE
        expect(flamBM.getBlockAt(new Vector3(1, 0, 0))!.blockInfo.name).toBe('minecraft:cherry_slab[type=bottom]');

        // Non-flammable only
        const nonFlamBM = BlockMesh.createFromVoxelMesh(vm, makeAssignParams('slab-stair', {
            blockPalette: PALETTE_SLAB_STAIR_NON_FLAMMABLE.slice(),
        }));
        for (const blk of nonFlamBM.getBlocks()) {
            expect(isFlammableMinecraftBlock(blk.blockInfo.name)).toBe(false);
        }
    });
});
