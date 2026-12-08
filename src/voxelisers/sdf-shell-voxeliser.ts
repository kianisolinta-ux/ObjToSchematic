import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import { distanceSquaredToTriangleCoords, SimpleVec3 } from './voxel_algos_math';

interface SdfCellEntry {
    gx: number;
    gy: number;
    gz: number;
    bestDistSq: number;
    hits: Array<{
        triIndex: number;
        cpX: number;
        cpY: number;
        cpZ: number;
    }>;
}

/**
 * Signed/Unsigned Euclidean Distance Field Shell voxeliser.
 * Evaluates exact voxel-center-to-triangle distance and emits a smooth, gap-free shell
 * of configurable surface thickness (`surfaceRadius` in voxel units, default 0.75).
 */
export class SdfShellVoxeliser extends IVoxeliser {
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

        const surfaceRadius = Math.max(0.5, Math.min(2.5, voxeliseParams.surfaceRadius ?? 0.75));
        const radiusSq = surfaceRadius * surfaceRadius;
        const planeRejectSq = radiusSq + 1e-9;
        const pad = Math.ceil(surfaceRadius);
        const tieEps = 1e-4;

        const cells = new Map<number, SdfCellEntry>();
        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');
        const closestScratch: SimpleVec3 = { x: 0, y: 0, z: 0 };

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 63) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.75 * (triIndex / Math.max(1, numTris)));
            }

            const uvTri = this._getCachedUVTriangle(mesh, triIndex);
            const { v0, v1, v2 } = uvTri;
            const ax = v0.x; const ay = v0.y; const az = v0.z;
            const bx = v1.x; const by = v1.y; const bz = v1.z;
            const cx = v2.x; const cy = v2.y; const cz = v2.z;

            // Precompute triangle unit normal for instant perpendicular plane distance rejection
            const abx = bx - ax; const aby = by - ay; const abz = bz - az;
            const acx = cx - ax; const acy = cy - ay; const acz = cz - az;
            const nx = aby * acz - abz * acy;
            const ny = abz * acx - abx * acz;
            const nz = abx * acy - aby * acx;
            const nLenSq = nx * nx + ny * ny + nz * nz;
            let unx = 0; let uny = 0; let unz = 0;
            const hasNormal = nLenSq > 1e-12;
            if (hasNormal) {
                const invN = 1.0 / Math.sqrt(nLenSq);
                unx = nx * invN;
                uny = ny * invN;
                unz = nz * invN;
            }

            const minX = Math.floor(Math.min(ax, bx, cx) - pad);
            const maxX = Math.ceil(Math.max(ax, bx, cx) + pad);
            const minY = Math.floor(Math.min(ay, by, cy) - pad);
            const maxY = Math.ceil(Math.max(ay, by, cy) + pad);
            const minZ = Math.floor(Math.min(az, bz, cz) - pad);
            const maxZ = Math.ceil(Math.max(az, bz, cz) + pad);

            for (let gx = minX; gx <= maxX; ++gx) {
                const dxBase = (gx - ax) * unx;
                for (let gy = minY; gy <= maxY; ++gy) {
                    const dyBase = dxBase + (gy - ay) * uny;
                    for (let gz = minZ; gz <= maxZ; ++gz) {
                        if (hasNormal) {
                            const pd = dyBase + (gz - az) * unz;
                            if (pd * pd > planeRejectSq) {
                                continue;
                            }
                        }

                        const hash = VoxelMesh.hashCoords(gx, gy, gz);
                        const existing = cells.get(hash);
                        const maxRelevantSq = existing ? Math.min(radiusSq, existing.bestDistSq + tieEps) : radiusSq;

                        const distSq = distanceSquaredToTriangleCoords(
                            gx, gy, gz,
                            ax, ay, az,
                            bx, by, bz,
                            cx, cy, cz,
                            closestScratch,
                        );
                        if (distSq > maxRelevantSq) {
                            continue;
                        }

                        if (!existing) {
                            cells.set(hash, {
                                gx,
                                gy,
                                gz,
                                bestDistSq: distSq,
                                hits: [{ triIndex, cpX: closestScratch.x, cpY: closestScratch.y, cpZ: closestScratch.z }],
                            });
                        } else if (distSq < existing.bestDistSq - tieEps) {
                            existing.bestDistSq = distSq;
                            existing.hits.length = 1;
                            existing.hits[0] = { triIndex, cpX: closestScratch.x, cpY: closestScratch.y, cpZ: closestScratch.z };
                        } else if (existing.hits.length < 4) {
                            existing.hits.push({ triIndex, cpX: closestScratch.x, cpY: closestScratch.y, cpZ: closestScratch.z });
                        }
                    }
                }
            }
        }

        let processed = 0;
        const totalEntries = Math.max(1, cells.size);

        cells.forEach((entry) => {
            if ((processed & 255) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.75 + 0.25 * (processed / totalEntries));
            }
            ++processed;

            for (let i = 0; i < entry.hits.length; ++i) {
                const hit = entry.hits[i];
                const uvTri = this._getCachedUVTriangle(mesh, hit.triIndex);
                const materialName = this._getCachedMaterial(mesh, hit.triIndex);
                const voxelColour = this._getVoxelColourAtCoords(
                    mesh,
                    uvTri,
                    materialName,
                    hit.cpX, hit.cpY, hit.cpZ,
                    multisample,
                );
                voxelMesh.addVoxelAtCoords(entry.gx, entry.gy, entry.gz, voxelColour);
                if (isFirstRule && voxelColour.a > 0) {
                    break;
                }
            }
        });

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
