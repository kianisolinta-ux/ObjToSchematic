import { RGBAUtil } from '../colour';
import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import {
    closestPointOnTriangleCoords,
    countMaskBits8,
    evaluateSubVoxelCoveragePrecomputed,
    prepareTriSat,
    SimpleVec3,
    triSatIntersectsBoxPrecomputed,
} from './voxel_algos_math';

interface SupersampleCellEntry {
    gx: number;
    gy: number;
    gz: number;
    mask: number;
    hits: Array<{
        triIndex: number;
        weight: number;
    }>;
}

/**
 * 2x2x2 Sub-Voxel Super-Sampled Anti-Aliased voxeliser.
 * Evaluates triangle occupancy across 8 sub-voxels per block and filters out grazing
 * slivers below `coverageThreshold`, producing cleaner silhouettes and anti-aliased edges.
 */
export class SupersampleGridVoxeliser extends IVoxeliser {
    protected override _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const voxelMesh = new VoxelMesh(voxeliseParams);
        const multisample = voxeliseParams.useMultisampleColouring;
        const isFirstRule = voxelMesh.getOverlapRule() === 'first';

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

        const coverageThreshold = Math.max(0.1, Math.min(0.95, voxeliseParams.coverageThreshold ?? 0.25));
        const minSubVoxels = Math.max(1, Math.min(8, Math.round(coverageThreshold * 8)));

        const cells = new Map<number, SupersampleCellEntry>();
        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 63) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.65 * (triIndex / Math.max(1, numTris)));
            }

            const uvTri = this._getCachedUVTriangle(mesh, triIndex);
            const { v0, v1, v2 } = uvTri;
            const sat = prepareTriSat(v0, v1, v2);

            const minX = Math.ceil(Math.min(v0.x, v1.x, v2.x) - 0.5);
            const maxX = Math.floor(Math.max(v0.x, v1.x, v2.x) + 0.5);
            const minY = Math.ceil(Math.min(v0.y, v1.y, v2.y) - 0.5);
            const maxY = Math.floor(Math.max(v0.y, v1.y, v2.y) + 0.5);
            const minZ = Math.ceil(Math.min(v0.z, v1.z, v2.z) - 0.5);
            const maxZ = Math.floor(Math.max(v0.z, v1.z, v2.z) + 0.5);

            for (let gx = minX; gx <= maxX; ++gx) {
                for (let gy = minY; gy <= maxY; ++gy) {
                    for (let gz = minZ; gz <= maxZ; ++gz) {
                        if (!triSatIntersectsBoxPrecomputed(sat, gx, gy, gz, 0.5)) {
                            continue;
                        }
                        const triMask = evaluateSubVoxelCoveragePrecomputed(sat, gx, gy, gz);
                        if (triMask === 0) {
                            continue;
                        }

                        const hash = VoxelMesh.hashCoords(gx, gy, gz);
                        let entry = cells.get(hash);
                        if (!entry) {
                            entry = { gx, gy, gz, mask: 0, hits: [] };
                            cells.set(hash, entry);
                        }
                        entry.mask |= triMask;
                        if (isFirstRule) {
                            if (entry.hits.length < 4) {
                                entry.hits.push({ triIndex, weight: countMaskBits8(triMask) });
                            }
                        } else {
                            entry.hits.push({ triIndex, weight: countMaskBits8(triMask) });
                        }
                    }
                }
            }
        }

        let processed = 0;
        const totalCells = Math.max(1, cells.size);
        const cp: SimpleVec3 = { x: 0, y: 0, z: 0 };

        cells.forEach((entry) => {
            if ((processed & 255) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.65 + 0.35 * (processed / totalCells));
            }
            ++processed;

            if (countMaskBits8(entry.mask) < minSubVoxels) {
                return;
            }

            if (isFirstRule) {
                for (let i = 0; i < entry.hits.length; ++i) {
                    const h = entry.hits[i];
                    const uvTri = this._getCachedUVTriangle(mesh, h.triIndex);
                    const materialName = this._getCachedMaterial(mesh, h.triIndex);
                    const { v0, v1, v2 } = uvTri;
                    closestPointOnTriangleCoords(entry.gx, entry.gy, entry.gz, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, cp);
                    const colour = this._getVoxelColourAtCoords(
                        mesh,
                        uvTri,
                        materialName,
                        cp.x, cp.y, cp.z,
                        multisample,
                    );
                    if (colour.a > 0) {
                        voxelMesh.addVoxelAtCoords(entry.gx, entry.gy, entry.gz, colour);
                        break;
                    }
                }
            } else {
                // True weighted linear average (dominant falls back cleanly on single sample)
                let lr = 0;
                let lg = 0;
                let lb = 0;
                let alphaWeighted = 0;
                let wSum = 0;
                let bestWeight = -1;
                let bestColour = { r: 0, g: 0, b: 0, a: 0 };
                const useDominant = voxelMesh.getOverlapRule() === 'dominant';

                for (let i = 0; i < entry.hits.length; ++i) {
                    const h = entry.hits[i];
                    const uvTri = this._getCachedUVTriangle(mesh, h.triIndex);
                    const materialName = this._getCachedMaterial(mesh, h.triIndex);
                    const { v0, v1, v2 } = uvTri;
                    closestPointOnTriangleCoords(entry.gx, entry.gy, entry.gz, v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, cp);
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
                    const w = h.weight > 0 ? h.weight : 1;
                    if (useDominant) {
                        if (w > bestWeight) {
                            bestWeight = w;
                            bestColour = colour;
                        }
                    } else {
                        const effW = w * colour.a;
                        lr += RGBAUtil.srgbToLinear(colour.r) * effW;
                        lg += RGBAUtil.srgbToLinear(colour.g) * effW;
                        lb += RGBAUtil.srgbToLinear(colour.b) * effW;
                        alphaWeighted += effW;
                        wSum += w;
                    }
                }

                if (useDominant) {
                    if (bestWeight >= 0) {
                        voxelMesh.addVoxelAtCoords(entry.gx, entry.gy, entry.gz, bestColour);
                    }
                } else if (wSum > 0 && alphaWeighted > 1e-6) {
                    voxelMesh.addVoxelAtCoords(entry.gx, entry.gy, entry.gz, {
                        r: RGBAUtil.linearToSrgb(lr / alphaWeighted),
                        g: RGBAUtil.linearToSrgb(lg / alphaWeighted),
                        b: RGBAUtil.linearToSrgb(lb / alphaWeighted),
                        a: alphaWeighted / wSum,
                    });
                }
            }
        });

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
