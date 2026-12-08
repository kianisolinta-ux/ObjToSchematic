export interface VoxelCoord {
    x: number;
    y: number;
    z: number;
}

export interface VoxelCleanupResult {
    keptIndices: number[];
    removedIndices: number[];
    totalComponents: number;
    removedComponents: number;
}

const NEIGHBOURS_26: ReadonlyArray<readonly [number, number, number]> = (() => {
    const offsets: Array<readonly [number, number, number]> = [];
    for (let dx = -1; dx <= 1; ++dx) {
        for (let dy = -1; dy <= 1; ++dy) {
            for (let dz = -1; dz <= 1; ++dz) {
                if (dx === 0 && dy === 0 && dz === 0) {
                    continue;
                }
                offsets.push([dx, dy, dz] as const);
            }
        }
    }
    return offsets;
})();

/**
 * Computes 26-connected components of a voxel set and prunes detached
 * floating islands smaller than `minIslandSize`, always preserving the
 * single largest connected component.
 */
export function computeCleanVoxelIndices(
    positions: ReadonlyArray<VoxelCoord>,
    minIslandSize: number = 4,
): VoxelCleanupResult {
    const count = positions.length;
    if (count === 0) {
        return {
            keptIndices: [],
            removedIndices: [],
            totalComponents: 0,
            removedComponents: 0,
        };
    }

    const threshold = Number.isFinite(minIslandSize) ? Math.max(1, Math.floor(minIslandSize)) : 1;
    if (threshold <= 1) {
        const keptIndices = new Array<number>(count);
        for (let i = 0; i < count; ++i) {
            keptIndices[i] = i;
        }
        return {
            keptIndices,
            removedIndices: [],
            totalComponents: 1,
            removedComponents: 0,
        };
    }

    let minX = positions[0].x;
    let minY = positions[0].y;
    let minZ = positions[0].z;
    let maxX = minX;
    let maxY = minY;
    let maxZ = minZ;
    for (let i = 1; i < count; ++i) {
        const p = positions[i];
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.z < minZ) minZ = p.z;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
        if (p.z > maxZ) maxZ = p.z;
    }

    const sx = (maxX - minX) + 1;
    const sy = (maxY - minY) + 1;
    const sz = (maxZ - minZ) + 1;
    const totalCells = sx * sy * sz;

    const componentOf = new Int32Array(count);
    componentOf.fill(-1);
    const queue = new Int32Array(count);
    const componentSizes: number[] = [];

    if (Number.isFinite(totalCells) && totalCells > 0 && totalCells <= 36_000_000) {
        const strideZ = sx;
        const strideY = sx * sz;
        const grid = new Int32Array(totalCells);
        grid.fill(-1);
        for (let i = 0; i < count; ++i) {
            const p = positions[i];
            grid[(p.y - minY) * strideY + (p.z - minZ) * strideZ + (p.x - minX)] = i;
        }

        for (let startIdx = 0; startIdx < count; ++startIdx) {
            if (componentOf[startIdx] !== -1) {
                continue;
            }
            const compId = componentSizes.length;
            componentOf[startIdx] = compId;
            let head = 0;
            let tail = 0;
            queue[tail++] = startIdx;

            while (head < tail) {
                const curIdx = queue[head++];
                const p = positions[curIdx];
                const gx = p.x - minX;
                const gy = p.y - minY;
                const gz = p.z - minZ;

                for (let k = 0; k < NEIGHBOURS_26.length; ++k) {
                    const d = NEIGHBOURS_26[k];
                    const nx = gx + d[0];
                    const ny = gy + d[1];
                    const nz = gz + d[2];
                    if (nx < 0 || nx >= sx || ny < 0 || ny >= sy || nz < 0 || nz >= sz) {
                        continue;
                    }
                    const nbIdx = grid[ny * strideY + nz * strideZ + nx];
                    if (nbIdx !== -1 && componentOf[nbIdx] === -1) {
                        componentOf[nbIdx] = compId;
                        queue[tail++] = nbIdx;
                    }
                }
            }

            componentSizes.push(tail);
        }
    } else {
        const hashCoord = (x: number, y: number, z: number) =>
            (x + 65536) * 17179869184 + (y + 65536) * 131072 + (z + 65536);
        const grid = new Map<number, number>();
        for (let i = 0; i < count; ++i) {
            const p = positions[i];
            grid.set(hashCoord(p.x, p.y, p.z), i);
        }

        for (let startIdx = 0; startIdx < count; ++startIdx) {
            if (componentOf[startIdx] !== -1) {
                continue;
            }
            const compId = componentSizes.length;
            componentOf[startIdx] = compId;
            let head = 0;
            let tail = 0;
            queue[tail++] = startIdx;

            while (head < tail) {
                const curIdx = queue[head++];
                const p = positions[curIdx];
                for (let k = 0; k < NEIGHBOURS_26.length; ++k) {
                    const d = NEIGHBOURS_26[k];
                    const nbIdx = grid.get(hashCoord(p.x + d[0], p.y + d[1], p.z + d[2]));
                    if (nbIdx !== undefined && componentOf[nbIdx] === -1) {
                        componentOf[nbIdx] = compId;
                        queue[tail++] = nbIdx;
                    }
                }
            }

            componentSizes.push(tail);
        }
    }

    let largestCompId = 0;
    for (let c = 1; c < componentSizes.length; ++c) {
        if (componentSizes[c] > componentSizes[largestCompId]) {
            largestCompId = c;
        }
    }

    const keepComponent = new Uint8Array(componentSizes.length);
    let removedComponents = 0;
    for (let c = 0; c < componentSizes.length; ++c) {
        if (c === largestCompId || componentSizes[c] >= threshold) {
            keepComponent[c] = 1;
        } else {
            ++removedComponents;
        }
    }

    const keptIndices: number[] = [];
    const removedIndices: number[] = [];
    for (let i = 0; i < count; ++i) {
        if (keepComponent[componentOf[i]] === 1) {
            keptIndices.push(i);
        } else {
            removedIndices.push(i);
        }
    }

    return {
        keptIndices,
        removedIndices,
        totalComponents: componentSizes.length,
        removedComponents,
    };
}
