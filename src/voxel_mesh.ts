import { EFaceVisibility } from './block_assigner';
import { Bounds } from './bounds';
import { ChunkedBufferGenerator, TVoxelMeshBufferDescription } from './buffer';
import { RGBA, RGBAUtil } from './colour';
import { OcclusionManager } from './occlusion';
import { TOptional } from './util';
import { ASSERT } from './util/error_util';
import { LOGF } from './util/log_util';
import { Vector3 } from './vector';
import { computeCleanVoxelIndices } from './voxel_cleanup';
import { computeHollowShellIndices } from './voxel_hollow';
import { DominantColourCluster, mergeDominantColourSample } from './voxel_overlap';
import {
    applyVoxelMorphology,
    applyVoxelMorphologyStack,
    computeMirroredVoxels,
    IMorphModifierStep,
    TMorphMode,
    TVoxelMirrorAxis,
    VoxelColourRecord,
} from './voxel_postprocess';
import { IVoxelRotationAngles, IVoxelRotationOptions, rotateVoxelRecords } from './voxel_rotate';
import { RenderNextVoxelMeshChunkParams, VoxeliseParams } from './worker_types';

export { DominantColourCluster, mergeDominantColourSample };

export interface Voxel {
    position: Vector3,
    colour: RGBA,
    collisions: number,
    neighbours: number,
    /** CIE L* lightness normalized to [0, 1], retained for dichrome assignment. */
    dichromeValue: number,
}

class VoxelRecord implements Voxel {
    public position: Vector3;
    public colour: RGBA;
    public collisions: number;
    public neighbours: number;
    private _dichromeCache: number;

    constructor(position: Vector3, colour: RGBA, collisions = 1, neighbours = 0, dichromeCache = -1) {
        this.position = position;
        this.colour = colour;
        this.collisions = collisions;
        this.neighbours = neighbours;
        this._dichromeCache = dichromeCache;
    }

    public get dichromeValue(): number {
        if (this._dichromeCache < 0) {
            const lightness = RGBAUtil.toLab(this.colour)[0] / 100.0;
            this._dichromeCache = Math.max(0.0, Math.min(1.0, lightness));
        }
        return this._dichromeCache;
    }

    public set dichromeValue(value: number) {
        this._dichromeCache = value;
    }

    public invalidateDichrome(): void {
        this._dichromeCache = -1;
    }

    public getCachedDichrome(): number {
        return this._dichromeCache;
    }
}

export type TVoxelOverlapRule = 'first' | 'average' | 'dominant';

export type TVoxelMeshParams = Pick<VoxeliseParams.Input, 'voxelOverlapRule' | 'enableAmbientOcclusion'>;

export class VoxelMesh {
    private _voxels: Map<number, VoxelRecord>;
    private _linearAccumulators: Map<number, DominantColourCluster>;
    private _dominantClusters: Map<number, DominantColourCluster[]>;
    private _subVoxelMasks: Map<number, number>;
    private _bounds: Bounds;
    private _voxelMeshParams: TVoxelMeshParams;

    public constructor(voxelMeshParams: TVoxelMeshParams) {
        this._voxels = new Map();
        this._linearAccumulators = new Map();
        this._dominantClusters = new Map();
        this._subVoxelMasks = new Map();
        this._bounds = Bounds.getInfiniteBounds();
        this._voxelMeshParams = voxelMeshParams;
        this._recreateBuffer = true;
    }

    public static hashCoords(x: number, y: number, z: number): number {
        return (x + 65536) * 17179869184 + (y + 65536) * 131072 + (z + 65536);
    }

    public getOverlapRule(): TVoxelOverlapRule {
        return this._voxelMeshParams.voxelOverlapRule;
    }

    public getVoxels(): Voxel[] {
        return Array.from(this._voxels.values());
    }

    public setSubVoxelMaskAtCoords(x: number, y: number, z: number, mask: number): void {
        const gx = Math.round(x);
        const gy = Math.round(y);
        const gz = Math.round(z);
        this._subVoxelMasks.set(VoxelMesh.hashCoords(gx, gy, gz), mask & 0xff);
    }

    public getSubVoxelMaskAtCoords(x: number, y: number, z: number): number | undefined {
        return this._subVoxelMasks.get(VoxelMesh.hashCoords(Math.round(x), Math.round(y), Math.round(z)));
    }

    public getSubVoxelMaskAt(pos: Vector3): number | undefined {
        return this._subVoxelMasks.get(VoxelMesh.hashCoords(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)));
    }

    public hasSubVoxelData(): boolean {
        return this._subVoxelMasks.size > 0;
    }

    public getSubVoxelMaskCount(): number {
        return this._subVoxelMasks.size;
    }

    public isVoxelAtCoords(x: number, y: number, z: number): boolean {
        return this._voxels.has(VoxelMesh.hashCoords(x, y, z));
    }

    public isOpaqueVoxelAtCoords(x: number, y: number, z: number): boolean {
        const voxel = this._voxels.get(VoxelMesh.hashCoords(x, y, z));
        return voxel !== undefined && voxel.colour.a >= 0.99;
    }

    public isVoxelAt(pos: Vector3): boolean {
        return this._voxels.has(VoxelMesh.hashCoords(pos.x, pos.y, pos.z));
    }

    public isOpaqueVoxelAt(pos: Vector3): boolean {
        const voxel = this.getVoxelAt(pos);
        if (voxel) {
            return voxel.colour.a >= 0.99;
        }
        return false;
    }

    public getVoxelAt(pos: Vector3): TOptional<Voxel> {
        return this._voxels.get(VoxelMesh.hashCoords(pos.x, pos.y, pos.z));
    }

    public getVoxelAtCoords(x: number, y: number, z: number): TOptional<Voxel> {
        return this._voxels.get(VoxelMesh.hashCoords(x, y, z));
    }

    public static getFullFaceVisibility(): EFaceVisibility {
        return EFaceVisibility.Up | EFaceVisibility.Down | EFaceVisibility.North | EFaceVisibility.West | EFaceVisibility.East | EFaceVisibility.South;
    }

    public getFaceVisibility(pos: Vector3) {
        const x = pos.x;
        const y = pos.y;
        const z = pos.z;
        let visibility: EFaceVisibility = 0;
        if (!this.isOpaqueVoxelAtCoords(x, y + 1, z)) {
            visibility += EFaceVisibility.Up;
        }
        if (!this.isOpaqueVoxelAtCoords(x, y - 1, z)) {
            visibility += EFaceVisibility.Down;
        }
        if (!this.isOpaqueVoxelAtCoords(x + 1, y, z)) {
            visibility += EFaceVisibility.North;
        }
        if (!this.isOpaqueVoxelAtCoords(x - 1, y, z)) {
            visibility += EFaceVisibility.South;
        }
        if (!this.isOpaqueVoxelAtCoords(x, y, z + 1)) {
            visibility += EFaceVisibility.East;
        }
        if (!this.isOpaqueVoxelAtCoords(x, y, z - 1)) {
            visibility += EFaceVisibility.West;
        }
        return visibility;
    }

    public addVoxel(inPos: Vector3, colour: RGBA) {
        this.addVoxelAtCoords(inPos.x, inPos.y, inPos.z, colour);
    }

    public addVoxelAtCoords(inX: number, inY: number, inZ: number, colour: RGBA) {
        if (colour.a === 0) {
            return;
        }

        const gx = Math.round(inX);
        const gy = Math.round(inY);
        const gz = Math.round(inZ);
        const hash = VoxelMesh.hashCoords(gx, gy, gz);
        const voxel = this._voxels.get(hash);

        if (voxel !== undefined) {
            const rule = this._voxelMeshParams.voxelOverlapRule;
            if (rule === 'first') {
                return;
            }
            if (rule === 'average') {
                let accum = this._linearAccumulators.get(hash);
                if (!accum) {
                    accum = {
                        lr: RGBAUtil.srgbToLinear(voxel.colour.r),
                        lg: RGBAUtil.srgbToLinear(voxel.colour.g),
                        lb: RGBAUtil.srgbToLinear(voxel.colour.b),
                        alphaSum: voxel.colour.a,
                        count: 1,
                    };
                    this._linearAccumulators.set(hash, accum);
                }
                accum.lr += RGBAUtil.srgbToLinear(colour.r);
                accum.lg += RGBAUtil.srgbToLinear(colour.g);
                accum.lb += RGBAUtil.srgbToLinear(colour.b);
                accum.alphaSum += colour.a;
                accum.count += 1;

                voxel.colour.r = RGBAUtil.linearToSrgb(accum.lr / accum.count);
                voxel.colour.g = RGBAUtil.linearToSrgb(accum.lg / accum.count);
                voxel.colour.b = RGBAUtil.linearToSrgb(accum.lb / accum.count);
                voxel.colour.a = accum.alphaSum / accum.count;
                ++voxel.collisions;
                voxel.invalidateDichrome();
            } else if (rule === 'dominant') {
                let clusters = this._dominantClusters.get(hash);
                if (!clusters) {
                    clusters = [{
                        lr: RGBAUtil.srgbToLinear(voxel.colour.r),
                        lg: RGBAUtil.srgbToLinear(voxel.colour.g),
                        lb: RGBAUtil.srgbToLinear(voxel.colour.b),
                        alphaSum: voxel.colour.a,
                        count: 1,
                    }];
                    this._dominantClusters.set(hash, clusters);
                }
                voxel.colour = mergeDominantColourSample(clusters, colour);
                ++voxel.collisions;
                voxel.invalidateDichrome();
            }
        } else {
            const pos = new Vector3(gx, gy, gz);
            this._voxels.set(hash, new VoxelRecord(pos, colour, 1, 0, -1));
            const bMin = this._bounds.min;
            const bMax = this._bounds.max;
            if (gx < bMin.x) bMin.x = gx;
            if (gy < bMin.y) bMin.y = gy;
            if (gz < bMin.z) bMin.z = gz;
            if (gx > bMax.x) bMax.x = gx;
            if (gy > bMax.y) bMax.y = gy;
            if (gz > bMax.z) bMax.z = gz;
        }
    }

    public getBounds() {
        return this._bounds;
    }

    public getVoxelCount(): number {
        return this._voxels.size;
    }

    /**
     * Removes strictly interior voxels while retaining a watertight exterior shell
     * of the specified wall thickness (1..4 blocks).
     */
    public hollow(wallThickness: number = 1): { removedCount: number; keptCount: number } {
        const voxels = Array.from(this._voxels.values());
        if (voxels.length === 0) {
            return { removedCount: 0, keptCount: 0 };
        }

        const positions = new Array<{ x: number; y: number; z: number }>(voxels.length);
        for (let i = 0; i < voxels.length; ++i) {
            const p = voxels[i].position;
            positions[i] = { x: p.x, y: p.y, z: p.z };
        }
        const { keptIndices, removedIndices } = computeHollowShellIndices(positions, wallThickness);
        if (removedIndices.length === 0) {
            return { removedCount: 0, keptCount: voxels.length };
        }

        const nextVoxels = new Map<number, VoxelRecord>();
        const nextBounds = Bounds.getInfiniteBounds();
        const bMin = nextBounds.min;
        const bMax = nextBounds.max;
        for (let i = 0; i < keptIndices.length; ++i) {
            const voxel = voxels[keptIndices[i]];
            const p = voxel.position;
            nextVoxels.set(VoxelMesh.hashCoords(p.x, p.y, p.z), voxel);
            if (p.x < bMin.x) bMin.x = p.x;
            if (p.y < bMin.y) bMin.y = p.y;
            if (p.z < bMin.z) bMin.z = p.z;
            if (p.x > bMax.x) bMax.x = p.x;
            if (p.y > bMax.y) bMax.y = p.y;
            if (p.z > bMax.z) bMax.z = p.z;
        }

        this._voxels = nextVoxels;
        if (this._subVoxelMasks.size > 0) {
            const nextMasks = new Map<number, number>();
            nextVoxels.forEach((_, h) => {
                const m = this._subVoxelMasks.get(h);
                if (m !== undefined) {
                    nextMasks.set(h, m);
                }
            });
            this._subVoxelMasks = nextMasks;
        }
        this._linearAccumulators.clear();
        this._dominantClusters.clear();
        this._bounds = nextBounds;
        this._recreateBuffer = true;
        this._bufferChunks = [];

        return {
            removedCount: removedIndices.length,
            keptCount: keptIndices.length,
        };
    }

    /**
     * Removes small detached floating voxel islands using 26-connected component analysis,
     * preserving the largest component and any component meeting `minIslandSize`.
     */
    public removeFloatingIslands(
        minIslandSize: number = 4,
    ): { removedCount: number; keptCount: number; removedComponents: number } {
        const voxels = Array.from(this._voxels.values());
        if (voxels.length === 0) {
            return { removedCount: 0, keptCount: 0, removedComponents: 0 };
        }

        const positions = new Array<{ x: number; y: number; z: number }>(voxels.length);
        for (let i = 0; i < voxels.length; ++i) {
            const p = voxels[i].position;
            positions[i] = { x: p.x, y: p.y, z: p.z };
        }
        const { keptIndices, removedIndices, removedComponents } = computeCleanVoxelIndices(positions, minIslandSize);
        if (removedIndices.length === 0) {
            return { removedCount: 0, keptCount: voxels.length, removedComponents: 0 };
        }

        const nextVoxels = new Map<number, VoxelRecord>();
        const nextBounds = Bounds.getInfiniteBounds();
        const bMin = nextBounds.min;
        const bMax = nextBounds.max;
        for (let i = 0; i < keptIndices.length; ++i) {
            const voxel = voxels[keptIndices[i]];
            const p = voxel.position;
            nextVoxels.set(VoxelMesh.hashCoords(p.x, p.y, p.z), voxel);
            if (p.x < bMin.x) bMin.x = p.x;
            if (p.y < bMin.y) bMin.y = p.y;
            if (p.z < bMin.z) bMin.z = p.z;
            if (p.x > bMax.x) bMax.x = p.x;
            if (p.y > bMax.y) bMax.y = p.y;
            if (p.z > bMax.z) bMax.z = p.z;
        }

        this._voxels = nextVoxels;
        if (this._subVoxelMasks.size > 0) {
            const nextMasks = new Map<number, number>();
            nextVoxels.forEach((_, h) => {
                const m = this._subVoxelMasks.get(h);
                if (m !== undefined) {
                    nextMasks.set(h, m);
                }
            });
            this._subVoxelMasks = nextMasks;
        }
        this._linearAccumulators.clear();
        this._dominantClusters.clear();
        this._bounds = nextBounds;
        this._recreateBuffer = true;
        this._bufferChunks = [];

        return {
            removedCount: removedIndices.length,
            keptCount: keptIndices.length,
            removedComponents,
        };
    }

    private _exportRecords(): VoxelColourRecord[] {
        const out = new Array<VoxelColourRecord>(this._voxels.size);
        let idx = 0;
        this._voxels.forEach((v) => {
            out[idx++] = {
                x: v.position.x,
                y: v.position.y,
                z: v.position.z,
                colour: v.colour,
            };
        });
        return out;
    }

    private _replaceFromRecords(records: readonly VoxelColourRecord[], nextMasks?: Map<number, number>) {
        const nextVoxels = new Map<number, VoxelRecord>();
        const nextBounds = Bounds.getInfiniteBounds();
        const bMin = nextBounds.min;
        const bMax = nextBounds.max;
        for (let i = 0; i < records.length; ++i) {
            const rec = records[i];
            const gx = Math.round(rec.x);
            const gy = Math.round(rec.y);
            const gz = Math.round(rec.z);
            const pos = new Vector3(gx, gy, gz);
            nextVoxels.set(VoxelMesh.hashCoords(gx, gy, gz), new VoxelRecord(pos, rec.colour, 1, 0, -1));
            if (gx < bMin.x) bMin.x = gx;
            if (gy < bMin.y) bMin.y = gy;
            if (gz < bMin.z) bMin.z = gz;
            if (gx > bMax.x) bMax.x = gx;
            if (gy > bMax.y) bMax.y = gy;
            if (gz > bMax.z) bMax.z = gz;
        }
        this._voxels = nextVoxels;
        if (nextMasks) {
            this._subVoxelMasks = nextMasks;
        } else {
            this._subVoxelMasks.clear();
        }
        this._linearAccumulators.clear();
        this._dominantClusters.clear();
        this._bounds = nextBounds;
        this._recreateBuffer = true;
        this._bufferChunks = [];
    }

    public loadSavedVoxels(records: readonly VoxelColourRecord[]) {
        this._replaceFromRecords(records);
    }

    public setAmbientOcclusionEnabled(enabled: boolean): void {
        if (this._voxelMeshParams.enableAmbientOcclusion === enabled) {
            return;
        }
        this._voxelMeshParams.enableAmbientOcclusion = enabled;
        this._recreateBuffer = true;
        this._bufferChunks = [];
    }

    public clone(): VoxelMesh {
        const copy = new VoxelMesh({ ...this._voxelMeshParams });
        copy._bounds = new Bounds(
            this._bounds.min.copy(),
            this._bounds.max.copy(),
        );
        this._voxels.forEach((voxel, hash) => {
            const pos = voxel.position.copy();
            const col: RGBA = {
                r: voxel.colour.r,
                g: voxel.colour.g,
                b: voxel.colour.b,
                a: voxel.colour.a,
            };
            copy._voxels.set(
                hash,
                new VoxelRecord(pos, col, voxel.collisions, voxel.neighbours, voxel.getCachedDichrome()),
            );
        });
        this._subVoxelMasks.forEach((mask, hash) => {
            copy._subVoxelMasks.set(hash, mask);
        });
        return copy;
    }

    /**
     * Rotates the voxel grid around its bounding-box centre by Euler angles (x, y, z) in degrees.
     */
    public rotate(
        rotation: IVoxelRotationAngles,
        options?: IVoxelRotationOptions,
    ): { voxelCount: number; boundsDimensions: Vector3 } {
        if (this._voxels.size === 0) {
            return { voxelCount: 0, boundsDimensions: new Vector3(0, 0, 0) };
        }
        const rotated = rotateVoxelRecords(this._exportRecords(), rotation, options);
        this._replaceFromRecords(rotated);
        this.calculateNeighbours();
        return {
            voxelCount: this._voxels.size,
            boundsDimensions: this._bounds.getDimensions(),
        };
    }

    /**
     * Applies morphological filtering (close gaps, despeckle/smooth, bevel, fill-cavities, dilate, erode) to the voxel grid.
     */
    private _buildPreservedMasksForRecords(records: readonly VoxelColourRecord[]): Map<number, number> | undefined {
        if (this._subVoxelMasks.size === 0) {
            return undefined;
        }
        const nextMasks = new Map<number, number>();
        for (let i = 0; i < records.length; ++i) {
            const rec = records[i];
            const h = VoxelMesh.hashCoords(Math.round(rec.x), Math.round(rec.y), Math.round(rec.z));
            nextMasks.set(h, this._subVoxelMasks.get(h) ?? 0xff);
        }
        return nextMasks;
    }

    private static _flipSubVoxelMask(mask: number, flipX: boolean, flipZ: boolean): number {
        let out = 0;
        for (let bit = 0; bit < 8; ++bit) {
            if ((mask & (1 << bit)) === 0) {
                continue;
            }
            const ox = flipX ? ((bit & 1) ^ 1) : (bit & 1);
            const oy = (bit >> 1) & 1;
            const oz = flipZ ? (((bit >> 2) & 1) ^ 1) : ((bit >> 2) & 1);
            out |= 1 << (ox + (oy << 1) + (oz << 2));
        }
        return out;
    }

    public applyMorphology(mode: TMorphMode, passes = 1): { addedCount: number; removedCount: number; totalCount: number } {
        if (mode === 'none' || this._voxels.size === 0) {
            return { addedCount: 0, removedCount: 0, totalCount: this._voxels.size };
        }
        const res = applyVoxelMorphology(this._exportRecords(), mode, passes);
        if (res.addedCount > 0 || res.removedCount > 0) {
            this._replaceFromRecords(res.voxels, this._buildPreservedMasksForRecords(res.voxels));
        }
        return {
            addedCount: res.addedCount,
            removedCount: res.removedCount,
            totalCount: this._voxels.size,
        };
    }

    /**
     * Executes a sequential stack of morphology modifiers in order.
     */
    public applyMorphologyStack(steps: readonly IMorphModifierStep[]): { addedCount: number; removedCount: number; totalCount: number } {
        if (!steps || steps.length === 0 || this._voxels.size === 0) {
            return { addedCount: 0, removedCount: 0, totalCount: this._voxels.size };
        }
        const res = applyVoxelMorphologyStack(this._exportRecords(), steps);
        if (res.addedCount > 0 || res.removedCount > 0) {
            this._replaceFromRecords(res.voxels, this._buildPreservedMasksForRecords(res.voxels));
        }
        return {
            addedCount: res.addedCount,
            removedCount: res.removedCount,
            totalCount: this._voxels.size,
        };
    }

    /**
     * Mirrors occupied voxels across the bounding-box center along X, Z, or both axes.
     */
    public mirrorVoxels(axis: TVoxelMirrorAxis): { addedCount: number; totalCount: number } {
        if (axis === 'none' || this._voxels.size === 0) {
            return { addedCount: 0, totalCount: this._voxels.size };
        }
        const records = this._exportRecords();
        const res = computeMirroredVoxels(records, axis);
        if (res.addedCount > 0) {
            let nextMasks: Map<number, number> | undefined;
            if (this._subVoxelMasks.size > 0) {
                nextMasks = new Map<number, number>();
                const sumX = this._bounds.min.x + this._bounds.max.x;
                const sumZ = this._bounds.min.z + this._bounds.max.z;
                for (let i = 0; i < records.length; ++i) {
                    const r = records[i];
                    const h = VoxelMesh.hashCoords(r.x, r.y, r.z);
                    const mask = this._subVoxelMasks.get(h) ?? 0xff;
                    nextMasks.set(h, mask);
                    if (axis === 'x' || axis === 'xz') {
                        const mh = VoxelMesh.hashCoords(sumX - r.x, r.y, r.z);
                        if (!nextMasks.has(mh)) {
                            nextMasks.set(mh, VoxelMesh._flipSubVoxelMask(mask, true, false));
                        }
                    }
                    if (axis === 'z' || axis === 'xz') {
                        const mh = VoxelMesh.hashCoords(r.x, r.y, sumZ - r.z);
                        if (!nextMasks.has(mh)) {
                            nextMasks.set(mh, VoxelMesh._flipSubVoxelMask(mask, false, true));
                        }
                    }
                    if (axis === 'xz') {
                        const mh = VoxelMesh.hashCoords(sumX - r.x, r.y, sumZ - r.z);
                        if (!nextMasks.has(mh)) {
                            nextMasks.set(mh, VoxelMesh._flipSubVoxelMask(mask, true, true));
                        }
                    }
                }
            }
            this._replaceFromRecords(res.voxels, nextMasks);
        }
        return {
            addedCount: res.addedCount,
            totalCount: this._voxels.size,
        };
    }

    private static _NeighbourOffsets = [
        new Vector3(1, 1, -1),
        new Vector3(0, 1, -1),
        new Vector3(-1, 1, -1),
        new Vector3(1, 0, -1),
        new Vector3(-1, 0, -1),
        new Vector3(1, -1, -1),
        new Vector3(0, -1, -1),
        new Vector3(-1, -1, -1),
        new Vector3(1, 1, 0),
        new Vector3(-1, 1, 0),
        new Vector3(1, -1, 0),
        new Vector3(-1, -1, 0),
        new Vector3(1, 1, 1),
        new Vector3(0, 1, 1),
        new Vector3(-1, 1, 1),
        new Vector3(1, 0, 1),
        new Vector3(-1, 0, 1),
        new Vector3(1, -1, 1),
        new Vector3(0, -1, 1),
        new Vector3(-1, -1, 1),
    ].map((neighbourOffset) => ({
        ox: neighbourOffset.x,
        oy: neighbourOffset.y,
        oz: neighbourOffset.z,
        bitMask: 1 << OcclusionManager.getNeighbourIndex(neighbourOffset),
    }));

    /**
     * Goes through each voxel and calculates what voxel neighbours it has.
     * This is used for ambient occlusion.
     * @note This does NOT check all 27 neighbours, i.e. it does not check voxels
     * directly up, down, north, south, east, west as they're not needed.
     */
    public calculateNeighbours() {
        if (!this._voxelMeshParams.enableAmbientOcclusion) {
            return;
        }

        const offsets = VoxelMesh._NeighbourOffsets;
        const numOffsets = offsets.length;
        this._voxels.forEach((voxel) => {
            let mask = 0;
            const px = voxel.position.x;
            const py = voxel.position.y;
            const pz = voxel.position.z;

            for (let i = 0; i < numOffsets; ++i) {
                const n = offsets[i];
                if (this._voxels.has(VoxelMesh.hashCoords(px + n.ox, py + n.oy, pz + n.oz))) {
                    mask |= n.bitMask;
                }
            }
            voxel.neighbours = mask;
        });
    }

    public getNeighbours(pos: Vector3) {
        return this._voxels.get(VoxelMesh.hashCoords(pos.x, pos.y, pos.z))?.neighbours ?? 0;
    }

    /*
     * Returns true if a voxel at position 'pos' has a neighbour with offset 'offset'
     * Offset must be a vector that exists within this._neighbours defined above
     */
    public hasNeighbour(pos: Vector3, offset: Vector3): boolean {
        return (this.getNeighbours(pos) & (1 << OcclusionManager.getNeighbourIndex(offset))) > 0;
    }

    public isAmbientOcclusionEnabled(): boolean {
        return this._voxelMeshParams.enableAmbientOcclusion;
    }

    private _recomputeBounds(): void {
        const nextBounds = Bounds.getInfiniteBounds();
        const bMin = nextBounds.min;
        const bMax = nextBounds.max;
        this._voxels.forEach((voxel) => {
            const p = voxel.position;
            if (p.x < bMin.x) bMin.x = p.x;
            if (p.y < bMin.y) bMin.y = p.y;
            if (p.z < bMin.z) bMin.z = p.z;
            if (p.x > bMax.x) bMax.x = p.x;
            if (p.y > bMax.y) bMax.y = p.y;
            if (p.z > bMax.z) bMax.z = p.z;
        });
        this._bounds = nextBounds;
    }

    private _calculateNeighboursForPositions(positions: readonly Vector3[]): void {
        if (!this._voxelMeshParams.enableAmbientOcclusion || positions.length === 0) {
            return;
        }

        const touched = new Set<number>();
        for (let i = 0; i < positions.length; ++i) {
            const p = positions[i];
            for (let ox = -1; ox <= 1; ++ox) {
                for (let oy = -1; oy <= 1; ++oy) {
                    for (let oz = -1; oz <= 1; ++oz) {
                        const nHash = VoxelMesh.hashCoords(p.x + ox, p.y + oy, p.z + oz);
                        if (!touched.has(nHash) && this._voxels.has(nHash)) {
                            touched.add(nHash);
                        }
                    }
                }
            }
        }

        const offsets = VoxelMesh._NeighbourOffsets;
        const numOffsets = offsets.length;
        touched.forEach((hash) => {
            const voxel = this._voxels.get(hash);
            if (!voxel) return;
            let mask = 0;
            const px = voxel.position.x;
            const py = voxel.position.y;
            const pz = voxel.position.z;
            for (let i = 0; i < numOffsets; ++i) {
                const n = offsets[i];
                if (this._voxels.has(VoxelMesh.hashCoords(px + n.ox, py + n.oy, pz + n.oz))) {
                    mask |= n.bitMask;
                }
            }
            voxel.neighbours = mask;
        });
    }

    public applyVoxelDeltas(
        deltas: ReadonlyArray<{ x: number; y: number; z: number; colour: RGBA | null }>,
    ): { voxelCount: number; modifiedCount: number } {
        if (deltas.length === 0) {
            return { voxelCount: this._voxels.size, modifiedCount: 0 };
        }

        let modifiedCount = 0;
        let needBoundsRecompute = false;
        const touchedPositions: Vector3[] = [];

        for (let i = 0; i < deltas.length; ++i) {
            const d = deltas[i];
            const pos = new Vector3(d.x, d.y, d.z).round();
            const hash = VoxelMesh.hashCoords(pos.x, pos.y, pos.z);
            const existing = this._voxels.get(hash);
            this._linearAccumulators.delete(hash);
            this._dominantClusters.delete(hash);

            if (d.colour === null || d.colour.a === 0) {
                if (existing) {
                    this._voxels.delete(hash);
                    touchedPositions.push(pos);
                    ++modifiedCount;
                    if (
                        pos.x === this._bounds.min.x || pos.x === this._bounds.max.x ||
                        pos.y === this._bounds.min.y || pos.y === this._bounds.max.y ||
                        pos.z === this._bounds.min.z || pos.z === this._bounds.max.z
                    ) {
                        needBoundsRecompute = true;
                    }
                }
            } else {
                const colour: RGBA = {
                    r: d.colour.r,
                    g: d.colour.g,
                    b: d.colour.b,
                    a: d.colour.a,
                };
                if (existing) {
                    existing.colour = colour;
                    existing.collisions = 1;
                    existing.invalidateDichrome();
                } else {
                    this._voxels.set(hash, new VoxelRecord(pos, colour, 1, 0, -1));
                    if (!needBoundsRecompute) {
                        const bMin = this._bounds.min;
                        const bMax = this._bounds.max;
                        if (pos.x < bMin.x) bMin.x = pos.x;
                        if (pos.y < bMin.y) bMin.y = pos.y;
                        if (pos.z < bMin.z) bMin.z = pos.z;
                        if (pos.x > bMax.x) bMax.x = pos.x;
                        if (pos.y > bMax.y) bMax.y = pos.y;
                        if (pos.z > bMax.z) bMax.z = pos.z;
                    }
                }
                touchedPositions.push(pos);
                ++modifiedCount;
            }
        }

        if (modifiedCount > 0) {
            if (needBoundsRecompute) {
                this._recomputeBounds();
            }
            this._calculateNeighboursForPositions(touchedPositions);
            this._recreateBuffer = true;
            this._bufferChunks = [];
        }

        return {
            voxelCount: this._voxels.size,
            modifiedCount,
        };
    }

    private _renderParams?: RenderNextVoxelMeshChunkParams.Input;
    private _recreateBuffer: boolean;
    public hasRenderParams(): boolean {
        return this._renderParams !== undefined;
    }

    public setRenderParams(params: RenderNextVoxelMeshChunkParams.Input) {
        this._renderParams = params;
        this._recreateBuffer = true;
        this._bufferChunks = [];
    }

    private _bufferChunks: Array<TVoxelMeshBufferDescription & { moreVoxelsToBuffer: boolean, progress: number }> = [];
    public getChunkedBuffer(chunkIndex: number): TVoxelMeshBufferDescription & { moreVoxelsToBuffer: boolean, progress: number } {
        ASSERT(this._renderParams, 'Called VoxelMesh.getChunkedBuffer() without setting render params');
        if (this._bufferChunks[chunkIndex] === undefined) {
            LOGF(`[VoxelMesh]: getChunkedBuffer: ci: ${chunkIndex} not cached`);
            this._bufferChunks[chunkIndex] = ChunkedBufferGenerator.fromVoxelMesh(this, this._renderParams, chunkIndex);
        } else {
            LOGF(`[VoxelMesh]: getChunkedBuffer: ci: ${chunkIndex} cached`);
        }
        return this._bufferChunks[chunkIndex];
    }
}
