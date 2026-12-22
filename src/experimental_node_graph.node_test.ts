import assert from 'node:assert/strict';
import test from 'node:test';

import {
    addGraphNode,
    canConnectGraphSockets,
    clampNodeGraphZoom,
    computeNodeCacheKey,
    connectGraphSockets,
    createDefaultNodeGraphView,
    createEmptyNodeGraph,
    deserializeNodeGraph,
    disconnectGraphEdge,
    disconnectInputSocket,
    evaluateNodeRunReadiness,
    EXPERIMENTAL_NODE_DEFINITIONS,
    EXPERIMENTAL_NODE_ORDER,
    getConnectedSourceForInput,
    getNodeGraphView,
    getTopologicalNodeOrder,
    IAssignBlocksNodeSettings,
    IDelightNodeSettings,
    IMonochromeNodeSettings,
    INodeRuntimeMeta,
    IVoxeliseNodeSettings,
    moveGraphNode,
    NODE_GRAPH_MAX_ZOOM,
    NODE_GRAPH_MIN_ZOOM,
    nodeHasExecuteButton,
    panNodeGraphViewBy,
    pruneInvalidRuntimeIds,
    removeGraphNode,
    resolveNodeOutputDataType,
    serializeNodeGraph,
    setGraphNodeExportFormat,
    setGraphNodeTargetCamera,
    setNodeGraphView,
    updateGraphNodeSettings,
    zoomNodeGraphViewAtPoint,
} from './experimental_node_graph';

test('catalog defines all 15 required nodes with expected ports and formats', () => {
    assert.deepEqual(EXPERIMENTAL_NODE_ORDER, [
        'load-mesh',
        'load-voxels',
        'load-blocks',
        'load-chunks',
        'voxelise',
        'voxel-rotate',
        'assign-blocks',
        'monochrome',
        'delight',
        'scene-lights',
        'block-diagram',
        'viewer',
        'export-blocks',
        'export-voxels',
        'export-mesh',
    ]);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-mesh'].inputs.length, 0);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-mesh'].outputs[0].dataType, 'mesh');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-voxels'].inputs.length, 0);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-voxels'].outputs[0].dataType, 'voxels');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-blocks'].inputs.length, 0);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-blocks'].outputs[0].dataType, 'blocks');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-chunks'].inputs.length, 0);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-chunks'].outputs[0].dataType, 'blocks');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['load-chunks'].importAccept, '.otschunks');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.voxelise.inputs[0].dataType, 'mesh');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.voxelise.outputs[0].dataType, 'voxels');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['voxel-rotate'].inputs[0].dataType, 'voxels');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['voxel-rotate'].outputs[0].dataType, 'voxels');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['assign-blocks'].inputs[0].dataType, 'voxels');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['assign-blocks'].outputs[0].dataType, 'blocks');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.monochrome.inputs[0].dataType, 'any');
    assert.deepEqual(EXPERIMENTAL_NODE_DEFINITIONS.monochrome.inputs[0].acceptedTypes, ['mesh', 'voxels', 'blocks']);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.delight.inputs[0].dataType, 'any');
    assert.deepEqual(EXPERIMENTAL_NODE_DEFINITIONS.delight.inputs[0].acceptedTypes, ['mesh', 'voxels']);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['scene-lights'].inputs[0].dataType, 'any');
    assert.deepEqual(EXPERIMENTAL_NODE_DEFINITIONS['scene-lights'].inputs[0].acceptedTypes, ['mesh', 'voxels']);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs.length, 2);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs[0].id, 'blocks');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs[0].dataType, 'blocks');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs[1].id, 'voxels');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs[1].dataType, 'voxels');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].inputs[1].optional, true);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'].outputs[0].dataType, 'blocks');

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.viewer.inputs.length, 1);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.viewer.inputs[0].dataType, 'any');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS.viewer.outputs.length, 0);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-blocks'].inputs[0].dataType, 'blocks');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-blocks'].outputs.length, 0);
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-blocks'].exportFormats?.length, 6);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-voxels'].inputs[0].dataType, 'voxels');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-voxels'].outputs.length, 0);

    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-mesh'].inputs[0].dataType, 'mesh');
    assert.equal(EXPERIMENTAL_NODE_DEFINITIONS['export-mesh'].outputs.length, 0);
});

test('socket compatibility enforces strict types for exporters/processors and polymorphic propagation', () => {
    let graph = createEmptyNodeGraph();
    const loadMesh = addGraphNode(graph, 'load-mesh');
    const loadVoxels = addGraphNode(loadMesh.graph, 'load-voxels');
    const loadBlocks = addGraphNode(loadVoxels.graph, 'load-blocks');
    const loadChunks = addGraphNode(loadBlocks.graph, 'load-chunks');
    const delight = addGraphNode(loadChunks.graph, 'delight');
    const mono = addGraphNode(delight.graph, 'monochrome');
    const voxelise = addGraphNode(mono.graph, 'voxelise');
    const viewer = addGraphNode(voxelise.graph, 'viewer');
    const exportBlocks = addGraphNode(viewer.graph, 'export-blocks');
    const exportVoxels = addGraphNode(exportBlocks.graph, 'export-voxels');
    const exportMesh = addGraphNode(exportVoxels.graph, 'export-mesh');
    graph = exportMesh.graph;

    // Viewer accepts all concrete types including load-chunks (blocks)
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', viewer.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', viewer.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', viewer.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadChunks.nodeId, 'out', viewer.nodeId, 'in'), true);

    // Delight accepts mesh & voxels, rejects blocks
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', delight.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', delight.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', delight.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, loadChunks.nodeId, 'out', delight.nodeId, 'in'), false);

    // Exporters require matching concrete types
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', exportBlocks.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', exportBlocks.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', exportVoxels.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', exportVoxels.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', exportMesh.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', exportMesh.nodeId, 'in'), false);

    // Polymorphic propagation: load-mesh -> delight -> monochrome resolves to mesh and feeds voxelise!
    assert.equal(resolveNodeOutputDataType(graph, delight.nodeId), 'any');
    graph = connectGraphSockets(graph, loadMesh.nodeId, 'out', delight.nodeId, 'in');
    assert.equal(resolveNodeOutputDataType(graph, delight.nodeId), 'mesh');
    graph = connectGraphSockets(graph, delight.nodeId, 'out', mono.nodeId, 'in');
    assert.equal(resolveNodeOutputDataType(graph, mono.nodeId), 'mesh');
    assert.equal(canConnectGraphSockets(graph, mono.nodeId, 'out', voxelise.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, mono.nodeId, 'out', exportBlocks.nodeId, 'in'), false);

    // Connect mono -> voxelise, then rewire mono upstream to load-voxels -> edge mono->voxelise prunes automatically!
    graph = connectGraphSockets(graph, mono.nodeId, 'out', voxelise.nodeId, 'in');
    assert.equal(getConnectedSourceForInput(graph, voxelise.nodeId, 'in')?.sourceNode.id, mono.nodeId);
    graph = connectGraphSockets(graph, loadVoxels.nodeId, 'out', mono.nodeId, 'in');
    assert.equal(resolveNodeOutputDataType(graph, mono.nodeId), 'voxels');
    assert.equal(getConnectedSourceForInput(graph, voxelise.nodeId, 'in'), null);
});

test('cycle detection rejects direct and transitive self-loops and topological order sorts dependencies', () => {
    let graph = createEmptyNodeGraph();
    const l = addGraphNode(graph, 'load-voxels', 20, 20);
    const d = addGraphNode(l.graph, 'delight', 220, 20);
    const s = addGraphNode(d.graph, 'scene-lights', 420, 20);
    const r = addGraphNode(s.graph, 'voxel-rotate', 620, 20);
    graph = connectGraphSockets(r.graph, l.nodeId, 'out', d.nodeId, 'in');
    graph = connectGraphSockets(graph, d.nodeId, 'out', s.nodeId, 'in');
    graph = connectGraphSockets(graph, s.nodeId, 'out', r.nodeId, 'in');

    // Cycle attempts: s -> d or r -> d must be rejected
    assert.equal(canConnectGraphSockets(graph, s.nodeId, 'out', d.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, r.nodeId, 'out', d.nodeId, 'in'), false);

    const topo = getTopologicalNodeOrder(graph).map((n) => n.id);
    assert.ok(topo.indexOf(l.nodeId) < topo.indexOf(d.nodeId));
    assert.ok(topo.indexOf(d.nodeId) < topo.indexOf(s.nodeId));
    assert.ok(topo.indexOf(s.nodeId) < topo.indexOf(r.nodeId));
});

test('connecting to an occupied input replaces previous incoming wire cleanly and removes edges on delete', () => {
    let graph = createEmptyNodeGraph();
    const m = addGraphNode(graph, 'load-mesh', 40, 40);
    const b = addGraphNode(m.graph, 'load-blocks', 40, 220);
    const v = addGraphNode(b.graph, 'viewer', 360, 120);
    const e = addGraphNode(v.graph, 'export-blocks', 360, 320);
    graph = e.graph;

    graph = connectGraphSockets(graph, m.nodeId, 'out', v.nodeId, 'in');
    assert.equal(graph.edges.length, 1);
    assert.equal(getConnectedSourceForInput(graph, v.nodeId)?.sourceType, 'mesh');

    // Connecting blocks to viewer replaces mesh wire on viewer input
    graph = connectGraphSockets(graph, b.nodeId, 'out', v.nodeId, 'in');
    assert.equal(graph.edges.length, 1);
    assert.equal(getConnectedSourceForInput(graph, v.nodeId)?.sourceNode.id, b.nodeId);
    assert.equal(getConnectedSourceForInput(graph, v.nodeId)?.sourceType, 'blocks');

    // Same output can fan out to export-blocks too
    graph = connectGraphSockets(graph, b.nodeId, 'out', e.nodeId, 'in');
    assert.equal(graph.edges.length, 2);

    // Disconnect viewer input
    graph = disconnectInputSocket(graph, v.nodeId, 'in');
    assert.equal(graph.edges.length, 1);
    assert.equal(getConnectedSourceForInput(graph, v.nodeId), null);

    // Deleting source node clears remaining connected edges
    graph = removeGraphNode(graph, b.nodeId);
    assert.equal(graph.edges.length, 0);
});

test('moveGraphNode, node settings update, setGraphNodeExportFormat, disconnectGraphEdge, and serialization round-trip preserve valid graph', () => {
    let graph = createEmptyNodeGraph();
    const b = addGraphNode(graph, 'load-blocks', 50, 60);
    const view = addGraphNode(b.graph, 'viewer', 220, 60);
    const exp = addGraphNode(view.graph, 'export-blocks', 340, 80);
    const vox = addGraphNode(exp.graph, 'voxelise', 100, 300);
    const assign = addGraphNode(vox.graph, 'assign-blocks', 360, 300);
    const mono = addGraphNode(assign.graph, 'monochrome', 620, 300);
    const del = addGraphNode(mono.graph, 'delight', 880, 300);

    graph = moveGraphNode(del.graph, exp.nodeId, 420, 140);
    graph = setGraphNodeExportFormat(graph, exp.nodeId, 'schem');
    graph = setGraphNodeTargetCamera(graph, view.nodeId, 'exp-panel-9');
    graph = connectGraphSockets(graph, b.nodeId, 'out', exp.nodeId, 'in');
    graph = setNodeGraphView(graph, { zoom: 0.75, panX: -120, panY: 45 });

    graph = updateGraphNodeSettings(graph, vox.nodeId, { voxeliser: 'sdf-shell', size: 96, surfaceRadius: 1.5, hollow: true });
    graph = updateGraphNodeSettings(graph, assign.nodeId, { blockSelectionAlgorithm: 'dichrome', palettePreset: 'survival-33', calculateLighting: true });
    graph = updateGraphNodeSettings(graph, mono.nodeId, { mode: 'grayscale', patternId: 'stripes', contrast: 1.8 });
    graph = updateGraphNodeSettings(graph, del.nodeId, { enabled: false, brightness: 0.4 });

    const snapshot = serializeNodeGraph(graph);
    const restored = deserializeNodeGraph(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(restored.nodes.length, 7);
    assert.equal(restored.nodes[1].targetCameraPanelId, 'exp-panel-9');
    assert.equal(restored.nodes[2].x, 420);
    assert.equal(restored.nodes[2].exportFormat, 'schem');
    assert.equal(restored.edges.length, 1);
    assert.equal(restored.nextNodeSeq, graph.nextNodeSeq);
    assert.deepEqual(getNodeGraphView(restored), { zoom: 0.75, panX: -120, panY: 45 });

    const voxSettings = restored.nodes.find((n) => n.id === vox.nodeId)?.settings as IVoxeliseNodeSettings;
    assert.equal(voxSettings.voxeliser, 'sdf-shell');
    assert.equal(voxSettings.size, 96);
    assert.equal(voxSettings.surfaceRadius, 1.5);
    assert.equal(voxSettings.hollow, true);

    const assignSettings = restored.nodes.find((n) => n.id === assign.nodeId)?.settings as IAssignBlocksNodeSettings;
    assert.equal(assignSettings.blockSelectionAlgorithm, 'dichrome');
    assert.equal(assignSettings.palettePreset, 'survival-33');
    assert.equal(assignSettings.calculateLighting, true);

    const monoSettings = restored.nodes.find((n) => n.id === mono.nodeId)?.settings as IMonochromeNodeSettings;
    assert.equal(monoSettings.mode, 'grayscale');
    assert.equal(monoSettings.patternId, 'stripes');
    assert.equal(monoSettings.contrast, 1.8);

    const delSettings = restored.nodes.find((n) => n.id === del.nodeId)?.settings as IDelightNodeSettings;
    assert.equal(delSettings.enabled, false);
    assert.ok(Math.abs(delSettings.brightness - 0.4) < 1e-6);

    const clearedCam = setGraphNodeTargetCamera(restored, view.nodeId, '');
    assert.equal(clearedCam.nodes[1].targetCameraPanelId, undefined);

    const disconnected = disconnectGraphEdge(restored, restored.edges[0].id);
    assert.equal(disconnected.edges.length, 0);
});

test('zoomNodeGraphViewAtPoint keeps world point under cursor anchored and clamps zoom bounds', () => {
    assert.equal(clampNodeGraphZoom(0.05), NODE_GRAPH_MIN_ZOOM);
    assert.equal(clampNodeGraphZoom(5.0), NODE_GRAPH_MAX_ZOOM);
    assert.equal(clampNodeGraphZoom(Number.NaN), 1);

    const initial = createDefaultNodeGraphView();
    const anchorX = 320;
    const anchorY = 180;
    const worldBeforeX = (anchorX - initial.panX) / initial.zoom;
    const worldBeforeY = (anchorY - initial.panY) / initial.zoom;

    const zoomedOut = zoomNodeGraphViewAtPoint(initial, 0.5, anchorX, anchorY);
    assert.equal(zoomedOut.zoom, 0.5);
    assert.equal((anchorX - zoomedOut.panX) / zoomedOut.zoom, worldBeforeX);
    assert.equal((anchorY - zoomedOut.panY) / zoomedOut.zoom, worldBeforeY);

    const zoomedIn = zoomNodeGraphViewAtPoint(zoomedOut, 1.5, anchorX, anchorY);
    assert.equal(zoomedIn.zoom, 1.5);
    assert.ok(Math.abs((anchorX - zoomedIn.panX) / zoomedIn.zoom - worldBeforeX) < 0.02);
    assert.ok(Math.abs((anchorY - zoomedIn.panY) / zoomedIn.zoom - worldBeforeY) < 0.02);

    const panned = panNodeGraphViewBy(zoomedIn, 40, -25);
    assert.equal(panned.zoom, 1.5);
    assert.equal(panned.panX, zoomedIn.panX + 40);
    assert.equal(panned.panY, zoomedIn.panY - 25);
});

test('nodeHasExecuteButton covers all 7 process/analysis nodes and excludes load/viewer/export nodes', () => {
    const withButton = [
        'voxelise',
        'voxel-rotate',
        'assign-blocks',
        'monochrome',
        'delight',
        'scene-lights',
        'block-diagram',
    ] as const;
    const withoutButton = [
        'load-mesh',
        'load-voxels',
        'load-blocks',
        'load-chunks',
        'viewer',
        'export-blocks',
        'export-voxels',
        'export-mesh',
    ] as const;
    for (const t of withButton) {
        assert.equal(nodeHasExecuteButton(t), true, `Expected execute button for ${t}`);
    }
    for (const t of withoutButton) {
        assert.equal(nodeHasExecuteButton(t), false, `Expected no execute button for ${t}`);
    }
});

test('evaluateNodeRunReadiness and pruneInvalidRuntimeIds track upstream readiness, stale settings, and disconnects', () => {
    let graph = createEmptyNodeGraph();
    const load = addGraphNode(graph, 'load-mesh', 20, 20);
    const vox = addGraphNode(load.graph, 'voxelise', 260, 20);
    const rot = addGraphNode(vox.graph, 'voxel-rotate', 520, 20);
    const assign = addGraphNode(rot.graph, 'assign-blocks', 780, 20);
    const diag = addGraphNode(assign.graph, 'block-diagram', 1040, 20);
    graph = connectGraphSockets(diag.graph, load.nodeId, 'out', vox.nodeId, 'in');
    graph = connectGraphSockets(graph, vox.nodeId, 'out', rot.nodeId, 'in');
    graph = connectGraphSockets(graph, rot.nodeId, 'out', assign.nodeId, 'in');
    graph = connectGraphSockets(graph, assign.nodeId, 'out', diag.nodeId, 'blocks');

    const meta = new Map<string, INodeRuntimeMeta>();
    const voxNode = () => graph.nodes.find((n) => n.id === vox.nodeId)!;
    const rotNode = () => graph.nodes.find((n) => n.id === rot.nodeId)!;
    const diagNode = () => graph.nodes.find((n) => n.id === diag.nodeId)!;

    // 1. Upstream load-mesh has no data yet -> voxelise cannot run
    assert.equal(evaluateNodeRunReadiness(graph, voxNode(), meta).canRun, false);
    assert.equal(evaluateNodeRunReadiness(graph, voxNode(), meta).hasConnectedInputs, true);
    assert.equal(evaluateNodeRunReadiness(graph, voxNode(), meta).hasReadyUpstreamData, false);

    // 2. Load-mesh gets data -> voxelise can run & is stale; downstream rotate still cannot run
    meta.set(load.nodeId, { hasData: true, version: 1, kind: 'mesh' });
    const voxReady = evaluateNodeRunReadiness(graph, voxNode(), meta);
    assert.equal(voxReady.canRun, true);
    assert.equal(voxReady.isStale, true);
    assert.ok(voxReady.expectedCacheKey);
    assert.equal(evaluateNodeRunReadiness(graph, rotNode(), meta).canRun, false);

    // 3. Execute voxelise -> matching cacheKey -> voxelise is fresh; UI-only advancedOpen does not mark stale
    meta.set(vox.nodeId, { hasData: true, version: 2, kind: 'voxels', cacheKey: voxReady.expectedCacheKey! });
    graph = updateGraphNodeSettings(graph, vox.nodeId, { advancedOpen: true });
    assert.equal(evaluateNodeRunReadiness(graph, voxNode(), meta).isStale, false);

    // 4. Changing voxelise.size marks voxelise stale without clearing its data or changing rotate readiness
    graph = updateGraphNodeSettings(graph, vox.nodeId, { size: 96 });
    assert.equal(evaluateNodeRunReadiness(graph, voxNode(), meta).isStale, true);
    assert.equal(evaluateNodeRunReadiness(graph, rotNode(), meta).canRun, true);

    // 5. Block diagram optional voxels input: ready with blocks only, waits if unrun voxels wired
    meta.set(rot.nodeId, { hasData: true, version: 3, kind: 'voxels', cacheKey: computeNodeCacheKey(graph, rotNode(), meta)! });
    meta.set(assign.nodeId, { hasData: true, version: 4, kind: 'blocks', cacheKey: computeNodeCacheKey(graph, graph.nodes.find((n) => n.id === assign.nodeId)!, meta)! });
    assert.equal(evaluateNodeRunReadiness(graph, diagNode(), meta).canRun, true);

    const emptyVox = addGraphNode(graph, 'load-voxels', 520, 260);
    graph = connectGraphSockets(emptyVox.graph, emptyVox.nodeId, 'out', diag.nodeId, 'voxels');
    assert.equal(evaluateNodeRunReadiness(graph, diagNode(), meta).canRun, false);

    meta.set(emptyVox.nodeId, { hasData: true, version: 5, kind: 'voxels' });
    assert.equal(evaluateNodeRunReadiness(graph, diagNode(), meta).canRun, true);

    // 6. Disconnecting load-mesh -> voxelise prunes voxelise, rotate, assign, and diagram runtimes downstream
    const disconnected = disconnectInputSocket(graph, vox.nodeId, 'in');
    const keptIds = pruneInvalidRuntimeIds(disconnected, meta);
    assert.equal(keptIds.has(load.nodeId), true);
    assert.equal(keptIds.has(emptyVox.nodeId), true);
    assert.equal(keptIds.has(vox.nodeId), false);
    assert.equal(keptIds.has(rot.nodeId), false);
    assert.equal(keptIds.has(assign.nodeId), false);
    assert.equal(keptIds.has(diag.nodeId), false);
});

