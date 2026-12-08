import assert from 'node:assert/strict';
import test from 'node:test';

import {
    addGraphNode,
    canConnectGraphSockets,
    connectGraphSockets,
    createEmptyNodeGraph,
    deserializeNodeGraph,
    disconnectGraphEdge,
    disconnectInputSocket,
    EXPERIMENTAL_NODE_DEFINITIONS,
    EXPERIMENTAL_NODE_ORDER,
    getConnectedSourceForInput,
    moveGraphNode,
    removeGraphNode,
    serializeNodeGraph,
    setGraphNodeExportFormat,
    setGraphNodeTargetCamera,
} from './experimental_node_graph';

test('catalog defines all 7 required nodes with expected ports and formats', () => {
    assert.deepEqual(EXPERIMENTAL_NODE_ORDER, [
        'load-mesh',
        'load-voxels',
        'load-blocks',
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

test('socket compatibility enforces strict types for exporters and polymorphic input for viewer', () => {
    let graph = createEmptyNodeGraph();
    const loadMesh = addGraphNode(graph, 'load-mesh');
    const loadVoxels = addGraphNode(loadMesh.graph, 'load-voxels');
    const loadBlocks = addGraphNode(loadVoxels.graph, 'load-blocks');
    const viewer = addGraphNode(loadBlocks.graph, 'viewer');
    const exportBlocks = addGraphNode(viewer.graph, 'export-blocks');
    const exportVoxels = addGraphNode(exportBlocks.graph, 'export-voxels');
    const exportMesh = addGraphNode(exportVoxels.graph, 'export-mesh');
    graph = exportMesh.graph;

    // Viewer accepts all three concrete types
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', viewer.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', viewer.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', viewer.nodeId, 'in'), true);

    // Exporters require matching types
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', exportBlocks.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', exportBlocks.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', exportVoxels.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadBlocks.nodeId, 'out', exportVoxels.nodeId, 'in'), false);
    assert.equal(canConnectGraphSockets(graph, loadMesh.nodeId, 'out', exportMesh.nodeId, 'in'), true);
    assert.equal(canConnectGraphSockets(graph, loadVoxels.nodeId, 'out', exportMesh.nodeId, 'in'), false);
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

test('moveGraphNode, setGraphNodeExportFormat, disconnectGraphEdge, and serialization round-trip preserve valid graph', () => {
    let graph = createEmptyNodeGraph();
    const b = addGraphNode(graph, 'load-blocks', 50, 60);
    const view = addGraphNode(b.graph, 'viewer', 220, 60);
    const exp = addGraphNode(view.graph, 'export-blocks', 340, 80);
    graph = moveGraphNode(exp.graph, exp.nodeId, 420, 140);
    graph = setGraphNodeExportFormat(graph, exp.nodeId, 'schem');
    graph = setGraphNodeTargetCamera(graph, view.nodeId, 'exp-panel-9');
    graph = connectGraphSockets(graph, b.nodeId, 'out', exp.nodeId, 'in');

    const snapshot = serializeNodeGraph(graph);
    const restored = deserializeNodeGraph(JSON.parse(JSON.stringify(snapshot)));
    assert.equal(restored.nodes.length, 3);
    assert.equal(restored.nodes[1].targetCameraPanelId, 'exp-panel-9');
    assert.equal(restored.nodes[2].x, 420);
    assert.equal(restored.nodes[2].exportFormat, 'schem');
    assert.equal(restored.edges.length, 1);
    assert.equal(restored.nextNodeSeq, graph.nextNodeSeq);

    const clearedCam = setGraphNodeTargetCamera(restored, view.nodeId, '');
    assert.equal(clearedCam.nodes[1].targetCameraPanelId, undefined);

    const disconnected = disconnectGraphEdge(restored, restored.edges[0].id);
    assert.equal(disconnected.edges.length, 0);
});
