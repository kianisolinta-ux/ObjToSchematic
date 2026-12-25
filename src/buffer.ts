import { PALETTE_ALL_RELEASE } from '../res/palettes/all';
import { BlockMesh } from './block_mesh';
import { evaluateBlockColorChartMatch } from './color_chart_helpers';
import { AppConfig } from './config';
import { AppConstants } from './constants';
import { GeometryTemplates } from './geometry';
import { Mesh, SolidMaterial, TexturedMaterial } from './mesh';
import { OcclusionManager } from './occlusion';
import { ProgressManager } from './progress';
import { AttributeData } from './render_buffer';
import { computeVoxelOutwardNormalFromVisibility } from './scene_lights';
import {
    classifySubVoxelShape,
    getBlockRenderBoxes,
    getRenderBoxesForShape,
    isSlabOrStairBlockName,
    OCTANT_MASK_FULL,
} from './slab_stair';
import { AppUtil } from './util';
import { ASSERT } from './util/error_util';
import { Vector3 } from './vector';
import { VoxelMesh } from './voxel_mesh';
import { countMaskBits8 } from './voxelisers/voxel_algos_math';
import { RenderNextVoxelMeshChunkParams, TBlockInspectChunkEntry } from './worker_types';

export type TMeshBuffer = {
    position: { numComponents: 3, data: Float32Array },
    texcoord: { numComponents: 2, data: Float32Array },
    normal: { numComponents: 3, data: Float32Array },
    colour: { numComponents: 4, data: Float32Array },
    indices: { numComponents: 3, data: Uint32Array },
};

export type TMeshBufferDescription = {
    material: SolidMaterial | (TexturedMaterial)
    buffer: TMeshBuffer,
    numElements: number,
    materialName: string,
};

export type TVoxelMeshBuffer = {
    position: { numComponents: 3, data: Float32Array, },
    voxelPosition: { numComponents: 3, data: Float32Array, },
    colour: { numComponents: 4, data: Float32Array },
    occlusion: { numComponents: 4, data: Float32Array },
    texcoord: { numComponents: 2, data: Float32Array },
    normal: { numComponents: 3, data: Float32Array },
    voxelSurfaceNormal: { numComponents: 3, data: Float32Array },
    monoWhite: { numComponents: 1, data: Float32Array },
    indices: { numComponents: 3, data: Uint32Array },
};

export type TVoxelMeshBufferDescription = {
    buffer: TVoxelMeshBuffer,
    numElements: number,
}

export type TBlockMeshBuffer = {
    position: { numComponents: 3, data: Float32Array, },
    colour: { numComponents: 4, data: Float32Array },
    occlusion: { numComponents: 4, data: Float32Array },
    texcoord: { numComponents: 2, data: Float32Array },
    normal: { numComponents: 3, data: Float32Array },
    blockTexcoord: { numComponents: 2, data: Float32Array },
    blockPosition: { numComponents: 3, data: Float32Array, },
    blockTypeId: { numComponents: 1, data: Float32Array, },
    colourError: { numComponents: 1, data: Float32Array, },
    blockStage: { numComponents: 1, data: Float32Array, },
    lighting: { numComponents: 1, data: Float32Array },
    indices: { numComponents: 3, data: Uint32Array },
};

export type TBlockMeshBufferDescription = {
    buffer: TBlockMeshBuffer,
    numElements: number,
}

// Shader varyings use mediump floats by default. Keep IDs small and exact so
// block selection does not depend on a GPU's precision for large hash values.
const BLOCK_TYPE_IDS = new Map<string, number>();
PALETTE_ALL_RELEASE.forEach((name, index) => BLOCK_TYPE_IDS.set(name, index + 1));

type TMaterialID = string;

export class ChunkedBufferGenerator {
    public static fromVoxelMesh(voxelMesh: VoxelMesh, params: RenderNextVoxelMeshChunkParams.Input, chunkIndex: number): TVoxelMeshBufferDescription & { moreVoxelsToBuffer: boolean, progress: number } {
        const numTotalVoxels = voxelMesh.getVoxelCount();
        const voxelsStartIndex = chunkIndex * AppConfig.Get.VOXEL_BUFFER_CHUNK_SIZE;
        const voxelsEndIndex = Math.min((chunkIndex + 1) * AppConfig.Get.VOXEL_BUFFER_CHUNK_SIZE, numTotalVoxels);
        ASSERT(voxelsStartIndex < numTotalVoxels, 'Invalid voxel start index');

        const numBufferVoxels = voxelsEndIndex - voxelsStartIndex;
        const cube: AttributeData = GeometryTemplates.getBoxBufferData(new Vector3(0, 0, 0));
        const voxels = voxelMesh.getVoxels();
        const hasSubVoxels = typeof voxelMesh.hasSubVoxelData === 'function' && voxelMesh.hasSubVoxelData();

        if (!hasSubVoxels) {
            const newBuffer: TVoxelMeshBuffer = BufferGenerator.createVoxelMeshBuffer(numBufferVoxels);

            // Build position and voxelPosition buffers
            for (let i = 0; i < numBufferVoxels; ++i) {
                const voxel = voxels[i + voxelsStartIndex];
                const voxelPositionArray = voxel.position.toArray();

                for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.POSITION; ++j) {
                    newBuffer.position.data[i * AppConstants.VoxelMeshBufferComponentOffsets.POSITION + j] = cube.custom.position[j] + voxelPositionArray[j % 3];
                }

                newBuffer.voxelPosition.data[i * 72 + 0] = voxelPositionArray[0];
                newBuffer.voxelPosition.data[i * 72 + 1] = voxelPositionArray[1];
                newBuffer.voxelPosition.data[i * 72 + 2] = voxelPositionArray[2];
                AppUtil.Array.repeatedFill(newBuffer.voxelPosition.data, i * 72, 3, 24);

                const faceVis = voxelMesh.getFaceVisibility(voxel.position);
                const surfNorm = computeVoxelOutwardNormalFromVisibility(faceVis);
                newBuffer.voxelSurfaceNormal.data[i * 72 + 0] = surfNorm[0];
                newBuffer.voxelSurfaceNormal.data[i * 72 + 1] = surfNorm[1];
                newBuffer.voxelSurfaceNormal.data[i * 72 + 2] = surfNorm[2];
                AppUtil.Array.repeatedFill(newBuffer.voxelSurfaceNormal.data, i * 72, 3, 24);
            }

            // Build colour buffer
            for (let i = 0; i < numBufferVoxels; ++i) {
                const voxel = voxels[i + voxelsStartIndex];
                newBuffer.colour.data[i * 96 + 0] = voxel.colour.r;
                newBuffer.colour.data[i * 96 + 1] = voxel.colour.g;
                newBuffer.colour.data[i * 96 + 2] = voxel.colour.b;
                newBuffer.colour.data[i * 96 + 3] = voxel.colour.a;

                AppUtil.Array.repeatedFill(newBuffer.colour.data, i * 96, 4, 24);
            }

            // Build normal buffer
            {
                newBuffer.normal.data.set(cube.custom.normal, 0);
                AppUtil.Array.repeatedFill(newBuffer.normal.data, 0, 72, numBufferVoxels);
            }

            // Build texcoord buffer
            {
                newBuffer.texcoord.data.set(cube.custom.texcoord, 0);
                AppUtil.Array.repeatedFill(newBuffer.texcoord.data, 0, 48, numBufferVoxels);
            }

            // Build indices buffer
            for (let i = 0; i < numBufferVoxels; ++i) {
                for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.INDICES; ++j) {
                    newBuffer.indices.data[i * AppConstants.VoxelMeshBufferComponentOffsets.INDICES + j] = cube.indices[j] + (i * AppConstants.INDICES_PER_VOXEL);
                }
            }

            // Build occlusion buffer
            if (params.enableAmbientOcclusion) {
                const voxelOcclusionArray = new Float32Array(96);

                for (let i = 0; i < numBufferVoxels; ++i) {
                    const voxel = voxels[i + voxelsStartIndex];
                    OcclusionManager.Get.getOcclusions(voxelOcclusionArray, voxel.position, voxelMesh);

                    newBuffer.occlusion.data.set(voxelOcclusionArray, i * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION);
                }
            }

            return {
                buffer: newBuffer,
                numElements: newBuffer.indices.data.length,
                moreVoxelsToBuffer: voxelsEndIndex !== numTotalVoxels,
                progress: voxelsStartIndex / numTotalVoxels,
            };
        }

        // Sub-voxel mode: render true slab, stair (2-box L-shape), and full-block relief
        // matching the block mesh geometry 1-to-1.
        const voxelBoxes = new Array<ReadonlyArray<{ minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }>>(numBufferVoxels);
        let totalBoxes = 0;
        for (let i = 0; i < numBufferVoxels; ++i) {
            const voxel = voxels[i + voxelsStartIndex];
            const mask = voxelMesh.getSubVoxelMaskAt(voxel.position) ?? OCTANT_MASK_FULL;
            const shape = classifySubVoxelShape(mask, { allowSlab: true, allowStair: true });
            const boxes = getRenderBoxesForShape(shape);
            voxelBoxes[i] = boxes;
            totalBoxes += boxes.length;
        }

        const newBuffer: TVoxelMeshBuffer = BufferGenerator.createVoxelMeshBuffer(totalBoxes);
        const voxelOcclusionArray = params.enableAmbientOcclusion ? new Float32Array(96) : undefined;
        const getNeighbourOcclusionWeight = (nx: number, ny: number, nz: number): number => {
            if (!voxelMesh.isVoxelAtCoords(nx, ny, nz)) {
                return 0.0;
            }
            const nMask = voxelMesh.getSubVoxelMaskAtCoords(nx, ny, nz);
            if (nMask === undefined || nMask === OCTANT_MASK_FULL) {
                return 1.0;
            }
            // Partial slab/stair neighbours cast a much softer contact shadow than full cubes.
            return 0.35;
        };
        let boxCursor = 0;

        for (let i = 0; i < numBufferVoxels; ++i) {
            const voxel = voxels[i + voxelsStartIndex];
            const voxelPositionArray = voxel.position.toArray();
            const faceVis = voxelMesh.getFaceVisibility(voxel.position);
            const surfNorm = computeVoxelOutwardNormalFromVisibility(faceVis);
            const boxes = voxelBoxes[i];
            const isFullCube = boxes.length === 1 &&
                boxes[0].minY === -0.5 && boxes[0].maxY === 0.5 &&
                boxes[0].minX === -0.5 && boxes[0].maxX === 0.5 &&
                boxes[0].minZ === -0.5 && boxes[0].maxZ === 0.5;

            if (voxelOcclusionArray) {
                if (isFullCube) {
                    OcclusionManager.Get.getWeightedOcclusions(
                        voxelOcclusionArray,
                        voxel.position,
                        getNeighbourOcclusionWeight,
                    );
                } else {
                    // Explicitly clear to 1.0 so partial slab/stair boxes never inherit
                    // uninitialized 0.0 (pitch black) or stale AO from a previous full cube.
                    voxelOcclusionArray.fill(1.0);
                }
            }

            for (let b = 0; b < boxes.length; ++b) {
                const box = boxes[b];
                const outBox = boxCursor + b;
                const spanX = box.maxX - box.minX;
                const spanY = box.maxY - box.minY;
                const spanZ = box.maxZ - box.minZ;

                for (let vIdx = 0; vIdx < 24; ++vIdx) {
                    const j = vIdx * 3;
                    const target = outBox * 72 + j;
                    const lx = box.minX + (cube.custom.position[j + 0] + 0.5) * spanX;
                    const ly = box.minY + (cube.custom.position[j + 1] + 0.5) * spanY;
                    const lz = box.minZ + (cube.custom.position[j + 2] + 0.5) * spanZ;

                    newBuffer.position.data[target + 0] = voxelPositionArray[0] + lx;
                    newBuffer.position.data[target + 1] = voxelPositionArray[1] + ly;
                    newBuffer.position.data[target + 2] = voxelPositionArray[2] + lz;

                    newBuffer.normal.data[target + 0] = cube.custom.normal[j + 0];
                    newBuffer.normal.data[target + 1] = cube.custom.normal[j + 1];
                    newBuffer.normal.data[target + 2] = cube.custom.normal[j + 2];
                }

                // Preserve cube.custom.texcoord verbatim so voxel_fragment.fs interpolates
                // OcclusionManager's [a, b, c, d] corner weights on the exact matching corners.
                newBuffer.texcoord.data.set(cube.custom.texcoord, outBox * 48);

                newBuffer.voxelPosition.data[outBox * 72 + 0] = voxelPositionArray[0];
                newBuffer.voxelPosition.data[outBox * 72 + 1] = voxelPositionArray[1];
                newBuffer.voxelPosition.data[outBox * 72 + 2] = voxelPositionArray[2];
                AppUtil.Array.repeatedFill(newBuffer.voxelPosition.data, outBox * 72, 3, 24);

                newBuffer.voxelSurfaceNormal.data[outBox * 72 + 0] = surfNorm[0];
                newBuffer.voxelSurfaceNormal.data[outBox * 72 + 1] = surfNorm[1];
                newBuffer.voxelSurfaceNormal.data[outBox * 72 + 2] = surfNorm[2];
                AppUtil.Array.repeatedFill(newBuffer.voxelSurfaceNormal.data, outBox * 72, 3, 24);

                newBuffer.colour.data[outBox * 96 + 0] = voxel.colour.r;
                newBuffer.colour.data[outBox * 96 + 1] = voxel.colour.g;
                newBuffer.colour.data[outBox * 96 + 2] = voxel.colour.b;
                newBuffer.colour.data[outBox * 96 + 3] = voxel.colour.a;
                AppUtil.Array.repeatedFill(newBuffer.colour.data, outBox * 96, 4, 24);

                const indexBase = outBox * AppConstants.VoxelMeshBufferComponentOffsets.INDICES;
                const vertOffset = outBox * AppConstants.INDICES_PER_VOXEL;
                for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.INDICES; ++j) {
                    newBuffer.indices.data[indexBase + j] = cube.indices[j] + vertOffset;
                }

                if (voxelOcclusionArray) {
                    newBuffer.occlusion.data.set(voxelOcclusionArray, outBox * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION);
                }
            }

            boxCursor += boxes.length;
        }

        return {
            buffer: newBuffer,
            numElements: newBuffer.indices.data.length,
            moreVoxelsToBuffer: voxelsEndIndex !== numTotalVoxels,
            progress: voxelsStartIndex / numTotalVoxels,
        };
    }

    public static fromBlockMesh(blockMesh: BlockMesh, chunkIndex: number): TBlockMeshBufferDescription & {
        moreBlocksToBuffer: boolean;
        progress: number;
        inspectEntries: TBlockInspectChunkEntry[];
    } {
        const blocks = blockMesh.getBlocks();

        const lightingRamp = new Map<number, number>();
        lightingRamp.set(15, 40 / 40);
        lightingRamp.set(14, 40 / 40);
        lightingRamp.set(13, 39 / 40);
        lightingRamp.set(12, 37 / 40);
        lightingRamp.set(11, 35 / 40);
        lightingRamp.set(10, 32 / 40);
        lightingRamp.set(9, 29 / 40);
        lightingRamp.set(8, 26 / 40);
        lightingRamp.set(7, 23 / 40);
        lightingRamp.set(6, 20 / 40);
        lightingRamp.set(5, 17 / 40);
        lightingRamp.set(4, 14 / 40);
        lightingRamp.set(3, 12 / 40);
        lightingRamp.set(2, 9 / 40);
        lightingRamp.set(1, 7 / 40);
        lightingRamp.set(0, 5 / 40);

        const numTotalBlocks = blocks.length;
        const blocksStartIndex = chunkIndex * AppConfig.Get.VOXEL_BUFFER_CHUNK_SIZE;
        const blocksEndIndex = Math.min((chunkIndex + 1) * AppConfig.Get.VOXEL_BUFFER_CHUNK_SIZE, numTotalBlocks);
        ASSERT(blocksStartIndex < numTotalBlocks, 'Invalid block start index');

        const numBufferBlocks = blocksEndIndex - blocksStartIndex;

        const voxelMesh = blockMesh.getVoxelMesh();
        const voxelChunkBuffer = (
            (typeof voxelMesh.hasRenderParams !== 'function' || voxelMesh.hasRenderParams()) &&
            numTotalBlocks === voxelMesh.getVoxelCount() &&
            chunkIndex * AppConfig.Get.VOXEL_BUFFER_CHUNK_SIZE < voxelMesh.getVoxelCount()
        ) ?
            voxelMesh.getChunkedBuffer(chunkIndex) :
            undefined;
        const requiredPositionComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.POSITION;
        const requiredColourComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.COLOUR;
        const requiredOcclusionComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION;
        const requiredTexcoordComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD;
        const requiredNormalComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.NORMAL;
        const requiredIndexComponents = numBufferBlocks * AppConstants.VoxelMeshBufferComponentOffsets.INDICES;
        const sourceGeometry = voxelChunkBuffer?.buffer;

        let chunkAlignedWithVoxels = sourceGeometry !== undefined &&
            sourceGeometry.position.data.length >= requiredPositionComponents &&
            sourceGeometry.voxelPosition.data.length >= requiredPositionComponents &&
            sourceGeometry.colour.data.length >= requiredColourComponents &&
            sourceGeometry.occlusion.data.length >= requiredOcclusionComponents &&
            sourceGeometry.texcoord.data.length >= requiredTexcoordComponents &&
            sourceGeometry.normal.data.length >= requiredNormalComponents &&
            sourceGeometry.indices.data.length >= requiredIndexComponents;

        let hasSpecialGeometry = false;
        const boxesPerBlock = new Uint8Array(numBufferBlocks);
        let totalBoxes = 0;
        for (let i = 0; i < numBufferBlocks; ++i) {
            const name = blocks[blocksStartIndex + i].blockInfo.name;
            const isTorch = name === 'minecraft:torch' || name.startsWith('minecraft:wall_torch[facing=');
            if (isTorch) {
                hasSpecialGeometry = true;
                boxesPerBlock[i] = 1;
                totalBoxes += 1;
            } else if (isSlabOrStairBlockName(name)) {
                hasSpecialGeometry = true;
                const count = getBlockRenderBoxes(name).length;
                boxesPerBlock[i] = count;
                totalBoxes += count;
            } else {
                boxesPerBlock[i] = 1;
                totalBoxes += 1;
            }
        }

        if (chunkAlignedWithVoxels && sourceGeometry) {
            if (hasSpecialGeometry) {
                chunkAlignedWithVoxels = false;
            }
            if (chunkAlignedWithVoxels && numBufferBlocks > 0) {
                const sampleIndices = [0, Math.floor(numBufferBlocks / 2), numBufferBlocks - 1];
                for (const si of sampleIndices) {
                    const bPos = blocks[blocksStartIndex + si].voxel.position;
                    const off = si * 72;
                    if (
                        Math.round(sourceGeometry.voxelPosition.data[off + 0]) !== Math.round(bPos.x) ||
                        Math.round(sourceGeometry.voxelPosition.data[off + 1]) !== Math.round(bPos.y) ||
                        Math.round(sourceGeometry.voxelPosition.data[off + 2]) !== Math.round(bPos.z)
                    ) {
                        chunkAlignedWithVoxels = false;
                        break;
                    }
                }
            }
        }

        const canReuseVoxelGeometry = chunkAlignedWithVoxels;
        const newBuffer = BufferGenerator.createBlockMeshBuffer(
            canReuseVoxelGeometry ? numBufferBlocks : totalBoxes,
            canReuseVoxelGeometry ? sourceGeometry : undefined,
        );

        const cube = !canReuseVoxelGeometry ? GeometryTemplates.getBoxBufferData(new Vector3(0, 0, 0)) : undefined;
        const aoManager = !canReuseVoxelGeometry && voxelMesh.isAmbientOcclusionEnabled() ? OcclusionManager.Get : undefined;
        const voxelOcclusionTmp = aoManager ? new Float32Array(AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION) : undefined;
        const isBlockMeshWeightedAo = Boolean(aoManager && hasSpecialGeometry);
        const faceOrder = ['north', 'south', 'up', 'down', 'east', 'west'];
        const assignMeta = blockMesh.getAssignMeta?.();
        const contextualAveraging = assignMeta?.contextualAveraging ?? true;
        const inspectEntries: TBlockInspectChunkEntry[] = [];

        let boxCursor = 0;
        for (let i = 0; i < numBufferBlocks; ++i) {
            const blockIndex = i + blocksStartIndex;
            const block = blocks[blockIndex];
            const blockPos = block.voxel.position;
            const blockLighting = blockMesh.getBlockLighting(blockPos);
            const voxelColour = blockMesh.getTargetVoxelColour?.(block.voxel) ?? block.voxel.colour;
            const blockData = block.blockInfo;
            const name = blockData.name;
            const wallFacing = name.startsWith('minecraft:wall_torch[facing=') ?
                name.substring('minecraft:wall_torch[facing='.length, name.length - 1) : undefined;
            const isFloorTorch = name === 'minecraft:torch';
            const isWallTorch = wallFacing === 'north' || wallFacing === 'south' ||
                wallFacing === 'east' || wallFacing === 'west';
            const isTorchBlock = isFloorTorch || isWallTorch;
            const isSlabOrStair = !isTorchBlock && isSlabOrStairBlockName(name);
            const numBoxes = canReuseVoxelGeometry ? 1 : boxesPerBlock[i];

            if (!canReuseVoxelGeometry && cube) {
                if (isTorchBlock) {
                    const outBox = boxCursor;
                    // Official Minecraft 26.4.1 template_torch.json / template_torch_wall.json dimensions:
                    // from [7, 0, 7] to [9, 10, 9] (2×10×2 px), wall tilt 22.5° from origin [0, 3.5, 8].
                    let axisX = 0;
                    let axisY = 1;
                    let axisZ = 0;
                    let acrossX = 1;
                    const acrossY = 0;
                    let acrossZ = 0;
                    const stemLength = 10 / 16;
                    const stemWidth = 2 / 16;
                    let centreX = blockPos.x;
                    let centreY = blockPos.y - 0.5 + stemLength / 2;
                    let centreZ = blockPos.z;

                    if (isWallTorch) {
                        let outwardX = 0;
                        let outwardZ = 0;
                        if (wallFacing === 'north') outwardZ = -1;
                        if (wallFacing === 'south') outwardZ = 1;
                        if (wallFacing === 'east') outwardX = 1;
                        if (wallFacing === 'west') outwardX = -1;

                        const tiltRad = Math.PI / 8; // 22.5°
                        const sinTilt = Math.sin(tiltRad);
                        const cosTilt = Math.cos(tiltRad);
                        axisX = outwardX * sinTilt;
                        axisY = cosTilt;
                        axisZ = outwardZ * sinTilt;
                        acrossX = -outwardZ;
                        acrossZ = outwardX;
                        centreX = blockPos.x - outwardX * 0.5 + axisX * (stemLength / 2);
                        centreY = blockPos.y - 0.5 + (3.5 / 16) + axisY * (stemLength / 2);
                        centreZ = blockPos.z - outwardZ * 0.5 + axisZ * (stemLength / 2);
                    }

                    const depthX = acrossY * axisZ - acrossZ * axisY;
                    const depthY = acrossZ * axisX - acrossX * axisZ;
                    const depthZ = acrossX * axisY - acrossY * axisX;

                    for (let j = 0; j < 72; j += 3) {
                        const target = outBox * 72 + j;
                        const localX = cube.custom.position[j + 0];
                        const localY = cube.custom.position[j + 1];
                        const localZ = cube.custom.position[j + 2];

                        newBuffer.position.data[target + 0] = centreX +
                            acrossX * localX * stemWidth + axisX * localY * stemLength + depthX * localZ * stemWidth;
                        newBuffer.position.data[target + 1] = centreY +
                            axisY * localY * stemLength + depthY * localZ * stemWidth;
                        newBuffer.position.data[target + 2] = centreZ +
                            acrossZ * localX * stemWidth + axisZ * localY * stemLength + depthZ * localZ * stemWidth;

                        const normalX = cube.custom.normal[j + 0];
                        const normalY = cube.custom.normal[j + 1];
                        const normalZ = cube.custom.normal[j + 2];
                        newBuffer.normal.data[target + 0] = acrossX * normalX + axisX * normalY + depthX * normalZ;
                        newBuffer.normal.data[target + 1] = axisY * normalY + depthY * normalZ;
                        newBuffer.normal.data[target + 2] = acrossZ * normalX + axisZ * normalY + depthZ * normalZ;
                    }

                    const uvEps = 0.0005;
                    const uvMinU = 7 / 16 + uvEps;
                    const uvMaxU = 9 / 16 - uvEps;
                    for (let f = 0; f < AppConstants.FACES_PER_VOXEL; ++f) {
                        const uvMinV = (f === 3 ? 13 : 6) / 16 + uvEps;
                        const uvMaxV = (f === 2 ? 8 : f === 3 ? 15 : 16) / 16 - uvEps;
                        for (let v = 0; v < AppConstants.VERTICES_PER_FACE; ++v) {
                            const localIdx = f * 8 + v * 2;
                            const srcU = cube.custom.texcoord[localIdx + 0];
                            const srcV = cube.custom.texcoord[localIdx + 1];
                            const dstIdx = outBox * 48 + localIdx;
                            newBuffer.texcoord.data[dstIdx + 0] = uvMinU + srcU * (uvMaxU - uvMinU);
                            newBuffer.texcoord.data[dstIdx + 1] = uvMinV + srcV * (uvMaxV - uvMinV);
                        }
                    }
                } else if (isSlabOrStair) {
                    const boxes = getBlockRenderBoxes(name);
                    for (let b = 0; b < boxes.length; ++b) {
                        const box = boxes[b];
                        const outBox = boxCursor + b;
                        const spanX = box.maxX - box.minX;
                        const spanY = box.maxY - box.minY;
                        const spanZ = box.maxZ - box.minZ;

                        for (let vIdx = 0; vIdx < 24; ++vIdx) {
                            const j = vIdx * 3;
                            const target = outBox * 72 + j;
                            const lx = box.minX + (cube.custom.position[j + 0] + 0.5) * spanX;
                            const ly = box.minY + (cube.custom.position[j + 1] + 0.5) * spanY;
                            const lz = box.minZ + (cube.custom.position[j + 2] + 0.5) * spanZ;

                            newBuffer.position.data[target + 0] = blockPos.x + lx;
                            newBuffer.position.data[target + 1] = blockPos.y + ly;
                            newBuffer.position.data[target + 2] = blockPos.z + lz;

                            const nx = cube.custom.normal[j + 0];
                            const ny = cube.custom.normal[j + 1];
                            const nz = cube.custom.normal[j + 2];
                            newBuffer.normal.data[target + 0] = nx;
                            newBuffer.normal.data[target + 1] = ny;
                            newBuffer.normal.data[target + 2] = nz;

                            // Crop atlas tile UVs cleanly to the box's physical sub-region
                            const uvTarget = outBox * 48 + vIdx * 2;
                            if (Math.abs(nx) > 0.5) {
                                newBuffer.texcoord.data[uvTarget + 0] = lz + 0.5;
                                newBuffer.texcoord.data[uvTarget + 1] = ly + 0.5;
                            } else if (Math.abs(ny) > 0.5) {
                                newBuffer.texcoord.data[uvTarget + 0] = lx + 0.5;
                                newBuffer.texcoord.data[uvTarget + 1] = lz + 0.5;
                            } else {
                                newBuffer.texcoord.data[uvTarget + 0] = lx + 0.5;
                                newBuffer.texcoord.data[uvTarget + 1] = ly + 0.5;
                            }
                        }
                    }
                } else {
                    const outBox = boxCursor;
                    for (let j = 0; j < 72; j += 3) {
                        const target = outBox * 72 + j;
                        newBuffer.position.data[target + 0] = cube.custom.position[j + 0] + blockPos.x;
                        newBuffer.position.data[target + 1] = cube.custom.position[j + 1] + blockPos.y;
                        newBuffer.position.data[target + 2] = cube.custom.position[j + 2] + blockPos.z;
                    }
                }
            }

            const assignEntryMeta = blockMesh.getBlockInspectMeta?.(blockPos.hash());
            const faceVisibility = assignEntryMeta?.faceVisibility ?? (
                contextualAveraging ? (blockMesh.getVoxelMesh?.()?.getFaceVisibility?.(blockPos) ?? 0) : 0
            );
            const evalMatch = evaluateBlockColorChartMatch(
                voxelColour,
                blockData,
                contextualAveraging,
                faceVisibility,
            );
            const blockColourError = evalMatch.comparison.error01;

            inspectEntries.push({
                faceVisibility,
                isFallableBlocked: assignEntryMeta?.isFallableBlocked ?? false,
                isGrassBlocked: assignEntryMeta?.isGrassBlocked ?? false,
                colourError: blockColourError,
            });

            const blockTypeId = BufferGenerator.getBlockTypeId(blockData.name);
            for (let b = 0; b < numBoxes; ++b) {
                const outBox = boxCursor + b;
                let insertIndex = outBox * 48;
                let lightingInsertIndex = outBox * 24;
                let colourErrorInsertIndex = outBox * 24;

                for (let f = 0; f < AppConstants.FACES_PER_VOXEL; ++f) {
                    const faceName = faceOrder[f];
                    const faceLighting = lightingRamp.get(blockLighting[f] ?? 15) ?? 1.0;

                    const faceInfo = blockData.faces[faceName];
                    const texcoord = faceInfo.texcoord;
                    for (let v = 0; v < AppConstants.VERTICES_PER_FACE; ++v) {
                        newBuffer.blockTexcoord.data[insertIndex++] = isTorchBlock ? -1.0 : texcoord.u;
                        newBuffer.blockTexcoord.data[insertIndex++] = isTorchBlock ? -1.0 : texcoord.v;

                        newBuffer.lighting.data[lightingInsertIndex++] = faceLighting;
                        newBuffer.colourError.data[colourErrorInsertIndex++] = blockColourError;
                    }
                }

                newBuffer.colour.data[outBox * 96 + 0] = voxelColour.r;
                newBuffer.colour.data[outBox * 96 + 1] = voxelColour.g;
                newBuffer.colour.data[outBox * 96 + 2] = voxelColour.b;
                newBuffer.colour.data[outBox * 96 + 3] = voxelColour.a;
                AppUtil.Array.repeatedFill(newBuffer.colour.data, outBox * 96, 4, 24);

                newBuffer.blockPosition.data[outBox * 72 + 0] = blockPos.x;
                newBuffer.blockPosition.data[outBox * 72 + 1] = blockPos.y;
                newBuffer.blockPosition.data[outBox * 72 + 2] = blockPos.z;
                AppUtil.Array.repeatedFill(newBuffer.blockPosition.data, outBox * 72, 3, 24);

                newBuffer.blockTypeId.data.fill(blockTypeId, outBox * 24, (outBox + 1) * 24);

                if (!canReuseVoxelGeometry && aoManager && voxelOcclusionTmp) {
                    if (isTorchBlock) {
                        voxelOcclusionTmp.fill(1.0);
                    } else if (isBlockMeshWeightedAo && typeof voxelMesh.getSubVoxelMaskAt === 'function') {
                        aoManager.getWeightedOcclusions(
                            voxelOcclusionTmp,
                            blockPos,
                            (nx, ny, nz) => {
                                const sub = voxelMesh.getSubVoxelMaskAt(new Vector3(nx, ny, nz));
                                return sub !== undefined ? countMaskBits8(sub) / 8 : 0;
                            },
                        );
                    } else {
                        aoManager.getOcclusions(voxelOcclusionTmp, voxelMesh.getNeighbours(blockPos));
                    }
                    newBuffer.occlusion.data.set(voxelOcclusionTmp, outBox * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION);
                }
            }

            boxCursor += numBoxes;
        }

        return {
            buffer: newBuffer,
            numElements: newBuffer.indices.data.length,
            moreBlocksToBuffer: blocksEndIndex !== numTotalBlocks,
            progress: blocksEndIndex / numTotalBlocks,
            inspectEntries,
        };
    }
}

export class BufferGenerator {
    private static _blockTypeNames = new Map<number, string>();

    public static getBlockTypeId(name: string): number {
        let id = BLOCK_TYPE_IDS.get(name);
        if (id === undefined) {
            id = BLOCK_TYPE_IDS.size + 1;
            BLOCK_TYPE_IDS.set(name, id);
        }
        BufferGenerator._blockTypeNames.set(id, name);
        return id;
    }

    public static getBlockNameById(id: number): string | undefined {
        const cached = BufferGenerator._blockTypeNames.get(id);
        if (cached !== undefined) {
            return cached;
        }
        let found: string | undefined;
        BLOCK_TYPE_IDS.forEach((blockId, name) => {
            BufferGenerator._blockTypeNames.set(blockId, name);
            if (blockId === id) {
                found = name;
            }
        });
        return found;
    }

    public static fromMesh(mesh: Mesh): TMeshBufferDescription[] {
        const numTris = mesh.getTriangleCount();

        // Count the number of triangles that use each material
        const materialTriangleCount = new Map<TMaterialID, number>();
        {
            for (let triIndex = 0; triIndex < numTris; ++triIndex) {
                const materialName = mesh.getMaterialByTriangle(triIndex);
                const triangleCount = materialTriangleCount.get(materialName) ?? 0;
                materialTriangleCount.set(materialName, triangleCount + 1);
            }
        }

        const materialBuffers: TMeshBufferDescription[] = [];

        let trianglesHandled = 0;
        const taskHandle = ProgressManager.Get.start('MeshBuffer');

        // Create the buffers for each material and fill with data from the triangles
        materialTriangleCount.forEach((triangleCount: number, materialName: string) => {
            const materialBuffer: TMeshBuffer = BufferGenerator.createMaterialBuffer(triangleCount);

            let insertIndex = 0;
            for (let triIndex = 0; triIndex < numTris; ++triIndex) {
                ProgressManager.Get.progress(taskHandle, trianglesHandled / numTris);

                const material = mesh.getMaterialByTriangle(triIndex);
                if (material === materialName) {
                    ++trianglesHandled;

                    const uiTriangle = mesh.getUVTriangle(triIndex);

                    // Position
                    {
                        materialBuffer.position.data.set(uiTriangle.v0.toArray(), insertIndex * 9 + 0);
                        materialBuffer.position.data.set(uiTriangle.v1.toArray(), insertIndex * 9 + 3);
                        materialBuffer.position.data.set(uiTriangle.v2.toArray(), insertIndex * 9 + 6);
                    }

                    // Texcoord
                    {
                        materialBuffer.texcoord.data.set([uiTriangle.uv0.u, uiTriangle.uv0.v], insertIndex * 6 + 0);
                        materialBuffer.texcoord.data.set([uiTriangle.uv1.u, uiTriangle.uv1.v], insertIndex * 6 + 2);
                        materialBuffer.texcoord.data.set([uiTriangle.uv2.u, uiTriangle.uv2.v], insertIndex * 6 + 4);
                    }

                    // Normal
                    {
                        materialBuffer.normal.data.set(uiTriangle.n0.toArray(), insertIndex * 9 + 0);
                        materialBuffer.normal.data.set(uiTriangle.n1.toArray(), insertIndex * 9 + 3);
                        materialBuffer.normal.data.set(uiTriangle.n2.toArray(), insertIndex * 9 + 6);
                    }

                    // Colour
                    {
                        const c0 = uiTriangle.c0 ?? { r: 1, g: 1, b: 1, a: 1 };
                        const c1 = uiTriangle.c1 ?? { r: 1, g: 1, b: 1, a: 1 };
                        const c2 = uiTriangle.c2 ?? { r: 1, g: 1, b: 1, a: 1 };
                        materialBuffer.colour.data.set([c0.r, c0.g, c0.b, c0.a], insertIndex * 12 + 0);
                        materialBuffer.colour.data.set([c1.r, c1.g, c1.b, c1.a], insertIndex * 12 + 4);
                        materialBuffer.colour.data.set([c2.r, c2.g, c2.b, c2.a], insertIndex * 12 + 8);
                    }

                    // Indices
                    {
                        materialBuffer.indices.data.set([
                            insertIndex * 3 + 0,
                            insertIndex * 3 + 1,
                            insertIndex * 3 + 2,
                        ], insertIndex * 3);
                    }

                    ++insertIndex;
                }
            }

            const material = mesh.getMaterialByName(materialName);
            ASSERT(material !== undefined);

            materialBuffers.push({
                buffer: materialBuffer,
                material: material,
                numElements: materialBuffer.indices.data.length,
                materialName: materialName,
            });
        });

        ProgressManager.Get.end(taskHandle);

        return materialBuffers;
    }

    /*
    public static fromVoxelMesh(voxelMesh: VoxelMesh, params: RenderVoxelMeshParams.Input): TVoxelMeshBufferDescription {
        const numVoxels = voxelMesh.getVoxelCount();
        const newBuffer: TVoxelMeshBuffer = this.createVoxelMeshBuffer(numVoxels);

        const cube: AttributeData = GeometryTemplates.getBoxBufferData(new Vector3(0, 0, 0));
        const voxels = voxelMesh.getVoxels();

        const taskHandle = ProgressManager.Get.start('VoxelMeshBuffer');
        for (let i = 0; i < numVoxels; ++i) {
            ProgressManager.Get.progress(taskHandle, i / numVoxels);

            const voxel = voxels[i];
            const voxelColourArray = [voxel.colour.r, voxel.colour.g, voxel.colour.b, voxel.colour.a];
            const voxelPositionArray = voxel.position.toArray();

            for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.POSITION; ++j) {
                newBuffer.position.data[i * AppConstants.VoxelMeshBufferComponentOffsets.POSITION + j] = cube.custom.position[j] + voxelPositionArray[j % 3];
            }

            for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.COLOUR; ++j) {
                newBuffer.colour.data[i * AppConstants.VoxelMeshBufferComponentOffsets.COLOUR + j] = voxelColourArray[j % 4];
            }

            for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.NORMAL; ++j) {
                newBuffer.normal.data[i * AppConstants.VoxelMeshBufferComponentOffsets.NORMAL + j] = cube.custom.normal[j];
            }

            for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD; ++j) {
                newBuffer.texcoord.data[i * AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD + j] = cube.custom.texcoord[j];
            }

            for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.INDICES; ++j) {
                newBuffer.indices.data[i * AppConstants.VoxelMeshBufferComponentOffsets.INDICES + j] = cube.indices[j] + (i * AppConstants.INDICES_PER_VOXEL);
            }

            if (params.enableAmbientOcclusion) {
                const voxelOcclusionArray = OcclusionManager.Get.getOcclusions(voxel.position, voxelMesh);
                for (let j = 0; j < AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION; ++j) {
                    newBuffer.occlusion.data[i * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION + j] = voxelOcclusionArray[j];
                }
            }
        }
        ProgressManager.Get.end(taskHandle);

        return {
            buffer: newBuffer,
            numElements: newBuffer.indices.data.length,
        };
    }
    */

    /*
    public static fromBlockMesh(blockMesh: BlockMesh): TBlockMeshBufferDescription {
        const blocks = blockMesh.getBlocks();
        const numBlocks = blocks.length;

        const newBuffer = this.createBlockMeshBuffer(numBlocks, blockMesh.getVoxelMesh().getBuffer().buffer);

        const faceOrder = ['north', 'south', 'up', 'down', 'east', 'west'];
        let insertIndex = 0;

        const taskHandle = ProgressManager.Get.start('BlockMeshBuffer');
        for (let i = 0; i < numBlocks; ++i) {
            ProgressManager.Get.progress(taskHandle, i / numBlocks);

            for (let f = 0; f < AppConstants.FACES_PER_VOXEL; ++f) {
                const faceName = faceOrder[f];
                const texcoord = blocks[i].blockInfo.faces[faceName].texcoord;
                for (let v = 0; v < AppConstants.VERTICES_PER_FACE; ++v) {
                    newBuffer.blockTexcoord.data[insertIndex++] = texcoord.u;
                    newBuffer.blockTexcoord.data[insertIndex++] = texcoord.v;
                }
            }
        }
        ProgressManager.Get.end(taskHandle);

        return {
            buffer: newBuffer,
            numElements: newBuffer.indices.data.length,
        };
    }
    */

    public static createMaterialBuffer(triangleCount: number): TMeshBuffer {
        const colourData = new Float32Array(triangleCount * 3 * 4);
        colourData.fill(1.0);
        return {
            position: {
                numComponents: 3,
                data: new Float32Array(triangleCount * 3 * 3),
            },
            texcoord: {
                numComponents: 2,
                data: new Float32Array(triangleCount * 3 * 2),
            },
            normal: {
                numComponents: 3,
                data: new Float32Array(triangleCount * 3 * 3),
            },
            colour: {
                numComponents: 4,
                data: colourData,
            },
            indices: {
                numComponents: 3,
                data: new Uint32Array(triangleCount * 3),
            },
        };
    }

    public static createVoxelMeshBuffer(numVoxels: number): TVoxelMeshBuffer {
        return {
            position: {
                numComponents: 3,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.POSITION),
            },
            voxelPosition: {
                numComponents: 3,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.POSITION),
            },
            colour: {
                numComponents: 4,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.COLOUR),
            },
            occlusion: {
                numComponents: 4,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION).fill(1.0),
            },
            texcoord: {
                numComponents: 2,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD),
            },
            normal: {
                numComponents: 3,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.NORMAL),
            },
            voxelSurfaceNormal: {
                numComponents: 3,
                data: new Float32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.NORMAL),
            },
            monoWhite: {
                numComponents: 1,
                data: new Float32Array(numVoxels * AppConstants.COMPONENT_PER_SIZE_OFFSET),
            },
            indices: {
                numComponents: 3,
                data: new Uint32Array(numVoxels * AppConstants.VoxelMeshBufferComponentOffsets.INDICES),
            },
        };
    }

    public static createBlockMeshBuffer(numBlocks: number, voxelMeshBuffer?: TVoxelMeshBuffer): TBlockMeshBuffer {
        const requiredPositions = numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.POSITION;
        const requiredIndices = numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.INDICES;

        let position = voxelMeshBuffer?.position.data;
        let colour = voxelMeshBuffer?.colour.data;
        let occlusion = voxelMeshBuffer?.occlusion.data;
        let texcoord = voxelMeshBuffer?.texcoord.data;
        let normal = voxelMeshBuffer?.normal.data;
        let indices = voxelMeshBuffer?.indices.data;

        if (!position || position.length < requiredPositions || !indices || indices.length < requiredIndices || !colour || !occlusion || !texcoord || !normal) {
            const cube: AttributeData = GeometryTemplates.getBoxBufferData(new Vector3(0, 0, 0));
            position = new Float32Array(requiredPositions);
            colour = new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.COLOUR);
            occlusion = new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.OCCLUSION).fill(1.0);
            texcoord = new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD);
            normal = new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.NORMAL);
            indices = new Uint32Array(requiredIndices);

            for (let i = 0; i < numBlocks; ++i) {
                for (let j = 0; j < 72; ++j) {
                    position[i * 72 + j] = cube.custom.position[j];
                    normal[i * 72 + j] = cube.custom.normal[j];
                }
                for (let j = 0; j < 48; ++j) {
                    texcoord[i * 48 + j] = cube.custom.texcoord[j];
                }
                for (let j = 0; j < 36; ++j) {
                    indices[i * 36 + j] = cube.indices[j] + (i * AppConstants.INDICES_PER_VOXEL);
                }
                for (let j = 0; j < 96; ++j) {
                    colour[i * 96 + j] = 1.0;
                }
            }
        }

        return {
            position: {
                numComponents: AppConstants.ComponentSize.POSITION,
                data: position,
            },
            colour: {
                numComponents: AppConstants.ComponentSize.COLOUR,
                data: colour,
            },
            occlusion: {
                numComponents: AppConstants.ComponentSize.OCCLUSION,
                data: occlusion,
            },
            texcoord: {
                numComponents: AppConstants.ComponentSize.TEXCOORD,
                data: texcoord,
            },
            normal: {
                numComponents: AppConstants.ComponentSize.NORMAL,
                data: normal,
            },
            indices: {
                numComponents: AppConstants.ComponentSize.INDICES,
                data: indices,
            },
            blockTexcoord: {
                numComponents: AppConstants.ComponentSize.TEXCOORD,
                data: new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.TEXCOORD),
            },
            blockPosition: {
                numComponents: AppConstants.ComponentSize.POSITION,
                data: new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.POSITION),
            },
            blockTypeId: {
                numComponents: 1,
                data: new Float32Array(numBlocks * 24),
            },
            colourError: {
                numComponents: 1,
                data: new Float32Array(numBlocks * 24),
            },
            blockStage: {
                numComponents: 1,
                data: new Float32Array(numBlocks * 24),
            },
            lighting: {
                numComponents: AppConstants.ComponentSize.LIGHTING,
                data: new Float32Array(numBlocks * AppConstants.VoxelMeshBufferComponentOffsets.LIGHTING),
            },
        };
    }
}
