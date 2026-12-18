export const TOTAL_PLAYER_INVENTORY_SLOTS = 32;
export const DEFAULT_OCCUPIED_INVENTORY_SLOTS = 5;
export const DEFAULT_BLOCK_STACK_SIZE = 64;
export const DEFAULT_SCAFFOLD_BLOCK = 'minecraft:dirt';

export const RECOMMENDED_SCAFFOLD_BLOCKS: readonly string[] = [
    'minecraft:dirt',
    'minecraft:cobblestone',
    'minecraft:netherrack',
    'minecraft:scaffolding',
    'minecraft:sand',
    'minecraft:oak_planks',
];

export const BUILD_PLANNER_STORAGE_KEY = 'voxelcraft_build_planner_prefs_v1';

export interface IBuildBlockRecord {
    x: number;
    y: number;
    z: number;
    blockName: string;
}

export interface IBuildPlannerConfig {
    occupiedSlots: number;
    scaffoldBlock: string;
    stackSizeOverrides: Record<string, number>;
}

export interface IBuildPlacementStep {
    index: number;
    x: number;
    y: number;
    z: number;
    blockName: string;
    kind: 'model' | 'scaffold';
    componentIndex: number;
}

export interface IBuildTripBlockRequirement {
    blockName: string;
    count: number;
    modelCount: number;
    scaffoldCount: number;
    stackSize: number;
    slotsUsed: number;
    fullStacks: number;
    remainder: number;
}

export interface IBuildTripPlan {
    iteration: number;
    startStepIndex: number;
    endStepIndex: number;
    totalBlocks: number;
    modelBlocks: number;
    scaffoldBlocks: number;
    minY: number;
    maxY: number;
    cumulativeMaxY: number;
    boundsMin: { x: number; y: number; z: number };
    boundsMax: { x: number; y: number; z: number };
    componentIndices: number[];
    slotsUsed: number;
    slotsAvailable: number;
    requirements: IBuildTripBlockRequirement[];
}

export interface IBuildStageWorldFocus {
    iteration: number;
    maxVisibleY: number;
    highlightMinY: number;
    highlightMaxY: number;
    center: { x: number; y: number; z: number };
    halfExtents: { x: number; y: number; z: number };
}

export interface IBuildPlanSummary {
    totalModelBlocks: number;
    totalScaffoldBlocks: number;
    totalBlocks: number;
    totalComponents: number;
    floatingComponents: number;
    totalSlots: number;
    occupiedSlots: number;
    availableSlots: number;
    scaffoldBlock: string;
    minY: number | null;
    maxY: number | null;
    uniqueBlockTypes: number;
    blockTotals: Array<{
        blockName: string;
        modelCount: number;
        scaffoldCount: number;
        totalCount: number;
        stackSize: number;
    }>;
    sequence: IBuildPlacementStep[];
    trips: IBuildTripPlan[];
}

function posKey(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
}

export function normalizeOccupiedSlots(value: number): number {
    if (!Number.isFinite(value)) {
        return DEFAULT_OCCUPIED_INVENTORY_SLOTS;
    }
    return Math.max(0, Math.min(TOTAL_PLAYER_INVENTORY_SLOTS - 1, Math.round(value)));
}

export function normalizeStackSize(value: number): number {
    if (!Number.isFinite(value)) {
        return DEFAULT_BLOCK_STACK_SIZE;
    }
    return Math.max(1, Math.min(9999, Math.round(value)));
}

export function normalizeScaffoldBlockName(name?: string): string {
    const trimmed = (name ?? '').trim();
    if (!trimmed) {
        return DEFAULT_SCAFFOLD_BLOCK;
    }
    return trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
}

export function createDefaultBuildPlannerConfig(): IBuildPlannerConfig {
    return {
        occupiedSlots: DEFAULT_OCCUPIED_INVENTORY_SLOTS,
        scaffoldBlock: DEFAULT_SCAFFOLD_BLOCK,
        stackSizeOverrides: {},
    };
}

export function loadBuildPlannerConfig(): IBuildPlannerConfig {
    const fallback = createDefaultBuildPlannerConfig();
    if (typeof localStorage === 'undefined') {
        return fallback;
    }
    try {
        const raw = localStorage.getItem(BUILD_PLANNER_STORAGE_KEY);
        if (!raw) {
            return fallback;
        }
        const parsed = JSON.parse(raw) as Partial<IBuildPlannerConfig>;
        const overrides: Record<string, number> = {};
        if (parsed.stackSizeOverrides && typeof parsed.stackSizeOverrides === 'object') {
            for (const [k, v] of Object.entries(parsed.stackSizeOverrides)) {
                if (typeof v === 'number' && Number.isFinite(v)) {
                    const norm = normalizeStackSize(v);
                    if (norm !== DEFAULT_BLOCK_STACK_SIZE) {
                        overrides[k] = norm;
                    }
                }
            }
        }
        return {
            occupiedSlots: normalizeOccupiedSlots(
                typeof parsed.occupiedSlots === 'number' ? parsed.occupiedSlots : fallback.occupiedSlots,
            ),
            scaffoldBlock: normalizeScaffoldBlockName(parsed.scaffoldBlock),
            stackSizeOverrides: overrides,
        };
    } catch (_) {
        return fallback;
    }
}

export function saveBuildPlannerConfig(config: IBuildPlannerConfig): void {
    if (typeof localStorage === 'undefined') {
        return;
    }
    try {
        const cleanedOverrides: Record<string, number> = {};
        for (const [k, v] of Object.entries(config.stackSizeOverrides)) {
            const norm = normalizeStackSize(v);
            if (norm !== DEFAULT_BLOCK_STACK_SIZE) {
                cleanedOverrides[k] = norm;
            }
        }
        const payload: IBuildPlannerConfig = {
            occupiedSlots: normalizeOccupiedSlots(config.occupiedSlots),
            scaffoldBlock: normalizeScaffoldBlockName(config.scaffoldBlock),
            stackSizeOverrides: cleanedOverrides,
        };
        localStorage.setItem(BUILD_PLANNER_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
}

export function getBlockStackSize(blockName: string, config: Pick<IBuildPlannerConfig, 'stackSizeOverrides'>): number {
    const raw = config.stackSizeOverrides[blockName];
    return raw === undefined ? DEFAULT_BLOCK_STACK_SIZE : normalizeStackSize(raw);
}

interface INormalizedBlock {
    idx: number;
    x: number;
    y: number;
    z: number;
    blockName: string;
}

interface ILayerNode {
    id: number;
    y: number;
    blocks: INormalizedBlock[];
    minX: number;
    minZ: number;
    centerX: number;
    centerZ: number;
    downNeighbors: number[];
    upNeighbors: number[];
}

function compareLayerNodes(a: ILayerNode, b: ILayerNode): number {
    if (a.y !== b.y) return a.y - b.y;
    if (a.blocks.length !== b.blocks.length) return b.blocks.length - a.blocks.length;
    if (a.minX !== b.minX) return a.minX - b.minX;
    return a.minZ - b.minZ;
}

function sortLayerBlocks(blocks: INormalizedBlock[]): INormalizedBlock[] {
    if (blocks.length <= 1) {
        return blocks.slice();
    }
    const sorted = blocks.slice().sort((a, b) => (a.x - b.x) || (a.z - b.z));
    if (sorted.length > 512) {
        const out: INormalizedBlock[] = [];
        let rowStart = 0;
        let reverseRow = false;
        while (rowStart < sorted.length) {
            const xVal = sorted[rowStart].x;
            let rowEnd = rowStart + 1;
            while (rowEnd < sorted.length && sorted[rowEnd].x === xVal) {
                rowEnd++;
            }
            if (!reverseRow) {
                for (let i = rowStart; i < rowEnd; ++i) out.push(sorted[i]);
            } else {
                for (let i = rowEnd - 1; i >= rowStart; --i) out.push(sorted[i]);
            }
            reverseRow = !reverseRow;
            rowStart = rowEnd;
        }
        return out;
    }
    const ordered: INormalizedBlock[] = [sorted.shift()!];
    while (sorted.length > 0) {
        const cur = ordered[ordered.length - 1];
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < sorted.length; ++i) {
            const cand = sorted[i];
            const dist = Math.abs(cand.x - cur.x) + Math.abs(cand.z - cur.z);
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
                if (dist <= 1) break;
            }
        }
        ordered.push(sorted.splice(bestIdx, 1)[0]);
    }
    return ordered;
}

function partition3DComponents(blocks: INormalizedBlock[]): INormalizedBlock[][] {
    const coordToIdx = new Map<string, number>();
    for (let i = 0; i < blocks.length; ++i) {
        const b = blocks[i];
        coordToIdx.set(posKey(b.x, b.y, b.z), i);
    }

    const visited = new Uint8Array(blocks.length);
    const components: INormalizedBlock[][] = [];
    const queue: number[] = [];

    for (let start = 0; start < blocks.length; ++start) {
        if (visited[start]) continue;
        visited[start] = 1;
        queue.length = 0;
        queue.push(start);
        const comp: INormalizedBlock[] = [];

        for (let q = 0; q < queue.length; ++q) {
            const curIdx = queue[q];
            const cur = blocks[curIdx];
            comp.push(cur);

            for (let dy = -1; dy <= 1; ++dy) {
                for (let dx = -1; dx <= 1; ++dx) {
                    for (let dz = -1; dz <= 1; ++dz) {
                        if (dx === 0 && dy === 0 && dz === 0) continue;
                        const nIdx = coordToIdx.get(posKey(cur.x + dx, cur.y + dy, cur.z + dz));
                        if (nIdx !== undefined && !visited[nIdx]) {
                            visited[nIdx] = 1;
                            queue.push(nIdx);
                        }
                    }
                }
            }
        }
        components.push(comp);
    }

    return components;
}

function buildLayerReebGraph(compBlocks: INormalizedBlock[]): {
    nodes: ILayerNode[];
    blockToNodeId: Map<number, number>;
} {
    const byY = new Map<number, INormalizedBlock[]>();
    const idxToBlock = new Map<number, INormalizedBlock>();
    for (let i = 0; i < compBlocks.length; ++i) {
        const b = compBlocks[i];
        idxToBlock.set(b.idx, b);
        let list = byY.get(b.y);
        if (!list) {
            list = [];
            byY.set(b.y, list);
        }
        list.push(b);
    }

    const ys = Array.from(byY.keys()).sort((a, b) => a - b);
    const nodes: ILayerNode[] = [];
    const blockToNodeId = new Map<number, number>();

    for (let yi = 0; yi < ys.length; ++yi) {
        const y = ys[yi];
        const layerBlocks = byY.get(y)!;
        const xzMap = new Map<string, number>();
        for (let i = 0; i < layerBlocks.length; ++i) {
            const b = layerBlocks[i];
            xzMap.set(`${b.x},${b.z}`, b.idx);
        }

        const visitedInLayer = new Set<number>();
        for (let i = 0; i < layerBlocks.length; ++i) {
            const seed = layerBlocks[i];
            if (visitedInLayer.has(seed.idx)) continue;

            const queue: INormalizedBlock[] = [seed];
            visitedInLayer.add(seed.idx);
            const rawCompBlocks: INormalizedBlock[] = [];

            for (let q = 0; q < queue.length; ++q) {
                const cur = queue[q];
                rawCompBlocks.push(cur);
                for (let dx = -1; dx <= 1; ++dx) {
                    for (let dz = -1; dz <= 1; ++dz) {
                        if (dx === 0 && dz === 0) continue;
                        const nBlockIdx = xzMap.get(`${cur.x + dx},${cur.z + dz}`);
                        if (nBlockIdx !== undefined && !visitedInLayer.has(nBlockIdx)) {
                            visitedInLayer.add(nBlockIdx);
                            const nBlock = idxToBlock.get(nBlockIdx);
                            if (nBlock) {
                                queue.push(nBlock);
                            }
                        }
                    }
                }
            }

            const sortedBlocks = sortLayerBlocks(rawCompBlocks);
            let minX = Infinity;
            let minZ = Infinity;
            let sumX = 0;
            let sumZ = 0;
            const nodeId = nodes.length;
            for (let k = 0; k < sortedBlocks.length; ++k) {
                const b = sortedBlocks[k];
                blockToNodeId.set(b.idx, nodeId);
                if (b.x < minX) minX = b.x;
                if (b.z < minZ) minZ = b.z;
                sumX += b.x;
                sumZ += b.z;
            }
            nodes.push({
                id: nodeId,
                y,
                blocks: sortedBlocks,
                minX,
                minZ,
                centerX: sumX / sortedBlocks.length,
                centerZ: sumZ / sortedBlocks.length,
                downNeighbors: [],
                upNeighbors: [],
            });
        }
    }

    // Build inter-layer vertical edges (26-connected across y <-> y + 1)
    const coordToBlockIdx = new Map<string, number>();
    for (let i = 0; i < compBlocks.length; ++i) {
        const b = compBlocks[i];
        coordToBlockIdx.set(posKey(b.x, b.y, b.z), b.idx);
    }

    const downSets = nodes.map(() => new Set<number>());
    const upSets = nodes.map(() => new Set<number>());

    for (let i = 0; i < nodes.length; ++i) {
        const node = nodes[i];
        const nextY = node.y + 1;
        for (let bi = 0; bi < node.blocks.length; ++bi) {
            const b = node.blocks[bi];
            for (let dx = -1; dx <= 1; ++dx) {
                for (let dz = -1; dz <= 1; ++dz) {
                    const upIdx = coordToBlockIdx.get(posKey(b.x + dx, nextY, b.z + dz));
                    if (upIdx === undefined) continue;
                    const upNodeId = blockToNodeId.get(upIdx);
                    if (upNodeId !== undefined) {
                        upSets[node.id].add(upNodeId);
                        downSets[upNodeId].add(node.id);
                    }
                }
            }
        }
    }

    for (let i = 0; i < nodes.length; ++i) {
        nodes[i].downNeighbors = Array.from(downSets[i]).sort((a, b) => compareLayerNodes(nodes[a], nodes[b]));
        nodes[i].upNeighbors = Array.from(upSets[i]).sort((a, b) => compareLayerNodes(nodes[a], nodes[b]));
    }

    return { nodes, blockToNodeId };
}

function isBaseDirectlyReachable(
    baseBlocks: readonly INormalizedBlock[],
    baseY: number,
    globalMinY: number,
    placedKeys: ReadonlySet<string>,
): boolean {
    if (baseY <= globalMinY) {
        return true;
    }
    for (let i = 0; i < baseBlocks.length; ++i) {
        const b = baseBlocks[i];
        for (let dy = -1; dy <= 1; ++dy) {
            for (let dx = -1; dx <= 1; ++dx) {
                for (let dz = -1; dz <= 1; ++dz) {
                    if (dx === 0 && dy === 0 && dz === 0) continue;
                    if (placedKeys.has(posKey(b.x + dx, b.y + dy, b.z + dz))) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}

function chooseReachableScaffoldBlocks(
    baseBlocks: readonly INormalizedBlock[],
    subMinY: number,
    globalMinY: number,
    placedKeys: ReadonlySet<string>,
    allModelKeys: ReadonlySet<string>,
): Array<{ x: number; y: number; z: number }> {
    if (subMinY <= globalMinY) {
        return [];
    }

    const candidates = baseBlocks
        .slice()
        .sort((a, b) => (a.x - b.x) || (a.z - b.z));

    const evalVerticalColumn = (cx: number, cz: number): Array<{ x: number; y: number; z: number }> | null => {
        let startY = globalMinY;
        for (let y = subMinY - 1; y >= globalMinY; --y) {
            const k = posKey(cx, y, cz);
            if (placedKeys.has(k)) {
                startY = y + 1;
                break;
            }
            if (allModelKeys.has(k)) {
                return null;
            }
        }
        if (startY >= subMinY) {
            return [];
        }
        const col: Array<{ x: number; y: number; z: number }> = [];
        for (let y = startY; y < subMinY; ++y) {
            col.push({ x: cx, y, z: cz });
        }
        return col;
    };

    let bestCol: Array<{ x: number; y: number; z: number }> | null = null;
    let bestIsDirect = false;

    const offsets: Array<{ dx: number; dz: number; direct: boolean }> = [
        { dx: 0, dz: 0, direct: true },
        { dx: -1, dz: 0, direct: false },
        { dx: 1, dz: 0, direct: false },
        { dx: 0, dz: -1, direct: false },
        { dx: 0, dz: 1, direct: false },
    ];

    for (let i = 0; i < candidates.length; ++i) {
        const cand = candidates[i];
        for (let oi = 0; oi < offsets.length; ++oi) {
            const off = offsets[oi];
            const col = evalVerticalColumn(cand.x + off.dx, cand.z + off.dz);
            if (!col) continue;
            if (col.length === 0) {
                return [];
            }
            if (
                bestCol === null ||
                col.length < bestCol.length ||
                (col.length === bestCol.length && off.direct && !bestIsDirect)
            ) {
                bestCol = col;
                bestIsDirect = off.direct;
            }
        }
    }

    if (bestCol !== null) {
        return bestCol;
    }

    // Fallback: locate nearest clear column within horizontal radius and bridge across at subMinY - 1
    const bridgeY = subMinY - 1;
    const triedColumns = new Set<string>();
    for (let i = 0; i < candidates.length; ++i) {
        const anchor = candidates[i];
        for (let radius = 1; radius <= 6; ++radius) {
            for (let dx = -radius; dx <= radius; ++dx) {
                const rem = radius - Math.abs(dx);
                const dzList = rem === 0 ? [0] : [-rem, rem];
                for (const dz of dzList) {
                    const cx = anchor.x + dx;
                    const cz = anchor.z + dz;
                    const ck = `${cx},${cz}`;
                    if (triedColumns.has(ck)) continue;
                    triedColumns.add(ck);

                    const col = evalVerticalColumn(cx, cz);
                    if (!col) continue;

                    const bridgePath: Array<{ x: number; y: number; z: number }> = [];
                    let validBridge = true;
                    const stepX = anchor.x >= cx ? 1 : -1;
                    for (let x = cx + stepX; x !== anchor.x + stepX; x += stepX) {
                        const k = posKey(x, bridgeY, cz);
                        if (allModelKeys.has(k) && !placedKeys.has(k)) {
                            validBridge = false;
                            break;
                        }
                        if (!placedKeys.has(k)) {
                            bridgePath.push({ x, y: bridgeY, z: cz });
                        }
                    }
                    if (!validBridge) continue;
                    const stepZ = anchor.z >= cz ? 1 : -1;
                    for (let z = cz + stepZ; z !== anchor.z + stepZ; z += stepZ) {
                        const k = posKey(anchor.x, bridgeY, z);
                        if (allModelKeys.has(k) && !placedKeys.has(k)) {
                            validBridge = false;
                            break;
                        }
                        if (!placedKeys.has(k)) {
                            bridgePath.push({ x: anchor.x, y: bridgeY, z });
                        }
                    }
                    if (validBridge) {
                        return [...col, ...bridgePath];
                    }
                }
            }
        }
    }

    return [];
}

function appendComponentBuildSteps(
    compBlocks: INormalizedBlock[],
    componentIndex: number,
    globalMinY: number,
    scaffoldBlock: string,
    placedKeys: Set<string>,
    allModelKeys: ReadonlySet<string>,
    sequence: IBuildPlacementStep[],
): { airborneStarts: number } {
    if (compBlocks.length === 0) {
        return { airborneStarts: 0 };
    }

    const { nodes } = buildLayerReebGraph(compBlocks);
    if (nodes.length === 0) {
        return { airborneStarts: 0 };
    }

    const built = new Uint8Array(nodes.length);
    let airborneStarts = 0;

    const pickLowestUnbuiltNode = (allowedMask: Uint8Array): number => {
        let bestId = -1;
        for (let i = 0; i < nodes.length; ++i) {
            if (!allowedMask[i] || built[i]) continue;
            if (bestId === -1 || compareLayerNodes(nodes[i], nodes[bestId]) < 0) {
                bestId = i;
            }
        }
        return bestId;
    };

    const collectUnbuiltDownBasin = (
        startDownId: number,
        maxAllowedY: number,
        parentAllowedMask: Uint8Array,
    ): Uint8Array => {
        const basinMask = new Uint8Array(nodes.length);
        const queue: number[] = [startDownId];
        basinMask[startDownId] = 1;
        for (let q = 0; q < queue.length; ++q) {
            const curId = queue[q];
            const curNode = nodes[curId];
            for (const dId of curNode.downNeighbors) {
                if (!built[dId] && parentAllowedMask[dId] && !basinMask[dId] && nodes[dId].y <= maxAllowedY) {
                    basinMask[dId] = 1;
                    queue.push(dId);
                }
            }
            for (const uId of curNode.upNeighbors) {
                if (!built[uId] && parentAllowedMask[uId] && !basinMask[uId] && nodes[uId].y <= maxAllowedY) {
                    basinMask[uId] = 1;
                    queue.push(uId);
                }
            }
        }
        return basinMask;
    };

    // Inspect unbuilt subgraph reachable from an upward branch (without passing through built nodes)
    // to detect whether it descends back down into hanging lower parts (e.g., Shoulders -> Arms).
    const computeUnbuiltSubgraphMinY = (startId: number, allowedMask: Uint8Array): number => {
        const seen = new Set<number>([startId]);
        const queue: number[] = [startId];
        let minY = nodes[startId].y;
        const maxInspect = nodes.length > 2500 ? 2000 : nodes.length;

        for (let q = 0; q < queue.length && seen.size < maxInspect; ++q) {
            const cur = nodes[queue[q]];
            if (cur.y < minY) minY = cur.y;
            for (const dId of cur.downNeighbors) {
                if (!built[dId] && allowedMask[dId] && !seen.has(dId)) {
                    seen.add(dId);
                    queue.push(dId);
                }
            }
            for (const uId of cur.upNeighbors) {
                if (!built[uId] && allowedMask[uId] && !seen.has(uId)) {
                    seen.add(uId);
                    queue.push(uId);
                }
            }
        }
        return minY;
    };

    const ensureReachableBase = (node: ILayerNode): void => {
        if (isBaseDirectlyReachable(node.blocks, node.y, globalMinY, placedKeys)) {
            return;
        }
        const scaffoldPositions = chooseReachableScaffoldBlocks(
            node.blocks,
            node.y,
            globalMinY,
            placedKeys,
            allModelKeys,
        );
        if (scaffoldPositions.length > 0) {
            airborneStarts++;
            for (let si = 0; si < scaffoldPositions.length; ++si) {
                const pos = scaffoldPositions[si];
                const k = posKey(pos.x, pos.y, pos.z);
                if (!placedKeys.has(k) && !allModelKeys.has(k)) {
                    placedKeys.add(k);
                    sequence.push({
                        index: sequence.length,
                        x: pos.x,
                        y: pos.y,
                        z: pos.z,
                        blockName: scaffoldBlock,
                        kind: 'scaffold',
                        componentIndex,
                    });
                }
            }
        }
    };

    const orderLayerBlocksFromSupport = (node: ILayerNode): INormalizedBlock[] => {
        const blocks = node.blocks;
        if (blocks.length <= 1 || node.y <= globalMinY) {
            return blocks;
        }
        const seeds: INormalizedBlock[] = [];
        const isSeed = new Uint8Array(blocks.length);
        const xzMap = new Map<string, number>();

        for (let i = 0; i < blocks.length; ++i) {
            const b = blocks[i];
            xzMap.set(`${b.x},${b.z}`, i);
            let supported = false;
            for (let dy = -1; dy <= 1 && !supported; ++dy) {
                for (let dx = -1; dx <= 1 && !supported; ++dx) {
                    for (let dz = -1; dz <= 1; ++dz) {
                        if (dx === 0 && dy === 0 && dz === 0) continue;
                        if (placedKeys.has(posKey(b.x + dx, b.y + dy, b.z + dz))) {
                            supported = true;
                            break;
                        }
                    }
                }
            }
            if (supported) {
                isSeed[i] = 1;
                seeds.push(b);
            }
        }

        if (seeds.length === 0 || seeds.length === blocks.length) {
            return blocks;
        }

        const ordered: INormalizedBlock[] = [];
        const visited = new Uint8Array(blocks.length);
        const queue: number[] = [];

        for (let i = 0; i < blocks.length; ++i) {
            if (isSeed[i]) {
                visited[i] = 1;
                queue.push(i);
            }
        }

        for (let q = 0; q < queue.length; ++q) {
            const idx = queue[q];
            const cur = blocks[idx];
            ordered.push(cur);

            for (let dx = -1; dx <= 1; ++dx) {
                for (let dz = -1; dz <= 1; ++dz) {
                    if (dx === 0 && dz === 0) continue;
                    const nIdx = xzMap.get(`${cur.x + dx},${cur.z + dz}`);
                    if (nIdx !== undefined && !visited[nIdx]) {
                        visited[nIdx] = 1;
                        queue.push(nIdx);
                    }
                }
            }
        }

        for (let i = 0; i < blocks.length; ++i) {
            if (!visited[i]) {
                ordered.push(blocks[i]);
            }
        }

        return ordered;
    };

    const visit = (nodeId: number, allowedMask: Uint8Array, checkBaseReachability: boolean): void => {
        if (built[nodeId] || !allowedMask[nodeId]) {
            return;
        }
        const node = nodes[nodeId];

        if (checkBaseReachability) {
            ensureReachableBase(node);
        }

        const layerBlocks = orderLayerBlocksFromSupport(node);
        built[nodeId] = 1;
        for (let i = 0; i < layerBlocks.length; ++i) {
            const b = layerBlocks[i];
            placedKeys.add(posKey(b.x, b.y, b.z));
            sequence.push({
                index: sequence.length,
                x: b.x,
                y: b.y,
                z: b.z,
                blockName: b.blockName,
                kind: 'model',
                componentIndex,
            });
        }

        // Case 1 (Merge upward): stop climbing upward when another unbuilt part joins at this layer;
        // descend to the lowest base of that joining part and build it bottom-up (with scaffold if needed) up to (node.y - 1).
        for (const downId of node.downNeighbors) {
            if (built[downId] || !allowedMask[downId]) continue;
            const basinMask = collectUnbuiltDownBasin(downId, node.y - 1, allowedMask);
            while (true) {
                const subSeed = pickLowestUnbuiltNode(basinMask);
                if (subSeed === -1) break;
                visit(subSeed, basinMask, true);
            }
        }

        // Case 2 (Split upward): prioritize upward branches that lead down into unbuilt hanging lower parts
        // (e.g., shoulders leading down to arms) before continuing strictly upward (e.g., neck -> head).
        const unbuiltUps = node.upNeighbors.filter((upId) => !built[upId] && allowedMask[upId]);
        if (unbuiltUps.length > 1) {
            const branchMinY = new Map<number, number>();
            for (let i = 0; i < unbuiltUps.length; ++i) {
                const upId = unbuiltUps[i];
                branchMinY.set(upId, computeUnbuiltSubgraphMinY(upId, allowedMask));
            }
            unbuiltUps.sort((a, b) => {
                const minA = branchMinY.get(a) ?? nodes[a].y;
                const minB = branchMinY.get(b) ?? nodes[b].y;
                const hangsA = minA <= node.y ? 0 : 1;
                const hangsB = minB <= node.y ? 0 : 1;
                if (hangsA !== hangsB) return hangsA - hangsB;
                if (minA !== minB) return minA - minB;
                return compareLayerNodes(nodes[a], nodes[b]);
            });
        }

        for (let i = 0; i < unbuiltUps.length; ++i) {
            const upId = unbuiltUps[i];
            if (!built[upId] && allowedMask[upId]) {
                visit(upId, allowedMask, false);
            }
        }
    };

    const fullMask = new Uint8Array(nodes.length).fill(1);
    while (true) {
        const seedId = pickLowestUnbuiltNode(fullMask);
        if (seedId === -1) break;
        visit(seedId, fullMask, true);
    }

    return { airborneStarts };
}

export function generateBuildOrderSequence(
    records: readonly IBuildBlockRecord[],
    scaffoldBlock = DEFAULT_SCAFFOLD_BLOCK,
): {
    sequence: IBuildPlacementStep[];
    totalComponents: number;
    floatingComponents: number;
    minY: number | null;
    maxY: number | null;
} {
    const dedupMap = new Map<string, INormalizedBlock>();
    for (let i = 0; i < records.length; ++i) {
        const r = records[i];
        const x = Math.round(r.x);
        const y = Math.round(r.y);
        const z = Math.round(r.z);
        const key = posKey(x, y, z);
        if (!dedupMap.has(key)) {
            dedupMap.set(key, {
                idx: dedupMap.size,
                x,
                y,
                z,
                blockName: r.blockName,
            });
        }
    }

    const blocks = Array.from(dedupMap.values());
    if (blocks.length === 0) {
        return {
            sequence: [],
            totalComponents: 0,
            floatingComponents: 0,
            minY: null,
            maxY: null,
        };
    }

    let globalMinY = Infinity;
    let globalMaxY = -Infinity;
    for (let i = 0; i < blocks.length; ++i) {
        if (blocks[i].y < globalMinY) globalMinY = blocks[i].y;
        if (blocks[i].y > globalMaxY) globalMaxY = blocks[i].y;
    }

    const normScaffold = normalizeScaffoldBlockName(scaffoldBlock);
    const allModelKeys = new Set<string>(dedupMap.keys());
    const rawComponents = partition3DComponents(blocks);

    // Process disconnected 3D components sequentially: grounded parts first (lowest minY),
    // finishing each independent structure completely before moving on to the next.
    const componentMetas = rawComponents.map((comp) => {
        let minY = Infinity;
        let minX = Infinity;
        let minZ = Infinity;
        for (let i = 0; i < comp.length; ++i) {
            if (comp[i].y < minY) minY = comp[i].y;
            if (comp[i].x < minX) minX = comp[i].x;
            if (comp[i].z < minZ) minZ = comp[i].z;
        }
        return { comp, minY, minX, minZ };
    });

    componentMetas.sort((a, b) => {
        if (a.minY !== b.minY) return a.minY - b.minY;
        if (a.comp.length !== b.comp.length) return b.comp.length - a.comp.length;
        if (a.minX !== b.minX) return a.minX - b.minX;
        return a.minZ - b.minZ;
    });

    const sequence: IBuildPlacementStep[] = [];
    const placedKeys = new Set<string>();
    let floatingComponents = 0;

    for (let ci = 0; ci < componentMetas.length; ++ci) {
        const { comp } = componentMetas[ci];
        const { airborneStarts } = appendComponentBuildSteps(
            comp,
            ci,
            globalMinY,
            normScaffold,
            placedKeys,
            allModelKeys,
            sequence,
        );
        floatingComponents += airborneStarts;
    }

    return {
        sequence,
        totalComponents: componentMetas.length,
        floatingComponents,
        minY: globalMinY,
        maxY: globalMaxY,
    };
}

export function packSequenceIntoTrips(
    sequence: readonly IBuildPlacementStep[],
    config: IBuildPlannerConfig,
): IBuildTripPlan[] {
    if (sequence.length === 0) {
        return [];
    }

    const occupiedSlots = normalizeOccupiedSlots(config.occupiedSlots);
    const availableSlots = TOTAL_PLAYER_INVENTORY_SLOTS - occupiedSlots;
    const trips: IBuildTripPlan[] = [];

    let cursor = 0;
    let runningCumulativeMaxY = -Infinity;
    while (cursor < sequence.length) {
        const counts = new Map<string, { modelCount: number; scaffoldCount: number }>();
        let usedSlots = 0;
        let end = cursor;
        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;
        let modelBlocks = 0;
        let scaffoldBlocks = 0;
        const compSet = new Set<number>();

        while (end < sequence.length) {
            const step = sequence[end];
            const prev = counts.get(step.blockName) ?? { modelCount: 0, scaffoldCount: 0 };
            const prevTotal = prev.modelCount + prev.scaffoldCount;
            const stackSize = getBlockStackSize(step.blockName, config);
            const prevSlots = prevTotal === 0 ? 0 : Math.ceil(prevTotal / stackSize);
            const nextSlots = Math.ceil((prevTotal + 1) / stackSize);
            const candidateTotalSlots = usedSlots - prevSlots + nextSlots;

            if (candidateTotalSlots > availableSlots) {
                break;
            }

            usedSlots = candidateTotalSlots;
            if (step.kind === 'scaffold') {
                prev.scaffoldCount++;
                scaffoldBlocks++;
            } else {
                prev.modelCount++;
                modelBlocks++;
            }
            counts.set(step.blockName, prev);
            if (step.x < minX) minX = step.x;
            if (step.y < minY) minY = step.y;
            if (step.z < minZ) minZ = step.z;
            if (step.x > maxX) maxX = step.x;
            if (step.y > maxY) maxY = step.y;
            if (step.z > maxZ) maxZ = step.z;
            compSet.add(step.componentIndex);
            end++;
        }

        runningCumulativeMaxY = Math.max(runningCumulativeMaxY, maxY);

        const requirements: IBuildTripBlockRequirement[] = [];
        counts.forEach((entry, blockName) => {
            const count = entry.modelCount + entry.scaffoldCount;
            const stackSize = getBlockStackSize(blockName, config);
            const slotsUsed = Math.ceil(count / stackSize);
            const fullStacks = Math.floor(count / stackSize);
            const remainder = count % stackSize;
            requirements.push({
                blockName,
                count,
                modelCount: entry.modelCount,
                scaffoldCount: entry.scaffoldCount,
                stackSize,
                slotsUsed,
                fullStacks,
                remainder,
            });
        });

        requirements.sort((a, b) => {
            if (b.slotsUsed !== a.slotsUsed) return b.slotsUsed - a.slotsUsed;
            if (b.count !== a.count) return b.count - a.count;
            return a.blockName.localeCompare(b.blockName);
        });

        trips.push({
            iteration: trips.length + 1,
            startStepIndex: cursor,
            endStepIndex: end - 1,
            totalBlocks: end - cursor,
            modelBlocks,
            scaffoldBlocks,
            minY,
            maxY,
            cumulativeMaxY: runningCumulativeMaxY,
            boundsMin: { x: minX, y: minY, z: minZ },
            boundsMax: { x: maxX, y: maxY, z: maxZ },
            componentIndices: Array.from(compSet).sort((a, b) => a - b),
            slotsUsed: usedSlots,
            slotsAvailable: availableSlots,
            requirements,
        });

        cursor = end;
    }

    return trips;
}

export function getModelBlockStageMap(plan: IBuildPlanSummary): Map<string, number> {
    const map = new Map<string, number>();
    for (let ti = 0; ti < plan.trips.length; ++ti) {
        const trip = plan.trips[ti];
        for (let si = trip.startStepIndex; si <= trip.endStepIndex; ++si) {
            const step = plan.sequence[si];
            if (step && step.kind === 'model') {
                map.set(posKey(step.x, step.y, step.z), trip.iteration);
            }
        }
    }
    return map;
}

export function computeBuildStageFocus(
    plan: IBuildPlanSummary,
    iteration: number,
    gridOffset: { x: number; y: number; z: number },
    voxelSize: number,
): IBuildStageWorldFocus | null {
    const trip = plan.trips.find((t) => t.iteration === iteration);
    if (!trip) {
        return null;
    }
    const safeVoxel = Number.isFinite(voxelSize) && voxelSize > 0 ? voxelSize : 0.05;
    const minWX = (trip.boundsMin.x - 0.5 + gridOffset.x) * safeVoxel;
    const maxWX = (trip.boundsMax.x + 0.5 + gridOffset.x) * safeVoxel;
    const minWY = (trip.boundsMin.y - 0.5 + gridOffset.y) * safeVoxel;
    const maxWY = (trip.boundsMax.y + 0.5 + gridOffset.y) * safeVoxel;
    const minWZ = (trip.boundsMin.z - 0.5 + gridOffset.z) * safeVoxel;
    const maxWZ = (trip.boundsMax.z + 0.5 + gridOffset.z) * safeVoxel;

    return {
        iteration: trip.iteration,
        maxVisibleY: trip.cumulativeMaxY,
        highlightMinY: trip.minY,
        highlightMaxY: trip.maxY,
        center: {
            x: (minWX + maxWX) * 0.5,
            y: (minWY + maxWY) * 0.5,
            z: (minWZ + maxWZ) * 0.5,
        },
        halfExtents: {
            x: Math.max(0.5 * safeVoxel, (maxWX - minWX) * 0.5),
            y: Math.max(0.5 * safeVoxel, (maxWY - minWY) * 0.5),
            z: Math.max(0.5 * safeVoxel, (maxWZ - minWZ) * 0.5),
        },
    };
}

export function computeBuildPlan(
    records: readonly IBuildBlockRecord[],
    config: IBuildPlannerConfig,
): IBuildPlanSummary {
    const occupiedSlots = normalizeOccupiedSlots(config.occupiedSlots);
    const availableSlots = TOTAL_PLAYER_INVENTORY_SLOTS - occupiedSlots;
    const scaffoldBlock = normalizeScaffoldBlockName(config.scaffoldBlock);

    const normalizedConfig: IBuildPlannerConfig = {
        occupiedSlots,
        scaffoldBlock,
        stackSizeOverrides: config.stackSizeOverrides ?? {},
    };

    const { sequence, totalComponents, floatingComponents, minY, maxY } = generateBuildOrderSequence(
        records,
        scaffoldBlock,
    );
    const trips = packSequenceIntoTrips(sequence, normalizedConfig);

    const totalsMap = new Map<string, { modelCount: number; scaffoldCount: number }>();
    let totalModelBlocks = 0;
    let totalScaffoldBlocks = 0;

    for (let i = 0; i < sequence.length; ++i) {
        const s = sequence[i];
        const entry = totalsMap.get(s.blockName) ?? { modelCount: 0, scaffoldCount: 0 };
        if (s.kind === 'scaffold') {
            entry.scaffoldCount++;
            totalScaffoldBlocks++;
        } else {
            entry.modelCount++;
            totalModelBlocks++;
        }
        totalsMap.set(s.blockName, entry);
    }

    const blockTotals = Array.from(totalsMap.entries())
        .map(([blockName, counts]) => ({
            blockName,
            modelCount: counts.modelCount,
            scaffoldCount: counts.scaffoldCount,
            totalCount: counts.modelCount + counts.scaffoldCount,
            stackSize: getBlockStackSize(blockName, normalizedConfig),
        }))
        .sort((a, b) => {
            if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
            return a.blockName.localeCompare(b.blockName);
        });

    return {
        totalModelBlocks,
        totalScaffoldBlocks,
        totalBlocks: sequence.length,
        totalComponents,
        floatingComponents,
        totalSlots: TOTAL_PLAYER_INVENTORY_SLOTS,
        occupiedSlots,
        availableSlots,
        scaffoldBlock,
        minY,
        maxY,
        uniqueBlockTypes: blockTotals.length,
        blockTotals,
        sequence,
        trips,
    };
}

export function formatStackBreakdown(count: number, stackSize: number): string {
    const safeStack = normalizeStackSize(stackSize);
    const full = Math.floor(count / safeStack);
    const rem = count % safeStack;
    if (full <= 0) {
        return `${count}`;
    }
    if (rem === 0) {
        return `${full}×${safeStack}`;
    }
    return `${full}×${safeStack} + ${rem}`;
}

export function formatBuildPlanText(plan: IBuildPlanSummary, structureName?: string): string {
    const lines: string[] = [];
    if (structureName) {
        lines.push(`# ${structureName}`);
    }
    lines.push(
        `Trips: ${plan.trips.length} | Blocks: ${plan.totalBlocks} (Model: ${plan.totalModelBlocks}, Scaffold: ${plan.totalScaffoldBlocks}) | Slots: ${plan.availableSlots}/${plan.totalSlots} (${plan.occupiedSlots} occupied)`,
    );
    lines.push('');
    for (const trip of plan.trips) {
        lines.push(
            `=== Iteration ${trip.iteration} | Blocks: ${trip.totalBlocks} | Slots: ${trip.slotsUsed}/${trip.slotsAvailable} | Y: ${trip.minY}..${trip.maxY} ===`,
        );
        for (const req of trip.requirements) {
            const breakdown = formatStackBreakdown(req.count, req.stackSize);
            const tag = req.scaffoldCount > 0 ?
                (req.modelCount > 0 ? ' [model+scaffold]' : ' [scaffold]') :
                '';
            lines.push(`  - ${req.blockName}: ${req.count} (${breakdown}, ${req.slotsUsed} slot(s))${tag}`);
        }
        lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
}

