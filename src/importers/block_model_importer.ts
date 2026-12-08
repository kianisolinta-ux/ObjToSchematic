import { NBT, parseUncompressed } from 'prismarine-nbt';
import zlib from 'zlib';

import { BLOCK_IDS } from '../../res/block_ids';
import { AppUtil } from '../util';

export type TImportedBlockFormat =
    | 'litematic'
    | 'schem'
    | 'schematic'
    | 'nbt'
    | 'indexed_json'
    | 'uncompressed_json';

export interface IImportedBlockRecord {
    x: number;
    y: number;
    z: number;
    blockName: string;
}

export interface IImportedBlockModel {
    format: TImportedBlockFormat;
    records: IImportedBlockRecord[];
    dimensions: { x: number; y: number; z: number };
}

let cachedReverseBlockIds: Map<string, string> | null = null;

function getReverseBlockIdLookup(): Map<string, string> {
    if (cachedReverseBlockIds) {
        return cachedReverseBlockIds;
    }
    const map = new Map<string, string>();
    const entries = Object.entries(BLOCK_IDS) as Array<[string, { id: number; meta: number; name: string }]>;
    for (let i = 0; i < entries.length; ++i) {
        const [blockName, info] = entries[i];
        const exactKey = `${info.id}:${info.meta}`;
        if (!map.has(exactKey)) {
            map.set(exactKey, blockName);
        }
        const zeroKey = `${info.id}:0`;
        if (info.meta === 0 && !map.has(zeroKey)) {
            map.set(zeroKey, blockName);
        }
    }
    cachedReverseBlockIds = map;
    return map;
}

function isAirBlockName(blockName: string): boolean {
    const clean = AppUtil.Text.namespaceBlock(blockName.trim()).split('[')[0];
    return clean === 'minecraft:air' || clean === 'minecraft:cave_air' || clean === 'minecraft:void_air';
}

function formatPaletteEntryName(entry: Record<string, unknown>): string {
    const rawNameTag = entry.Name as { value?: unknown } | undefined;
    const baseName = typeof rawNameTag?.value === 'string' ?
        AppUtil.Text.namespaceBlock(rawNameTag.value) :
        'minecraft:stone';

    const propsTag = entry.Properties as { value?: Record<string, { value?: unknown }> } | undefined;
    if (!propsTag || !propsTag.value || typeof propsTag.value !== 'object') {
        return baseName;
    }
    const pairs: string[] = [];
    const entries = Object.entries(propsTag.value);
    for (let i = 0; i < entries.length; ++i) {
        const [k, vTag] = entries[i];
        if (vTag && vTag.value !== undefined && vTag.value !== null) {
            pairs.push(`${k}=${String(vTag.value)}`);
        }
    }
    if (pairs.length === 0) {
        return baseName;
    }
    return `${baseName}[${pairs.join(',')}]`;
}

function computeDimensionsFromRecords(records: readonly IImportedBlockRecord[]): { x: number; y: number; z: number } {
    if (records.length === 0) {
        return { x: 0, y: 0, z: 0 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < records.length; ++i) {
        const r = records[i];
        if (r.x < minX) minX = r.x;
        if (r.y < minY) minY = r.y;
        if (r.z < minZ) minZ = r.z;
        if (r.x > maxX) maxX = r.x;
        if (r.y > maxY) maxY = r.y;
        if (r.z > maxZ) maxZ = r.z;
    }
    return {
        x: maxX - minX + 1,
        y: maxY - minY + 1,
        z: maxZ - minZ + 1,
    };
}

function parseJsonBlockModel(text: string): IImportedBlockModel {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error('Invalid JSON block model file');
    }

    if (Array.isArray(parsed)) {
        const records: IImportedBlockRecord[] = [];
        for (let i = 0; i < parsed.length; ++i) {
            const item = parsed[i];
            if (!item || typeof item !== 'object') continue;
            const obj = item as Record<string, unknown>;
            const x = Number(obj.x);
            const y = Number(obj.y);
            const z = Number(obj.z);
            const rawName = typeof obj.block_name === 'string' ?
                obj.block_name :
                (typeof obj.blockName === 'string' ? obj.blockName : '');
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !rawName) {
                continue;
            }
            const blockName = AppUtil.Text.namespaceBlock(rawName.trim());
            if (!isAirBlockName(blockName)) {
                records.push({ x: Math.round(x), y: Math.round(y), z: Math.round(z), blockName });
            }
        }
        return {
            format: 'uncompressed_json',
            records,
            dimensions: computeDimensionsFromRecords(records),
        };
    }

    if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const paletteObj = obj.blocks;
        const xyzi = obj.xyzi;
        if (paletteObj && typeof paletteObj === 'object' && Array.isArray(xyzi)) {
            const palette = paletteObj as Record<string, unknown>;
            const records: IImportedBlockRecord[] = [];
            for (let i = 0; i < xyzi.length; ++i) {
                const tuple = xyzi[i];
                if (!Array.isArray(tuple) || tuple.length < 4) continue;
                const x = Number(tuple[0]);
                const y = Number(tuple[1]);
                const z = Number(tuple[2]);
                const rawName = palette[String(tuple[3])];
                if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || typeof rawName !== 'string') {
                    continue;
                }
                const blockName = AppUtil.Text.namespaceBlock(rawName.trim());
                if (!isAirBlockName(blockName)) {
                    records.push({ x: Math.round(x), y: Math.round(y), z: Math.round(z), blockName });
                }
            }
            return {
                format: 'indexed_json',
                records,
                dimensions: computeDimensionsFromRecords(records),
            };
        }
    }

    throw new Error('Unrecognised JSON block model structure');
}

function decompressIfGzip(bytes: Buffer): Buffer {
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        return zlib.gunzipSync(bytes);
    }
    return bytes;
}

function parseNbtDocument(bytes: Buffer): NBT {
    const raw = decompressIfGzip(bytes);
    try {
        return parseUncompressed(raw, 'big');
    } catch {
        return parseUncompressed(raw, 'little');
    }
}

function getU32WordFromLitematicLongs(longs: Array<[number, number]>, wordIndex: number): number {
    const longIndex = wordIndex >>> 1;
    if (longIndex >= longs.length) {
        return 0;
    }
    const pair = longs[longIndex];
    const isHigh = (wordIndex & 1) === 1;
    return (isHigh ? pair[0] : pair[1]) >>> 0;
}

function readLitematicPaletteIndex(
    longs: Array<[number, number]>,
    blockIndex: number,
    stride: number,
    mask: number,
): number {
    const startBit = blockIndex * stride;
    const wordIndex = Math.floor(startBit / 32);
    const bitInWord = startBit & 31;
    const lowWord = getU32WordFromLitematicLongs(longs, wordIndex);
    let value = lowWord >>> bitInWord;
    if (bitInWord + stride > 32) {
        const highWord = getU32WordFromLitematicLongs(longs, wordIndex + 1);
        value |= (highWord << (32 - bitInWord)) >>> 0;
    }
    return (value & mask) >>> 0;
}

function parseLitematicNbt(root: Record<string, any>): IImportedBlockModel {
    const regionsMap = root.Regions?.value as Record<string, { value?: Record<string, any> }> | undefined;
    if (!regionsMap || typeof regionsMap !== 'object') {
        throw new Error('Litematic file has no Regions tag');
    }

    const records: IImportedBlockRecord[] = [];
    const regionEntries = Object.values(regionsMap);
    for (let r = 0; r < regionEntries.length; ++r) {
        const region = regionEntries[r]?.value;
        if (!region) continue;

        const sizeCompound = region.Size?.value as Record<string, { value?: number }> | undefined;
        const rawSx = Number(sizeCompound?.x?.value ?? 0);
        const rawSy = Number(sizeCompound?.y?.value ?? 0);
        const rawSz = Number(sizeCompound?.z?.value ?? 0);
        const sx = Math.abs(rawSx);
        const sy = Math.abs(rawSy);
        const sz = Math.abs(rawSz);
        if (sx <= 0 || sy <= 0 || sz <= 0) continue;

        const posCompound = region.Position?.value as Record<string, { value?: number }> | undefined;
        const posX = Number(posCompound?.x?.value ?? 0) + (rawSx < 0 ? rawSx + 1 : 0);
        const posY = Number(posCompound?.y?.value ?? 0) + (rawSy < 0 ? rawSy + 1 : 0);
        const posZ = Number(posCompound?.z?.value ?? 0) + (rawSz < 0 ? rawSz + 1 : 0);

        const rawPalette = (region.BlockStatePalette?.value?.value ?? []) as Array<Record<string, unknown>>;
        const palette = rawPalette.map((entry) => formatPaletteEntryName(entry));
        if (palette.length === 0) continue;

        const blockStates = (region.BlockStates?.value ?? []) as Array<[number, number]>;
        const stride = Math.max(2, Math.ceil(Math.log2(palette.length)));
        const mask = ((1 << stride) - 1) >>> 0;

        for (let y = 0; y < sy; ++y) {
            for (let z = 0; z < sz; ++z) {
                for (let x = 0; x < sx; ++x) {
                    const blockIndex = (sz * sx * y) + (sx * z) + x;
                    const paletteIndex = readLitematicPaletteIndex(blockStates, blockIndex, stride, mask);
                    const blockName = palette[paletteIndex];
                    if (!blockName || isAirBlockName(blockName)) {
                        continue;
                    }
                    records.push({
                        x: posX + x,
                        y: posY + y,
                        z: posZ + z,
                        blockName,
                    });
                }
            }
        }
    }

    return {
        format: 'litematic',
        records,
        dimensions: computeDimensionsFromRecords(records),
    };
}

function parseSpongeSchemNbt(root: Record<string, any>): IImportedBlockModel {
    const blocksNested = root.Blocks?.value as Record<string, any> | undefined;
    const width = Number(root.Width?.value ?? 0);
    const height = Number(root.Height?.value ?? 0);
    const length = Number(root.Length?.value ?? 0);

    const rawPalette = (blocksNested?.Palette?.value ?? root.Palette?.value) as
        | Record<string, { value?: number }>
        | undefined;
    const rawBlockData = (blocksNested?.Data?.value ?? root.BlockData?.value) as number[] | undefined;

    if (!rawPalette || !Array.isArray(rawBlockData) || width <= 0 || height <= 0 || length <= 0) {
        throw new Error('Invalid Sponge .schem structure');
    }

    const idToBlock = new Map<number, string>();
    const paletteEntries = Object.entries(rawPalette);
    for (let i = 0; i < paletteEntries.length; ++i) {
        const [blockName, tag] = paletteEntries[i];
        const idx = Number(tag?.value);
        if (Number.isFinite(idx)) {
            idToBlock.set(idx, AppUtil.Text.namespaceBlock(blockName));
        }
    }

    const totalVolume = width * height * length;
    const decodedIds = new Uint32Array(totalVolume);
    let cursor = 0;
    let outIdx = 0;
    while (cursor < rawBlockData.length && outIdx < totalVolume) {
        let value = 0;
        let shift = 0;
        while (cursor < rawBlockData.length) {
            const byteVal = rawBlockData[cursor++] & 0xff;
            value |= (byteVal & 0x7f) << shift;
            if ((byteVal & 0x80) === 0) {
                break;
            }
            shift += 7;
        }
        decodedIds[outIdx++] = value >>> 0;
    }

    const records: IImportedBlockRecord[] = [];
    for (let y = 0; y < height; ++y) {
        for (let z = 0; z < length; ++z) {
            for (let x = 0; x < width; ++x) {
                const idx = x + (z * width) + (y * width * length);
                const paletteId = decodedIds[idx];
                const blockName = idToBlock.get(paletteId);
                if (!blockName || isAirBlockName(blockName)) {
                    continue;
                }
                records.push({ x, y, z, blockName });
            }
        }
    }

    return {
        format: 'schem',
        records,
        dimensions: computeDimensionsFromRecords(records),
    };
}

function parseLegacySchematicNbt(root: Record<string, any>): IImportedBlockModel {
    const width = Number(root.Width?.value ?? 0);
    const height = Number(root.Height?.value ?? 0);
    const length = Number(root.Length?.value ?? 0);
    const blocks = root.Blocks?.value as number[] | undefined;
    const data = root.Data?.value as number[] | undefined;
    const addBlocks = root.AddBlocks?.value as number[] | undefined;

    if (!Array.isArray(blocks) || width <= 0 || height <= 0 || length <= 0) {
        throw new Error('Invalid .schematic structure');
    }

    const reverseIds = getReverseBlockIdLookup();
    const mappingOverride = new Map<number, string>();
    const schematicaMap = root.SchematicaMapping?.value as Record<string, { value?: number }> | undefined;
    if (schematicaMap && typeof schematicaMap === 'object') {
        Object.entries(schematicaMap).forEach(([name, tag]) => {
            if (typeof tag?.value === 'number') {
                mappingOverride.set(tag.value, AppUtil.Text.namespaceBlock(name));
            }
        });
    }

    const records: IImportedBlockRecord[] = [];
    for (let y = 0; y < height; ++y) {
        for (let z = 0; z < length; ++z) {
            for (let x = 0; x < width; ++x) {
                const index = (length * width * y) + (width * z) + x;
                if (index >= blocks.length) continue;

                let blockId = blocks[index] & 0xff;
                if (addBlocks) {
                    const byteIdx = index >> 1;
                    if (byteIdx < addBlocks.length) {
                        const addByte = addBlocks[byteIdx] & 0xff;
                        const extra = (index & 1) === 0 ? (addByte >> 4) & 0x0f : addByte & 0x0f;
                        blockId |= extra << 8;
                    }
                }
                if (blockId === 0) {
                    continue;
                }
                const meta = data && index < data.length ? (data[index] & 0x0f) : 0;
                const blockName =
                    reverseIds.get(`${blockId}:${meta}`) ??
                    reverseIds.get(`${blockId}:0`) ??
                    mappingOverride.get(blockId) ??
                    'minecraft:stone';
                if (!isAirBlockName(blockName)) {
                    records.push({ x, y, z, blockName });
                }
            }
        }
    }

    return {
        format: 'schematic',
        records,
        dimensions: computeDimensionsFromRecords(records),
    };
}

function parseStructureNbt(root: Record<string, any>): IImportedBlockModel {
    const rawPalette = (root.palette?.value?.value ?? []) as Array<Record<string, unknown>>;
    const rawBlocks = (root.blocks?.value?.value ?? []) as Array<Record<string, any>>;

    const palette = rawPalette.map((entry) => formatPaletteEntryName(entry));
    const records: IImportedBlockRecord[] = [];

    for (let i = 0; i < rawBlocks.length; ++i) {
        const b = rawBlocks[i];
        const pos = b.pos?.value?.value as number[] | undefined;
        const state = Number(b.state?.value);
        if (!Array.isArray(pos) || pos.length < 3 || !Number.isFinite(state)) {
            continue;
        }
        const blockName = palette[state];
        if (!blockName || isAirBlockName(blockName)) {
            continue;
        }
        records.push({
            x: Math.round(pos[0]),
            y: Math.round(pos[1]),
            z: Math.round(pos[2]),
            blockName,
        });
    }

    return {
        format: 'nbt',
        records,
        dimensions: computeDimensionsFromRecords(records),
    };
}

export function parseBlockModelBuffer(bytes: Uint8Array | Buffer, filename: string): IImportedBlockModel {
    const ext = filename.toLowerCase().trim();
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

    if (ext.endsWith('.json')) {
        return parseJsonBlockModel(buf.toString('utf8'));
    }

    if (
        ext.endsWith('.litematic') ||
        ext.endsWith('.schem') ||
        ext.endsWith('.schematic') ||
        ext.endsWith('.nbt')
    ) {
        const nbt = parseNbtDocument(buf);
        const root = (nbt.value ?? {}) as Record<string, any>;
        if (root.Regions) {
            return parseLitematicNbt(root);
        }
        if ((root.Palette && root.BlockData) || (root.Blocks?.value?.Palette && root.Blocks?.value?.Data)) {
            return parseSpongeSchemNbt(root);
        }
        if (root.Blocks && root.Width && root.Height && root.Length) {
            return parseLegacySchematicNbt(root);
        }
        if (root.palette && root.blocks) {
            return parseStructureNbt(root);
        }
        throw new Error(`Unsupported NBT block model structure in ${filename}`);
    }

    // Fallback autodetection when extension is ambiguous
    const trimmed = buf.toString('utf8').trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        return parseJsonBlockModel(buf.toString('utf8'));
    }
    const nbt = parseNbtDocument(buf);
    const root = (nbt.value ?? {}) as Record<string, any>;
    if (root.Regions) return parseLitematicNbt(root);
    if ((root.Palette && root.BlockData) || (root.Blocks?.value?.Palette && root.Blocks?.value?.Data)) {
        return parseSpongeSchemNbt(root);
    }
    if (root.Blocks && root.Width && root.Height && root.Length) return parseLegacySchematicNbt(root);
    if (root.palette && root.blocks) return parseStructureNbt(root);

    throw new Error(`Unsupported block model format: ${filename}`);
}
