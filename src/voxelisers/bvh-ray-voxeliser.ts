import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Axes } from '../ray';
import { LOG } from '../util/log_util';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import { VoxelRayBvh } from './voxel_ray_bvh';

/**
 * This voxeliser works by projecting rays onto each triangle
 * on each of the principle angles and testing for intersections
 */
export class BVHRayVoxeliser extends IVoxeliser {
    protected override _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const voxelMesh = new VoxelMesh(voxeliseParams);
        const multisample = voxeliseParams.useMultisampleColouring;
        const isFirstRule = voxelMesh.getOverlapRule() === 'first';

        const meshDimensions = mesh.getBounds().getDimensions();
        let scale: number;
        let offset = new Vector3(0.0, 0.0, 0.0);
        switch (voxeliseParams.constraintAxis) {
            case 'x':
                scale = (voxeliseParams.size - 1) / meshDimensions.x;
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.5, 0.0, 0.0) : new Vector3(0.0, 0.0, 0.0);
                break;
            case 'y':
                scale = (voxeliseParams.size - 1) / meshDimensions.y;
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.0, 0.5, 0.0) : new Vector3(0.0, 0.0, 0.0);
                break;
            case 'z':
                scale = (voxeliseParams.size - 1) / meshDimensions.z;
                offset = (voxeliseParams.size % 2 === 0) ? new Vector3(0.0, 0.0, 0.5) : new Vector3(0.0, 0.0, 0.0);
                break;
        }

        mesh.setTransform((vertex: Vector3) => {
            return vertex.copy().mulScalar(scale).add(offset);
        });

        LOG('Creating BVH...');
        const bvh = new VoxelRayBvh(mesh);
        LOG('BVH created...');

        const bounds = mesh.getBounds();
        const minX = Math.floor(bounds.min.x);
        const minY = Math.floor(bounds.min.y);
        const minZ = Math.floor(bounds.min.z);
        const maxX = Math.ceil(bounds.max.x);
        const maxY = Math.ceil(bounds.max.y);
        const maxZ = Math.ceil(bounds.max.z);

        const dimX = maxX - minX + 1;
        const dimY = maxY - minY + 1;
        const dimZ = maxZ - minZ + 1;
        const totalRays = Math.max(1, (dimX * dimY) + (dimX * dimZ) + (dimY * dimZ));
        let rayIndex = 0;

        const taskHandle = ProgressManager.Get.start('Voxelising');

        const ox = minX - 1;
        for (let y = minY; y <= maxY; ++y) {
            for (let z = minZ; z <= maxZ; ++z) {
                if ((rayIndex & 127) === 0) {
                    ProgressManager.Get.progress(taskHandle, rayIndex / totalRays);
                }
                ++rayIndex;
                const hitCount = bvh.intersectPositiveAxisRay(ox, y, z, Axes.x);
                for (let k = 0; k < hitCount; ++k) {
                    const hitX = bvh.hitCoords[k];
                    const gx = Math.round(hitX);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(gx, y, z)) continue;
                    const triIdx = bvh.hitTris[k];
                    const voxelColour = this._getVoxelColourAtCoords(
                        mesh,
                        this._getCachedUVTriangle(mesh, triIdx),
                        this._getCachedMaterial(mesh, triIdx),
                        hitX, y, z,
                        multisample,
                    );
                    voxelMesh.addVoxelAtCoords(gx, y, z, voxelColour);
                }
            }
        }

        const oy = minY - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let z = minZ; z <= maxZ; ++z) {
                if ((rayIndex & 127) === 0) {
                    ProgressManager.Get.progress(taskHandle, rayIndex / totalRays);
                }
                ++rayIndex;
                const hitCount = bvh.intersectPositiveAxisRay(x, oy, z, Axes.y);
                for (let k = 0; k < hitCount; ++k) {
                    const hitY = bvh.hitCoords[k];
                    const gy = Math.round(hitY);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(x, gy, z)) continue;
                    const triIdx = bvh.hitTris[k];
                    const voxelColour = this._getVoxelColourAtCoords(
                        mesh,
                        this._getCachedUVTriangle(mesh, triIdx),
                        this._getCachedMaterial(mesh, triIdx),
                        x, hitY, z,
                        multisample,
                    );
                    voxelMesh.addVoxelAtCoords(x, gy, z, voxelColour);
                }
            }
        }

        const oz = minZ - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let y = minY; y <= maxY; ++y) {
                if ((rayIndex & 127) === 0) {
                    ProgressManager.Get.progress(taskHandle, rayIndex / totalRays);
                }
                ++rayIndex;
                const hitCount = bvh.intersectPositiveAxisRay(x, y, oz, Axes.z);
                for (let k = 0; k < hitCount; ++k) {
                    const hitZ = bvh.hitCoords[k];
                    const gz = Math.round(hitZ);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(x, y, gz)) continue;
                    const triIdx = bvh.hitTris[k];
                    const voxelColour = this._getVoxelColourAtCoords(
                        mesh,
                        this._getCachedUVTriangle(mesh, triIdx),
                        this._getCachedMaterial(mesh, triIdx),
                        x, y, hitZ,
                        multisample,
                    );
                    voxelMesh.addVoxelAtCoords(x, y, gz, voxelColour);
                }
            }
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
