import path from 'path';

import ATLAS_BLOCKS from '../res/minecraft/atlases/blocks.atlas';
import { DEFAULT_TEXTURE_ATLAS_ID, resolveTextureAtlasId } from './asset_registry';
import { RGBA, RGBAUtil } from './colour';
import { AppTypes, AppUtil, TOptional, UV } from './util';
import { ASSERT } from './util/error_util';
import { AppPaths } from './util/path_util';

export type TAtlasBlockFace = {
    name: string,
    texcoord: UV,
    colour: RGBA,
    std: number,
}

export type TAtlasBlock = {
    name: string;
    colour: RGBA;
    faces: {
        up: TAtlasBlockFace,
        down: TAtlasBlockFace,
        north: TAtlasBlockFace,
        east: TAtlasBlockFace,
        south: TAtlasBlockFace,
        west: TAtlasBlockFace,
    };
}

interface IRawAtlasTexture {
    atlasColumn: number;
    atlasRow: number;
    colour: RGBA;
    std: number;
}

interface IRawAtlasFile {
    formatVersion: number;
    minecraftVersion?: string;
    atlasSize: number;
    blocks: Array<{
        name: string;
        colour: RGBA;
        faces: {
            up: string;
            down: string;
            north: string;
            east: string;
            south: string;
            west: string;
        };
    }>;
    textures: Record<string, IRawAtlasTexture>;
}

/**
 * Loads the unified Minecraft 26.4.1 block atlas generated from res/minecraft/assets.
 */
export class Atlas {
    public static ATLAS_NAME_REGEX: RegExp = /^[a-zA-Z0-9.\-]+$/;
    public static readonly DEFAULT_ATLAS_ID = DEFAULT_TEXTURE_ATLAS_ID;

    private _blocks: Map<AppTypes.TNamespacedBlockName, TAtlasBlock>;
    private _atlasSize: number;
    private _atlasName: string;
    private _minecraftVersion: string;

    private constructor(atlasName: string) {
        this._blocks = new Map<AppTypes.TNamespacedBlockName, TAtlasBlock>();
        this._atlasSize = 0;
        this._atlasName = atlasName;
        this._minecraftVersion = '26.4.1';
    }

    public getBlocks() {
        return this._blocks;
    }

    public getMinecraftVersion(): string {
        return this._minecraftVersion;
    }

    private static _cachedDefaultAtlas?: Atlas;

    public static load(atlasName: string = DEFAULT_TEXTURE_ATLAS_ID): TOptional<Atlas> {
        const resolvedName = resolveTextureAtlasId(atlasName);
        ASSERT(resolvedName === DEFAULT_TEXTURE_ATLAS_ID, `Unsupported texture atlas '${atlasName}'`);

        if (this._cachedDefaultAtlas) {
            return this._cachedDefaultAtlas;
        }

        const atlas = new Atlas(resolvedName);
        const atlasData = JSON.parse(ATLAS_BLOCKS) as IRawAtlasFile;

        ASSERT(
            atlasData.formatVersion === 4,
            `The '${resolvedName}' texture atlas uses an outdated format (v${atlasData.formatVersion}) and needs to be recreated`,
        );

        atlas._atlasSize = atlasData.atlasSize ?? 0;
        atlas._minecraftVersion = atlasData.minecraftVersion ?? '26.4.1';

        const getTextureUV = (name: string) => {
            const tex = atlasData.textures[name];
            return new UV(
                (3 * tex.atlasColumn + 1) / (atlas._atlasSize * 3),
                (3 * tex.atlasRow + 1) / (atlas._atlasSize * 3),
            );
        };

        if (Array.isArray(atlasData.blocks)) {
            for (const block of atlasData.blocks) {
                ASSERT(AppUtil.Text.isNamespacedBlock(block.name), 'Atlas block not namespaced');

                const atlasBlock: TAtlasBlock = {
                    name: block.name,
                    colour: block.colour,
                    faces: {
                        up: {
                            name: block.faces.up,
                            texcoord: getTextureUV(block.faces.up),
                            std: atlasData.textures[block.faces.up].std,
                            colour: atlasData.textures[block.faces.up].colour,
                        },
                        down: {
                            name: block.faces.down,
                            texcoord: getTextureUV(block.faces.down),
                            std: atlasData.textures[block.faces.down].std,
                            colour: atlasData.textures[block.faces.down].colour,
                        },
                        north: {
                            name: block.faces.north,
                            texcoord: getTextureUV(block.faces.north),
                            std: atlasData.textures[block.faces.north].std,
                            colour: atlasData.textures[block.faces.north].colour,
                        },
                        east: {
                            name: block.faces.east,
                            texcoord: getTextureUV(block.faces.east),
                            std: atlasData.textures[block.faces.east].std,
                            colour: atlasData.textures[block.faces.east].colour,
                        },
                        south: {
                            name: block.faces.south,
                            texcoord: getTextureUV(block.faces.south),
                            std: atlasData.textures[block.faces.south].std,
                            colour: atlasData.textures[block.faces.south].colour,
                        },
                        west: {
                            name: block.faces.west,
                            texcoord: getTextureUV(block.faces.west),
                            std: atlasData.textures[block.faces.west].std,
                            colour: atlasData.textures[block.faces.west].colour,
                        },
                    },
                };

                atlas._blocks.set(block.name, atlasBlock);
            }
        }

        this._cachedDefaultAtlas = atlas;
        return atlas;
    }

    public getAtlasSize(): number {
        return this._atlasSize;
    }

    public getAtlasTexturePath() {
        return path.join(AppPaths.Get.atlases, './blocks.png');
    }

    public hasBlock(blockName: AppTypes.TNamespacedBlockName): boolean {
        return this._blocks.has(blockName);
    }

    private static _cachedVanillaHexMap?: Map<string, string>;

    public static getVanillaColourHexMap(): Map<string, string> {
        if (this._cachedVanillaHexMap && this._cachedVanillaHexMap.size > 0) {
            return this._cachedVanillaHexMap;
        }
        const map = new Map<string, string>();
        try {
            const atlas = Atlas.load(DEFAULT_TEXTURE_ATLAS_ID);
            atlas?.getBlocks().forEach((block) => {
                map.set(block.name, RGBAUtil.toHexString(block.colour));
            });
        } catch {
            // Ignore in test environments with minimal atlas mocks
        }
        this._cachedVanillaHexMap = map;
        return map;
    }

    public static getVanillaAtlas(): TOptional<Atlas> {
        return Atlas.load(DEFAULT_TEXTURE_ATLAS_ID);
    }
}
