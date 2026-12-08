import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Axes, rayIntersectAxisCoords } from '../ray';
import { UVTriangle } from '../triangle';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';

/**
 * This voxeliser works by projecting rays onto each triangle
 * on each of the principle angles and testing for intersections
 */
export class RayVoxeliser extends IVoxeliser {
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

        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 63) === 0) {
                ProgressManager.Get.progress(taskHandle, triIndex / Math.max(1, numTris));
            }
            const triangle = this._getCachedUVTriangle(mesh, triIndex);
            const materialName = this._getCachedMaterial(mesh, triIndex);
            this._voxeliseTri(mesh, voxelMesh, triangle, materialName, multisample, isFirstRule);
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }

    private _voxeliseTri(
        mesh: Mesh,
        voxelMesh: VoxelMesh,
        triangle: UVTriangle,
        materialName: string,
        multisample: boolean,
        isFirstRule: boolean,
    ) {
        const v0 = triangle.v0;
        const v1 = triangle.v1;
        const v2 = triangle.v2;
        const v0x = v0.x; const v0y = v0.y; const v0z = v0.z;
        const v1x = v1.x; const v1y = v1.y; const v1z = v1.z;
        const v2x = v2.x; const v2y = v2.y; const v2z = v2.z;

        const minX = Math.floor(Math.min(v0x, v1x, v2x));
        const minY = Math.floor(Math.min(v0y, v1y, v2y));
        const minZ = Math.floor(Math.min(v0z, v1z, v2z));
        const maxX = Math.floor(Math.max(v0x, v1x, v2x));
        const maxY = Math.floor(Math.max(v0y, v1y, v2y));
        const maxZ = Math.floor(Math.max(v0z, v1z, v2z));

        const oxBase = minX - 1;
        for (let y = minY; y <= maxY; ++y) {
            for (let z = minZ; z <= maxZ; ++z) {
                const hitX = rayIntersectAxisCoords(oxBase, y, z, Axes.x, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitX)) {
                    const vx = Math.round(hitX);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(vx, y, z)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, vx, y, z, multisample);
                    voxelMesh.addVoxelAtCoords(vx, y, z, col);
                }
            }
        }

        const oyBase = minY - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let z = minZ; z <= maxZ; ++z) {
                const hitY = rayIntersectAxisCoords(x, oyBase, z, Axes.y, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitY)) {
                    const vy = Math.round(hitY);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(x, vy, z)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, x, vy, z, multisample);
                    voxelMesh.addVoxelAtCoords(x, vy, z, col);
                }
            }
        }

        const ozBase = minZ - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let y = minY; y <= maxY; ++y) {
                const hitZ = rayIntersectAxisCoords(x, y, ozBase, Axes.z, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitZ)) {
                    const vz = Math.round(hitZ);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(x, y, vz)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, x, y, vz, multisample);
                    voxelMesh.addVoxelAtCoords(x, y, vz, col);
                }
            }
        }
    }
}
