import { NBT, TagType } from 'prismarine-nbt';

import { BlockMesh } from '../block_mesh';
import { AppConstants } from '../constants';
import { getMinecraftDataVersion, TMinecraftTargetVersion } from '../minecraft_versions';
import { AppUtil } from '../util';
import { ASSERT } from '../util/error_util';
import { saveNBT } from '../util/nbt_util';
import { Vector3 } from '../vector';
import { IExporter, TStructureExport, TStructureRegion } from './base_exporter';

export class NBTExporter extends IExporter {
    public override getFormatFilter() {
        return {
            name: 'Structure Blocks',
            extension: 'nbt',
        };
    }

    private _processChunk(
        blockMesh: BlockMesh,
        minOr: Vector3 | 'doNotConstrain',
        blockNameToIndex: Map<string, number>,
        palette: any,
        dataVersion: number,
    ) : Buffer {
        const constrainToChunkSize = minOr !== 'doNotConstrain';
        const totalBounds = blockMesh.getBounds();
        const min = constrainToChunkSize ? minOr as Vector3 : totalBounds.min;
       
        const blocks: any[] = [];
        for (const block of blockMesh.getBlocks()) {
            const pos = block.voxel.position;
            const blockIndex = blockNameToIndex.get(block.blockInfo.name);

            if (blockIndex !== undefined) {
                if (!constrainToChunkSize || pos.x >= min.x && pos.x < min.x + 48 && pos.y >= min.y && pos.y < min.y + 48 && pos.z >= min.z && pos.z < min.z + 48) {
                    const translatedPos = Vector3.sub(block.voxel.position, min);

                    if (constrainToChunkSize) {
                        ASSERT(translatedPos.x >= 0 && translatedPos.x < 48);
                        ASSERT(translatedPos.y >= 0 && translatedPos.y < 48);
                        ASSERT(translatedPos.z >= 0 && translatedPos.z < 48);
                    }

                    blocks.push({
                        pos: {
                            type: TagType.List,
                            value: {
                                type: TagType.Int,
                                value: translatedPos.toArray(),
                            },
                        },
                        state: {
                            type: TagType.Int,
                            value: blockIndex,
                        },
                    });
                }
            }
        }
        ASSERT(!constrainToChunkSize || blocks.length <= 48 * 48 * 48);

        const nbt: NBT = {
            type: TagType.Compound,
            name: 'SchematicBlocks',
            value: {
                DataVersion: {
                    type: TagType.Int,
                    value: dataVersion,
                },
                size: {
                    type: TagType.List,
                    value: {
                        type: TagType.Int,
                        value: constrainToChunkSize ? [48, 48, 48] : totalBounds.getDimensions().add(1).toArray(),
                    },
                },
                palette: {
                    type: TagType.List,
                    value: {
                        type: TagType.Compound,
                        value: palette,
                    },
                },
                blocks: {
                    type: TagType.List,
                    value: {
                        type: TagType.Compound,
                        value: blocks,
                    },
                },
            },
        };

        return saveNBT(nbt);
    }

    public override export(
        blockMesh: BlockMesh,
        options?: { minecraftVersion?: TMinecraftTargetVersion; dataVersion?: number },
    ) {
        const dataVersion = options?.dataVersion ?? (options?.minecraftVersion ? getMinecraftDataVersion(options.minecraftVersion) : AppConstants.DATA_VERSION);
        const bounds = blockMesh.getBounds();
        /*
        const sizeVector = bounds.getDimensions().add(1);

        const isTooBig = sizeVector.x > 48 && sizeVector.y > 48 && sizeVector.z > 48;
        if (isTooBig) {
            StatusHandler.warning(LOC('export.nbt_exporter_too_big'));
        }
        */

        const blockNameToIndex = new Map<string, number>();
        const palette: any = [];
        for (const block of blockMesh.getBlocks()) {
            const blockName = block.blockInfo.name;
            const namespaced = AppUtil.Text.namespaceBlock(blockName);
            if (!blockNameToIndex.has(blockName) && !blockNameToIndex.has(namespaced)) {
                const bracketIdx = blockName.indexOf('[');
                if (bracketIdx !== -1) {
                    const rawName = blockName.substring(0, bracketIdx);
                    const rawProps = blockName.substring(bracketIdx + 1, blockName.length - 1);
                    const propsCompound: any = {};
                    rawProps.split(',').forEach((pair) => {
                        const [k, v] = pair.split('=');
                        if (k && v) {
                            propsCompound[k.trim()] = {
                                type: TagType.String,
                                value: v.trim(),
                            };
                        }
                    });
                    palette.push({
                        Name: {
                            type: TagType.String,
                            value: AppUtil.Text.namespaceBlock(rawName),
                        },
                        Properties: {
                            type: TagType.Compound,
                            value: propsCompound,
                        },
                    });
                } else {
                    palette.push({
                        Name: {
                            type: TagType.String,
                            value: namespaced,
                        },
                    });
                }
                const idx = palette.length - 1;
                blockNameToIndex.set(blockName, idx);
                blockNameToIndex.set(namespaced, idx);
            }
        }

        const regions: TStructureRegion[] = [];

        for (let x = bounds.min.x; x <= bounds.max.x; x += 48) {
            for (let y = bounds.min.y; y <= bounds.max.y; y += 48) {
                for (let z = bounds.min.z; z <= bounds.max.z; z += 48) {
                    const buffer = this._processChunk(blockMesh, new Vector3(x, y, z), blockNameToIndex, palette, dataVersion);
                    regions.push({ content: buffer, name: `x${x - bounds.min.x}_y${y - bounds.min.y}_z${z - bounds.min.z}` });
                }
            }
        }

        const full_region_buffer = this._processChunk(blockMesh, 'doNotConstrain', blockNameToIndex, palette, dataVersion);
        regions.push({ content: full_region_buffer, name: `full` });
        

        const out: TStructureExport = {
            type: 'multiple',
            extension: '.nbt',
            regions: regions,
        };

        return out;
    }
}
