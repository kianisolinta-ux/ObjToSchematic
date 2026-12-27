import { RGBA, RGBAColours, RGBAUtil } from '../colour';
import { AppConfig } from '../config';
import { LOC } from '../localiser';
import { MaterialType, Mesh } from '../mesh';
import {
    evaluateCpuSceneLightingForMeshSample,
    ISceneLightingBakeParams,
    IVec3Like,
    WorldShadowBvh,
} from '../scene_lights';
import { StatusHandler } from '../status';
import { UVTriangle } from '../triangle';
import { UV } from '../util';
import { ASSERT } from '../util/error_util';
import { Vector3 } from '../vector';
import { connectThinDisconnectedVoxels } from '../voxel_connect';
import { VoxelMesh } from '../voxel_mesh';
import { getStratifiedSampleOffset } from '../voxel_overlap';
import { VoxeliseParams } from '../worker_types';

export abstract class IVoxeliser {
    private _sceneLighting: ISceneLightingBakeParams | null = null;
    private _worldShadowBvh: WorldShadowBvh | null = null;
    private _uvTriCache: Array<UVTriangle | undefined> = [];
    private _triMaterialCache: Array<string | undefined> = [];

    // Scratch state to avoid per-sample object allocations
    private _baryW0 = 1 / 3;
    private _baryW1 = 1 / 3;
    private _baryW2 = 1 / 3;
    private readonly _scratchUV = new UV(0, 0);
    private readonly _scratchTapPos = new Vector3(0, 0, 0);

    public voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh {
        const sl = voxeliseParams.sceneLighting;
        const activeLights = (sl?.lights ?? []).filter((l) => l.enabled && l.intensity > 0.001);
        const hasSceneLightBake = Boolean(sl && (sl.delightMode || activeLights.length > 0));

        this._sceneLighting = hasSceneLightBake ? {
            delightMode: Boolean(sl?.delightMode),
            delightBrightness: sl?.delightBrightness ?? 0,
            lights: activeLights,
        } : null;

        this._worldShadowBvh = null;
        if (
            this._sceneLighting &&
            activeLights.some((l) => l.castShadows !== false && (l.shadowStrength ?? 0.92) > 0.001)
        ) {
            this._worldShadowBvh = new WorldShadowBvh(
                mesh.getTriangleCount(),
                (triIndex) => mesh.getWorldVertices(triIndex),
            );
        }

        this._uvTriCache = [];
        this._triMaterialCache = [];

        try {
            const voxelMesh = this._voxelise(mesh, voxeliseParams);
            if (this._shouldConnectThinVoxels()) {
                connectThinDisconnectedVoxels(voxelMesh);
            }

            StatusHandler.info(LOC('voxelise.voxel_count', { count: voxelMesh.getVoxelCount() }));

            const dim = voxelMesh.getBounds().getDimensions().add(1);
            StatusHandler.info(LOC('voxelise.voxel_mesh_dimensions', { x: dim.x, y: dim.y, z: dim.z }));

            return voxelMesh;
        } finally {
            this._sceneLighting = null;
            this._worldShadowBvh = null;
            this._uvTriCache = [];
            this._triMaterialCache = [];
        }
    }

    protected _shouldConnectThinVoxels(): boolean {
        return true;
    }

    protected abstract _voxelise(mesh: Mesh, voxeliseParams: VoxeliseParams.Input): VoxelMesh;

    protected _getCachedUVTriangle(mesh: Mesh, triIndex: number): UVTriangle {
        let uvTri = this._uvTriCache[triIndex];
        if (uvTri === undefined) {
            uvTri = mesh.getUVTriangle(triIndex);
            this._uvTriCache[triIndex] = uvTri;
        }
        return uvTri;
    }

    protected _getCachedMaterial(mesh: Mesh, triIndex: number): string {
        let mat = this._triMaterialCache[triIndex];
        if (mat === undefined) {
            mat = mesh.getMaterialByTriangle(triIndex);
            this._triMaterialCache[triIndex] = mat;
        }
        return mat;
    }

    private _computeClampedBarycentricsScalar(triangle: UVTriangle, lx: number, ly: number, lz: number): boolean {
        const v0 = triangle.v0;
        const v1 = triangle.v1;
        const v2 = triangle.v2;

        const e01x = v1.x - v0.x;
        const e01y = v1.y - v0.y;
        const e01z = v1.z - v0.z;
        const e02x = v2.x - v0.x;
        const e02y = v2.y - v0.y;
        const e02z = v2.z - v0.z;

        const nx = e01y * e02z - e01z * e02y;
        const ny = e01z * e02x - e01x * e02z;
        const nz = e01x * e02y - e01y * e02x;
        const normalLenSq = nx * nx + ny * ny + nz * nz;

        if (!Number.isFinite(normalLenSq) || normalLenSq <= 1e-12) {
            this._baryW0 = 1 / 3;
            this._baryW1 = 1 / 3;
            this._baryW2 = 1 / 3;
            return false;
        }

        const invLenSq = 1.0 / normalLenSq;

        // rawW2 = dot(normal, cross(e01, location - v0)) / normalLenSq
        const p0x = lx - v0.x;
        const p0y = ly - v0.y;
        const p0z = lz - v0.z;
        const c2x = e01y * p0z - e01z * p0y;
        const c2y = e01z * p0x - e01x * p0z;
        const c2z = e01x * p0y - e01y * p0x;
        const rawW2 = (nx * c2x + ny * c2y + nz * c2z) * invLenSq;

        // rawW0 = dot(normal, cross(v2 - v1, location - v1)) / normalLenSq
        const e12x = v2.x - v1.x;
        const e12y = v2.y - v1.y;
        const e12z = v2.z - v1.z;
        const p1x = lx - v1.x;
        const p1y = ly - v1.y;
        const p1z = lz - v1.z;
        const c0x = e12y * p1z - e12z * p1y;
        const c0y = e12z * p1x - e12x * p1z;
        const c0z = e12x * p1y - e12y * p1x;
        const rawW0 = (nx * c0x + ny * c0y + nz * c0z) * invLenSq;

        // rawW1 = dot(normal, cross(v0 - v2, location - v2)) / normalLenSq
        const e20x = v0.x - v2.x;
        const e20y = v0.y - v2.y;
        const e20z = v0.z - v2.z;
        const p2x = lx - v2.x;
        const p2y = ly - v2.y;
        const p2z = lz - v2.z;
        const c1x = e20y * p2z - e20z * p2y;
        const c1y = e20z * p2x - e20x * p2z;
        const c1z = e20x * p2y - e20y * p2x;
        const rawW1 = (nx * c1x + ny * c1y + nz * c1z) * invLenSq;

        const c0 = rawW0 > 0 ? rawW0 : 0;
        const c1 = rawW1 > 0 ? rawW1 : 0;
        const c2 = rawW2 > 0 ? rawW2 : 0;
        const sum = c0 + c1 + c2;
        if (sum > 1e-12) {
            const invSum = 1.0 / sum;
            this._baryW0 = c0 * invSum;
            this._baryW1 = c1 * invSum;
            this._baryW2 = c2 * invSum;
        } else {
            this._baryW0 = 1 / 3;
            this._baryW1 = 1 / 3;
            this._baryW2 = 1 / 3;
        }
        return true;
    }

    private _applySceneLightingAtCoords(
        mesh: Mesh,
        triangle: UVTriangle,
        lx: number,
        ly: number,
        lz: number,
        rawColour: RGBA,
    ): RGBA {
        const sl = this._sceneLighting;
        if (!sl) {
            return rawColour;
        }

        let worldPos: IVec3Like = { x: 0, y: 0, z: 0 };
        let worldNormal: IVec3Like = { x: 0, y: 1, z: 0 };
        const triIndex = triangle.triIndex;

        if (sl.lights.length > 0) {
            this._computeClampedBarycentricsScalar(triangle, lx, ly, lz);
            const w0 = this._baryW0;
            const w1 = this._baryW1;
            const w2 = this._baryW2;
            if (triIndex !== undefined) {
                const wv = mesh.getWorldVertices(triIndex);
                const wn = mesh.getWorldNormals(triIndex);
                worldPos = {
                    x: wv.v0.x * w0 + wv.v1.x * w1 + wv.v2.x * w2,
                    y: wv.v0.y * w0 + wv.v1.y * w1 + wv.v2.y * w2,
                    z: wv.v0.z * w0 + wv.v1.z * w1 + wv.v2.z * w2,
                };
                worldNormal = {
                    x: wn.v0.x * w0 + wn.v1.x * w1 + wn.v2.x * w2,
                    y: wn.v0.y * w0 + wn.v1.y * w1 + wn.v2.y * w2,
                    z: wn.v0.z * w0 + wn.v1.z * w1 + wn.v2.z * w2,
                };
            } else {
                worldPos = {
                    x: triangle.v0.x * w0 + triangle.v1.x * w1 + triangle.v2.x * w2,
                    y: triangle.v0.y * w0 + triangle.v1.y * w1 + triangle.v2.y * w2,
                    z: triangle.v0.z * w0 + triangle.v1.z * w1 + triangle.v2.z * w2,
                };
                worldNormal = {
                    x: triangle.n0.x * w0 + triangle.n1.x * w1 + triangle.n2.x * w2,
                    y: triangle.n0.y * w0 + triangle.n1.y * w1 + triangle.n2.y * w2,
                    z: triangle.n0.z * w0 + triangle.n1.z * w1 + triangle.n2.z * w2,
                };
            }
        }

        const shadowBvh = this._worldShadowBvh;
        return evaluateCpuSceneLightingForMeshSample({
            worldPos,
            worldNormal,
            triIndex,
            rawColour,
            delightMode: sl.delightMode,
            delightBrightness: sl.delightBrightness,
            lights: sl.lights,
            isShadowRayBlocked: shadowBvh ?
                (originWorld, dirUnit, maxDistWorld, originTriIdx) =>
                    shadowBvh.isRayBlocked(originWorld, dirUnit, maxDistWorld, originTriIdx) :
                undefined,
        });
    }

    /**
     * `Location` should be in block-space.
     */
    protected _getVoxelColour(mesh: Mesh, triangle: UVTriangle, materialName: string, location: Vector3, multisample: boolean): RGBA {
        return this._getVoxelColourAtCoords(mesh, triangle, materialName, location.x, location.y, location.z, multisample);
    }

    protected _getVoxelColourAtCoords(
        mesh: Mesh,
        triangle: UVTriangle,
        materialName: string,
        lx: number,
        ly: number,
        lz: number,
        multisample: boolean,
    ): RGBA {
        const material = mesh.getMaterialByName(materialName);
        ASSERT(material !== undefined);

        const hasVertexColours = triangle.c0 !== undefined && triangle.c1 !== undefined && triangle.c2 !== undefined;
        if (material.type === MaterialType.solid && !hasVertexColours) {
            const raw = RGBAUtil.copy(material.colour);
            return this._sceneLighting ?
                this._applySceneLightingAtCoords(mesh, triangle, lx, ly, lz, raw) :
                raw;
        }

        if (!multisample) {
            const single = this._internalGetRawVoxelColourCoords(mesh, triangle, materialName, lx, ly, lz);
            const raw: RGBA = single.a <= 1e-6 ? { r: 0, g: 0, b: 0, a: 0 } : single;
            return this._sceneLighting ?
                this._applySceneLightingAtCoords(mesh, triangle, lx, ly, lz, raw) :
                raw;
        }

        const tapCount = AppConfig.Get.MULTISAMPLE_COUNT;
        let lr = 0;
        let lg = 0;
        let lb = 0;
        let alphaSum = 0;
        for (let i = 0; i < tapCount; ++i) {
            const tap = getStratifiedSampleOffset(i);
            const c = this._internalGetRawVoxelColourCoords(
                mesh,
                triangle,
                materialName,
                lx + tap.x,
                ly + tap.y,
                lz + tap.z,
            );
            const w = c.a < 0 ? 0 : (c.a > 1 ? 1 : c.a);
            lr += RGBAUtil.srgbToLinear(c.r) * w;
            lg += RGBAUtil.srgbToLinear(c.g) * w;
            lb += RGBAUtil.srgbToLinear(c.b) * w;
            alphaSum += w;
        }

        const rawAvg: RGBA = alphaSum <= 1e-6 ?
            { r: 0, g: 0, b: 0, a: 0 } :
            {
                r: RGBAUtil.linearToSrgb(lr / alphaSum),
                g: RGBAUtil.linearToSrgb(lg / alphaSum),
                b: RGBAUtil.linearToSrgb(lb / alphaSum),
                a: alphaSum / tapCount,
            };

        return this._sceneLighting ?
            this._applySceneLightingAtCoords(mesh, triangle, lx, ly, lz, rawAvg) :
            rawAvg;
    }

    private _internalGetVoxelColour(mesh: Mesh, triangle: UVTriangle, materialName: string, location: Vector3): RGBA {
        const raw = this._internalGetRawVoxelColourCoords(mesh, triangle, materialName, location.x, location.y, location.z);
        return this._sceneLighting ?
            this._applySceneLightingAtCoords(mesh, triangle, location.x, location.y, location.z, raw) :
            raw;
    }

    private _internalGetRawVoxelColourCoords(
        mesh: Mesh,
        triangle: UVTriangle,
        materialName: string,
        lx: number,
        ly: number,
        lz: number,
    ): RGBA {
        const material = mesh.getMaterialByName(materialName);
        ASSERT(material !== undefined);

        const hasFiniteArea = this._computeClampedBarycentricsScalar(triangle, lx, ly, lz);
        if (!hasFiniteArea && material.type === MaterialType.textured) {
            return RGBAUtil.copy(RGBAColours.MAGENTA);
        }

        const w0 = this._baryW0;
        const w1 = this._baryW1;
        const w2 = this._baryW2;

        const hasVertexColours = triangle.c0 !== undefined && triangle.c1 !== undefined && triangle.c2 !== undefined;
        let vr = 1;
        let vg = 1;
        let vb = 1;
        let va = 1;
        if (hasVertexColours) {
            vr = triangle.c0!.r * w0 + triangle.c1!.r * w1 + triangle.c2!.r * w2;
            vg = triangle.c0!.g * w0 + triangle.c1!.g * w1 + triangle.c2!.g * w2;
            vb = triangle.c0!.b * w0 + triangle.c1!.b * w1 + triangle.c2!.b * w2;
            va = triangle.c0!.a * w0 + triangle.c1!.a * w1 + triangle.c2!.a * w2;
        }

        if (material.type === MaterialType.solid) {
            return {
                r: material.colour.r * vr,
                g: material.colour.g * vg,
                b: material.colour.b * vb,
                a: material.colour.a * va,
            };
        }

        const u = triangle.uv0.u * w0 + triangle.uv1.u * w1 + triangle.uv2.u * w2;
        const v = triangle.uv0.v * w0 + triangle.uv1.v * w1 + triangle.uv2.v * w2;

        if (!Number.isFinite(u) || !Number.isFinite(v)) {
            return RGBAUtil.copy(RGBAColours.MAGENTA);
        }

        this._scratchUV.u = u;
        this._scratchUV.v = v;
        const sampled = mesh.sampleTextureMaterial(materialName, this._scratchUV);
        if (!hasVertexColours) {
            return sampled;
        }
        return {
            r: sampled.r * vr,
            g: sampled.g * vg,
            b: sampled.b * vb,
            a: sampled.a * va,
        };
    }
}
