import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import { VoxelRayBvh } from './voxel_ray_bvh';

/**
 * 2.5D Heightmap / Relief Voxeliser:
 * Projects vertical (-Y) rays across every (X, Z) column to capture the uppermost surface
 * and extrudes solid backing columns down to the base plane.
 * Ideal for terrain, topographical maps, bas-relief plaques, crests, and wall medallions.
 */
export class HeightmapReliefVoxeliser extends IVoxeliser {
    protected override _shouldConnectThinVoxels(): boolean {
        return false;
    }

    protected override _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const voxelMesh = new VoxelMesh(voxeliseParams);
        const multisample = voxeliseParams.useMultisampleColouring;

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

        const bvh = new VoxelRayBvh(mesh);
        const bounds = mesh.getBounds();
        const minX = Math.floor(bounds.min.x);
        const maxX = Math.ceil(bounds.max.x);
        const minY = Math.round(bounds.min.y);
        const rayStartY = Math.ceil(bounds.max.y) + 2;
        const minZ = Math.floor(bounds.min.z);
        const maxZ = Math.ceil(bounds.max.z);

        const colsX = Math.max(1, maxX - minX + 1);
        const colsZ = Math.max(1, maxZ - minZ + 1);
        const totalColumns = colsX * colsZ;
        let done = 0;

        const topHit = { triIndex: -1, y: -Infinity };
        const taskHandle = ProgressManager.Get.start('Voxelising');

        for (let gx = minX; gx <= maxX; ++gx) {
            for (let gz = minZ; gz <= maxZ; ++gz) {
                if ((done & 127) === 0) {
                    ProgressManager.Get.progress(taskHandle, done / totalColumns);
                }
                ++done;

                if (!bvh.intersectDownwardYRayTopHit(gx, rayStartY, gz, topHit)) {
                    continue;
                }

                const topY = Math.round(topHit.y);
                const topColour = this._getVoxelColourAtCoords(
                    mesh,
                    this._getCachedUVTriangle(mesh, topHit.triIndex),
                    this._getCachedMaterial(mesh, topHit.triIndex),
                    gx, topHit.y, gz,
                    multisample,
                );

                for (let gy = minY; gy <= topY; ++gy) {
                    voxelMesh.addVoxelAtCoords(gx, gy, gz, {
                        r: topColour.r,
                        g: topColour.g,
                        b: topColour.b,
                        a: topColour.a,
                    });
                }
            }
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();
        return voxelMesh;
    }
}
