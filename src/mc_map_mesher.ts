import { encodeVoxelKey } from './voxel_edit_engine';

export interface IMapOpaqueFaceAtlas {
    texcoord: { u: number; v: number };
}

export interface IMapOpaqueBlockInfo {
    name: string;
    colour: { r: number; g: number; b: number; a: number };
    faces: Record<string, IMapOpaqueFaceAtlas>;
}

export interface IMapOpaqueBlockRecord {
    x: number;
    y: number;
    z: number;
    blockInfo: IMapOpaqueBlockInfo;
    blockTypeId: number;
}

export interface IChunkAabb {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
}

export interface ICulledOpaqueChunkBuffer {
    chunkX: number;
    chunkZ: number;
    bounds: IChunkAabb;
    numFaces: number;
    numElements: number;
    blockCoords: Int32Array;
    blockStageData: Float32Array;
    arrays: {
        position: { numComponents: 3; data: Float32Array };
        colour: { numComponents: 4; data: Float32Array };
        occlusion: { numComponents: 4; data: Float32Array };
        texcoord: { numComponents: 2; data: Float32Array };
        normal: { numComponents: 3; data: Float32Array };
        blockTexcoord: { numComponents: 2; data: Float32Array };
        blockPosition: { numComponents: 3; data: Float32Array };
        blockTypeId: { numComponents: 1; data: Float32Array };
        colourError: { numComponents: 1; data: Float32Array };
        blockStage: { numComponents: 1; data: Float32Array };
        lighting: { numComponents: 1; data: Float32Array };
        indices: { numComponents: 3; data: Uint32Array };
    };
}

export const MAP_SPATIAL_CHUNK_SIZE = 32;

// Matches twgl.primitives.createCubeVertices(1.0) and BufferGenerator faceOrder bit-for-bit.
const FACE_NAMES: readonly string[] = ['north', 'south', 'up', 'down', 'east', 'west'];
const FACE_OFFSETS: readonly [number, number, number][] = [
    [1, 0, 0],  // north (+X in legacy cube template)
    [-1, 0, 0], // south (-X)
    [0, 1, 0],  // up    (+Y)
    [0, -1, 0], // down  (-Y)
    [0, 0, 1],  // east  (+Z)
    [0, 0, -1], // west  (-Z)
];

// Flat arrays: 6 faces * 4 vertices * 3 floats for position, 2 floats for texcoord.
const FACE_POS: readonly number[] = [
    // Face 0: +X
    0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5,
    // Face 1: -X
    -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5,
    // Face 2: +Y
    -0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5,
    // Face 3: -Y
    -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, -0.5, -0.5, 0.5,
    // Face 4: +Z
    0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5,
    // Face 5: -Z
    -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5, -0.5, -0.5, -0.5,
];

const FACE_UV: readonly number[] = [
    1, 0, 0, 0, 0, 1, 1, 1,
];

/**
 * Encodes signed 2D chunk coordinates into a collision-free JS safe integer.
 * Supports chunk coords in [-1_048_576, 1_048_575] (worlds up to ±33M blocks).
 */
export function encodeChunkKey2D(cx: number, cz: number): number {
    return (cx + 1048576) * 2097152 + (cz + 1048576);
}

/**
 * Groups opaque full-cube blocks into 32×32 spatial chunks and emits ONLY faces
 * not occluded by a solid opaque neighbor in `opaqueNeighborKeys`.
 */
export function buildCulledOpaqueBlockChunks(
    blocks: ReadonlyArray<IMapOpaqueBlockRecord>,
    opaqueNeighborKeys: ReadonlySet<number>,
    chunkSize: number = MAP_SPATIAL_CHUNK_SIZE,
): ICulledOpaqueChunkBuffer[] {
    if (blocks.length === 0) {
        return [];
    }

    interface IChunkBucket {
        chunkX: number;
        chunkZ: number;
        items: IMapOpaqueBlockRecord[];
        faceMasks: Uint8Array | null;
        faceCount: number;
    }

    const buckets = new Map<number, IChunkBucket>();
    for (let i = 0; i < blocks.length; ++i) {
        const rec = blocks[i];
        const cx = Math.floor(rec.x / chunkSize);
        const cz = Math.floor(rec.z / chunkSize);
        const ck = encodeChunkKey2D(cx, cz);
        let bucket = buckets.get(ck);
        if (!bucket) {
            bucket = { chunkX: cx, chunkZ: cz, items: [], faceMasks: null, faceCount: 0 };
            buckets.set(ck, bucket);
        }
        bucket.items.push(rec);
    }

    const result: ICulledOpaqueChunkBuffer[] = [];

    buckets.forEach((bucket) => {
        const items = bucket.items;
        const count = items.length;
        const masks = new Uint8Array(count);
        let totalFaces = 0;

        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;

        for (let i = 0; i < count; ++i) {
            const rec = items[i];
            const bx = rec.x;
            const by = rec.y;
            const bz = rec.z;
            let mask = 0;
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx + 1, by, bz))) {
                mask |= 1;
                totalFaces++;
            }
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx - 1, by, bz))) {
                mask |= 2;
                totalFaces++;
            }
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx, by + 1, bz))) {
                mask |= 4;
                totalFaces++;
            }
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx, by - 1, bz))) {
                mask |= 8;
                totalFaces++;
            }
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx, by, bz + 1))) {
                mask |= 16;
                totalFaces++;
            }
            if (!opaqueNeighborKeys.has(encodeVoxelKey(bx, by, bz - 1))) {
                mask |= 32;
                totalFaces++;
            }
            if (mask !== 0) {
                masks[i] = mask;
                if (bx < minX) minX = bx;
                if (by < minY) minY = by;
                if (bz < minZ) minZ = bz;
                if (bx > maxX) maxX = bx;
                if (by > maxY) maxY = by;
                if (bz > maxZ) maxZ = bz;
            }
        }

        if (totalFaces === 0) {
            return;
        }

        const totalVerts = totalFaces * 4;
        const totalIndices = totalFaces * 6;

        const position = new Float32Array(totalVerts * 3);
        const normal = new Float32Array(totalVerts * 3);
        const texcoord = new Float32Array(totalVerts * 2);
        const blockTexcoord = new Float32Array(totalVerts * 2);
        const blockPosition = new Float32Array(totalVerts * 3);
        const colour = new Float32Array(totalVerts * 4);
        const occlusion = new Float32Array(totalVerts * 4);
        const blockTypeId = new Float32Array(totalVerts);
        const colourError = new Float32Array(totalVerts);
        const blockStage = new Float32Array(totalVerts);
        const lighting = new Float32Array(totalVerts);
        const indices = new Uint32Array(totalIndices);
        const blockCoords = new Int32Array(totalFaces * 3);

        // Pre-fill constant defaults quickly
        occlusion.fill(1.0);
        lighting.fill(1.0);

        let faceCursor = 0;
        for (let i = 0; i < count; ++i) {
            const mask = masks[i];
            if (mask === 0) {
                continue;
            }
            const rec = items[i];
            const bx = rec.x;
            const by = rec.y;
            const bz = rec.z;
            const faces = rec.blockInfo.faces;
            const col = rec.blockInfo.colour;
            const cr = col.r;
            const cg = col.g;
            const cb = col.b;
            const ca = col.a;
            const typeId = rec.blockTypeId;

            for (let f = 0; f < 6; ++f) {
                if ((mask & (1 << f)) === 0) {
                    continue;
                }
                const fOff = f * 12;
                const nOff = FACE_OFFSETS[f];
                const nx = nOff[0];
                const ny = nOff[1];
                const nz = nOff[2];
                const atlasFace = faces[FACE_NAMES[f]];
                const bu = atlasFace ? atlasFace.texcoord.u : 0;
                const bv = atlasFace ? atlasFace.texcoord.v : 0;

                const baseVert = faceCursor * 4;
                const pBase = baseVert * 3;
                const tBase = baseVert * 2;
                const cBase = baseVert * 4;

                for (let v = 0; v < 4; ++v) {
                    const v3 = pBase + v * 3;
                    const lv3 = fOff + v * 3;
                    position[v3 + 0] = bx + FACE_POS[lv3 + 0];
                    position[v3 + 1] = by + FACE_POS[lv3 + 1];
                    position[v3 + 2] = bz + FACE_POS[lv3 + 2];

                    normal[v3 + 0] = nx;
                    normal[v3 + 1] = ny;
                    normal[v3 + 2] = nz;

                    blockPosition[v3 + 0] = bx;
                    blockPosition[v3 + 1] = by;
                    blockPosition[v3 + 2] = bz;

                    const v2 = tBase + v * 2;
                    texcoord[v2 + 0] = FACE_UV[v * 2 + 0];
                    texcoord[v2 + 1] = FACE_UV[v * 2 + 1];

                    blockTexcoord[v2 + 0] = bu;
                    blockTexcoord[v2 + 1] = bv;

                    const v4 = cBase + v * 4;
                    colour[v4 + 0] = cr;
                    colour[v4 + 1] = cg;
                    colour[v4 + 2] = cb;
                    colour[v4 + 3] = ca;

                    blockTypeId[baseVert + v] = typeId;
                }

                const iBase = faceCursor * 6;
                indices[iBase + 0] = baseVert;
                indices[iBase + 1] = baseVert + 1;
                indices[iBase + 2] = baseVert + 2;
                indices[iBase + 3] = baseVert;
                indices[iBase + 4] = baseVert + 2;
                indices[iBase + 5] = baseVert + 3;

                const bcBase = faceCursor * 3;
                blockCoords[bcBase + 0] = bx;
                blockCoords[bcBase + 1] = by;
                blockCoords[bcBase + 2] = bz;

                faceCursor++;
            }
        }

        result.push({
            chunkX: bucket.chunkX,
            chunkZ: bucket.chunkZ,
            bounds: {
                minX: minX - 0.5,
                minY: minY - 0.5,
                minZ: minZ - 0.5,
                maxX: maxX + 0.5,
                maxY: maxY + 0.5,
                maxZ: maxZ + 0.5,
            },
            numFaces: totalFaces,
            numElements: totalIndices,
            blockCoords,
            blockStageData: blockStage,
            arrays: {
                position: { numComponents: 3, data: position },
                colour: { numComponents: 4, data: colour },
                occlusion: { numComponents: 4, data: occlusion },
                texcoord: { numComponents: 2, data: texcoord },
                normal: { numComponents: 3, data: normal },
                blockTexcoord: { numComponents: 2, data: blockTexcoord },
                blockPosition: { numComponents: 3, data: blockPosition },
                blockTypeId: { numComponents: 1, data: blockTypeId },
                colourError: { numComponents: 1, data: colourError },
                blockStage: { numComponents: 1, data: blockStage },
                lighting: { numComponents: 1, data: lighting },
                indices: { numComponents: 3, data: indices },
            },
        });
    });

    return result;
}

/**
 * Exact conservative frustum-vs-AABB test using Gribb-Hartmann clip plane extraction
 * on a column-major 4x4 world-view-projection matrix.
 * Returns false only when all 8 corners of the box lie strictly outside a clip plane.
 */
export function isWorldAabbVisibleInWvp(
    wvp: ArrayLike<number>,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
): boolean {
    const m0 = wvp[0]; const m4 = wvp[4]; const m8 = wvp[8]; const m12 = wvp[12];
    const m1 = wvp[1]; const m5 = wvp[5]; const m9 = wvp[9]; const m13 = wvp[13];
    const m2 = wvp[2]; const m6 = wvp[6]; const m10 = wvp[10]; const m14 = wvp[14];
    const m3 = wvp[3]; const m7 = wvp[7]; const m11 = wvp[11]; const m15 = wvp[15];

    // Check 6 planes: left, right, bottom, top, near, far
    // For each plane (a,b,c,d) where inside is a*x + b*y + c*z + d >= 0,
    // test the positive vertex (p-vertex).
    let a = m3 + m0; let b = m7 + m4; let c = m11 + m8; let d = m15 + m12;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    a = m3 - m0; b = m7 - m4; c = m11 - m8; d = m15 - m12;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    a = m3 + m1; b = m7 + m5; c = m11 + m9; d = m15 + m13;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    a = m3 - m1; b = m7 - m5; c = m11 - m9; d = m15 - m13;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    a = m3 + m2; b = m7 + m6; c = m11 + m10; d = m15 + m14;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    a = m3 - m2; b = m7 - m6; c = m11 - m10; d = m15 - m14;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;

    return true;
}

/**
 * Classifies whether a block ID (without `minecraft:` prefix or `[state]`) is a
 * full opaque cube suitable for culling neighbor faces.
 * Mirrors the exact Minecraft block shape rules used in `.otschunks` parsing.
 */
export function isOpaqueFullCubeShortName(shortId: string): boolean {
    if (shortId === 'muddy_mangrove_roots') {
        return true;
    }
    if (
        shortId === 'air' ||
        shortId === 'cave_air' ||
        shortId === 'void_air' ||
        shortId.endsWith('_slab') ||
        shortId.endsWith('_stairs') ||
        shortId.endsWith('_glass') ||
        shortId === 'glass' ||
        shortId === 'tinted_glass' ||
        shortId.endsWith('_pane') ||
        shortId.endsWith('_leaves') ||
        shortId.endsWith('_fence') ||
        shortId.endsWith('_fence_gate') ||
        shortId.endsWith('_wall') ||
        shortId.endsWith('_door') ||
        shortId.endsWith('_trapdoor') ||
        shortId.endsWith('_carpet') ||
        shortId.endsWith('_torch') ||
        shortId.endsWith('_button') ||
        shortId.endsWith('_pressure_plate') ||
        shortId.endsWith('_sign') ||
        shortId.endsWith('_banner') ||
        shortId.endsWith('_bed') ||
        shortId.endsWith('_rail') ||
        shortId.endsWith('_candle') ||
        shortId.endsWith('_head') ||
        shortId.endsWith('_skull') ||
        shortId.endsWith('_lantern') ||
        shortId.endsWith('_chain') ||
        shortId.endsWith('_chest') ||
        shortId.endsWith('_shulker_box') ||
        shortId.endsWith('_sapling') ||
        shortId.endsWith('_tulip') ||
        shortId.endsWith('_coral') ||
        shortId.endsWith('_coral_fan') ||
        shortId.endsWith('_flower') ||
        shortId.endsWith('_bush') ||
        shortId.endsWith('_roots') ||
        shortId.endsWith('_fungus') ||
        shortId.endsWith('_sprouts') ||
        shortId.endsWith('_vine') ||
        shortId.endsWith('_vines') ||
        shortId.endsWith('_stem') ||
        shortId.endsWith('_cluster') ||
        shortId.endsWith('_bud') ||
        shortId.endsWith('_bars') ||
        shortId.endsWith('_anvil') ||
        shortId === 'anvil' ||
        shortId === 'torch' ||
        shortId === 'lantern' ||
        shortId === 'soul_lantern' ||
        shortId === 'chain' ||
        shortId === 'iron_bars' ||
        shortId === 'water' ||
        shortId === 'bubble_column' ||
        shortId === 'lava' ||
        shortId === 'ice' ||
        shortId === 'sugar_cane' ||
        shortId === 'bamboo' ||
        shortId === 'bamboo_sapling' ||
        shortId === 'cactus' ||
        shortId === 'lever' ||
        shortId === 'redstone_wire' ||
        shortId === 'repeater' ||
        shortId === 'comparator' ||
        shortId === 'tripwire' ||
        shortId === 'tripwire_hook' ||
        shortId === 'rail' ||
        shortId === 'short_grass' ||
        shortId === 'tall_grass' ||
        shortId === 'fern' ||
        shortId === 'large_fern' ||
        shortId === 'dead_bush' ||
        shortId === 'dandelion' ||
        shortId === 'poppy' ||
        shortId === 'blue_orchid' ||
        shortId === 'allium' ||
        shortId === 'azure_bluet' ||
        shortId === 'oxeye_daisy' ||
        shortId === 'cornflower' ||
        shortId === 'lily_of_the_valley' ||
        shortId === 'wither_rose' ||
        shortId === 'sunflower' ||
        shortId === 'lilac' ||
        shortId === 'rose_bush' ||
        shortId === 'peony' ||
        shortId === 'wheat' ||
        shortId === 'carrots' ||
        shortId === 'potatoes' ||
        shortId === 'beetroots' ||
        shortId === 'nether_wart' ||
        shortId === 'snow' ||
        shortId === 'vine' ||
        shortId === 'glow_lichen' ||
        shortId === 'sculk_vein' ||
        shortId === 'lily_pad' ||
        shortId === 'ladder' ||
        shortId === 'chest' ||
        shortId === 'trapped_chest' ||
        shortId === 'ender_chest' ||
        shortId === 'hopper' ||
        shortId === 'cauldron' ||
        shortId === 'water_cauldron' ||
        shortId === 'lava_cauldron' ||
        shortId === 'bell' ||
        shortId === 'lectern' ||
        shortId === 'brewing_stand' ||
        shortId === 'enchanting_table' ||
        shortId === 'end_rod' ||
        shortId === 'lightning_rod' ||
        shortId === 'decorated_pot' ||
        shortId === 'conduit' ||
        shortId === 'heavy_core' ||
        shortId === 'flower_pot' ||
        shortId.startsWith('potted_') ||
        shortId === 'cake' ||
        shortId === 'farmland' ||
        shortId === 'dirt_path' ||
        shortId === 'kelp' ||
        shortId === 'kelp_plant' ||
        shortId === 'seagrass' ||
        shortId === 'tall_seagrass' ||
        shortId === 'scaffolding' ||
        shortId === 'cobweb' ||
        shortId === 'barrier' ||
        shortId === 'light' ||
        shortId === 'structure_void' ||
        shortId === 'moving_piston' ||
        shortId === 'slime_block' ||
        shortId === 'honey_block' ||
        shortId === 'nether_portal' ||
        shortId === 'end_portal' ||
        shortId === 'end_gateway' ||
        shortId === 'copper_grate' ||
        shortId.endsWith('_copper_grate') ||
        shortId === 'spawner' ||
        shortId === 'trial_spawner' ||
        shortId === 'vault' ||
        shortId === 'cactus_flower' ||
        shortId === 'mangrove_roots' ||
        shortId === 'composter' ||
        shortId === 'grindstone' ||
        shortId === 'stonecutter' ||
        shortId === 'daylight_detector' ||
        shortId === 'azalea' ||
        shortId === 'flowering_azalea' ||
        shortId === 'moss_carpet' ||
        shortId === 'pale_moss_carpet' ||
        shortId === 'pink_petals' ||
        shortId === 'wildflowers' ||
        shortId === 'leaf_litter' ||
        shortId === 'frosted_ice' ||
        shortId === 'powder_snow' ||
        shortId === 'piston_head' ||
        shortId === 'campfire' ||
        shortId === 'soul_campfire' ||
        shortId === 'end_portal_frame' ||
        shortId === 'beacon' ||
        shortId === 'pointed_dripstone' ||
        shortId === 'big_dripleaf' ||
        shortId === 'small_dripleaf' ||
        shortId === 'dragon_egg' ||
        shortId === 'turtle_egg' ||
        shortId === 'sniffer_egg' ||
        shortId === 'sea_pickle' ||
        shortId === 'frogspawn' ||
        shortId === 'cocoa' ||
        shortId === 'chorus_plant' ||
        shortId === 'chorus_flower' ||
        shortId === 'hanging_roots' ||
        shortId === 'spore_blossom'
    ) {
        return false;
    }
    return true;
}
