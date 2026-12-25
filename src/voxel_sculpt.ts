import { RGBA } from './colour';
import { encodeVoxelKey, VoxelEditInput } from './voxel_edit_engine';

export type TSculptTool = 'inflate' | 'deflate' | 'smooth';
export type TSculptAlgorithm = 'spherical' | 'normal' | 'shell-safe' | 'axial';

export interface ISculptBrushOptions {
    grid: ReadonlyMap<number, { x: number; y: number; z: number; colour: RGBA }>;
    centerPos: readonly [number, number, number];
    faceNormal: readonly [number, number, number];
    tool: TSculptTool;
    algorithm: TSculptAlgorithm;
    radius: number;
    strength: number;
}

const NEIGHBOURS_6: ReadonlyArray<readonly [number, number, number]> = [
    [-1, 0, 0],
    [1, 0, 0],
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
];

function cloneColour(c: RGBA): RGBA {
    return { r: c.r, g: c.g, b: c.b, a: c.a };
}

function averageColours(colours: readonly RGBA[]): RGBA {
    if (colours.length === 0) {
        return { r: 0.65, g: 0.65, b: 0.65, a: 1.0 };
    }
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let i = 0; i < colours.length; ++i) {
        r += colours[i].r;
        g += colours[i].g;
        b += colours[i].b;
        a += colours[i].a;
    }
    const inv = 1 / colours.length;
    return { r: r * inv, g: g * inv, b: b * inv, a: a * inv };
}

function countOccupied6(
    grid: ReadonlyMap<number, { x: number; y: number; z: number; colour: RGBA }>,
    x: number,
    y: number,
    z: number,
): number {
    let n = 0;
    for (let i = 0; i < 6; ++i) {
        const d = NEIGHBOURS_6[i];
        if (grid.has(encodeVoxelKey(x + d[0], y + d[1], z + d[2]))) {
            ++n;
        }
    }
    return n;
}

function gatherNeighbourColours(
    grid: ReadonlyMap<number, { x: number; y: number; z: number; colour: RGBA }>,
    x: number,
    y: number,
    z: number,
): RGBA[] {
    const out: RGBA[] = [];
    for (let i = 0; i < 6; ++i) {
        const d = NEIGHBOURS_6[i];
        const cell = grid.get(encodeVoxelKey(x + d[0], y + d[1], z + d[2]));
        if (cell) {
            out.push(cell.colour);
        }
    }
    return out;
}

function distanceMetric(
    dx: number,
    dy: number,
    dz: number,
    algorithm: TSculptAlgorithm,
    normal: readonly [number, number, number],
): number {
    if (algorithm === 'axial') {
        return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    }
    if (algorithm === 'normal') {
        const proj = dx * normal[0] + dy * normal[1] + dz * normal[2];
        const perpSq = Math.max(0, (dx * dx + dy * dy + dz * dz) - proj * proj);
        // Stretch slightly along hit normal, keep tighter laterally
        return Math.sqrt(perpSq + (proj * 0.68) * (proj * 0.68));
    }
    return Math.hypot(dx, dy, dz);
}

/**
 * Pure local 3D voxel sculpting brush generator.
 * Computes add/remove `VoxelEditInput` edits for inflate, deflate, and smooth operations
 * within a configurable brush radius and strength without mutating the input grid.
 */
export function collectSculptBrushEdits(options: ISculptBrushOptions): VoxelEditInput[] {
    const { grid, centerPos, faceNormal, tool, algorithm } = options;
    if (grid.size === 0) {
        return [];
    }

    const r = Math.max(1, Math.min(8, Math.round(options.radius)));
    const layers = Math.max(1, Math.min(3, Math.round(options.strength)));
    const cx = Math.round(centerPos[0]);
    const cy = Math.round(centerPos[1]);
    const cz = Math.round(centerPos[2]);
    const nx = faceNormal[0];
    const ny = faceNormal[1];
    const nz = faceNormal[2];
    const normLen = Math.hypot(nx, ny, nz) || 1;
    const unx = nx / normLen;
    const uny = ny / normLen;
    const unz = nz / normLen;

    // Clone only local working neighbourhood within r + layers + 1 so operations never mutate caller grid
    const pad = r + layers + 2;
    const working = new Map<number, { x: number; y: number; z: number; colour: RGBA }>();
    for (let dy = -pad; dy <= pad; ++dy) {
        for (let dz = -pad; dz <= pad; ++dz) {
            for (let dx = -pad; dx <= pad; ++dx) {
                const x = cx + dx;
                const y = cy + dy;
                const z = cz + dz;
                const key = encodeVoxelKey(x, y, z);
                const cell = grid.get(key);
                if (cell) {
                    working.set(key, { x, y, z, colour: cloneColour(cell.colour) });
                }
            }
        }
    }

    const originalKeys = new Set<number>(working.keys());
    const editedMap = new Map<number, VoxelEditInput>();
    const radiusLimit = r + 0.35;

    for (let pass = 0; pass < layers; ++pass) {
        const toAdd: Array<{ x: number; y: number; z: number; colour: RGBA }> = [];
        const toRemove: Array<{ x: number; y: number; z: number }> = [];

        if (tool === 'inflate') {
            const seenEmpty = new Set<number>();
            working.forEach((cell) => {
                const dist = distanceMetric(cell.x - cx, cell.y - cy, cell.z - cz, algorithm, [unx, uny, unz]);
                if (dist > radiusLimit) return;

                for (let k = 0; k < 6; ++k) {
                    const d = NEIGHBOURS_6[k];
                    const ex = cell.x + d[0];
                    const ey = cell.y + d[1];
                    const ez = cell.z + d[2];
                    const eKey = encodeVoxelKey(ex, ey, ez);
                    if (working.has(eKey) || seenEmpty.has(eKey)) continue;

                    const eDist = distanceMetric(ex - cx, ey - cy, ez - cz, algorithm, [unx, uny, unz]);
                    if (eDist > radiusLimit + 0.5) continue;

                    if (algorithm === 'normal') {
                        const dot = (ex - cx) * unx + (ey - cy) * uny + (ez - cz) * unz;
                        if (dot < -0.5) continue;
                    }

                    seenEmpty.add(eKey);
                    const nbCols = gatherNeighbourColours(working, ex, ey, ez);
                    if (algorithm === 'shell-safe' && nbCols.length < 2 && pass > 0) {
                        continue;
                    }
                    toAdd.push({
                        x: ex,
                        y: ey,
                        z: ez,
                        colour: averageColours(nbCols),
                    });
                }
            });
        } else if (tool === 'deflate') {
            const coreSet = new Set<number>();
            if (algorithm === 'shell-safe') {
                working.forEach((cell, key) => {
                    if (countOccupied6(working, cell.x, cell.y, cell.z) === 6) {
                        coreSet.add(key);
                    }
                });
            }

            working.forEach((cell) => {
                const dist = distanceMetric(cell.x - cx, cell.y - cy, cell.z - cz, algorithm, [unx, uny, unz]);
                if (dist > radiusLimit) return;

                const nbCount = countOccupied6(working, cell.x, cell.y, cell.z);
                if (nbCount >= 6) return;

                if (algorithm === 'normal') {
                    const dot = (cell.x - cx) * unx + (cell.y - cy) * uny + (cell.z - cz) * unz;
                    if (dot < -0.5) return;
                }

                if (algorithm === 'shell-safe') {
                    let touchesCore = false;
                    for (let k = 0; k < 6; ++k) {
                        const d = NEIGHBOURS_6[k];
                        if (coreSet.has(encodeVoxelKey(cell.x + d[0], cell.y + d[1], cell.z + d[2]))) {
                            touchesCore = true;
                            break;
                        }
                    }
                    if (!touchesCore && nbCount < 5) {
                        return;
                    }
                }

                toRemove.push({ x: cell.x, y: cell.y, z: cell.z });
            });
        } else if (tool === 'smooth') {
            const seenEmpty = new Set<number>();
            working.forEach((cell) => {
                const dist = distanceMetric(cell.x - cx, cell.y - cy, cell.z - cz, algorithm, [unx, uny, unz]);
                if (dist > radiusLimit) return;

                const nbCount = countOccupied6(working, cell.x, cell.y, cell.z);
                if (nbCount <= 2) {
                    toRemove.push({ x: cell.x, y: cell.y, z: cell.z });
                }

                for (let k = 0; k < 6; ++k) {
                    const d = NEIGHBOURS_6[k];
                    const ex = cell.x + d[0];
                    const ey = cell.y + d[1];
                    const ez = cell.z + d[2];
                    const eKey = encodeVoxelKey(ex, ey, ez);
                    if (working.has(eKey) || seenEmpty.has(eKey)) continue;
                    if (distanceMetric(ex - cx, ey - cy, ez - cz, algorithm, [unx, uny, unz]) > radiusLimit) continue;
                    seenEmpty.add(eKey);
                    const nbCols = gatherNeighbourColours(working, ex, ey, ez);
                    if (nbCols.length >= 4) {
                        toAdd.push({
                            x: ex,
                            y: ey,
                            z: ez,
                            colour: averageColours(nbCols),
                        });
                    }
                }
            });
        }

        for (let i = 0; i < toRemove.length; ++i) {
            const rem = toRemove[i];
            const key = encodeVoxelKey(rem.x, rem.y, rem.z);
            working.delete(key);
            if (originalKeys.has(key)) {
                editedMap.set(key, { x: rem.x, y: rem.y, z: rem.z, colour: null });
            } else {
                editedMap.delete(key);
            }
        }

        for (let i = 0; i < toAdd.length; ++i) {
            const add = toAdd[i];
            const key = encodeVoxelKey(add.x, add.y, add.z);
            working.set(key, { x: add.x, y: add.y, z: add.z, colour: add.colour });
            if (!originalKeys.has(key)) {
                editedMap.set(key, { x: add.x, y: add.y, z: add.z, colour: add.colour });
            } else {
                editedMap.delete(key);
            }
        }

        if (toAdd.length === 0 && toRemove.length === 0) {
            break;
        }
    }

    return Array.from(editedMap.values());
}
