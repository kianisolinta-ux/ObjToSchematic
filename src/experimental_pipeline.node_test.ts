import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

type TRegisterHooksFn = (hooks: {
    load?: (
        url: string,
        context: Record<string, unknown>,
        nextLoad: (u: string, c: Record<string, unknown>) => unknown,
    ) => unknown;
}) => void;

const req = createRequire(__filename);
const nodeModule = req('node:module') as {
    _extensions?: Record<string, (mod: { exports: unknown }, filename: string) => void>;
    _cache?: Record<string, { id: string; filename: string; loaded: boolean; exports: unknown }>;
    registerHooks?: TRegisterHooksFn;
};
if (nodeModule._extensions) {
    if (!nodeModule._extensions['.atlas']) {
        nodeModule._extensions['.atlas'] = (mod, filename) => {
            mod.exports = fs.readFileSync(filename, 'utf8');
        };
    }
    for (const assetExt of ['.png', '.jpg', '.jpeg', '.vs', '.fs']) {
        if (!nodeModule._extensions[assetExt]) {
            nodeModule._extensions[assetExt] = (mod) => {
                mod.exports = '';
            };
        }
    }
}
nodeModule.registerHooks?.({
    load(url, context, nextLoad) {
        if (url.endsWith('.atlas')) {
            return {
                format: 'commonjs',
                shortCircuit: true,
                source: `module.exports = ${JSON.stringify(fs.readFileSync(new URL(url), 'utf8'))};`,
            };
        }
        if (/\.(png|jpe?g|vs|fs)$/.test(url)) {
            return {
                format: 'commonjs',
                shortCircuit: true,
                source: 'module.exports = "";',
            };
        }
        return nextLoad(url, context);
    },
});

if (nodeModule._cache) {
    const eventPath = req.resolve('./event');
    nodeModule._cache[eventPath] = {
        id: eventPath,
        filename: eventPath,
        loaded: true,
        exports: {
            EAppEvent: {},
            EventManager: { Get: { broadcast: () => {}, add: () => {} } },
        },
    };
    const rendererPath = req.resolve('./renderer');
    nodeModule._cache[rendererPath] = {
        id: rendererPath,
        filename: rendererPath,
        loaded: true,
        exports: { Renderer: { Get: {} } },
    };
}

const {
    ALL_BLOCK_SELECTION_ALGORITHMS,
    ALL_VOXELISER_ALGORITHMS,
    createDefaultAssignBlocksSettings,
    createDefaultBlockDiagramSettings,
    createDefaultDelightSettings,
    createDefaultMonochromeSettings,
    createDefaultSceneLightsSettings,
    createDefaultVoxeliseSettings,
    createDefaultVoxelRotateSettings,
} = req('./experimental_node_graph') as typeof import('./experimental_node_graph');

const {
    MaterialType,
    Mesh,
} = req('./mesh') as typeof import('./mesh');

const { Vector3 } = req('./vector') as typeof import('./vector');
const { VoxelMesh } = req('./voxel_mesh') as typeof import('./voxel_mesh');
const { ALL_VOXEL_ROTATION_ALGORITHMS } = req('./voxel_rotate_types') as typeof import('./voxel_rotate_types');
const {
    bakeMeshModifiersForExport,
    executeAssignBlocksNode,
    executeBlockDiagramNode,
    executeDelightNode,
    executeMonochromeNode,
    executeSceneLightsNode,
    executeVoxeliseNode,
    executeVoxelRotateNode,
} = req('./experimental_pipeline') as typeof import('./experimental_pipeline');

import type { MaterialMap, Mesh as MeshInstance, Tri } from './mesh';
import type { VoxelMesh as VoxelMeshInstance } from './voxel_mesh';

function createCubeMesh(colour = { r: 0.72, g: 0.25, b: 0.18, a: 1.0 }): MeshInstance {
    const s = 0.45;
    const vertices = [
        new Vector3(-s, -s, -s),
        new Vector3(s, -s, -s),
        new Vector3(s, s, -s),
        new Vector3(-s, s, -s),
        new Vector3(-s, -s, s),
        new Vector3(s, -s, s),
        new Vector3(s, s, s),
        new Vector3(-s, s, s),
    ];
    const faceIndices: Array<[number, number, number]> = [
        [0, 2, 1], [0, 3, 2],
        [4, 5, 6], [4, 6, 7],
        [0, 1, 5], [0, 5, 4],
        [2, 3, 7], [2, 7, 6],
        [1, 2, 6], [1, 6, 5],
        [3, 0, 4], [3, 4, 7],
    ];
    const tris: Tri[] = faceIndices.map(([x, y, z]) => ({
        positionIndices: { x, y, z },
        material: 'mat0',
    }));
    const materials: MaterialMap = new Map([
        ['mat0', {
            type: MaterialType.solid,
            colour,
            canBeTextured: false,
            needsAttention: false,
        }],
    ]);
    return new Mesh(vertices, [], [], tris, materials);
}

function createSampleVoxelBox(size = 4): VoxelMeshInstance {
    const vm = new VoxelMesh({ voxelOverlapRule: 'average', enableAmbientOcclusion: true });
    for (let x = -1; x <= size - 2; ++x) {
        for (let y = 0; y < size; ++y) {
            for (let z = -1; z <= size - 2; ++z) {
                const t = (x + y + z + 2) / Math.max(1, size * 3);
                vm.addVoxelAtCoords(x, y, z, {
                    r: 0.2 + 0.7 * t,
                    g: 0.35 + 0.45 * (1 - t),
                    b: 0.8 - 0.5 * t,
                    a: 1.0,
                });
            }
        }
    }
    vm.calculateNeighbours();
    return vm;
}

test('executeVoxeliseNode produces valid VoxelMesh for all 11 algorithms and post-processes', () => {
    const mesh = createCubeMesh();
    for (const voxeliser of ALL_VOXELISER_ALGORITHMS) {
        const vm = executeVoxeliseNode(mesh, {
            ...createDefaultVoxeliseSettings(),
            voxeliser,
            size: 10,
            hollow: voxeliser === 'solid-fill',
        });
        assert.ok(vm.getVoxelCount() > 0, `Expected non-empty voxel mesh for ${voxeliser}`);
    }
});

test('executeVoxelRotateNode runs all 7 rotation algorithms without mutating input', () => {
    const src = createSampleVoxelBox(5);
    const originalCount = src.getVoxelCount();
    for (const algorithm of ALL_VOXEL_ROTATION_ALGORITHMS) {
        const rotated = executeVoxelRotateNode(src, {
            ...createDefaultVoxelRotateSettings(),
            rotX: 0,
            rotY: 35,
            rotZ: 15,
            algorithm,
            closeHoles: true,
        });
        assert.ok(rotated.getVoxelCount() > 0, `Expected non-empty rotated voxels for ${algorithm}`);
    }
    assert.equal(src.getVoxelCount(), originalCount);
});

test('executeAssignBlocksNode executes all 11 block algorithms including dichrome, polychrome, and lighting', () => {
    const vm = createSampleVoxelBox(4);
    const slabStairVm = executeVoxeliseNode(createCubeMesh(), {
        ...createDefaultVoxeliseSettings(),
        voxeliser: 'slab-stair',
        size: 8,
    });
    for (const algorithm of ALL_BLOCK_SELECTION_ALGORITHMS) {
        const inputVm = algorithm === 'slab-stair' ? slabStairVm : vm;
        const bm = executeAssignBlocksNode(inputVm, {
            ...createDefaultAssignBlocksSettings(),
            blockSelectionAlgorithm: algorithm,
            palettePreset: algorithm === 'dichrome' ? 'all' : 'survival-33',
            dichromeDarkBlock: 'minecraft:black_concrete',
            dichromeLightBlock: 'minecraft:white_concrete',
            calculateLighting: algorithm === 'ciede2000',
            lightThreshold: 12,
        });
        assert.ok(bm.getBlocks().length > 0, `Expected assigned blocks for ${algorithm}`);
        if (algorithm === 'ciede2000') {
            assert.equal(bm.experimentalHasLighting, true);
        }
    }
    assert.throws(
        () => executeAssignBlocksNode(vm, {
            ...createDefaultAssignBlocksSettings(),
            blockSelectionAlgorithm: 'slab-stair',
        }),
        /requires the slab-stair voxeliser/,
    );
    assert.throws(
        () => executeAssignBlocksNode(slabStairVm, {
            ...createDefaultAssignBlocksSettings(),
            blockSelectionAlgorithm: 'ciede2000',
        }),
        /only support the slab-stair block selection algorithm/,
    );
});

test('executeDelightNode and executeSceneLightsNode work immutably on both Mesh and VoxelMesh', () => {
    const mesh = createCubeMesh({ r: 0.12, g: 0.10, b: 0.10, a: 1.0 });
    const delitMesh = executeDelightNode(mesh, { ...createDefaultDelightSettings(), enabled: true, brightness: 0.25 }) as MeshInstance;
    assert.equal(mesh.experimentalModifiers, undefined);
    assert.equal(delitMesh.experimentalModifiers?.delight?.enabled, true);

    const litMesh = executeSceneLightsNode(delitMesh, createDefaultSceneLightsSettings()) as MeshInstance;
    assert.ok((litMesh.experimentalModifiers?.sceneLights?.length ?? 0) >= 1);
    assert.equal(litMesh.experimentalModifiers?.delight?.enabled, true);

    const voxelizedFromLit = executeVoxeliseNode(litMesh, {
        ...createDefaultVoxeliseSettings(),
        size: 8,
    });
    assert.ok(voxelizedFromLit.getVoxelCount() > 0);

    const vm = createSampleVoxelBox(4);
    const beforeFirstColour = { ...vm.getVoxels()[0].colour };
    const delitVm = executeDelightNode(vm, { enabled: true, brightness: 0.35 }) as VoxelMeshInstance;
    assert.deepEqual(vm.getVoxels()[0].colour, beforeFirstColour);
    assert.notDeepEqual(delitVm.getVoxels()[0].colour, beforeFirstColour);

    const litVm = executeSceneLightsNode(vm, createDefaultSceneLightsSettings()) as VoxelMeshInstance;
    assert.equal(litVm.getVoxelCount(), vm.getVoxelCount());
});

test('executeMonochromeNode transforms Mesh, VoxelMesh, and BlockMesh immutably and bakes for export', () => {
    const mesh = createCubeMesh({ r: 0.85, g: 0.25, b: 0.15, a: 1.0 });
    const monoMesh = executeMonochromeNode(mesh, {
        ...createDefaultMonochromeSettings(),
        mode: 'grayscale',
    }) as MeshInstance;
    assert.equal(monoMesh.experimentalModifiers?.monochrome?.mode, 'grayscale');
    const baked = bakeMeshModifiersForExport(monoMesh);
    const mat = baked.getMaterials().get('mat0');
    assert.ok(mat && mat.type === MaterialType.solid);
    assert.ok(Math.abs(mat.colour.r - mat.colour.g) < 1e-6 && Math.abs(mat.colour.g - mat.colour.b) < 1e-6);

    const vm = createSampleVoxelBox(3);
    const monoVm = executeMonochromeNode(vm, {
        ...createDefaultMonochromeSettings(),
        mode: 'monochrome',
        patternId: 'circles',
    }) as VoxelMeshInstance;
    for (const v of monoVm.getVoxels()) {
        assert.ok(v.colour.r === 0 || v.colour.r === 1);
        assert.equal(v.colour.r, v.colour.g);
        assert.equal(v.colour.g, v.colour.b);
    }

    const bm = executeAssignBlocksNode(vm, createDefaultAssignBlocksSettings());
    const monoBm = executeMonochromeNode(bm, {
        ...createDefaultMonochromeSettings(),
        mode: 'monochrome',
        darkBlock: 'minecraft:black_concrete',
        lightBlock: 'minecraft:white_concrete',
    });
    assert.ok('getBlocks' in monoBm);
    const used = monoBm.getBlockPalette();
    assert.ok(used.every((name) => name === 'minecraft:black_concrete' || name === 'minecraft:white_concrete'));
});

test('executeBlockDiagramNode calculates ΔE00 breakdown and heatmap comparing external Voxels or embedded colours', () => {
    const vm = createSampleVoxelBox(4);
    const bm = executeAssignBlocksNode(vm, createDefaultAssignBlocksSettings());
    const diagramSelf = executeBlockDiagramNode(bm, undefined, createDefaultBlockDiagramSettings());
    assert.equal(diagramSelf.metrics.totalBlocks, bm.getBlocks().length);
    assert.equal(
        diagramSelf.metrics.excellentCount +
        diagramSelf.metrics.goodCount +
        diagramSelf.metrics.fairCount +
        diagramSelf.metrics.poorCount,
        diagramSelf.metrics.totalBlocks,
    );
    assert.equal(diagramSelf.metrics.comparedAgainstExternalVoxels, false);
    assert.equal(diagramSelf.heatmapBlocks.experimentalShowHeatmap, true);
    assert.ok(diagramSelf.metrics.topBlocks.length > 0);

    // Compare against strongly shifted external voxel colours -> avg DeltaE must increase
    const shiftedVm = vm.clone();
    for (const v of shiftedVm.getVoxels()) {
        v.colour = { r: 0.05, g: 0.98, b: 0.1, a: 1.0 };
    }
    const diagramExternal = executeBlockDiagramNode(bm, shiftedVm, createDefaultBlockDiagramSettings());
    assert.equal(diagramExternal.metrics.comparedAgainstExternalVoxels, true);
    assert.ok(diagramExternal.metrics.avgDeltaE00 > diagramSelf.metrics.avgDeltaE00);
});

test('BlockMesh.getChunkedBuffer builds chunks cleanly even before VoxelMesh.setRenderParams is called', () => {
    const vm = createSampleVoxelBox(3);
    assert.equal(vm.hasRenderParams(), false);
    const bm = executeAssignBlocksNode(vm, createDefaultAssignBlocksSettings());
    const chunkNoParams = bm.getChunkedBuffer(0);
    assert.ok(chunkNoParams.numElements > 0);

    const vmWithParams = createSampleVoxelBox(3);
    vmWithParams.setRenderParams({
        desiredHeight: 4,
        enableAmbientOcclusion: vmWithParams.isAmbientOcclusionEnabled(),
    });
    assert.equal(vmWithParams.hasRenderParams(), true);
    const bmWithParams = executeAssignBlocksNode(vmWithParams, createDefaultAssignBlocksSettings());
    const chunkWithParams = bmWithParams.getChunkedBuffer(0);
    assert.ok(chunkWithParams.numElements > 0);
});

