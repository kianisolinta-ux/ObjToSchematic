import { RGBA, RGBAUtil } from '../colour';
import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import {
    closestPointOnTriangleCoords,
    countMaskBits8,
    prepareTriSat,
    SimpleVec3,
    TriSatData,
    triSatIntersectsBoxPrecomputed,
} from './voxel_algos_math';

interface SlabStairCellEntry {
    gx: number;
    gy: number;
    gz: number;
    mask: number;
    hitTris: number[];
    hitWeights: number[];
}

const SUB_VOXEL_OFFSETS: ReadonlyArray<readonly [number, number, number]> = [
    [-0.25, -0.25, -0.25],
    [0.25, -0.25, -0.25],
    [-0.25, 0.25, -0.25],
    [0.25, 0.25, -0.25],
    [-0.25, -0.25, 0.25],
    [0.25, -0.25, 0.25],
    [-0.25, 0.25, 0.25],
    [0.25, 0.25, 0.25],
];

const MAX_HITS_AVERAGE = 4;

/**
 * Fast 2×2×2 sub-voxel voxeliser for slab + stair builds.
 * Uses local octant-bound culling, single-octant fast paths, full-cell early outs,
 * and capped highest-weight colour sampling so dense meshes run dramatically faster
 * while preserving exact 8-bit octant occupancy per block cell.
 * Only compatible with the `'slab-stair'` block selection algorithm.
 */
export class SlabStairVoxeliser extends IVoxeliser {
    protected override _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const voxelMesh = new VoxelMesh(voxeliseParams);
        const multisample = voxeliseParams.useMultisampleColouring;
        const isFirstRule = voxelMesh.getOverlapRule() === 'first';
        const maxHits = isFirstRule ? 1 : MAX_HITS_AVERAGE;

        const meshDimensions = mesh.getBounds().getDimensions();
        let scale: number;
        let offset = new Vector3(0.0, 0.0, 0.0);
        switch (voxeliseParams.constraintAxis) {
            case 'x':
                scale = (voxeliseParams.size - 1) / Math.max(1e-6, meshDimensions.x);
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.5, 0.0, 0.0) : new Vector3(0.0, 0.0, 0.0);
                break;
            case 'y':
                scale = (voxeliseParams.size - 1) / Math.max(1e-6, meshDimensions.y);
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.0, 0.5, 0.0) : new Vector3(0.0, 0.0, 0.0);
                break;
            case 'z':
                scale = (voxeliseParams.size - 1) / Math.max(1e-6, meshDimensions.z);
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.0, 0.0, 0.5) : new Vector3(0.0, 0.0, 0.0);
                break;
        }

        mesh.setTransform((vertex: Vector3) => {
            return vertex.copy().mulScalar(scale).add(offset);
        });

        const cells = new Map<number, SlabStairCellEntry>();
        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');

        const pushHit = (entry: SlabStairCellEntry, triIndex: number, weight: number) => {
            const len = entry.hitTris.length;
            if (len < maxHits) {
                entry.hitTris.push(triIndex);
                entry.hitWeights.push(weight);
                return;
            }
            if (isFirstRule) {
                return;
            }
            let minIdx = 0;
            let minW = entry.hitWeights[0];
            for (let k = 1; k < len; ++k) {
                const w = entry.hitWeights[k];
                if (w < minW) {
                    minW = w;
                    minIdx = k;
                }
            }
            if (weight > minW) {
                entry.hitTris[minIdx] = triIndex;
                entry.hitWeights[minIdx] = weight;
            }
        };

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 255) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.65 * (triIndex / Math.max(1, numTris)));
            }

            const uvTri = this._getCachedUVTriangle(mesh, triIndex);
            const { v0, v1, v2 } = uvTri;

            const tMinX = v0.x < v1.x ? (v0.x < v2.x ? v0.x : v2.x) : (v1.x < v2.x ? v1.x : v2.x);
            const tMaxX = v0.x > v1.x ? (v0.x > v2.x ? v0.x : v2.x) : (v1.x > v2.x ? v1.x : v2.x);
            const tMinY = v0.y < v1.y ? (v0.y < v2.y ? v0.y : v2.y) : (v1.y < v2.y ? v1.y : v2.y);
            const tMaxY = v0.y > v1.y ? (v0.y > v2.y ? v0.y : v2.y) : (v1.y > v2.y ? v1.y : v2.y);
            const tMinZ = v0.z < v1.z ? (v0.z < v2.z ? v0.z : v2.z) : (v1.z < v2.z ? v1.z : v2.z);
            const tMaxZ = v0.z > v1.z ? (v0.z > v2.z ? v0.z : v2.z) : (v1.z > v2.z ? v1.z : v2.z);

            const minX = Math.ceil(tMinX - 0.5);
            const maxX = Math.floor(tMaxX + 0.5);
            const minY = Math.ceil(tMinY - 0.5);
            const maxY = Math.floor(tMaxY + 0.5);
            const minZ = Math.ceil(tMinZ - 0.5);
            const maxZ = Math.floor(tMaxZ + 0.5);

            const singleCell = minX === maxX && minY === maxY && minZ === maxZ;
            let sat: TriSatData | undefined;

            for (let gx = minX; gx <= maxX; ++gx) {
                const oxMin = tMinX > gx ? 1 : 0;
                const oxMax = tMaxX < gx ? 0 : 1;
                for (let gy = minY; gy <= maxY; ++gy) {
                    const oyMin = tMinY > gy ? 1 : 0;
                    const oyMax = tMaxY < gy ? 0 : 1;
                    for (let gz = minZ; gz <= maxZ; ++gz) {
                        const ozMin = tMinZ > gz ? 1 : 0;
                        const ozMax = tMaxZ < gz ? 0 : 1;

                        const hash = VoxelMesh.hashCoords(gx, gy, gz);
                        let entry = cells.get(hash);
                        const existingMask = entry ? entry.mask : 0;

                        // Skip cells already completely full with enough colour samples.
                        if (existingMask === 0xff && entry && entry.hitTris.length >= maxHits) {
                            continue;
                        }

                        // Fast-path: triangle lies entirely within a single 2×2×2 octant of this cell.
                        if (oxMin === oxMax && oyMin === oyMax && ozMin === ozMax) {
                            const bit = 1 << (oxMin + (oyMin << 1) + (ozMin << 2));
                            if (!entry) {
                                entry = { gx, gy, gz, mask: bit, hitTris: [triIndex], hitWeights: [1] };
                                cells.set(hash, entry);
                            } else {
                                entry.mask |= bit;
                                if ((existingMask & bit) === 0 || entry.hitTris.length < maxHits) {
                                    pushHit(entry, triIndex, 1);
                                }
                            }
                            continue;
                        }

                        if (!sat) {
                            sat = prepareTriSat(v0, v1, v2);
                        }
                        if (!singleCell && !triSatIntersectsBoxPrecomputed(sat, gx, gy, gz, 0.5)) {
                            continue;
                        }

                        let triMask = 0;
                        for (let oz = ozMin; oz <= ozMax; ++oz) {
                            const offZ = oz === 0 ? -0.25 : 0.25;
                            const zBit = oz << 2;
                            for (let oy = oyMin; oy <= oyMax; ++oy) {
                                const offY = oy === 0 ? -0.25 : 0.25;
                                const yzBit = zBit | (oy << 1);
                                for (let ox = oxMin; ox <= oxMax; ++ox) {
                                    const bit = 1 << (yzBit | ox);
                                    if (existingMask === 0xff) {
                                        triMask |= bit;
                                        continue;
                                    }
                                    if ((existingMask & bit) !== 0 && entry && entry.hitTris.length >= maxHits) {
                                        continue;
                                    }
                                    const offX = ox === 0 ? -0.25 : 0.25;
                                    if (triSatIntersectsBoxPrecomputed(sat, gx + offX, gy + offY, gz + offZ, 0.25)) {
                                        triMask |= bit;
                                    }
                                }
                            }
                        }

                        if (triMask === 0) {
                            continue;
                        }

                        if (!entry) {
                            entry = {
                                gx,
                                gy,
                                gz,
                                mask: triMask,
                                hitTris: [triIndex],
                                hitWeights: [countMaskBits8(triMask)],
                            };
                            cells.set(hash, entry);
                        } else {
                            entry.mask |= triMask;
                            pushHit(entry, triIndex, countMaskBits8(triMask));
                        }
                    }
                }
            }
        }

        const totalCells = Math.max(1, cells.size);
        let processed = 0;
        const cp: SimpleVec3 = { x: 0, y: 0, z: 0 };

        cells.forEach((entry) => {
            if ((processed & 511) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.65 + 0.35 * (processed / totalCells));
            }
            ++processed;

            // Compute weighted sample point from occupied octants so partial slabs/stairs
            // sample the texture colour right on the visible half of the block.
            let sampleSumX = 0;
            let sampleSumY = 0;
            let sampleSumZ = 0;
            let sampleCount = 0;
            const mask = entry.mask;
            for (let bit = 0; bit < 8; ++bit) {
                if ((mask & (1 << bit)) !== 0) {
                    const off = SUB_VOXEL_OFFSETS[bit];
                    sampleSumX += off[0];
                    sampleSumY += off[1];
                    sampleSumZ += off[2];
                    ++sampleCount;
                }
            }
            const qx = entry.gx + (sampleCount > 0 ? sampleSumX / sampleCount : 0);
            const qy = entry.gy + (sampleCount > 0 ? sampleSumY / sampleCount : 0);
            const qz = entry.gz + (sampleCount > 0 ? sampleSumZ / sampleCount : 0);

            let lr = 0;
            let lg = 0;
            let lb = 0;
            let la = 0;
            let wSum = 0;
            let firstColour: RGBA | undefined;

            const hitTris = entry.hitTris;
            const hitWeights = entry.hitWeights;
            for (let i = 0; i < hitTris.length; ++i) {
                const triIndex = hitTris[i];
                const uvTri = this._getCachedUVTriangle(mesh, triIndex);
                const materialName = this._getCachedMaterial(mesh, triIndex);
                const { v0, v1, v2 } = uvTri;
                closestPointOnTriangleCoords(qx, qy, qz, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, cp);
                const colour = this._getVoxelColourAtCoords(
                    mesh,
                    uvTri,
                    materialName,
                    cp.x, cp.y, cp.z,
                    multisample,
                );
                if (colour.a <= 0) {
                    continue;
                }
                if (isFirstRule) {
                    firstColour = colour;
                    break;
                }
                const w = hitWeights[i] > 0 ? hitWeights[i] : 1;
                lr += RGBAUtil.srgbToLinear(colour.r) * w;
                lg += RGBAUtil.srgbToLinear(colour.g) * w;
                lb += RGBAUtil.srgbToLinear(colour.b) * w;
                la += colour.a * w;
                wSum += w;
            }

            const finalColour: RGBA | undefined = isFirstRule ?
                firstColour :
                (wSum > 0 ? {
                    r: RGBAUtil.linearToSrgb(lr / wSum),
                    g: RGBAUtil.linearToSrgb(lg / wSum),
                    b: RGBAUtil.linearToSrgb(lb / wSum),
                    a: la / wSum,
                } : undefined);

            if (!finalColour || finalColour.a <= 0) {
                return;
            }

            voxelMesh.addVoxelAtCoords(entry.gx, entry.gy, entry.gz, finalColour);
            voxelMesh.setSubVoxelMaskAtCoords(entry.gx, entry.gy, entry.gz, mask);
        });

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
