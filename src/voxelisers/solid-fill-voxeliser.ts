import { RGBAUtil } from '../colour';
import { Mesh } from '../mesh';
import { ProgressManager } from '../progress';
import { Axes } from '../ray';
import { LOG } from '../util/log_util';
import { Vector3 } from '../vector';
import { VoxelMesh } from '../voxel_mesh';
import { VoxeliseParams } from '../worker_types';
import { IVoxeliser } from './base-voxeliser';
import { buildSolidIntervalsFromCrossings, ScanlineCrossing } from './voxel_algos_math';
import { VoxelRayBvh } from './voxel_ray_bvh';

const MAX_DENSE_VOTE_CELLS = 24_000_000;

interface VoteEntry {
    count: number;
    x: number;
    y: number;
    z: number;
    lr: number;
    lg: number;
    lb: number;
    alphaSum: number;
}

/**
 * Watertight Solid-Fill Voxeliser: combines BVH surface sampling with 3-axis scanline parity
 * and 2-of-3 majority voting so enclosed interiors become completely solid without ray leaks.
 */
export class SolidFillVoxeliser extends IVoxeliser {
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

        LOG('Creating BVH (solid-fill)...');
        const bvh = new VoxelRayBvh(mesh);

        const bounds = mesh.getBounds();
        const minX = Math.floor(bounds.min.x);
        const minY = Math.floor(bounds.min.y);
        const minZ = Math.floor(bounds.min.z);
        const maxX = Math.ceil(bounds.max.x);
        const maxY = Math.ceil(bounds.max.y);
        const maxZ = Math.ceil(bounds.max.z);

        const sx = maxX - minX + 1;
        const sy = maxY - minY + 1;
        const sz = maxZ - minZ + 1;
        const totalRays = Math.max(1, (sx * sy) + (sx * sz) + (sy * sz));
        const totalGridCells = sx * sy * sz;
        const useDenseGrid = Number.isFinite(totalGridCells) && totalGridCells > 0 && totalGridCells <= MAX_DENSE_VOTE_CELLS;

        let voteCount: Uint8Array | null = null;
        let voteLr: Float32Array | null = null;
        let voteLg: Float32Array | null = null;
        let voteLb: Float32Array | null = null;
        let voteA: Float32Array | null = null;
        const candidateCells: number[] = [];
        const sparseVotes = useDenseGrid ? null : new Map<number, VoteEntry>();

        if (useDenseGrid) {
            voteCount = new Uint8Array(totalGridCells);
            voteLr = new Float32Array(totalGridCells);
            voteLg = new Float32Array(totalGridCells);
            voteLb = new Float32Array(totalGridCells);
            voteA = new Float32Array(totalGridCells);
        }

        const strideY = sx * sz;
        const strideZ = sx;
        const addVote = (vx: number, vy: number, vz: number, lr: number, lg: number, lb: number, alpha: number) => {
            if (useDenseGrid && voteCount !== null) {
                const gx = vx - minX;
                const gy = vy - minY;
                const gz = vz - minZ;
                if (gx < 0 || gx >= sx || gy < 0 || gy >= sy || gz < 0 || gz >= sz) return;
                const c = gy * strideY + gz * strideZ + gx;
                const prev = voteCount[c];
                voteCount[c] = prev + 1;
                voteLr![c] += lr;
                voteLg![c] += lg;
                voteLb![c] += lb;
                voteA![c] += alpha;
                if (prev === 1) {
                    candidateCells.push(c);
                }
            } else if (sparseVotes !== null) {
                const hash = VoxelMesh.hashCoords(vx, vy, vz);
                let entry = sparseVotes.get(hash);
                if (!entry) {
                    entry = { count: 0, x: vx, y: vy, z: vz, lr: 0, lg: 0, lb: 0, alphaSum: 0 };
                    sparseVotes.set(hash, entry);
                }
                entry.count += 1;
                entry.lr += lr;
                entry.lg += lg;
                entry.lb += lb;
                entry.alphaSum += alpha;
            }
        };

        const taskHandle = ProgressManager.Get.start('Voxelising');
        let rayIndex = 0;

        const processRay = (ox: number, oy: number, oz: number, axis: Axes) => {
            if ((rayIndex & 127) === 0) {
                ProgressManager.Get.progress(taskHandle, (rayIndex / totalRays) * 0.8);
            }
            ++rayIndex;

            const hitCount = bvh.intersectPositiveAxisRay(ox, oy, oz, axis);
            if (hitCount === 0) return;

            const crossings: ScanlineCrossing[] = new Array(hitCount);
            for (let k = 0; k < hitCount; ++k) {
                const triIdx = bvh.hitTris[k];
                const hitCoord = bvh.hitCoords[k];
                const px = axis === Axes.x ? hitCoord : ox;
                const py = axis === Axes.y ? hitCoord : oy;
                const pz = axis === Axes.z ? hitCoord : oz;
                const voxelColour = this._getVoxelColourAtCoords(
                    mesh,
                    this._getCachedUVTriangle(mesh, triIdx),
                    this._getCachedMaterial(mesh, triIdx),
                    px, py, pz,
                    multisample,
                );
                voxelMesh.addVoxelAtCoords(px, py, pz, voxelColour);
                crossings[k] = { coord: hitCoord, colour: voxelColour };
            }

            if (hitCount < 2) return;
            const intervals = buildSolidIntervalsFromCrossings(crossings);
            for (let i = 0; i < intervals.length; ++i) {
                const span = intervals[i];
                const spanLen = Math.max(1, span.end - span.start);
                const eLr = RGBAUtil.srgbToLinear(span.entryColour.r);
                const eLg = RGBAUtil.srgbToLinear(span.entryColour.g);
                const eLb = RGBAUtil.srgbToLinear(span.entryColour.b);
                const eA = span.entryColour.a;
                const dLr = RGBAUtil.srgbToLinear(span.exitColour.r) - eLr;
                const dLg = RGBAUtil.srgbToLinear(span.exitColour.g) - eLg;
                const dLb = RGBAUtil.srgbToLinear(span.exitColour.b) - eLb;
                const dA = span.exitColour.a - eA;
                const invLen = 1.0 / spanLen;

                for (let s = span.start; s <= span.end; ++s) {
                    const vx = axis === Axes.x ? s : ox;
                    const vy = axis === Axes.y ? s : oy;
                    const vz = axis === Axes.z ? s : oz;
                    if (voxelMesh.isVoxelAtCoords(vx, vy, vz)) {
                        continue;
                    }
                    const t = (s - span.start) * invLen;
                    addVote(vx, vy, vz, eLr + dLr * t, eLg + dLg * t, eLb + dLb * t, eA + dA * t);
                }
            }
        };

        const ox = minX - 1;
        for (let y = minY; y <= maxY; ++y) {
            for (let z = minZ; z <= maxZ; ++z) {
                processRay(ox, y, z, Axes.x);
            }
        }
        const oy = minY - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let z = minZ; z <= maxZ; ++z) {
                processRay(x, oy, z, Axes.y);
            }
        }
        const oz = minZ - 1;
        for (let x = minX; x <= maxX; ++x) {
            for (let y = minY; y <= maxY; ++y) {
                processRay(x, y, oz, Axes.z);
            }
        }

        if (useDenseGrid && voteCount !== null) {
            const totalVotes = Math.max(1, candidateCells.length);
            for (let i = 0; i < candidateCells.length; ++i) {
                if ((i & 1023) === 0) {
                    ProgressManager.Get.progress(taskHandle, 0.8 + (i / totalVotes) * 0.2);
                }
                const c = candidateCells[i];
                const n = voteCount[c];
                if (n < 2) continue;
                const gx = c % sx;
                const rem = (c - gx) / sx;
                const gz = rem % sz;
                const gy = (rem - gz) / sz;
                const vx = minX + gx;
                const vy = minY + gy;
                const vz = minZ + gz;
                if (voxelMesh.isVoxelAtCoords(vx, vy, vz)) continue;
                const avgAlpha = voteA![c] / n;
                if (avgAlpha > 0) {
                    voxelMesh.addVoxelAtCoords(vx, vy, vz, {
                        r: RGBAUtil.linearToSrgb(voteLr![c] / n),
                        g: RGBAUtil.linearToSrgb(voteLg![c] / n),
                        b: RGBAUtil.linearToSrgb(voteLb![c] / n),
                        a: avgAlpha,
                    });
                }
            }
        } else if (sparseVotes !== null) {
            let idx = 0;
            const totalVotes = Math.max(1, sparseVotes.size);
            sparseVotes.forEach((entry) => {
                if ((idx++ & 1023) === 0) {
                    ProgressManager.Get.progress(taskHandle, 0.8 + (idx / totalVotes) * 0.2);
                }
                if (entry.count >= 2 && !voxelMesh.isVoxelAtCoords(entry.x, entry.y, entry.z)) {
                    const avgAlpha = entry.alphaSum / entry.count;
                    if (avgAlpha > 0) {
                        voxelMesh.addVoxelAtCoords(entry.x, entry.y, entry.z, {
                            r: RGBAUtil.linearToSrgb(entry.lr / entry.count),
                            g: RGBAUtil.linearToSrgb(entry.lg / entry.count),
                            b: RGBAUtil.linearToSrgb(entry.lb / entry.count),
                            a: avgAlpha,
                        });
                    }
                }
            });
        }

        ProgressManager.Get.end(taskHandle);
        mesh.clearTransform();

        return voxelMesh;
    }
}
