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
    segmentId?: number;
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

function appendComponentBuildSteps(
    compBlocks: INormalizedBlock[],
    componentIndex: number,
    globalMinY: number,
    placedKeys: Set<string>,
    sequence: IBuildPlacementStep[],
    segmentState: { current: number; segmentStartLen: number },
): void {
    if (compBlocks.length === 0) {
        return;
    }

    const { nodes } = buildLayerReebGraph(compBlocks);
    if (nodes.length === 0) {
        return;
    }

    const built = new Uint8Array(nodes.length);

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
        excludeNodeId: number,
        parentAllowedMask: Uint8Array,
    ): { basinMask: Uint8Array; cutOffUpNeighbors: number[] } => {
        const basinMask = new Uint8Array(nodes.length);
        const cutOffSet = new Set<number>();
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
                if (!built[uId] && parentAllowedMask[uId] && !basinMask[uId]) {
                    if (nodes[uId].y <= maxAllowedY) {
                        basinMask[uId] = 1;
                        queue.push(uId);
                    } else if (uId !== excludeNodeId) {
                        cutOffSet.add(uId);
                    }
                }
            }
        }
        return { basinMask, cutOffUpNeighbors: Array.from(cutOffSet) };
    };

    // Inspect unbuilt subgraph reachable from an upward branch (without passing through built nodes).
    // Genuine hanging branches (e.g., Shoulders -> Arms) descend back to <= node.y directly via
    // nodes at y <= node.y + 1 without first climbing far up the torso to a distant shoulder merge.
    const computeUnbuiltSubgraphInfo = (
        startId: number,
        parentY: number,
        allowedMask: Uint8Array,
    ): { directMinY: number; maxY: number; blockCount: number; truncated: boolean } => {
        const seen = new Set<number>([startId]);
        const queue: number[] = [startId];
        let maxY = nodes[startId].y;
        let blockCount = 0;
        const maxInspect = nodes.length > 2500 ? 1500 : nodes.length;

        for (let q = 0; q < queue.length; ++q) {
            const cur = nodes[queue[q]];
            if (cur.y > maxY) maxY = cur.y;
            blockCount += cur.blocks.length;
            if (seen.size >= maxInspect) {
                continue;
            }
            for (const dId of cur.downNeighbors) {
                if (!built[dId] && allowedMask[dId] && !seen.has(dId)) {
                    seen.add(dId);
                    queue.push(dId);
                    if (seen.size >= maxInspect) break;
                }
            }
            if (seen.size >= maxInspect) {
                continue;
            }
            for (const uId of cur.upNeighbors) {
                if (!built[uId] && allowedMask[uId] && !seen.has(uId)) {
                    seen.add(uId);
                    queue.push(uId);
                    if (seen.size >= maxInspect) break;
                }
            }
        }

        // Local drop check: can we descend to <= parentY staying near parentY (y <= parentY + 2)?
        let directMinY = nodes[startId].y;
        const dropCeiling = parentY + 2;
        if (nodes[startId].y <= dropCeiling) {
            const dropSeen = new Set<number>([startId]);
            const dropQueue: number[] = [startId];
            const maxDropInspect = nodes.length > 2500 ? 600 : nodes.length;
            for (let q = 0; q < dropQueue.length; ++q) {
                const cur = nodes[dropQueue[q]];
                if (cur.y < directMinY) directMinY = cur.y;
                if (dropSeen.size >= maxDropInspect) continue;
                for (const dId of cur.downNeighbors) {
                    if (!built[dId] && allowedMask[dId] && !dropSeen.has(dId) && nodes[dId].y <= dropCeiling) {
                        dropSeen.add(dId);
                        dropQueue.push(dId);
                        if (dropSeen.size >= maxDropInspect) break;
                    }
                }
                if (dropSeen.size >= maxDropInspect) continue;
                for (const uId of cur.upNeighbors) {
                    if (!built[uId] && allowedMask[uId] && !dropSeen.has(uId) && nodes[uId].y <= dropCeiling) {
                        dropSeen.add(uId);
                        dropQueue.push(uId);
                        if (dropSeen.size >= maxDropInspect) break;
                    }
                }
            }
        }

        return { directMinY, maxY, blockCount, truncated: seen.size >= maxInspect && maxInspect < nodes.length };
    };

    const startNewSegmentIfNonEmpty = (): void => {
        if (sequence.length > segmentState.segmentStartLen) {
            segmentState.current++;
            segmentState.segmentStartLen = sequence.length;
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

    const visit = (nodeId: number, allowedMask: Uint8Array): void => {
        if (built[nodeId] || !allowedMask[nodeId]) {
            return;
        }
        const node = nodes[nodeId];

        // Case 1 (Merge upward): DO NOT place this connecting layer yet!
        // Stop strictly below it, start a separate trip segment for each unbuilt joining/hanging part,
        // build those parts bottom-up up to (node.y - 1),
        // and only then start a fresh trip segment to place this merge layer cleanly on top of finished supports.
        const deferredCutOffUps: number[] = [];
        const hasUnbuiltDown = node.downNeighbors.some((downId) => !built[downId] && allowedMask[downId]);
        if (hasUnbuiltDown) {
            for (const downId of node.downNeighbors) {
                if (built[downId] || !allowedMask[downId]) continue;
                const { basinMask, cutOffUpNeighbors } = collectUnbuiltDownBasin(
                    downId,
                    node.y - 1,
                    nodeId,
                    allowedMask,
                );
                for (let ci = 0; ci < cutOffUpNeighbors.length; ++ci) {
                    deferredCutOffUps.push(cutOffUpNeighbors[ci]);
                }
                while (true) {
                    const subSeed = pickLowestUnbuiltNode(basinMask);
                    if (subSeed === -1) break;
                    startNewSegmentIfNonEmpty();
                    visit(subSeed, basinMask);
                }
            }
            if (built[nodeId]) {
                return;
            }
            startNewSegmentIfNonEmpty();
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
                segmentId: segmentState.current,
            });
        }

        // Case 2 (Split upward): combine direct upward neighbors with any rising side branches cut off
        // at this merge layer (e.g., an outer horn on a basin), then sort so:
        //  1) hanging branches descending below node.y (e.g., shoulders -> arms) run FIRST,
        //  2) dead-end / shorter protrusions (lowest maxY) run immediately before climbing the tall trunk,
        //  3) smaller branches finish before larger ones when heights tie.
        const upSet = new Set<number>();
        for (let i = 0; i < node.upNeighbors.length; ++i) {
            const upId = node.upNeighbors[i];
            if (!built[upId] && allowedMask[upId]) {
                upSet.add(upId);
            }
        }
        for (let i = 0; i < deferredCutOffUps.length; ++i) {
            const upId = deferredCutOffUps[i];
            if (!built[upId] && allowedMask[upId]) {
                upSet.add(upId);
            }
        }
        const unbuiltUps = Array.from(upSet);
        if (unbuiltUps.length > 1) {
            const branchInfo = new Map<number, { directMinY: number; maxY: number; blockCount: number; truncated: boolean }>();
            for (let i = 0; i < unbuiltUps.length; ++i) {
                const upId = unbuiltUps[i];
                branchInfo.set(upId, computeUnbuiltSubgraphInfo(upId, node.y, allowedMask));
            }
            unbuiltUps.sort((a, b) => {
                const infoA = branchInfo.get(a)!;
                const infoB = branchInfo.get(b)!;
                const hangsA = infoA.directMinY <= node.y ? 0 : 1;
                const hangsB = infoB.directMinY <= node.y ? 0 : 1;
                if (hangsA !== hangsB) return hangsA - hangsB;
                if (hangsA === 0 && infoA.directMinY !== infoB.directMinY) {
                    return infoA.directMinY - infoB.directMinY;
                }
                if (infoA.truncated !== infoB.truncated) {
                    return infoA.truncated ? 1 : -1;
                }
                if (infoA.maxY !== infoB.maxY) {
                    return infoA.maxY - infoB.maxY;
                }
                if (infoA.blockCount !== infoB.blockCount) {
                    return infoA.blockCount - infoB.blockCount;
                }
                return compareLayerNodes(nodes[a], nodes[b]);
            });
        }

        let startedUpBranch = false;
        for (let i = 0; i < unbuiltUps.length; ++i) {
            const upId = unbuiltUps[i];
            if (!built[upId] && allowedMask[upId]) {
                if (startedUpBranch) {
                    startNewSegmentIfNonEmpty();
                }
                startedUpBranch = true;
                visit(upId, allowedMask);
            }
        }
    };

    const fullMask = new Uint8Array(nodes.length).fill(1);
    while (true) {
        const seedId = pickLowestUnbuiltNode(fullMask);
        if (seedId === -1) break;
        startNewSegmentIfNonEmpty();
        visit(seedId, fullMask);
    }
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
    const segmentState = { current: 0, segmentStartLen: 0 };

    for (let ci = 0; ci < componentMetas.length; ++ci) {
        const { comp } = componentMetas[ci];
        if (sequence.length > segmentState.segmentStartLen) {
            segmentState.current++;
            segmentState.segmentStartLen = sequence.length;
        }
        appendComponentBuildSteps(
            comp,
            ci,
            globalMinY,
            placedKeys,
            sequence,
            segmentState,
        );
    }

    void scaffoldBlock;
    return {
        sequence,
        totalComponents: componentMetas.length,
        floatingComponents: 0,
        minY: globalMinY,
        maxY: globalMaxY,
    };
}

function computeTripGroupIds(sequence: readonly IBuildPlacementStep[]): Int32Array {
    const groupIds = new Int32Array(sequence.length);
    if (sequence.length === 0) {
        return groupIds;
    }

    interface ISegRun {
        start: number;
        end: number; // inclusive
        componentIndex: number;
        segmentId: number | undefined;
        modelBlocks: number;
        minX: number;
        maxX: number;
        minY: number;
        maxY: number;
        minZ: number;
        maxZ: number;
        isMajor: boolean;
        groupId: number;
    }

    const runs: ISegRun[] = [];
    const compStats = new Map<number, { modelBlocks: number; minY: number; maxY: number }>();

    let i = 0;
    while (i < sequence.length) {
        const first = sequence[i];
        let j = i;
        let modelBlocks = 0;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;

        while (j < sequence.length) {
            const s = sequence[j];
            if (j > i) {
                if (s.componentIndex !== first.componentIndex) break;
                if (first.segmentId !== undefined && s.segmentId !== undefined && s.segmentId !== first.segmentId) {
                    break;
                }
                if ((first.segmentId === undefined) !== (s.segmentId === undefined)) {
                    break;
                }
            }
            if (s.kind === 'model') {
                modelBlocks++;
                if (s.x < minX) minX = s.x;
                if (s.x > maxX) maxX = s.x;
                if (s.y < minY) minY = s.y;
                if (s.y > maxY) maxY = s.y;
                if (s.z < minZ) minZ = s.z;
                if (s.z > maxZ) maxZ = s.z;
            }
            j++;
        }

        if (modelBlocks === 0) {
            minX = first.x;
            maxX = first.x;
            minY = first.y;
            maxY = first.y;
            minZ = first.z;
            maxZ = first.z;
        }

        const prevStat = compStats.get(first.componentIndex);
        if (!prevStat) {
            compStats.set(first.componentIndex, { modelBlocks, minY, maxY });
        } else {
            prevStat.modelBlocks += modelBlocks;
            if (minY < prevStat.minY) prevStat.minY = minY;
            if (maxY > prevStat.maxY) prevStat.maxY = maxY;
        }

        runs.push({
            start: i,
            end: j - 1,
            componentIndex: first.componentIndex,
            segmentId: first.segmentId,
            modelBlocks,
            minX,
            maxX,
            minY,
            maxY,
            minZ,
            maxZ,
            isMajor: false,
            groupId: runs.length,
        });
        i = j;
    }

    // Mark major structural parts vs small cosmetic/detail fragments (boot toes, fingers, chins, hair tips, belt buckles).
    // Only major structural parts force a fresh trip boundary; minor fragments attach to their closer adjacent major part
    // without reordering any steps.
    for (let ri = 0; ri < runs.length; ++ri) {
        const r = runs[ri];
        const stat = compStats.get(r.componentIndex)!;
        const compHeight = Math.max(1, stat.maxY - stat.minY + 1);
        const runHeight = Math.max(1, r.maxY - r.minY + 1);
        r.isMajor =
            r.modelBlocks > stat.modelBlocks * 0.03 ||
            (r.modelBlocks >= 3 && runHeight > Math.max(2, compHeight * 0.18));
    }

    const boxDistSq = (a: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }, b: ISegRun): number => {
        const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
        const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
        const dz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ);
        return dx * dx + dy * dy + dz * dz;
    };

    // Assign each minor run to its closer adjacent major run within the same component,
    // keeping sequence order strictly monotonic so every trip remains a contiguous slice.
    let ri = 0;
    while (ri < runs.length) {
        if (runs[ri].isMajor) {
            ri++;
            continue;
        }
        const compIdx = runs[ri].componentIndex;
        let rj = ri;
        while (rj < runs.length && !runs[rj].isMajor && runs[rj].componentIndex === compIdx) {
            rj++;
        }

        const prevMajor = ri > 0 && runs[ri - 1].componentIndex === compIdx ? runs[ri - 1] : null;
        const nextMajor = rj < runs.length && runs[rj].componentIndex === compIdx ? runs[rj] : null;

        // Partition [ri..rj-1] into a prefix attached to prevMajor and a suffix attached to nextMajor
        // based on each run's individual 3D proximity (preventing a far-away coat hem on the left
        // side from merging into the right leg!).
        let splitIdx = rj; // all go to prevMajor by default
        if (prevMajor && nextMajor) {
            let bestCost = Infinity;
            for (let s = ri; s <= rj; ++s) {
                let cost = 0;
                for (let k = ri; k < s; ++k) {
                    cost += boxDistSq(runs[k], prevMajor);
                }
                for (let k = s; k < rj; ++k) {
                    cost += boxDistSq(runs[k], nextMajor);
                }
                if (cost < bestCost || (cost === bestCost && s < splitIdx)) {
                    bestCost = cost;
                    splitIdx = s;
                }
            }
        } else if (nextMajor) {
            splitIdx = ri;
        }

        for (let k = ri; k < splitIdx; ++k) {
            runs[k].groupId = prevMajor!.groupId;
        }
        for (let k = splitIdx; k < rj; ++k) {
            runs[k].groupId = nextMajor!.groupId;
        }
        ri = rj;
    }

    for (let r = 0; r < runs.length; ++r) {
        const run = runs[r];
        for (let idx = run.start; idx <= run.end; ++idx) {
            groupIds[idx] = run.groupId;
        }
    }

    return groupIds;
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
    const tripGroupIds = computeTripGroupIds(sequence);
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
        const firstStep = sequence[cursor];
        const firstGroupId = tripGroupIds[cursor];
        const compSet = new Set<number>();

        while (end < sequence.length) {
            const step = sequence[end];
            if (end > cursor) {
                if (step.componentIndex !== firstStep.componentIndex) {
                    break;
                }
                if (tripGroupIds[end] !== firstGroupId) {
                    break;
                }
            }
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

export function formatBuildPlanText(
    plan: IBuildPlanSummary,
    structureName?: string,
    getDisplayName?: (blockName: string) => string,
): string {
    const lines: string[] = [];
    if (structureName) {
        lines.push(`# ${structureName}`);
    }
    lines.push(
        `Trips: ${plan.trips.length} | Blocks: ${plan.totalBlocks} | Slots: ${plan.availableSlots}/${plan.totalSlots} (${plan.occupiedSlots} occupied)`,
    );
    lines.push('');
    for (const trip of plan.trips) {
        lines.push(
            `=== Stage ${trip.iteration} | Blocks: ${trip.totalBlocks} | Slots: ${trip.slotsUsed}/${trip.slotsAvailable} | Y: ${trip.minY}..${trip.maxY} ===`,
        );
        for (const req of trip.requirements) {
            const breakdown = formatStackBreakdown(req.count, req.stackSize);
            const display = getDisplayName ? `${getDisplayName(req.blockName)} (${req.blockName})` : req.blockName;
            lines.push(`  - ${display}: ${req.count} (${breakdown}, ${req.slotsUsed} slot(s))`);
        }
        lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
}

