import zlib from 'zlib';

export const OTSCHUNKS_MAGIC = 'OTSCHK01';
export const OTSCHUNKS_FORMAT_VERSION = 2;
export const OTSCHUNKS_PREVIEW_BYTES = 16 * 16 * 3; // 768 bytes RGB (z*16 + x)*3
export const OTSCHUNKS_SECTION_VOLUME = 16 * 16 * 16; // 4096

export interface IOtsChunkSection {
    /** Section Y index; world Y = sectionY * 16 + localY. */
    sectionY: number;
    /** 4096 palette indices in (localY * 256 + localZ * 16 + localX) order. */
    indices: Uint16Array;
}

export interface IOtsSavedBlockEntity {
    x: number;
    y: number;
    z: number;
    id: string;
    /** Raw uncompressed binary NBT CompoundTag bytes written by NbtIo.write(). */
    nbt: Uint8Array;
}

export interface IOtsSavedEntity {
    id: string;
    x: number;
    y: number;
    z: number;
    yRot: number;
    xRot: number;
    /** Raw uncompressed binary NBT CompoundTag bytes written by NbtIo.write(). */
    nbt: Uint8Array;
}

export interface IOtsChunkData {
    chunkX: number;
    chunkZ: number;
    /** 16x16 top-down RGB preview bytes ((z * 16 + x) * 3). */
    previewRgb: Uint8Array;
    /** Blockstate palette; index 0 is always air. */
    palette: string[];
    sections: IOtsChunkSection[];
    /** Full block entity NBT records (present in v2+; empty array for v1). */
    blockEntities?: IOtsSavedBlockEntity[];
    /** Full entity/mob NBT records (present in v2+; empty array for v1). */
    entities?: IOtsSavedEntity[];
}

export interface IOtsChunksArchive {
    version: number;
    dimension: string;
    mcVersion: string;
    minY: number;
    maxY: number;
    chunks: IOtsChunkData[];
}

export type OtsChunksLoadMode = 'surface' | 'full';

export interface IOtsChunksParseOptions {
    /**
     * - `'full'` (default): extracts ALL solid blocks from bedrock (minY) to maxY
     *   (respecting `cullHiddenInterior`), ordered closest-to-center and top-section-first.
     * - `'surface'`: builds a 2D heightmap across all chunks and extracts the
     *   visible top-down island/terrain surface while dropping sealed deep caves/bedrock.
     */
    loadMode?: OtsChunksLoadMode;
    /**
     * When true (default), skips fully enclosed solid interior blocks whose 6 orthogonal
     * neighbors are all solid opaque blocks across the loaded chunks, dramatically speeding
     * up 3D rendering of real Minecraft terrain.
     */
    cullHiddenInterior?: boolean;
    /** When true (default), shifts X/Z around the archive center and Y so minimum Y starts at 0. */
    normalizeOrigin?: boolean;
    /** Optional safety cap on emitted block records (default: 2_000_000). */
    maxRecords?: number;
}

export interface IOtsChunkBlockRecord {
    x: number;
    y: number;
    z: number;
    blockName: string;
}

export interface IOtsChunksParseResult {
    archive: IOtsChunksArchive;
    records: IOtsChunkBlockRecord[];
    blockEntities: IOtsSavedBlockEntity[];
    entities: IOtsSavedEntity[];
    originOffset: { x: number; y: number; z: number };
    totalSolidBlocks: number;
    totalBlockEntities: number;
    totalEntities: number;
    truncated: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

function isAirBlockName(name: string): boolean {
    const base = name.split('[')[0].trim();
    return (
        base === 'minecraft:air' ||
        base === 'air' ||
        base === 'minecraft:cave_air' ||
        base === 'cave_air' ||
        base === 'minecraft:void_air' ||
        base === 'void_air'
    );
}

function isOpaqueCullerBlockName(name: string): boolean {
    if (isAirBlockName(name)) {
        return false;
    }
    const shortId = name.split('[')[0].replace(/^minecraft:/, '');
    if (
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
        shortId === 'moving_piston'
    ) {
        return false;
    }
    return true;
}

function chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
}

function ensureGzipDecompressed(raw: Uint8Array): Uint8Array {
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
        const out = zlib.gunzipSync(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength));
        return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    }
    return raw;
}

/**
 * Parses a gzipped (or raw) `.otschunks` binary archive produced by the
 * Minecraft chunk-capture companion mod.
 */
export function parseOtsChunksBuffer(input: Uint8Array): IOtsChunksArchive {
    const bytes = ensureGzipDecompressed(input);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;

    const requireBytes = (count: number) => {
        if (offset + count > bytes.byteLength) {
            throw new Error('Unexpected end of .otschunks file');
        }
    };

    const readU8 = () => {
        requireBytes(1);
        return view.getUint8(offset++);
    };
    const readU16 = () => {
        requireBytes(2);
        const v = view.getUint16(offset, true);
        offset += 2;
        return v;
    };
    const readI32 = () => {
        requireBytes(4);
        const v = view.getInt32(offset, true);
        offset += 4;
        return v;
    };
    const readU32 = () => {
        requireBytes(4);
        const v = view.getUint32(offset, true);
        offset += 4;
        return v;
    };
    const readF32 = () => {
        requireBytes(4);
        const v = view.getFloat32(offset, true);
        offset += 4;
        return v;
    };
    const readF64 = () => {
        requireBytes(8);
        const v = view.getFloat64(offset, true);
        offset += 8;
        return v;
    };
    const readString = () => {
        const len = readU16();
        requireBytes(len);
        const str = textDecoder.decode(bytes.subarray(offset, offset + len));
        offset += len;
        return str;
    };

    requireBytes(OTSCHUNKS_MAGIC.length);
    const magic = textDecoder.decode(bytes.subarray(offset, offset + OTSCHUNKS_MAGIC.length));
    offset += OTSCHUNKS_MAGIC.length;
    if (magic !== OTSCHUNKS_MAGIC) {
        throw new Error(`Invalid .otschunks magic header: "${magic}"`);
    }

    const version = readU32();
    if (version !== 1 && version !== OTSCHUNKS_FORMAT_VERSION) {
        throw new Error(`Unsupported .otschunks format version: ${version}`);
    }

    const dimension = readString();
    const mcVersion = readString();
    const minY = readI32();
    const maxY = readI32();
    const chunkCount = readU32();

    const chunks: IOtsChunkData[] = new Array(chunkCount);
    for (let c = 0; c < chunkCount; ++c) {
        const chunkX = readI32();
        const chunkZ = readI32();

        requireBytes(OTSCHUNKS_PREVIEW_BYTES);
        const previewRgb = bytes.slice(offset, offset + OTSCHUNKS_PREVIEW_BYTES);
        offset += OTSCHUNKS_PREVIEW_BYTES;

        const paletteCount = readU32();
        if (paletteCount === 0 || paletteCount > 65536) {
            throw new Error(`Invalid palette size ${paletteCount} in chunk (${chunkX}, ${chunkZ})`);
        }
        const palette: string[] = new Array(paletteCount);
        for (let p = 0; p < paletteCount; ++p) {
            palette[p] = readString();
        }

        const sectionCount = readU16();
        const sections: IOtsChunkSection[] = new Array(sectionCount);
        for (let s = 0; s < sectionCount; ++s) {
            const sectionY = readI32();
            const bytesPerIndex = readU8();
            if (bytesPerIndex !== 1 && bytesPerIndex !== 2) {
                throw new Error(`Unsupported bytesPerIndex=${bytesPerIndex} in chunk (${chunkX}, ${chunkZ})`);
            }
            const indices = new Uint16Array(OTSCHUNKS_SECTION_VOLUME);
            if (bytesPerIndex === 1) {
                requireBytes(OTSCHUNKS_SECTION_VOLUME);
                for (let i = 0; i < OTSCHUNKS_SECTION_VOLUME; ++i) {
                    indices[i] = bytes[offset + i];
                }
                offset += OTSCHUNKS_SECTION_VOLUME;
            } else {
                requireBytes(OTSCHUNKS_SECTION_VOLUME * 2);
                for (let i = 0; i < OTSCHUNKS_SECTION_VOLUME; ++i) {
                    indices[i] = view.getUint16(offset + i * 2, true);
                }
                offset += OTSCHUNKS_SECTION_VOLUME * 2;
            }
            sections[s] = { sectionY, indices };
        }

        let blockEntities: IOtsSavedBlockEntity[] = [];
        let entities: IOtsSavedEntity[] = [];
        if (version >= 2) {
            const beCount = readU32();
            if (beCount > 0) {
                blockEntities = new Array(beCount);
                for (let i = 0; i < beCount; ++i) {
                    const x = readI32();
                    const y = readI32();
                    const z = readI32();
                    const id = readString();
                    const nbtLen = readU32();
                    requireBytes(nbtLen);
                    const nbt = nbtLen > 0 ? bytes.slice(offset, offset + nbtLen) : new Uint8Array(0);
                    offset += nbtLen;
                    blockEntities[i] = { x, y, z, id, nbt };
                }
            }

            const entCount = readU32();
            if (entCount > 0) {
                entities = new Array(entCount);
                for (let i = 0; i < entCount; ++i) {
                    const id = readString();
                    const x = readF64();
                    const y = readF64();
                    const z = readF64();
                    const yRot = readF32();
                    const xRot = readF32();
                    const nbtLen = readU32();
                    requireBytes(nbtLen);
                    const nbt = nbtLen > 0 ? bytes.slice(offset, offset + nbtLen) : new Uint8Array(0);
                    offset += nbtLen;
                    entities[i] = { id, x, y, z, yRot, xRot, nbt };
                }
            }
        }

        chunks[c] = { chunkX, chunkZ, previewRgb, palette, sections, blockEntities, entities };
    }

    return { version, dimension, mcVersion, minY, maxY, chunks };
}

/**
 * Encodes an archive into the gzipped `.otschunks` binary format.
 */
export function encodeOtsChunksBuffer(archive: IOtsChunksArchive, compress: boolean = true): Uint8Array {
    const parts: Uint8Array[] = [];
    const pushU8 = (v: number) => parts.push(new Uint8Array([v & 0xff]));
    const pushU16 = (v: number) => {
        const b = new Uint8Array(2);
        new DataView(b.buffer).setUint16(0, v & 0xffff, true);
        parts.push(b);
    };
    const pushI32 = (v: number) => {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setInt32(0, v | 0, true);
        parts.push(b);
    };
    const pushU32 = (v: number) => {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setUint32(0, v >>> 0, true);
        parts.push(b);
    };
    const pushF32 = (v: number) => {
        const b = new Uint8Array(4);
        new DataView(b.buffer).setFloat32(0, v, true);
        parts.push(b);
    };
    const pushF64 = (v: number) => {
        const b = new Uint8Array(8);
        new DataView(b.buffer).setFloat64(0, v, true);
        parts.push(b);
    };
    const pushString = (s: string) => {
        const enc = textEncoder.encode(s);
        pushU16(enc.byteLength);
        parts.push(enc);
    };

    parts.push(textEncoder.encode(OTSCHUNKS_MAGIC));
    pushU32(OTSCHUNKS_FORMAT_VERSION);
    pushString(archive.dimension);
    pushString(archive.mcVersion);
    pushI32(archive.minY);
    pushI32(archive.maxY);
    pushU32(archive.chunks.length);

    for (let c = 0; c < archive.chunks.length; ++c) {
        const chunk = archive.chunks[c];
        pushI32(chunk.chunkX);
        pushI32(chunk.chunkZ);
        if (chunk.previewRgb.byteLength !== OTSCHUNKS_PREVIEW_BYTES) {
            const fixed = new Uint8Array(OTSCHUNKS_PREVIEW_BYTES);
            fixed.set(chunk.previewRgb.subarray(0, OTSCHUNKS_PREVIEW_BYTES));
            parts.push(fixed);
        } else {
            parts.push(chunk.previewRgb);
        }
        pushU32(chunk.palette.length);
        for (let p = 0; p < chunk.palette.length; ++p) {
            pushString(chunk.palette[p]);
        }
        pushU16(chunk.sections.length);
        const bytesPerIndex = chunk.palette.length <= 256 ? 1 : 2;
        for (let s = 0; s < chunk.sections.length; ++s) {
            const sec = chunk.sections[s];
            pushI32(sec.sectionY);
            pushU8(bytesPerIndex);
            if (bytesPerIndex === 1) {
                const out = new Uint8Array(OTSCHUNKS_SECTION_VOLUME);
                for (let i = 0; i < OTSCHUNKS_SECTION_VOLUME; ++i) {
                    out[i] = sec.indices[i] & 0xff;
                }
                parts.push(out);
            } else {
                const out = new Uint8Array(OTSCHUNKS_SECTION_VOLUME * 2);
                const dv = new DataView(out.buffer);
                for (let i = 0; i < OTSCHUNKS_SECTION_VOLUME; ++i) {
                    dv.setUint16(i * 2, sec.indices[i], true);
                }
                parts.push(out);
            }
        }

        const blockEntities = chunk.blockEntities ?? [];
        pushU32(blockEntities.length);
        for (let i = 0; i < blockEntities.length; ++i) {
            const be = blockEntities[i];
            pushI32(be.x);
            pushI32(be.y);
            pushI32(be.z);
            pushString(be.id);
            pushU32(be.nbt.byteLength);
            if (be.nbt.byteLength > 0) {
                parts.push(be.nbt);
            }
        }

        const entities = chunk.entities ?? [];
        pushU32(entities.length);
        for (let i = 0; i < entities.length; ++i) {
            const ent = entities[i];
            pushString(ent.id);
            pushF64(ent.x);
            pushF64(ent.y);
            pushF64(ent.z);
            pushF32(ent.yRot);
            pushF32(ent.xRot);
            pushU32(ent.nbt.byteLength);
            if (ent.nbt.byteLength > 0) {
                parts.push(ent.nbt);
            }
        }
    }

    let totalLen = 0;
    for (let i = 0; i < parts.length; ++i) {
        totalLen += parts[i].byteLength;
    }
    const merged = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < parts.length; ++i) {
        merged.set(parts[i], pos);
        pos += parts[i].byteLength;
    }

    if (!compress) {
        return merged;
    }
    const gz = zlib.gzipSync(Buffer.from(merged.buffer, merged.byteOffset, merged.byteLength));
    return new Uint8Array(gz.buffer, gz.byteOffset, gz.byteLength);
}

const NO_COLUMN_HEIGHT = -2147483648;

function isSurfaceHeightBlockName(name: string): boolean {
    if (isAirBlockName(name)) {
        return false;
    }
    const shortId = name.split('[')[0].replace(/^minecraft:/, '');
    return shortId === 'water' || shortId === 'lava' || shortId === 'ice' || isOpaqueCullerBlockName(name);
}

/**
 * Parses an `.otschunks` buffer and extracts renderable block records with optional
 * surface-shell extraction, 6-neighbor hidden-interior culling, and origin normalization
 * for the 3D viewer.
 */
export function parseOtsChunksToBlockRecords(
    input: Uint8Array,
    options?: IOtsChunksParseOptions,
): IOtsChunksParseResult {
    const archive = parseOtsChunksBuffer(input);
    const loadMode: OtsChunksLoadMode = options?.loadMode ?? 'full';
    const cullHidden = options?.cullHiddenInterior ?? true;
    const normalizeOrigin = options?.normalizeOrigin ?? true;
    const maxRecords = options?.maxRecords ?? 2_000_000;

    interface IIndexedChunk {
        data: IOtsChunkData;
        sectionMap: Map<number, IOtsChunkSection>;
        sortedSections: IOtsChunkSection[];
        opaqueFlags: Uint8Array;
        airFlags: Uint8Array;
        heightFlags: Uint8Array;
        topHeight: Int32Array | null;
    }

    const chunkMap = new Map<string, IIndexedChunk>();
    let minChunkX = Infinity;
    let maxChunkX = -Infinity;
    let minChunkZ = Infinity;
    let maxChunkZ = -Infinity;

    for (let c = 0; c < archive.chunks.length; ++c) {
        const ch = archive.chunks[c];
        minChunkX = Math.min(minChunkX, ch.chunkX);
        maxChunkX = Math.max(maxChunkX, ch.chunkX);
        minChunkZ = Math.min(minChunkZ, ch.chunkZ);
        maxChunkZ = Math.max(maxChunkZ, ch.chunkZ);

        const sectionMap = new Map<number, IOtsChunkSection>();
        for (let s = 0; s < ch.sections.length; ++s) {
            sectionMap.set(ch.sections[s].sectionY, ch.sections[s]);
        }
        // Sort sections top-down so surface blocks are always emitted before underground/bedrock
        const sortedSections = ch.sections.slice().sort((a, b) => b.sectionY - a.sectionY);
        const opaqueFlags = new Uint8Array(ch.palette.length);
        const airFlags = new Uint8Array(ch.palette.length);
        const heightFlags = new Uint8Array(ch.palette.length);
        for (let p = 0; p < ch.palette.length; ++p) {
            const name = ch.palette[p];
            airFlags[p] = isAirBlockName(name) ? 1 : 0;
            opaqueFlags[p] = isOpaqueCullerBlockName(name) ? 1 : 0;
            heightFlags[p] = isSurfaceHeightBlockName(name) ? 1 : 0;
        }
        chunkMap.set(chunkKey(ch.chunkX, ch.chunkZ), {
            data: ch,
            sectionMap,
            sortedSections,
            opaqueFlags,
            airFlags,
            heightFlags,
            topHeight: null,
        });
    }

    const centerChunkX = Number.isFinite(minChunkX) ? (minChunkX + maxChunkX) * 0.5 : 0;
    const centerChunkZ = Number.isFinite(minChunkZ) ? (minChunkZ + maxChunkZ) * 0.5 : 0;
    const orderedChunks = Array.from(chunkMap.values()).sort((a, b) => {
        const da = (a.data.chunkX - centerChunkX) ** 2 + (a.data.chunkZ - centerChunkZ) ** 2;
        const db = (b.data.chunkX - centerChunkX) ** 2 + (b.data.chunkZ - centerChunkZ) ** 2;
        return da - db;
    });

    if (loadMode === 'surface') {
        // Pass 1: compute top visible surface height per (x, z) column across all chunks
        for (let c = 0; c < orderedChunks.length; ++c) {
            const entry = orderedChunks[c];
            const topHeight = new Int32Array(256);
            topHeight.fill(NO_COLUMN_HEIGHT);
            let remaining = 256;

            for (let s = 0; s < entry.sortedSections.length && remaining > 0; ++s) {
                const sec = entry.sortedSections[s];
                const baseY = sec.sectionY * 16;
                const indices = sec.indices;
                for (let ly = 15; ly >= 0 && remaining > 0; --ly) {
                    const wy = baseY + ly;
                    const yOff = ly << 8;
                    for (let lz = 0; lz < 16; ++lz) {
                        const rowOff = lz << 4;
                        const yzOff = yOff | rowOff;
                        for (let lx = 0; lx < 16; ++lx) {
                            const colIdx = rowOff | lx;
                            if (topHeight[colIdx] !== NO_COLUMN_HEIGHT) {
                                continue;
                            }
                            const palIdx = indices[yzOff | lx];
                            if (palIdx < entry.heightFlags.length && entry.heightFlags[palIdx] === 1) {
                                topHeight[colIdx] = wy;
                                --remaining;
                            }
                        }
                    }
                }
            }
            entry.topHeight = topHeight;
        }
    }

    const getTopHeightOrFallback = (wx: number, wz: number, fallbackY: number): number => {
        const cx = Math.floor(wx / 16);
        const cz = Math.floor(wz / 16);
        const entry = chunkMap.get(chunkKey(cx, cz));
        if (!entry || !entry.topHeight) {
            // Outside captured rectangle: treat as same height so we don't expose giant
            // vertical cross-sections of underground stone/caves/ores around the border.
            return fallbackY;
        }
        const lx = ((wx % 16) + 16) % 16;
        const lz = ((wz % 16) + 16) % 16;
        const h = entry.topHeight[(lz << 4) | lx];
        return h === NO_COLUMN_HEIGHT ? fallbackY : h;
    };

    const isOpaqueAtWorld = (wx: number, wy: number, wz: number): boolean => {
        const cx = Math.floor(wx / 16);
        const cz = Math.floor(wz / 16);
        const entry = chunkMap.get(chunkKey(cx, cz));
        if (!entry) {
            return false;
        }
        const sy = Math.floor(wy / 16);
        const sec = entry.sectionMap.get(sy);
        if (!sec) {
            return false;
        }
        const lx = ((wx % 16) + 16) % 16;
        const ly = ((wy % 16) + 16) % 16;
        const lz = ((wz % 16) + 16) % 16;
        const palIdx = sec.indices[(ly << 8) | (lz << 4) | lx];
        return palIdx < entry.opaqueFlags.length && entry.opaqueFlags[palIdx] === 1;
    };

    const rawRecords: IOtsChunkBlockRecord[] = [];
    let totalSolidBlocks = 0;
    let minWorldY = Infinity;
    let truncated = false;

    for (let c = 0; c < orderedChunks.length; ++c) {
        const entry = orderedChunks[c];
        const ch = entry.data;
        const baseX = ch.chunkX * 16;
        const baseZ = ch.chunkZ * 16;

        // Precompute per-column minimum neighbor top height in surface mode so cliffs,
        // riverbanks, buildings, and tree trunks remain intact while deep caves drop out.
        let minNeighborTop: Int32Array | null = null;
        if (loadMode === 'surface' && entry.topHeight) {
            const topHeight = entry.topHeight;
            minNeighborTop = new Int32Array(256);
            for (let lz = 0; lz < 16; ++lz) {
                const wz = baseZ + lz;
                const rowOff = lz << 4;
                for (let lx = 0; lx < 16; ++lx) {
                    const wx = baseX + lx;
                    const colIdx = rowOff | lx;
                    const curTop = topHeight[colIdx];
                    if (curTop === NO_COLUMN_HEIGHT) {
                        minNeighborTop[colIdx] = NO_COLUMN_HEIGHT;
                        continue;
                    }
                    const hE = lx < 15 ? topHeight[colIdx + 1] : getTopHeightOrFallback(wx + 1, wz, curTop);
                    const hW = lx > 0 ? topHeight[colIdx - 1] : getTopHeightOrFallback(wx - 1, wz, curTop);
                    const hS = lz < 15 ? topHeight[colIdx + 16] : getTopHeightOrFallback(wx, wz + 1, curTop);
                    const hN = lz > 0 ? topHeight[colIdx - 16] : getTopHeightOrFallback(wx, wz - 1, curTop);
                    const nE = hE === NO_COLUMN_HEIGHT ? curTop : hE;
                    const nW = hW === NO_COLUMN_HEIGHT ? curTop : hW;
                    const nS = hS === NO_COLUMN_HEIGHT ? curTop : hS;
                    const nN = hN === NO_COLUMN_HEIGHT ? curTop : hN;
                    minNeighborTop[colIdx] = Math.min(curTop, nE, nW, nS, nN) - 1;
                }
            }
        }

        for (let s = 0; s < entry.sortedSections.length; ++s) {
            const sec = entry.sortedSections[s];
            const baseY = sec.sectionY * 16;
            const indices = sec.indices;

            for (let ly = 15; ly >= 0; --ly) {
                const wy = baseY + ly;
                const yOff = ly << 8;
                for (let lz = 0; lz < 16; ++lz) {
                    const wz = baseZ + lz;
                    const rowOff = lz << 4;
                    const yzOff = yOff | rowOff;
                    for (let lx = 0; lx < 16; ++lx) {
                        const palIdx = indices[yzOff | lx];
                        if (palIdx >= ch.palette.length || entry.airFlags[palIdx] === 1) {
                            continue;
                        }
                        ++totalSolidBlocks;

                        if (loadMode === 'surface' && minNeighborTop && entry.topHeight) {
                            const colIdx = rowOff | lx;
                            const colTop = entry.topHeight[colIdx];
                            const colMin = minNeighborTop[colIdx];
                            // Keep blocks above top height (grass/trees/fences/roofs) and exposed cliff walls;
                            // drop sealed underground caves, ores, geodes, and bedrock.
                            if (colTop !== NO_COLUMN_HEIGHT && wy < colMin) {
                                continue;
                            }
                        }

                        const wx = baseX + lx;
                        if (cullHidden && entry.opaqueFlags[palIdx] === 1) {
                            const insideLocal = lx > 0 && lx < 15 && ly > 0 && ly < 15 && lz > 0 && lz < 15;
                            let occluded: boolean;
                            if (insideLocal) {
                                const idx = yzOff | lx;
                                occluded =
                                    entry.opaqueFlags[indices[idx + 1]] === 1 &&
                                    entry.opaqueFlags[indices[idx - 1]] === 1 &&
                                    entry.opaqueFlags[indices[idx + 16]] === 1 &&
                                    entry.opaqueFlags[indices[idx - 16]] === 1 &&
                                    entry.opaqueFlags[indices[idx + 256]] === 1 &&
                                    entry.opaqueFlags[indices[idx - 256]] === 1;
                            } else {
                                occluded =
                                    isOpaqueAtWorld(wx + 1, wy, wz) &&
                                    isOpaqueAtWorld(wx - 1, wy, wz) &&
                                    isOpaqueAtWorld(wx, wy, wz + 1) &&
                                    isOpaqueAtWorld(wx, wy, wz - 1) &&
                                    isOpaqueAtWorld(wx, wy + 1, wz) &&
                                    isOpaqueAtWorld(wx, wy - 1, wz);
                            }
                            if (occluded) {
                                continue;
                            }
                        }

                        if (rawRecords.length >= maxRecords) {
                            truncated = true;
                            continue;
                        }
                        if (wy < minWorldY) {
                            minWorldY = wy;
                        }
                        rawRecords.push({
                            x: wx,
                            y: wy,
                            z: wz,
                            blockName: ch.palette[palIdx],
                        });
                    }
                }
            }
        }
    }

    const originOffset = (normalizeOrigin && rawRecords.length > 0 && Number.isFinite(minChunkX)) ? {
        x: Math.floor(((minChunkX + maxChunkX + 1) * 16) / 2),
        y: Number.isFinite(minWorldY) ? minWorldY : 0,
        z: Math.floor(((minChunkZ + maxChunkZ + 1) * 16) / 2),
    } : { x: 0, y: 0, z: 0 };

    if (originOffset.x !== 0 || originOffset.y !== 0 || originOffset.z !== 0) {
        for (let i = 0; i < rawRecords.length; ++i) {
            rawRecords[i].x -= originOffset.x;
            rawRecords[i].y -= originOffset.y;
            rawRecords[i].z -= originOffset.z;
        }
    }

    const blockEntities: IOtsSavedBlockEntity[] = [];
    const entities: IOtsSavedEntity[] = [];
    for (let c = 0; c < archive.chunks.length; ++c) {
        const beList = archive.chunks[c].blockEntities;
        if (beList) {
            for (let i = 0; i < beList.length; ++i) {
                const be = beList[i];
                blockEntities.push({
                    ...be,
                    x: be.x - originOffset.x,
                    y: be.y - originOffset.y,
                    z: be.z - originOffset.z,
                });
            }
        }
        const entList = archive.chunks[c].entities;
        if (entList) {
            for (let i = 0; i < entList.length; ++i) {
                const ent = entList[i];
                entities.push({
                    ...ent,
                    x: ent.x - originOffset.x,
                    y: ent.y - originOffset.y,
                    z: ent.z - originOffset.z,
                });
            }
        }
    }

    return {
        archive,
        records: rawRecords,
        blockEntities,
        entities,
        originOffset,
        totalSolidBlocks,
        totalBlockEntities: blockEntities.length,
        totalEntities: entities.length,
        truncated,
    };
}
