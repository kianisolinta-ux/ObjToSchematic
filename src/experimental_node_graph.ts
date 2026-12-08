export type TExperimentalNodeType =
    | 'load-mesh'
    | 'load-voxels'
    | 'load-blocks'
    | 'viewer'
    | 'export-blocks'
    | 'export-voxels'
    | 'export-mesh';

export type TNodeSocketDataType = 'mesh' | 'voxels' | 'blocks' | 'any';
export type TConcreteNodeDataType = 'mesh' | 'voxels' | 'blocks';

export interface INodeSocketSpec {
    id: string;
    dataType: TNodeSocketDataType;
    labelKey: string;
}

export interface INodeExportFormatOption {
    value: string;
    labelKey: string;
}

export interface INodeTypeDefinition {
    type: TExperimentalNodeType;
    category: 'input' | 'viewer' | 'output';
    titleKey: string;
    inputs: readonly INodeSocketSpec[];
    outputs: readonly INodeSocketSpec[];
    importAccept?: string;
    formatsHint?: string;
    exportFormats?: readonly INodeExportFormatOption[];
    defaultExportFormat?: string;
}

export interface IExperimentalGraphNode {
    id: string;
    type: TExperimentalNodeType;
    x: number;
    y: number;
    exportFormat?: string;
    targetCameraPanelId?: string;
}

export interface IExperimentalGraphEdge {
    id: string;
    fromNodeId: string;
    fromSocketId: string;
    toNodeId: string;
    toSocketId: string;
}

export interface IExperimentalNodeGraphState {
    nodes: IExperimentalGraphNode[];
    edges: IExperimentalGraphEdge[];
    nextNodeSeq: number;
}

export const NODE_CARD_WIDTH = 228;
export const NODE_STAGE_MIN_WIDTH = 1400;
export const NODE_STAGE_MIN_HEIGHT = 1000;

export const EXPERIMENTAL_NODE_DEFINITIONS: Record<TExperimentalNodeType, INodeTypeDefinition> = {
    'load-mesh': {
        type: 'load-mesh',
        category: 'input',
        titleKey: 'experimental.node_load_mesh',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'mesh', labelKey: 'experimental.socket_mesh' },
        ],
        importAccept: '.obj,.glb,.gltf',
        formatsHint: '.obj, .glb, .gltf',
    },
    'load-voxels': {
        type: 'load-voxels',
        category: 'input',
        titleKey: 'experimental.node_load_voxels',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        importAccept: '.voxels.json,.json',
        formatsHint: '.voxels.json, .json',
    },
    'load-blocks': {
        type: 'load-blocks',
        category: 'input',
        titleKey: 'experimental.node_load_blocks',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        importAccept: '.litematic,.schematic,.schem,.nbt,.json',
        formatsHint: '.litematic, .schematic, .schem, .nbt, .json',
    },
    'viewer': {
        type: 'viewer',
        category: 'viewer',
        titleKey: 'experimental.node_viewer',
        inputs: [
            { id: 'in', dataType: 'any', labelKey: 'experimental.socket_viewer_input' },
        ],
        outputs: [],
    },
    'export-blocks': {
        type: 'export-blocks',
        category: 'output',
        titleKey: 'experimental.node_export_blocks',
        inputs: [
            { id: 'in', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        outputs: [],
        defaultExportFormat: 'litematic',
        exportFormats: [
            { value: 'litematic', labelKey: 'export.components.litematic' },
            { value: 'schematic', labelKey: 'export.components.schematic' },
            { value: 'schem', labelKey: 'export.components.sponge_schematic' },
            { value: 'nbt', labelKey: 'export.components.structure_blocks' },
            { value: 'indexed_json', labelKey: 'export.components.indexed_json' },
            { value: 'uncompressed_json', labelKey: 'export.components.uncompressed_json' },
        ],
    },
    'export-voxels': {
        type: 'export-voxels',
        category: 'output',
        titleKey: 'experimental.node_export_voxels',
        inputs: [
            { id: 'in', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        outputs: [],
        defaultExportFormat: 'voxels_json',
        exportFormats: [
            { value: 'voxels_json', labelKey: 'experimental.format_voxels_json' },
        ],
    },
    'export-mesh': {
        type: 'export-mesh',
        category: 'output',
        titleKey: 'experimental.node_export_mesh',
        inputs: [
            { id: 'in', dataType: 'mesh', labelKey: 'experimental.socket_mesh' },
        ],
        outputs: [],
        defaultExportFormat: 'glb',
        exportFormats: [
            { value: 'glb', labelKey: 'experimental.format_glb' },
        ],
    },
};

export const EXPERIMENTAL_NODE_ORDER: readonly TExperimentalNodeType[] = [
    'load-mesh',
    'load-voxels',
    'load-blocks',
    'viewer',
    'export-blocks',
    'export-voxels',
    'export-mesh',
];

export function isValidExperimentalNodeType(value: unknown): value is TExperimentalNodeType {
    return typeof value === 'string' && value in EXPERIMENTAL_NODE_DEFINITIONS;
}

export function createEmptyNodeGraph(): IExperimentalNodeGraphState {
    return {
        nodes: [],
        edges: [],
        nextNodeSeq: 1,
    };
}

function cloneNodeGraph(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphState {
    return {
        nodes: graph.nodes.map((n) => ({ ...n })),
        edges: graph.edges.map((e) => ({ ...e })),
        nextNodeSeq: graph.nextNodeSeq,
    };
}

export function addGraphNode(
    graph: IExperimentalNodeGraphState,
    type: TExperimentalNodeType,
    x?: number,
    y?: number,
): { graph: IExperimentalNodeGraphState; nodeId: string } {
    const next = cloneNodeGraph(graph);
    const seq = next.nextNodeSeq++;
    const nodeId = `exp-node-${seq}`;
    const def = EXPERIMENTAL_NODE_DEFINITIONS[type];
    const indexOffset = (next.nodes.length % 8) * 28;
    const colOffset = Math.floor(next.nodes.length / 8) * 250;
    const posX = Math.max(20, Math.round(x ?? (48 + colOffset + indexOffset)));
    const posY = Math.max(20, Math.round(y ?? (40 + indexOffset)));

    const node: IExperimentalGraphNode = {
        id: nodeId,
        type,
        x: posX,
        y: posY,
        ...(def.defaultExportFormat ? { exportFormat: def.defaultExportFormat } : {}),
    };
    next.nodes.push(node);
    return { graph: next, nodeId };
}

export function moveGraphNode(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    x: number,
    y: number,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes[idx].x = Math.max(12, Math.min(NODE_STAGE_MIN_WIDTH - 120, Math.round(x)));
    next.nodes[idx].y = Math.max(12, Math.min(NODE_STAGE_MIN_HEIGHT - 80, Math.round(y)));
    return next;
}

export function setGraphNodeExportFormat(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    format: string,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const node = graph.nodes[idx];
    const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
    if (!def.exportFormats || !def.exportFormats.some((opt) => opt.value === format)) {
        return graph;
    }
    if (node.exportFormat === format) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes[idx].exportFormat = format;
    return next;
}

export function setGraphNodeTargetCamera(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    targetCameraPanelId: string | undefined,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const node = graph.nodes[idx];
    if (node.type !== 'viewer') {
        return graph;
    }
    const normalized = typeof targetCameraPanelId === 'string' && targetCameraPanelId.trim().length > 0 ?
        targetCameraPanelId.trim() :
        undefined;
    if (node.targetCameraPanelId === normalized) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    if (normalized) {
        next.nodes[idx].targetCameraPanelId = normalized;
    } else {
        delete next.nodes[idx].targetCameraPanelId;
    }
    return next;
}

export function removeGraphNode(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
): IExperimentalNodeGraphState {
    if (!graph.nodes.some((n) => n.id === nodeId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes = next.nodes.filter((n) => n.id !== nodeId);
    next.edges = next.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId);
    return next;
}

export function isSocketDataTypeCompatible(
    outputType: TNodeSocketDataType,
    inputType: TNodeSocketDataType,
): boolean {
    if (inputType === 'any') {
        return outputType === 'mesh' || outputType === 'voxels' || outputType === 'blocks' || outputType === 'any';
    }
    if (outputType === 'any') {
        return false;
    }
    return outputType === inputType;
}

export function canConnectGraphSockets(
    graph: IExperimentalNodeGraphState,
    fromNodeId: string,
    fromSocketId: string,
    toNodeId: string,
    toSocketId: string,
): boolean {
    if (fromNodeId === toNodeId) {
        return false;
    }
    const fromNode = graph.nodes.find((n) => n.id === fromNodeId);
    const toNode = graph.nodes.find((n) => n.id === toNodeId);
    if (!fromNode || !toNode) {
        return false;
    }
    const fromSpec = EXPERIMENTAL_NODE_DEFINITIONS[fromNode.type].outputs.find((s) => s.id === fromSocketId);
    const toSpec = EXPERIMENTAL_NODE_DEFINITIONS[toNode.type].inputs.find((s) => s.id === toSocketId);
    if (!fromSpec || !toSpec) {
        return false;
    }
    return isSocketDataTypeCompatible(fromSpec.dataType, toSpec.dataType);
}

export function connectGraphSockets(
    graph: IExperimentalNodeGraphState,
    fromNodeId: string,
    fromSocketId: string,
    toNodeId: string,
    toSocketId: string,
): IExperimentalNodeGraphState {
    if (!canConnectGraphSockets(graph, fromNodeId, fromSocketId, toNodeId, toSocketId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    // An input socket accepts one active upstream source at a time.
    next.edges = next.edges.filter((e) => !(e.toNodeId === toNodeId && e.toSocketId === toSocketId));
    next.edges.push({
        id: `edge-${fromNodeId}:${fromSocketId}->${toNodeId}:${toSocketId}`,
        fromNodeId,
        fromSocketId,
        toNodeId,
        toSocketId,
    });
    return next;
}

export function disconnectGraphEdge(
    graph: IExperimentalNodeGraphState,
    edgeId: string,
): IExperimentalNodeGraphState {
    if (!graph.edges.some((e) => e.id === edgeId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.edges = next.edges.filter((e) => e.id !== edgeId);
    return next;
}

export function disconnectInputSocket(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    socketId: string,
): IExperimentalNodeGraphState {
    if (!graph.edges.some((e) => e.toNodeId === nodeId && e.toSocketId === socketId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.edges = next.edges.filter((e) => !(e.toNodeId === nodeId && e.toSocketId === socketId));
    return next;
}

export function getConnectedSourceForInput(
    graph: IExperimentalNodeGraphState,
    toNodeId: string,
    toSocketId: string = 'in',
): { edge: IExperimentalGraphEdge; sourceNode: IExperimentalGraphNode; sourceType: TConcreteNodeDataType } | null {
    const edge = graph.edges.find((e) => e.toNodeId === toNodeId && e.toSocketId === toSocketId);
    if (!edge) {
        return null;
    }
    const sourceNode = graph.nodes.find((n) => n.id === edge.fromNodeId);
    if (!sourceNode) {
        return null;
    }
    const outSpec = EXPERIMENTAL_NODE_DEFINITIONS[sourceNode.type].outputs.find((s) => s.id === edge.fromSocketId);
    if (!outSpec || outSpec.dataType === 'any') {
        return null;
    }
    return {
        edge,
        sourceNode,
        sourceType: outSpec.dataType,
    };
}

export function serializeNodeGraph(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphState {
    return cloneNodeGraph(graph);
}

export function deserializeNodeGraph(raw: unknown): IExperimentalNodeGraphState {
    if (!raw || typeof raw !== 'object') {
        return createEmptyNodeGraph();
    }
    const obj = raw as Record<string, unknown>;
    const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
    const nodes: IExperimentalGraphNode[] = [];
    const seenNodeIds = new Set<string>();
    let maxSeq = 0;

    for (let i = 0; i < rawNodes.length; ++i) {
        const entry = rawNodes[i];
        if (!entry || typeof entry !== 'object') continue;
        const r = entry as Record<string, unknown>;
        if (typeof r.id !== 'string' || !r.id || seenNodeIds.has(r.id)) continue;
        if (!isValidExperimentalNodeType(r.type)) continue;

        seenNodeIds.add(r.id);
        const seqMatch = /^exp-node-(\d+)$/.exec(r.id);
        if (seqMatch) {
            maxSeq = Math.max(maxSeq, parseInt(seqMatch[1], 10));
        }

        const def = EXPERIMENTAL_NODE_DEFINITIONS[r.type];
        const x = typeof r.x === 'number' && Number.isFinite(r.x) ?
            Math.max(12, Math.min(NODE_STAGE_MIN_WIDTH - 120, Math.round(r.x))) :
            48;
        const y = typeof r.y === 'number' && Number.isFinite(r.y) ?
            Math.max(12, Math.min(NODE_STAGE_MIN_HEIGHT - 80, Math.round(r.y))) :
            40;

        let exportFormat = def.defaultExportFormat;
        if (typeof r.exportFormat === 'string' && def.exportFormats?.some((f) => f.value === r.exportFormat)) {
            exportFormat = r.exportFormat;
        }
        const targetCameraPanelId = r.type === 'viewer' &&
            typeof r.targetCameraPanelId === 'string' &&
            r.targetCameraPanelId.trim().length > 0 ?
            r.targetCameraPanelId.trim() :
            undefined;

        nodes.push({
            id: r.id,
            type: r.type,
            x,
            y,
            ...(exportFormat ? { exportFormat } : {}),
            ...(targetCameraPanelId ? { targetCameraPanelId } : {}),
        });
    }

    const baseGraph: IExperimentalNodeGraphState = {
        nodes,
        edges: [],
        nextNodeSeq: typeof obj.nextNodeSeq === 'number' && Number.isFinite(obj.nextNodeSeq) ?
            Math.max(maxSeq + 1, Math.floor(obj.nextNodeSeq)) :
            maxSeq + 1,
    };

    const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
    let resolved = baseGraph;
    for (let i = 0; i < rawEdges.length; ++i) {
        const entry = rawEdges[i];
        if (!entry || typeof entry !== 'object') continue;
        const r = entry as Record<string, unknown>;
        if (
            typeof r.fromNodeId !== 'string' ||
            typeof r.fromSocketId !== 'string' ||
            typeof r.toNodeId !== 'string' ||
            typeof r.toSocketId !== 'string'
        ) {
            continue;
        }
        resolved = connectGraphSockets(resolved, r.fromNodeId, r.fromSocketId, r.toNodeId, r.toSocketId);
    }

    return resolved;
}
