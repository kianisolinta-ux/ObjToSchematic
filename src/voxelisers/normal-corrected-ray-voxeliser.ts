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
export class NormalCorrectedRayVoxeliser extends IVoxeliser {
    protected override _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const voxelMesh = new VoxelMesh(voxeliseParams);
        const multisample = voxeliseParams.useMultisampleColouring;
        const isFirstRule = voxelMesh.getOverlapRule() === 'first';

        const meshDimensions = mesh.getBounds().getDimensions();
        let scale: number;
        switch (voxeliseParams.constraintAxis) {
            case 'x':
                scale = voxeliseParams.size / meshDimensions.x;
                break;
            case 'y':
                scale = voxeliseParams.size / meshDimensions.y;
                break;
            case 'z':
                scale = voxeliseParams.size / meshDimensions.z;
                break;
        }

        mesh.setTransform((vertex: Vector3) => {
            return vertex.copy().mulScalar(scale);
        });

        const bounds = mesh.getBounds();
        const size = Vector3.sub(bounds.max.copy().ceil(), bounds.min.copy().floor());
        const offX = size.x % 2 === 0 ? 0.5 : 0.0;
        const offY = size.y % 2 === 0 ? 0.5 : 0.0;
        const offZ = size.z % 2 === 0 ? 0.5 : 0.0;

        const numTris = mesh.getTriangleCount();
        const taskHandle = ProgressManager.Get.start('Voxelising');

        for (let triIndex = 0; triIndex < numTris; ++triIndex) {
            if ((triIndex & 63) === 0) {
                ProgressManager.Get.progress(taskHandle, triIndex / Math.max(1, numTris));
            }
            const uvTriangle = this._getCachedUVTriangle(mesh, triIndex);
            const materialName = this._getCachedMaterial(mesh, triIndex);
            this._voxeliseTri(mesh, voxelMesh, uvTriangle, materialName, offX, offY, offZ, multisample, isFirstRule);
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
        offX: number,
        offY: number,
        offZ: number,
        multisample: boolean,
        isFirstRule: boolean,
    ) {
        const v0 = triangle.v0;
        const v1 = triangle.v1;
        const v2 = triangle.v2;
        const v0x = v0.x; const v0y = v0.y; const v0z = v0.z;
        const v1x = v1.x; const v1y = v1.y; const v1z = v1.z;
        const v2x = v2.x; const v2y = v2.y; const v2z = v2.z;

        const n0 = triangle.n0;
        const nMag = Math.sqrt(n0.x * n0.x + n0.y * n0.y + n0.z * n0.z);
        let nx = 0; let ny = 1; let nz = 0;
        if (nMag > 0.000001) {
            nx = n0.x / nMag;
            ny = n0.y / nMag;
            nz = n0.z / nMag;
        }
        const shiftX = -0.5 * nx + offX;
        const shiftY = -0.5 * ny + offY;
        const shiftZ = -0.5 * nz + offZ;

        const minX = Math.floor(Math.min(v0x, v1x, v2x));
        const minY = Math.floor(Math.min(v0y, v1y, v2y));
        const minZ = Math.floor(Math.min(v0z, v1z, v2z));
        const maxX = Math.floor(Math.max(v0x, v1x, v2x));
        const maxY = Math.floor(Math.max(v0y, v1y, v2y));
        const maxZ = Math.floor(Math.max(v0z, v1z, v2z));

        const oxBase = minX - 1;
        for (let y = minY - offY; y <= maxY + offY; ++y) {
            for (let z = minZ - offZ; z <= maxZ + offZ; ++z) {
                const hitX = rayIntersectAxisCoords(oxBase, y, z, Axes.x, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitX)) {
                    const vx = Math.round(hitX + shiftX);
                    const vy = y + shiftY;
                    const vz = z + shiftZ;
                    const rvy = Math.round(vy);
                    const rvz = Math.round(vz);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(vx, rvy, rvz)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, vx, vy, vz, multisample);
                    voxelMesh.addVoxelAtCoords(vx, rvy, rvz, col);
                }
            }
        }

        const oyBase = minY - 1;
        for (let x = minX - offX; x <= maxX + offX; ++x) {
            for (let z = minZ - offZ; z <= maxZ + offZ; ++z) {
                const hitY = rayIntersectAxisCoords(x, oyBase, z, Axes.y, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitY)) {
                    const vx = x + shiftX;
                    const vy = Math.round(hitY + shiftY);
                    const vz = z + shiftZ;
                    const rvx = Math.round(vx);
                    const rvz = Math.round(vz);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(rvx, vy, rvz)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, vx, vy, vz, multisample);
                    voxelMesh.addVoxelAtCoords(rvx, vy, rvz, col);
                }
            }
        }

        const ozBase = minZ - 1;
        for (let x = minX - offX; x <= maxX + offX; ++x) {
            for (let y = minY - offY; y <= maxY + offY; ++y) {
                const hitZ = rayIntersectAxisCoords(x, y, ozBase, Axes.z, v0x, v0y, v0z, v1x, v1y, v1z, v2x, v2y, v2z);
                if (!Number.isNaN(hitZ)) {
                    const vx = x + shiftX;
                    const vy = y + shiftY;
                    const vz = Math.round(hitZ + shiftZ);
                    const rvx = Math.round(vx);
                    const rvy = Math.round(vy);
                    if (isFirstRule && voxelMesh.isVoxelAtCoords(rvx, rvy, vz)) continue;
                    const col = this._getVoxelColourAtCoords(mesh, triangle, materialName, vx, vy, vz, multisample);
                    voxelMesh.addVoxelAtCoords(rvx, rvy, vz, col);
                }
            }
        }
    }
}
