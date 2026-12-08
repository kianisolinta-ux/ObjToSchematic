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
export class BVHRayVoxeliserPlusThickness extends IVoxeliser {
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

        const emitWithThickness = (triIdx: number, px: number, py: number, pz: number) => {
            const triangle = this._getCachedUVTriangle(mesh, triIdx);
            const v0 = triangle.v0;
            const v1 = triangle.v1;
            const v2 = triangle.v2;
            const ax = v1.x - v0.x; const ay = v1.y - v0.y; const az = v1.z - v0.z;
            const bx = v2.x - v0.x; const by = v2.y - v0.y; const bz = v2.z - v0.z;
            // cross(b, a) = (v2-v0) x (v1-v0)
            let cx = by * az - bz * ay;
            let cy = bz * ax - bx * az;
            let cz = bx * ay - by * ax;
            const mag = Math.sqrt(cx * cx + cy * cy + cz * cz);
            if (mag > 0.000001) {
                const inv = 0.5 / mag;
                cx *= inv; cy *= inv; cz *= inv;
            } else {
                cx = 0; cy = 0.5; cz = 0;
            }

            const gx = Math.round(px); const gy = Math.round(py); const gz = Math.round(pz);
            const dx = Math.round(px + cx); const dy = Math.round(py + cy); const dz = Math.round(pz + cz);

            if (isFirstRule && voxelMesh.isVoxelAtCoords(gx, gy, gz) && voxelMesh.isVoxelAtCoords(dx, dy, dz)) {
                return;
            }

            const voxelColour = this._getVoxelColourAtCoords(
                mesh,
                triangle,
                this._getCachedMaterial(mesh, triIdx),
                px, py, pz,
                multisample,
            );

            voxelMesh.addVoxelAtCoords(gx, gy, gz, voxelColour);
            if (dx !== gx || dy !== gy || dz !== gz) {
                voxelMesh.addVoxelAtCoords(dx, dy, dz, {
                    r: voxelColour.r,
                    g: voxelColour.g,
                    b: voxelColour.b,
                    a: voxelColour.a,
                });
            }
        };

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
                    emitWithThickness(bvh.hitTris[k], bvh.hitCoords[k], y, z);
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
                    emitWithThickness(bvh.hitTris[k], x, bvh.hitCoords[k], z);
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
                    emitWithThickness(bvh.hitTris[k], x, y, bvh.hitCoords[k]);
                }
            }
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
