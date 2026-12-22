import { AppConfig } from './config';
import { ASSERT } from './util/error_util';
import { Vector3 } from './vector';
import { VoxelMesh } from './voxel_mesh';

export class OcclusionManager {
    private _occlusionNeighboursIndices!: number[]; // Ew
    private _occlusionNeighbourOffsets!: Array<[number, number, number]>;
    private _occlusions: number[];
    private _localNeighbourhoodCache: number[];
    private _occlusionsSetup: boolean;

    private static _instance: OcclusionManager;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private constructor() {
        this._occlusionsSetup = false;
        this._setupOcclusions();
        this._occlusions = new Array<number>(6 * 4 * 4);
        this._localNeighbourhoodCache = Array<number>(27);
    }

    public getBlankOcclusions() {
        return new Array<number>(96).fill(1.0);
    }

    // Assume's buffer is of length 96
    public getOcclusions(buffer: Float32Array, centre: Vector3, voxelMesh: VoxelMesh): void {
        // Cache local neighbours
        const neighbourData = voxelMesh.getNeighbours(centre);
        if (neighbourData === undefined) {
            // This voxel has no neighbours within a 1-block radius
            buffer.fill(0.0);
            return;
        }

        for (let i = 0; i < 27; ++i) {
            this._localNeighbourhoodCache[i] = (neighbourData & (1 << i)) > 0 ? 1 : 0;
        }

        // For each face
        for (let f = 0; f < 6; ++f) {
            for (let v = 0; v < 4; ++v) {
                let numNeighbours = 0;
                let occlusionValue = 1.0;
                for (let i = 0; i < 2; ++i) {
                    const neighbourIndex = this._occlusionNeighboursIndices[this._getOcclusionMapIndex(f, v, i)];
                    numNeighbours += this._localNeighbourhoodCache[neighbourIndex];
                }
                // If both edge blocks along this vertex exist,
                // assume corner exists (even if it doesnt)
                // (This is a stylistic choice)
                if (numNeighbours == 2 && AppConfig.Get.AMBIENT_OCCLUSION_OVERRIDE_CORNER) {
                    ++numNeighbours;
                } else {
                    const neighbourIndex = this._occlusionNeighboursIndices[this._getOcclusionMapIndex(f, v, 2)];
                    numNeighbours += this._localNeighbourhoodCache[neighbourIndex];
                }

                // Convert from occlusion denoting the occlusion factor to the
                // attenuation in light value: 0 -> 1.0, 1 -> 0.8, 2 -> 0.6, 3 -> 0.4
                occlusionValue = 1.0 - 0.2 * numNeighbours;


                const baseIndex = f * 16 + v;
                this._occlusions[baseIndex + 0] = occlusionValue;
                this._occlusions[baseIndex + 4] = occlusionValue;
                this._occlusions[baseIndex + 8] = occlusionValue;
                this._occlusions[baseIndex + 12] = occlusionValue;
            }
        }

        buffer.set(this._occlusions, 0);
        return;
    }

    /**
     * Computes ambient occlusion using a caller-supplied per-neighbour occlusion weight
     * in [0, 1] (e.g. 1.0 for full blocks, softer weight for half-height slabs/stairs).
     */
    public getWeightedOcclusions(
        buffer: Float32Array,
        centre: Vector3,
        getWeight: (x: number, y: number, z: number) => number,
    ): void {
        const cx = centre.x;
        const cy = centre.y;
        const cz = centre.z;
        const overrideCorner = AppConfig.Get.AMBIENT_OCCLUSION_OVERRIDE_CORNER;

        for (let f = 0; f < 6; ++f) {
            for (let v = 0; v < 4; ++v) {
                const off0 = this._occlusionNeighbourOffsets[this._getOcclusionMapIndex(f, v, 0)];
                const off1 = this._occlusionNeighbourOffsets[this._getOcclusionMapIndex(f, v, 1)];
                const w0 = getWeight(cx + off0[0], cy + off0[1], cz + off0[2]);
                const w1 = getWeight(cx + off1[0], cy + off1[1], cz + off1[2]);
                let occ = w0 + w1;
                if (w0 >= 0.99 && w1 >= 0.99 && overrideCorner) {
                    occ += 1.0;
                } else {
                    const off2 = this._occlusionNeighbourOffsets[this._getOcclusionMapIndex(f, v, 2)];
                    occ += getWeight(cx + off2[0], cy + off2[1], cz + off2[2]);
                }
                const occlusionValue = Math.max(0.4, 1.0 - 0.2 * occ);
                const baseIndex = f * 16 + v;
                this._occlusions[baseIndex + 0] = occlusionValue;
                this._occlusions[baseIndex + 4] = occlusionValue;
                this._occlusions[baseIndex + 8] = occlusionValue;
                this._occlusions[baseIndex + 12] = occlusionValue;
            }
        }

        buffer.set(this._occlusions, 0);
    }

    public static getNeighbourIndex(neighbour: Vector3) {
        return 9 * (neighbour.x + 1) + 3 * (neighbour.y + 1) + (neighbour.z + 1);
    }

    private _setupOcclusions() {
        ASSERT(!this._occlusionsSetup);

        // TODO: Find some for-loop to clean this up
        // [Edge, Edge, Corrner]
        const occlusionNeighbours = [
            [
                // +X
                [new Vector3(1, 1, 0), new Vector3(1, 0, -1), new Vector3(1, 1, -1)],
                [new Vector3(1, -1, 0), new Vector3(1, 0, -1), new Vector3(1, -1, -1)],
                [new Vector3(1, 1, 0), new Vector3(1, 0, 1), new Vector3(1, 1, 1)],
                [new Vector3(1, -1, 0), new Vector3(1, 0, 1), new Vector3(1, -1, 1)],
            ],

            [
                // -X
                [new Vector3(-1, 1, 0), new Vector3(-1, 0, 1), new Vector3(-1, 1, 1)],
                [new Vector3(-1, -1, 0), new Vector3(-1, 0, 1), new Vector3(-1, -1, 1)],
                [new Vector3(-1, 1, 0), new Vector3(-1, 0, -1), new Vector3(-1, 1, -1)],
                [new Vector3(-1, -1, 0), new Vector3(-1, 0, -1), new Vector3(-1, -1, -1)],
            ],

            [
                // +Y
                [new Vector3(-1, 1, 0), new Vector3(0, 1, 1), new Vector3(-1, 1, 1)],
                [new Vector3(-1, 1, 0), new Vector3(0, 1, -1), new Vector3(-1, 1, -1)],
                [new Vector3(1, 1, 0), new Vector3(0, 1, 1), new Vector3(1, 1, 1)],
                [new Vector3(1, 1, 0), new Vector3(0, 1, -1), new Vector3(1, 1, -1)],
            ],

            [
                // -Y
                [new Vector3(-1, -1, 0), new Vector3(0, -1, -1), new Vector3(-1, -1, -1)],
                [new Vector3(-1, -1, 0), new Vector3(0, -1, 1), new Vector3(-1, -1, 1)],
                [new Vector3(1, -1, 0), new Vector3(0, -1, -1), new Vector3(1, -1, -1)],
                [new Vector3(1, -1, 0), new Vector3(0, -1, 1), new Vector3(1, -1, 1)],
            ],

            [
                // + Z
                [new Vector3(0, 1, 1), new Vector3(1, 0, 1), new Vector3(1, 1, 1)],
                [new Vector3(0, -1, 1), new Vector3(1, 0, 1), new Vector3(1, -1, 1)],
                [new Vector3(0, 1, 1), new Vector3(-1, 0, 1), new Vector3(-1, 1, 1)],
                [new Vector3(0, -1, 1), new Vector3(-1, 0, 1), new Vector3(-1, -1, 1)],
            ],

            [
                // -Z
                [new Vector3(0, 1, -1), new Vector3(-1, 0, -1), new Vector3(-1, 1, -1)],
                [new Vector3(0, -1, -1), new Vector3(-1, 0, -1), new Vector3(-1, -1, -1)],
                [new Vector3(0, 1, -1), new Vector3(1, 0, -1), new Vector3(1, 1, -1)],
                [new Vector3(0, -1, -1), new Vector3(1, 0, -1), new Vector3(1, -1, -1)],
            ],
        ];

        this._occlusionNeighboursIndices = [];
        this._occlusionNeighbourOffsets = [];
        for (let i = 0; i < 6; ++i) {
            for (let j = 0; j < 4; ++j) {
                for (let k = 0; k < 3; ++k) {
                    const index = this._getOcclusionMapIndex(i, j, k);
                    const off = occlusionNeighbours[i][j][k];
                    this._occlusionNeighboursIndices[index] = OcclusionManager.getNeighbourIndex(off);
                    this._occlusionNeighbourOffsets[index] = [off.x, off.y, off.z];
                }
            }
        }

        this._occlusionsSetup = true;
    }

    private _getOcclusionMapIndex(faceIndex: number, vertexIndex: number, offsetIndex: number): number {
        return (12 * faceIndex) + (3 * vertexIndex) + offsetIndex;
    }
}
