import { TLocalisedString } from '../localiser';
import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { StatusHandler } from '../status';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { computeFloodSolidInterior } from '../voxel_postprocess';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import {
    closestPointOnTriangleCoords,
    prepareTriSat,
    SimpleVec3,
    triSatIntersectsBoxPrecomputed,
} from './voxel_algos_math';

/**
 * Watertight 3D Flood-Fill Solid Volume voxeliser.
 * Phase 1: Rasterises a conservative SAT boundary shell with zero diagonal gaps.
 * Phase 2: Flood-fills exterior air in a padded 3D grid and fills every enclosed interior cell
 * with smoothly propagated boundary colours, ideal for twisted or non-axis-aligned shapes.
 */
export class FloodSolidVoxeliser extends IVoxeliser {
    protected override _shouldConnectThinVoxels(): boolean {
        return false;
    }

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

        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');
        const cp: SimpleVec3 = { x: 0, y: 0, z: 0 };

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 63) === 0) {
                ProgressManager.Get.progress(taskHandle, 0.7 * (triIndex / Math.max(1, numTris)));
            }

            const uvTri = this._getCachedUVTriangle(mesh, triIndex);
            const materialName = this._getCachedMaterial(mesh, triIndex);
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
                        if (isFirstRule && voxelMesh.isVoxelAtCoords(gx, gy, gz)) {
                            continue;
                        }
                        if (!triSatIntersectsBoxPrecomputed(sat, gx, gy, gz, 0.5)) {
                            continue;
                        }
                        closestPointOnTriangleCoords(gx, gy, gz, sat.ax, sat.ay, sat.az, sat.bx, sat.by, sat.bz, sat.cx, sat.cy, sat.cz, cp);
                        const voxelColour = this._getVoxelColourAtCoords(
                            mesh,
                            uvTri,
                            materialName,
                            cp.x, cp.y, cp.z,
                            multisample,
                        );
                        voxelMesh.addVoxelAtCoords(gx, gy, gz, voxelColour);
                    }
                }
            }
        }

        ProgressManager.Get.progress(taskHandle, 0.75);
        const existing = voxelMesh.getVoxels();
        const shellVoxels = new Array<{ x: number; y: number; z: number; colour: typeof existing[0]['colour'] }>(existing.length);
        for (let i = 0; i < existing.length; ++i) {
            const v = existing[i];
            shellVoxels[i] = {
                x: v.position.x,
                y: v.position.y,
                z: v.position.z,
                colour: v.colour,
            };
        }
        const shellBounds = voxelMesh.getBounds();
        const paddedCells =
            (shellBounds.max.x - shellBounds.min.x + 3) *
            (shellBounds.max.y - shellBounds.min.y + 3) *
            (shellBounds.max.z - shellBounds.min.z + 3);
        if (shellVoxels.length > 0 && paddedCells > 36_000_000) {
            StatusHandler.warning(
                `Flood-fill interior skipped: padded grid (${Math.round(paddedCells / 1_000_000)}M cells) exceeds the 36M cell limit. Lower the size or use surface mode.` as TLocalisedString,
            );
        }
        const interiorVoxels = computeFloodSolidInterior(shellVoxels);
        ProgressManager.Get.progress(taskHandle, 0.9);

        for (let i = 0; i < interiorVoxels.length; ++i) {
            const iv = interiorVoxels[i];
            voxelMesh.addVoxelAtCoords(iv.x, iv.y, iv.z, iv.colour);
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
