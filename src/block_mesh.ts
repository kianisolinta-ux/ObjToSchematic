import { PALETTE_ALL_RELEASE } from '../res/palettes/all';
import {
    isFlammableMinecraftBlock,
    PALETTE_FLAMMABLE,
    PALETTE_NON_FLAMMABLE,
    PALETTE_SLAB_STAIR_FLAMMABLE,
    PALETTE_SLAB_STAIR_NON_FLAMMABLE,
    TFlammabilityFilter,
} from '../res/palettes/flammability';
import { Atlas } from './atlas';
import { AtlasPalette, EFaceVisibility, TBlockCollection } from './block_assigner';
import { BlockInfo } from './block_atlas';
import { filterBlockNamesByMaterialStyle } from './block_styles';
import { Bounds } from './bounds';
import { ChunkedBufferGenerator, TBlockMeshBufferDescription } from './buffer';
import { RGBA, RGBA_255, RGBAUtil } from './colour';
import { ciede2000Distance, computeLuminanceStretchParams, PaletteLuminanceRemap, remapVoxelLuminance, selectSpatialCoherentCandidate } from './colour_algorithms';
import { applyColourGrading, getAtkinsonOffsets, huePreserveDistance } from './colour_styles';
import { AppRuntimeConstants } from './constants';
import { computeToneBandThresholds } from './dichrome_thresholds';
import { Ditherer } from './dither';
import { BlockMeshLighting } from './lighting';
import { LOC } from './localiser';
import { IEntityRenderRecord } from './mc_entities_render';
import { filterBlockNamesForMinecraftVersion, getMinecraftVersionFromAtlasId } from './minecraft_versions';
import {
    buildMonochromeStateLookup,
    DEFAULT_MONOCHROME_SETTINGS,
    evaluateVoxelMonochromeWhite,
    generateMonochromePatternData,
    IMonochromeAssignSnapshot,
} from './monochrome_patterns';
import { Palette } from './palette';
import {
    colourToOklabTriple,
    computePolychromeLogOffsets,
    computePolychromeSigma,
    extractPolychromeWeights,
    OklabTriple,
    selectPolychromeBlockIndex,
} from './polychrome_assigner';
import { ProgressManager } from './progress';
import {
    buildSlabStairFamilies,
    formatStairBlockName,
    getAllOpaqueFullAtlasBlocks,
    getCanonicalMaskForShape,
    isSlabOrStairBlockName,
    IStairNeighborInfo,
    OCTANT_MASK_FULL,
    parseStairState,
    pickBestMinecraftFacingForStairMask,
    resolveMinecraftStairShape,
    selectBestSlabStairBlock,
    SLAB_STAIR_ALGORITHM,
    TStairFacing,
    TStairHalf,
} from './slab_stair';
import { canReplaceInFilterPass, computeEdgeAwareDiffusionFactor, pickBestRetainedBlock, selectRetainedBlockNamesForCap } from './smart_replace';
import { StatusHandler } from './status';
import { AppUtil, ColourSpace, TOptional } from './util';
import { ASSERT } from './util/error_util';
import { LOGF } from './util/log_util';
import { TBlockSelectionAlgorithm } from './util/type_util';
import { Vector3 } from './vector';
import { encodeVoxelKey } from './voxel_edit_engine';
import { Voxel, VoxelMesh } from './voxel_mesh';
import { AssignParams, ReplaceBlockParams, TAssignInspectMeta, TBlockInspectChunkEntry, TReplaceScope } from './worker_types';

interface Block {
    voxel: Voxel;
    blockInfo: BlockInfo;
}

interface GrassLikeBlock {
    hash: number;
    voxelColour: RGBA_255;
    exactFloatColour?: RGBA;
    errWeight: number;
    faceVisibility: EFaceVisibility;
    isFallableBlocked: boolean;
}

export type FallableBehaviour = 'replace-falling' | 'replace-fallable' | 'place-string' | 'do-nothing';

export interface BlockMeshParams {
    textureAtlas: Atlas,
    blockPalette: Palette,
    colourSpace: ColourSpace,
    fallable: FallableBehaviour,
}

export class BlockMesh {
    private _blocksUsed: Set<string>;
    private _blocks: Map<number, Block>;
    //private _blocks: Block[];
    private _voxelMesh: VoxelMesh;
    private _atlas: Atlas;
    private _lighting: BlockMeshLighting;
    private _undoHistory: Array<Map<number, BlockInfo>> = [];
    private _luminanceRemap: PaletteLuminanceRemap | null = null;
    private _assignMeta?: TAssignInspectMeta;
    private _blockAssignMeta: Map<number, {
        faceVisibility: number;
        isFallableBlocked: boolean;
        isGrassBlocked: boolean;
    }> = new Map();
    public experimentalShowHeatmap?: boolean;
    public experimentalHasLighting?: boolean;
    public experimentalUseMcExtraModels?: boolean;
    public experimentalEntities?: ReadonlyArray<IEntityRenderRecord>;

    public static createFromVoxelMesh(voxelMesh: VoxelMesh, blockMeshParams: AssignParams.Input) {
        const blockMesh = new BlockMesh(voxelMesh);
        blockMesh._assignBlocks(blockMeshParams);

        //blockMesh._calculateLighting(blockMeshParams.lightThreshold);
        if (blockMeshParams.calculateLighting) {
            blockMesh._lighting.init();
            blockMesh._lighting.addSunLightValues();
            blockMesh._lighting.addEmissiveBlocks();
            blockMesh._lighting.addLightToDarkness(
                blockMeshParams.lightThreshold,
                blockMeshParams.lightingPlacement,
                blockMeshParams.lightingScope,
                blockMeshParams.lightingLightBlock,
            );
            blockMesh._lighting.dumpInfo();
        }

        return blockMesh;
    }

    public createFilteredBlockView(predicate: (blockName: string) => boolean): BlockMesh {
        const filtered = new BlockMesh(this._voxelMesh);
        filtered._atlas = this._atlas;
        filtered._lighting = this._lighting;
        filtered._assignMeta = this._assignMeta;
        filtered._blockAssignMeta = this._blockAssignMeta;
        filtered.experimentalShowHeatmap = this.experimentalShowHeatmap;
        filtered.experimentalHasLighting = this.experimentalHasLighting;
        this._blocks.forEach((block, key) => {
            if (predicate(block.blockInfo.name)) {
                filtered._blocks.set(key, block);
                filtered._blocksUsed.add(block.blockInfo.name);
            }
        });
        return filtered;
    }

    public static createFromBlockRecords(
        records: ReadonlyArray<{ x: number; y: number; z: number; blockName: string }>,
        textureAtlas: string = 'vanilla',
        entities?: ReadonlyArray<IEntityRenderRecord>,
    ): BlockMesh {
        const loadedAtlas = Atlas.load(textureAtlas) ?? Atlas.load('vanilla') ?? Atlas.getVanillaAtlas();
        ASSERT(loadedAtlas !== undefined, 'Could not load texture atlas for imported blocks');
        const atlasBlocks = loadedAtlas.getBlocks();
        const fallbackInfo = (
            atlasBlocks.get('minecraft:stone') ??
            atlasBlocks.values().next().value
        ) as BlockInfo;
        ASSERT(fallbackInfo !== undefined, 'Texture atlas contains no blocks');

        const VISUAL_FALLBACKS: Record<string, string> = {
            'minecraft:grass_block': 'minecraft:moss_block',
            'minecraft:water': 'minecraft:light_blue_stained_glass',
            'minecraft:bubble_column': 'minecraft:light_blue_stained_glass',
            'minecraft:lava': 'minecraft:orange_concrete',
            'minecraft:snow': 'minecraft:snow_block',
            'minecraft:dirt_path': 'minecraft:coarse_dirt',
            'minecraft:farmland': 'minecraft:dirt',
            'minecraft:cherry_leaves': 'minecraft:pink_wool',
            'minecraft:short_grass': 'minecraft:moss_block',
            'minecraft:tall_grass': 'minecraft:moss_block',
            'minecraft:fern': 'minecraft:green_concrete',
            'minecraft:large_fern': 'minecraft:green_concrete',
            'minecraft:sugar_cane': 'minecraft:lime_concrete',
            'minecraft:bamboo': 'minecraft:lime_concrete',
            'minecraft:bamboo_sapling': 'minecraft:lime_concrete',
            'minecraft:cactus': 'minecraft:green_concrete',
            'minecraft:wheat': 'minecraft:yellow_wool',
            'minecraft:carrots': 'minecraft:lime_concrete',
            'minecraft:potatoes': 'minecraft:lime_concrete',
            'minecraft:beetroots': 'minecraft:green_concrete',
            'minecraft:sweet_berry_bush': 'minecraft:green_concrete',
            'minecraft:vine': 'minecraft:green_concrete',
            'minecraft:lily_pad': 'minecraft:green_concrete',
            'minecraft:kelp': 'minecraft:green_concrete',
            'minecraft:kelp_plant': 'minecraft:green_concrete',
            'minecraft:seagrass': 'minecraft:green_concrete',
            'minecraft:tall_seagrass': 'minecraft:green_concrete',
            'minecraft:chest': 'minecraft:oak_planks',
            'minecraft:trapped_chest': 'minecraft:oak_planks',
            'minecraft:ender_chest': 'minecraft:obsidian',
            'minecraft:furnace': 'minecraft:stone_bricks',
            'minecraft:hopper': 'minecraft:iron_block',
            'minecraft:spawner': 'minecraft:iron_block',
            'minecraft:torch': 'minecraft:glowstone',
            'minecraft:wall_torch': 'minecraft:glowstone',
            'minecraft:lantern': 'minecraft:glowstone',
            'minecraft:soul_lantern': 'minecraft:cyan_concrete',
            'minecraft:redstone_wire': 'minecraft:red_concrete',
            'minecraft:poppy': 'minecraft:red_wool',
            'minecraft:dandelion': 'minecraft:yellow_wool',
        };

        const SHAPE_SUFFIXES = [
            '_wall_hanging_sign',
            '_hanging_sign',
            '_pressure_plate',
            '_fence_gate',
            '_wall_sign',
            '_trapdoor',
            '_button',
            '_stairs',
            '_fence',
            '_slab',
            '_wall',
            '_door',
            '_sign',
            '_bed',
        ];

        const tryResolveProxy = (baseName: string): BlockInfo | undefined => {
            const direct = VISUAL_FALLBACKS[baseName];
            if (direct) {
                return atlasBlocks.get(direct);
            }
            if (baseName.endsWith('_leaves')) {
                return atlasBlocks.get('minecraft:green_concrete');
            }
            if (baseName.endsWith('_bed')) {
                const wool = baseName.replace(/_bed$/, '_wool');
                return atlasBlocks.get(wool) ?? atlasBlocks.get('minecraft:red_wool');
            }
            for (let s = 0; s < SHAPE_SUFFIXES.length; ++s) {
                const suffix = SHAPE_SUFFIXES[s];
                if (baseName.endsWith(suffix)) {
                    const stem = baseName.slice(0, -suffix.length);
                    return (
                        atlasBlocks.get(stem) ??
                        atlasBlocks.get(`${stem}_planks`) ??
                        atlasBlocks.get(`${stem}s`) ??
                        atlasBlocks.get(`${stem}_block`)
                    );
                }
            }
            return undefined;
        };

        const blockInfoCache = new Map<string, BlockInfo>();
        const resolveBlockInfo = (rawName: string): BlockInfo => {
            const cached = blockInfoCache.get(rawName);
            if (cached !== undefined) {
                return cached;
            }
            const trimmed = rawName.trim();
            const nsFull = AppUtil.Text.namespaceBlock(trimmed);
            const exact = atlasBlocks.get(nsFull) ?? atlasBlocks.get(trimmed);
            let resolved: BlockInfo;
            if (exact) {
                resolved = {
                    name: nsFull,
                    colour: exact.colour,
                    faces: exact.faces,
                };
            } else {
                const bracketIdx = nsFull.indexOf('[');
                const baseName = bracketIdx !== -1 ? nsFull.substring(0, bracketIdx) : nsFull;
                const baseInfo = atlasBlocks.get(baseName);
                if (baseInfo) {
                    resolved = {
                        name: nsFull,
                        colour: baseInfo.colour,
                        faces: baseInfo.faces,
                    };
                } else {
                    const proxyInfo = tryResolveProxy(baseName);
                    if (proxyInfo) {
                        resolved = {
                            name: nsFull,
                            colour: proxyInfo.colour,
                            faces: proxyInfo.faces,
                        };
                    } else {
                        resolved = {
                            name: nsFull,
                            colour: fallbackInfo.colour,
                            faces: fallbackInfo.faces,
                        };
                    }
                }
            }
            blockInfoCache.set(rawName, resolved);
            return resolved;
        };

        const voxelMesh = new VoxelMesh({
            voxelOverlapRule: 'first',
            enableAmbientOcclusion: false,
        });
        const resolvedEntries = new Array<{ x: number; y: number; z: number; blockInfo: BlockInfo }>(records.length);
        const voxelRecords = new Array<{ x: number; y: number; z: number; colour: RGBA }>(records.length);

        for (let i = 0; i < records.length; ++i) {
            const rec = records[i];
            const gx = Math.round(rec.x);
            const gy = Math.round(rec.y);
            const gz = Math.round(rec.z);
            const blockInfo = resolveBlockInfo(rec.blockName);
            voxelRecords[i] = { x: gx, y: gy, z: gz, colour: blockInfo.colour };
            resolvedEntries[i] = { x: gx, y: gy, z: gz, blockInfo };
        }

        voxelMesh.loadSavedVoxels(voxelRecords);
        const blockMesh = new BlockMesh(voxelMesh);
        blockMesh._atlas = loadedAtlas;

        for (let i = 0; i < resolvedEntries.length; ++i) {
            const entry = resolvedEntries[i];
            const voxel = voxelMesh.getVoxelAtCoords(entry.x, entry.y, entry.z);
            if (!voxel) continue;
            blockMesh._blocks.set(VoxelMesh.hashCoords(entry.x, entry.y, entry.z), {
                voxel,
                blockInfo: entry.blockInfo,
            });
            blockMesh._blocksUsed.add(entry.blockInfo.name);
        }

        blockMesh.experimentalUseMcExtraModels = true;
        if (entities && entities.length > 0) {
            blockMesh.experimentalEntities = entities;
        }
        return blockMesh;
    }

    private constructor(voxelMesh: VoxelMesh) {
        this._blocksUsed = new Set();
        this._blocks = new Map();
        this._voxelMesh = voxelMesh;
        this._atlas = Atlas.getVanillaAtlas()!;
        this._lighting = new BlockMeshLighting(this);
        this._undoHistory = [];
    }

    public cloneWithOverrides(options: {
        blockOverrides?: Map<number, BlockInfo>;
        voxelMeshOverride?: VoxelMesh;
        contextualAveragingOverride?: boolean;
        experimentalShowHeatmap?: boolean;
        experimentalHasLighting?: boolean;
    } = {}): BlockMesh {
        const nextVoxelMesh = options.voxelMeshOverride ?? this._voxelMesh;
        const clone = new BlockMesh(nextVoxelMesh);
        clone._atlas = this._atlas;
        clone._lighting = this._lighting.cloneForOwner(clone);
        clone._luminanceRemap = this._luminanceRemap;
        clone.experimentalShowHeatmap = options.experimentalShowHeatmap ?? this.experimentalShowHeatmap;
        clone.experimentalHasLighting = options.experimentalHasLighting ?? this.experimentalHasLighting;

        if (this._assignMeta) {
            clone._assignMeta = {
                ...this._assignMeta,
                activePalette: this._assignMeta.activePalette.slice(),
                ...(options.contextualAveragingOverride !== undefined ? { contextualAveraging: options.contextualAveragingOverride } : {}),
            };
        } else if (options.contextualAveragingOverride !== undefined) {
            clone._assignMeta = {
                algorithm: 'ciede2000',
                dithering: 'off',
                errorWeight: 0.2,
                contextualAveraging: options.contextualAveragingOverride,
                fallable: 'do-nothing',
                resolution: 8,
                materialFilter: 'all',
                blockFilter: false,
                maxBlockTypes: 0,
                calculateLighting: Boolean(this.experimentalHasLighting),
                hasColourGrading: false,
                activePalette: [],
            };
        }

        this._blockAssignMeta.forEach((meta, hash) => {
            clone._blockAssignMeta.set(hash, { ...meta });
        });

        this._blocks.forEach((entry, hash) => {
            const overrideInfo = options.blockOverrides?.get(hash);
            const blockInfo = overrideInfo ? {
                name: overrideInfo.name,
                colour: overrideInfo.colour,
                faces: overrideInfo.faces,
            } : entry.blockInfo;

            let targetVoxel = entry.voxel;
            if (options.voxelMeshOverride) {
                const extVoxel = options.voxelMeshOverride.getVoxelAt(entry.voxel.position);
                if (extVoxel) {
                    targetVoxel = extVoxel;
                }
            }

            clone._blocks.set(hash, {
                voxel: targetVoxel,
                blockInfo,
            });
            clone._blocksUsed.add(blockInfo.name);
        });

        return clone;
    }

    private _getEffectiveVoxelColour(voxel: Voxel): RGBA {
        return voxel.colour;
    }

    public getTargetVoxelColour(voxel: Voxel): RGBA {
        return this._getEffectiveVoxelColour(voxel);
    }

    private _getAdjustedVoxelColour(voxel: Voxel, blockMeshParams: AssignParams.Input): RGBA {
        const baseColour = this._getEffectiveVoxelColour(voxel);
        const adjusted = applyColourGrading(baseColour, {
            brightnessOffset: blockMeshParams.brightnessOffset,
            saturationOffset: blockMeshParams.saturationOffset,
            contrastOffset: blockMeshParams.contrastOffset,
            temperatureOffset: blockMeshParams.temperatureOffset,
            colourStyle: blockMeshParams.colourStyle,
            colourStyleStrength: blockMeshParams.colourStyleStrength,
        });
        if (this._luminanceRemap) {
            return remapVoxelLuminance(adjusted, this._luminanceRemap);
        }
        return adjusted;
    }

    /**
     * Before we turn a voxel into a block we have the opportunity to alter the voxel's colour.
     * This is where the colour accuracy bands colours together and where dithering is calculated.
     */
    private _getFinalVoxelColour(voxel: Voxel, blockMeshParams: AssignParams.Input) {
        const voxelColour = this._getAdjustedVoxelColour(voxel, blockMeshParams);

        const binnedColour = RGBAUtil.bin(voxelColour, blockMeshParams.resolution);

        const ditheredColour: RGBA_255 = RGBAUtil.copy255(binnedColour);
        switch (blockMeshParams.dithering) {
            case 'off':
            case 'error-diffusion':
            case 'atkinson': {
                break;
            }
            case 'random': {
                Ditherer.ditherRandom(ditheredColour, blockMeshParams.ditheringMagnitude);
                break;
            }
            case 'ordered': {
                Ditherer.ditherOrdered(ditheredColour, voxel.position, blockMeshParams.ditheringMagnitude);
                break;
            }
        }

        return ditheredColour;
    }

    private _assignMonochromePatternBlocks(
        blockMeshParams: AssignParams.Input,
        orderedBlocks: BlockInfo[],
    ) {
        ASSERT(orderedBlocks.length >= 2, 'Monochrome requires at least two blocks');
        const voxels = this._voxelMesh.getVoxels();
        const blackBlock = orderedBlocks[0];
        const whiteBlock = orderedBlocks[orderedBlocks.length - 1];
        const precomputedLookup = blockMeshParams.dichromeMonochromeData ?
            buildMonochromeStateLookup(
                blockMeshParams.dichromeMonochromeData.coords,
                blockMeshParams.dichromeMonochromeData.states,
            ) :
            undefined;
        const monoSnapshot: IMonochromeAssignSnapshot = blockMeshParams.dichromeMonochromeSettings ?? {
            ...DEFAULT_MONOCHROME_SETTINGS,
            patternBytes: Array.from(generateMonochromePatternData(DEFAULT_MONOCHROME_SETTINGS.patternId)),
            patternSize: 64,
            patternNearest: false,
            patternDefaultTilePx: 6,
            use3DNoise: false,
        };
        const rawBounds = this._voxelMesh.getBounds();
        const voxelBounds = {
            minX: rawBounds.min.x,
            minY: rawBounds.min.y,
            minZ: rawBounds.min.z,
            maxX: rawBounds.max.x,
            maxY: rawBounds.max.y,
            maxZ: rawBounds.max.z,
        };

        const taskHandle = ProgressManager.Get.start('Assigning');
        this._blocks.clear();
        this._blocksUsed.clear();

        for (let voxelIndex = 0; voxelIndex < voxels.length; ++voxelIndex) {
            ProgressManager.Get.progress(taskHandle, voxelIndex / Math.max(1, voxels.length));
            const voxel = voxels[voxelIndex];
            const key = encodeVoxelKey(
                Math.round(voxel.position.x),
                Math.round(voxel.position.y),
                Math.round(voxel.position.z),
            );
            const precomputedState = precomputedLookup?.get(key);
            let isWhite: boolean;
            if (precomputedState !== undefined) {
                isWhite = precomputedState === 1;
            } else {
                const effCol = this._getEffectiveVoxelColour(voxel);
                isWhite = evaluateVoxelMonochromeWhite(
                    voxel.position.x,
                    voxel.position.y,
                    voxel.position.z,
                    effCol.r,
                    effCol.g,
                    effCol.b,
                    voxelBounds,
                    monoSnapshot,
                );
            }
            const blockInfo = isWhite ? whiteBlock : blackBlock;
            this._blocks.set(voxel.position.hash(), {
                voxel: voxel,
                blockInfo: blockInfo,
            });
            this._blocksUsed.add(blockInfo.name);
        }

        ProgressManager.Get.end(taskHandle);
    }

    private _assignDichromeBlocks(
        blockMeshParams: AssignParams.Input,
        orderedBlocks: BlockInfo[],
    ) {
        ASSERT(orderedBlocks.length >= 2, 'Dichrome requires at least two blocks');
        if (
            blockMeshParams.dichromeMonochromeMode &&
            (blockMeshParams.dichromeMonochromeData || blockMeshParams.dichromeMonochromeSettings)
        ) {
            this._assignMonochromePatternBlocks(blockMeshParams, orderedBlocks);
            return;
        }

        const voxels = this._voxelMesh.getVoxels();

        const getTone = (voxel: Voxel): number => {
            const hasGrading = (blockMeshParams.brightnessOffset ?? 0) !== 0 ||
                (blockMeshParams.contrastOffset ?? 0) !== 0 ||
                (blockMeshParams.colourStyle && blockMeshParams.colourStyle !== 'none');
            if (!hasGrading) {
                return voxel.dichromeValue;
            }
            const adj = applyColourGrading(voxel.colour, {
                brightnessOffset: blockMeshParams.brightnessOffset,
                contrastOffset: blockMeshParams.contrastOffset,
                colourStyle: blockMeshParams.colourStyle,
                colourStyleStrength: blockMeshParams.colourStyleStrength,
            });
            return Math.max(0.0, Math.min(1.0, RGBAUtil.toLab(adj)[0] / 100.0));
        };

        const tones = new Array<number>(voxels.length);
        let minTone = Infinity;
        let maxTone = -Infinity;
        for (let i = 0; i < voxels.length; ++i) {
            const tone = getTone(voxels[i]);
            tones[i] = tone;
            if (tone < minTone) minTone = tone;
            if (tone > maxTone) maxTone = tone;
        }
        const uniformThresholds = BlockMesh._getDichromeThresholds(
            minTone,
            maxTone,
            blockMeshParams.dichromeToneBias ?? 0,
            orderedBlocks.length,
        );
        const thresholdMode = blockMeshParams.dichromeThresholdMode ?? 'uniform';
        const hasCustomPercentages =
            typeof blockMeshParams.dichromeToneBias === 'object' &&
            blockMeshParams.dichromeToneBias !== null &&
            'percentages' in blockMeshParams.dichromeToneBias;
        const thresholds = hasCustomPercentages ?
            uniformThresholds :
            computeToneBandThresholds(
                tones,
                orderedBlocks.length,
                minTone,
                maxTone,
                thresholdMode,
                uniformThresholds,
            );
        const taskHandle = ProgressManager.Get.start('Assigning');

        this._blocks.clear();
        this._blocksUsed.clear();

        for (let voxelIndex = 0; voxelIndex < voxels.length; ++voxelIndex) {
            ProgressManager.Get.progress(taskHandle, voxelIndex / Math.max(1, voxels.length));
            const voxel = voxels[voxelIndex];
            const tone = tones[voxelIndex];

            // In order of increasing tone, assign the first matching bucket
            let blockIndex = orderedBlocks.length - 1;
            for (let t = 0; t < thresholds.length; ++t) {
                if (tone < thresholds[t]) {
                    blockIndex = t;
                    break;
                }
            }
            const blockInfo = orderedBlocks[blockIndex];

            this._blocks.set(voxel.position.hash(), {
                voxel: voxel,
                blockInfo: blockInfo,
            });
            this._blocksUsed.add(blockInfo.name);
        }

        ProgressManager.Get.end(taskHandle);
    }

    /**
     * Dedicated 3D serpentine Oklab error-diffusion algorithm across 2..N chosen blocks.
     * Produces smooth volumetric tone/colour transitions with zero 2D projection seams.
     */
    private _assignDichromeDitherBlocks(
        blockMeshParams: AssignParams.Input,
        selectedBlocks: BlockInfo[],
    ) {
        ASSERT(selectedBlocks.length >= 2, '3D Dither requires at least two blocks');
        const voxels = this._voxelMesh.getVoxels();
        const baseOklabs: OklabTriple[] = selectedBlocks.map((blk) => colourToOklabTriple(blk.colour));
        const baseStds: number[] = selectedBlocks.map((blk) => (blk.faces?.up as { std?: number } | undefined)?.std ?? 0);
        const sigma = computePolychromeSigma(baseOklabs);
        const weights = extractPolychromeWeights(blockMeshParams.dichromeToneBias, selectedBlocks.length);
        const logOffsets = computePolychromeLogOffsets(weights, sigma);

        // Sort serpentine along Y -> Z -> X so error flows evenly across the 3D surface
        const ordered = voxels.slice().sort((a, b) => {
            if (a.position.y !== b.position.y) return a.position.y - b.position.y;
            if (a.position.z !== b.position.z) return a.position.z - b.position.z;
            const serp = ((a.position.y + a.position.z) & 1) === 0 ? 1 : -1;
            return (a.position.x - b.position.x) * serp;
        });

        const diffStrength = Math.max(0.1, Math.min(1.0, (blockMeshParams.ditheringMagnitude ?? 48) / 64));
        const errMap = new Map<number, [number, number, number]>();
        const hasGrading =
            (blockMeshParams.brightnessOffset ?? 0) !== 0 ||
            (blockMeshParams.saturationOffset ?? 0) !== 0 ||
            (blockMeshParams.contrastOffset ?? 0) !== 0 ||
            (blockMeshParams.temperatureOffset ?? 0) !== 0 ||
            (blockMeshParams.colourStyle !== undefined && blockMeshParams.colourStyle !== 'none');

        const taskHandle = ProgressManager.Get.start('Assigning');
        this._blocks.clear();
        this._blocksUsed.clear();

        for (let i = 0; i < ordered.length; ++i) {
            ProgressManager.Get.progress(taskHandle, i / Math.max(1, ordered.length));
            const voxel = ordered[i];
            const baseCol = hasGrading ?
                applyColourGrading(this._getEffectiveVoxelColour(voxel), {
                    brightnessOffset: blockMeshParams.brightnessOffset,
                    saturationOffset: blockMeshParams.saturationOffset,
                    contrastOffset: blockMeshParams.contrastOffset,
                    temperatureOffset: blockMeshParams.temperatureOffset,
                    colourStyle: blockMeshParams.colourStyle,
                    colourStyleStrength: blockMeshParams.colourStyleStrength,
                }) :
                this._getEffectiveVoxelColour(voxel);

            const key = encodeVoxelKey(
                Math.round(voxel.position.x),
                Math.round(voxel.position.y),
                Math.round(voxel.position.z),
            );
            const acc = errMap.get(key);
            const target: RGBA = acc ?
                {
                    r: Math.max(0, Math.min(1, baseCol.r + acc[0])),
                    g: Math.max(0, Math.min(1, baseCol.g + acc[1])),
                    b: Math.max(0, Math.min(1, baseCol.b + acc[2])),
                    a: baseCol.a,
                } :
                baseCol;
            if (acc) errMap.delete(key);

            const targetLab = colourToOklabTriple(target);
            const bestIdx = selectPolychromeBlockIndex(targetLab, baseOklabs, logOffsets, baseStds);
            const chosen = selectedBlocks[bestIdx];

            this._blocks.set(voxel.position.hash(), {
                voxel: voxel,
                blockInfo: chosen,
            });
            this._blocksUsed.add(chosen.name);

            // Distribute quantization error to 5 forward 3D neighbors (scaled by diffStrength)
            const er = (target.r - chosen.colour.r) * diffStrength;
            const eg = (target.g - chosen.colour.g) * diffStrength;
            const eb = (target.b - chosen.colour.b) * diffStrength;
            if (Math.abs(er) + Math.abs(eg) + Math.abs(eb) < 1e-4) {
                continue;
            }
            const vx = Math.round(voxel.position.x);
            const vy = Math.round(voxel.position.y);
            const vz = Math.round(voxel.position.z);
            const dirX = ((vy + vz) & 1) === 0 ? 1 : -1;

            const spread = (dx: number, dy: number, dz: number, w: number) => {
                const nk = encodeVoxelKey(vx + dx, vy + dy, vz + dz);
                const prev = errMap.get(nk);
                if (prev) {
                    prev[0] = Math.max(-0.6, Math.min(0.6, prev[0] + er * w));
                    prev[1] = Math.max(-0.6, Math.min(0.6, prev[1] + eg * w));
                    prev[2] = Math.max(-0.6, Math.min(0.6, prev[2] + eb * w));
                } else {
                    errMap.set(nk, [
                        Math.max(-0.6, Math.min(0.6, er * w)),
                        Math.max(-0.6, Math.min(0.6, eg * w)),
                        Math.max(-0.6, Math.min(0.6, eb * w)),
                    ]);
                }
            };
            spread(dirX, 0, 0, 5 / 16);
            spread(0, 0, 1, 3 / 16);
            spread(dirX, 0, 1, 2 / 16);
            spread(-dirX, 0, 1, 2 / 16);
            spread(0, 1, 0, 4 / 16);
        }

        ProgressManager.Get.end(taskHandle);
    }

    private _assignPolychromeBlocks(
        blockMeshParams: AssignParams.Input,
        selectedBlocks: BlockInfo[],
    ) {
        ASSERT(selectedBlocks.length >= 2, 'Polychrome requires at least two blocks');
        const voxels = this._voxelMesh.getVoxels();

        // Precompute base Oklab colour for each selected block to calibrate spacing & fallback
        const baseOklabs: OklabTriple[] = selectedBlocks.map((blk) => colourToOklabTriple(blk.colour));
        const baseStds: number[] = selectedBlocks.map((blk) => (blk.faces?.up as { std?: number } | undefined)?.std ?? 0);
        const sigma = computePolychromeSigma(baseOklabs);
        const weights = extractPolychromeWeights(blockMeshParams.dichromeToneBias, selectedBlocks.length);
        const logOffsets = computePolychromeLogOffsets(weights, sigma);

        // Cache contextual face Oklab + std per (faceVisibility 0..63) to stay O(1) per voxel
        const contextCache = new Map<number, { oklabs: OklabTriple[]; stds: number[] }>();
        const getContextForVisibility = (faceVisibility: EFaceVisibility) => {
            const key = faceVisibility as number;
            let cached = contextCache.get(key);
            if (cached) {
                return cached;
            }
            if (faceVisibility === EFaceVisibility.None) {
                cached = { oklabs: baseOklabs, stds: baseStds };
                contextCache.set(key, cached);
                return cached;
            }
            const oklabs: OklabTriple[] = [];
            const stds: number[] = [];
            for (let i = 0; i < selectedBlocks.length; ++i) {
                const blockData = selectedBlocks[i];
                if (blockData.faces) {
                    const ctx = AtlasPalette.getContextualFaceAverage(blockData as any, faceVisibility);
                    oklabs.push(colourToOklabTriple(ctx.colour));
                    stds.push(ctx.std + ctx.faceVariance * 0.5);
                } else {
                    oklabs.push(baseOklabs[i]);
                    stds.push(baseStds[i]);
                }
            }
            cached = { oklabs, stds };
            contextCache.set(key, cached);
            return cached;
        };

        const hasGrading = (blockMeshParams.brightnessOffset ?? 0) !== 0 ||
            (blockMeshParams.saturationOffset ?? 0) !== 0 ||
            (blockMeshParams.contrastOffset ?? 0) !== 0 ||
            (blockMeshParams.temperatureOffset ?? 0) !== 0 ||
            (blockMeshParams.colourStyle !== undefined && blockMeshParams.colourStyle !== 'none');

        const taskHandle = ProgressManager.Get.start('Assigning');
        this._blocks.clear();
        this._blocksUsed.clear();

        for (let voxelIndex = 0; voxelIndex < voxels.length; ++voxelIndex) {
            ProgressManager.Get.progress(taskHandle, voxelIndex / Math.max(1, voxels.length));
            const voxel = voxels[voxelIndex];
            const effectiveColour = this._getEffectiveVoxelColour(voxel);
            const voxelColour = hasGrading ?
                applyColourGrading(effectiveColour, {
                    brightnessOffset: blockMeshParams.brightnessOffset,
                    saturationOffset: blockMeshParams.saturationOffset,
                    contrastOffset: blockMeshParams.contrastOffset,
                    temperatureOffset: blockMeshParams.temperatureOffset,
                    colourStyle: blockMeshParams.colourStyle,
                    colourStyleStrength: blockMeshParams.colourStyleStrength,
                }) :
                effectiveColour;

            const voxelOklab = colourToOklabTriple(voxelColour);
            const faceVisibility = this._voxelMesh.getFaceVisibility(voxel.position);
            const ctx = getContextForVisibility(faceVisibility);

            const blockIndex = selectPolychromeBlockIndex(
                voxelOklab,
                ctx.oklabs,
                logOffsets,
                ctx.stds,
            );
            const blockInfo = selectedBlocks[blockIndex];

            this._blocks.set(voxel.position.hash(), {
                voxel: voxel,
                blockInfo: blockInfo,
            });
            this._blockAssignMeta.set(voxel.position.hash(), {
                faceVisibility,
                isFallableBlocked: false,
                isGrassBlocked: false,
            });
            this._blocksUsed.add(blockInfo.name);
        }

        ProgressManager.Get.end(taskHandle);
    }

    private static _getDichromeThresholds(
        minTone: number,
        maxTone: number,
        toneBias: number | { x: number, y: number } | { percentages: number[] } | undefined,
        numBlocks: number,
    ): number[] {
        ASSERT(numBlocks >= 2, 'Dichrome requires at least two blocks');
        const range = Math.max(0, maxTone - minTone);
        const endpointPadding = Math.max(range * 1e-6, 1e-9);

        // Check for radial / per-tone distribution configuration
        if (typeof toneBias === 'object' && toneBias !== null && 'percentages' in toneBias && Array.isArray((toneBias as any).percentages)) {
            const rawPercentages = (toneBias as any).percentages as number[];
            const fractions: number[] = [];
            let total = 0;
            for (let i = 0; i < numBlocks; ++i) {
                const p = Math.max(0, rawPercentages[i] ?? (100 / numBlocks));
                fractions.push(p);
                total += p;
            }
            if (total <= 0) total = 1;

            const thresholds: number[] = [];
            let cumulative = 0;
            for (let i = 0; i < numBlocks - 1; ++i) {
                cumulative += fractions[i] / total;
                const clamped = Math.max(0, Math.min(1, cumulative));
                thresholds.push(minTone - endpointPadding + clamped * (range + 2 * endpointPadding));
            }
            return thresholds;
        }

        let biasX = 0;
        let biasY = 0;
        if (typeof toneBias === 'number') {
            biasX = toneBias;
        } else if (typeof toneBias === 'object' && toneBias !== null) {
            biasX = typeof (toneBias as any).x === 'number' ? (toneBias as any).x : 0;
            biasY = typeof (toneBias as any).y === 'number' ? (toneBias as any).y : 0;
        }

        const biasNormX = Math.max(-1, Math.min(1, biasX / 100));
        const biasNormY = Math.max(-1, Math.min(1, biasY / 100));
        // Gamma curve for contrast / midtone spread:
        // Y > 0: contrasts extremes (thresholds pull toward center 0.5)
        // Y < 0: expands midtones (thresholds push toward 0 and 1)
        const gamma = Math.pow(2.0, -biasNormY);

        const thresholds: number[] = [];
        for (let i = 1; i < numBlocks; ++i) {
            const base = i / numBlocks;
            // 1. Shift by horizontal bias
            const s0 = biasNormX >= 0 ?
                base + (1 - base) * biasNormX :
                base * (1 + biasNormX);
            const clamped0 = Math.max(0, Math.min(1, s0));

            // 2. Modulate by vertical curve (gamma curve centered at 0.5)
            let s: number;
            if (clamped0 <= 0) {
                s = 0;
            } else if (clamped0 >= 1) {
                s = 1;
            } else if (biasNormY === 0) {
                s = clamped0;
            } else if (clamped0 < 0.5) {
                s = 0.5 * Math.pow(2.0 * clamped0, gamma);
            } else {
                s = 1.0 - 0.5 * Math.pow(2.0 * (1.0 - clamped0), gamma);
            }

            const clamped = Math.max(0, Math.min(1, s));
            thresholds.push(minTone - endpointPadding + clamped * (range + 2 * endpointPadding));
        }
        return thresholds;
    }

    private static _getDichromeThreshold(
        minTone: number,
        maxTone: number,
        toneBias: number | { x: number, y: number } | undefined,
    ): number {
        return BlockMesh._getDichromeThresholds(minTone, maxTone, toneBias, 2)[0];
    }

    private static _getDichromeBlockPair(blocks: BlockInfo[]): { darkBlock: BlockInfo, lightBlock: BlockInfo } {
        ASSERT(blocks.length >= 2, 'Dichrome requires at least two selected palette blocks');
        return { darkBlock: blocks[0], lightBlock: blocks[blocks.length - 1] };
    }

    private static _areExactBlockSetsEqual(a: readonly string[], b: readonly string[]): boolean {
        if (a.length !== b.length) {
            return false;
        }
        const setB = new Set(b);
        for (let i = 0; i < a.length; ++i) {
            if (!setB.has(a[i])) {
                return false;
            }
        }
        return true;
    }

    private _assignSlabStairBlocks(blockMeshParams: AssignParams.Input) {
        const materialFilter = blockMeshParams.materialFilter ?? 'all';
        const rawPalette = blockMeshParams.blockPalette;

        // Infer flammability filter if the caller passed one of the built-in flammable /
        // non-flammable palettes without explicitly passing flammabilityFilter.
        let flammabilityFilter: TFlammabilityFilter = blockMeshParams.flammabilityFilter ?? 'all';
        if (flammabilityFilter === 'all' && rawPalette.length > 0) {
            if (
                BlockMesh._areExactBlockSetsEqual(rawPalette, PALETTE_SLAB_STAIR_FLAMMABLE) ||
                BlockMesh._areExactBlockSetsEqual(rawPalette, PALETTE_FLAMMABLE)
            ) {
                flammabilityFilter = 'flammable';
            } else if (
                BlockMesh._areExactBlockSetsEqual(rawPalette, PALETTE_SLAB_STAIR_NON_FLAMMABLE) ||
                BlockMesh._areExactBlockSetsEqual(rawPalette, PALETTE_NON_FLAMMABLE)
            ) {
                flammabilityFilter = 'non-flammable';
            }
        }

        // Treat the default full palette (PALETTE_ALL_RELEASE or empty) and the 2 built-in
        // flammability presets as "all matching atlas blocks" so newer Minecraft 26.4.1
        // slab/stair families (cherry, bamboo, resin, cinnabar, sulfur, tuff, calcite,
        // packed ice, pale oak, poplar, snow bricks, wool slabs/stairs) are not dropped.
        const isDefaultFullPalette =
            rawPalette.length === 0 ||
            rawPalette.length >= PALETTE_ALL_RELEASE.length - 5 ||
            flammabilityFilter !== 'all';

        const targetVersion = getMinecraftVersionFromAtlasId(blockMeshParams.textureAtlas);
        let allowedNames: string[] | undefined;
        if (isDefaultFullPalette) {
            let pool = filterBlockNamesForMinecraftVersion(
                getAllOpaqueFullAtlasBlocks(this._atlas).map((b) => b.name),
                targetVersion,
            );
            if (flammabilityFilter === 'flammable') {
                pool = pool.filter(isFlammableMinecraftBlock);
            } else if (flammabilityFilter === 'non-flammable') {
                pool = pool.filter((name) => !isFlammableMinecraftBlock(name));
            }
            if (materialFilter !== 'all') {
                allowedNames = filterBlockNamesByMaterialStyle(pool, materialFilter);
            } else if (flammabilityFilter !== 'all' || targetVersion !== '26.4.1') {
                allowedNames = pool;
            } else {
                allowedNames = undefined;
            }
        } else {
            allowedNames = filterBlockNamesForMinecraftVersion(
                filterBlockNamesByMaterialStyle(rawPalette, materialFilter),
                targetVersion,
            );
        }

        const familiesRaw = buildSlabStairFamilies(this._atlas, allowedNames);
        const families = flammabilityFilter === 'flammable' ?
            familiesRaw.filter((f) => isFlammableMinecraftBlock(f.key)) :
            flammabilityFilter === 'non-flammable' ?
                familiesRaw.filter((f) => !isFlammableMinecraftBlock(f.key)) :
                familiesRaw;
        ASSERT(families.length > 0, 'No slab/stair material families are available in the texture atlas');
        const fallbackRaw = getAllOpaqueFullAtlasBlocks(this._atlas, allowedNames);
        const fallbackFullBlocks = flammabilityFilter === 'flammable' ?
            fallbackRaw.filter((b) => isFlammableMinecraftBlock(b.name)) :
            flammabilityFilter === 'non-flammable' ?
                fallbackRaw.filter((b) => !isFlammableMinecraftBlock(b.name)) :
                fallbackRaw;
        const familyKeySet = new Set<string>(families.map((f) => f.key));

        this._assignMeta = {
            algorithm: SLAB_STAIR_ALGORITHM,
            dithering: 'off',
            errorWeight: 0,
            contextualAveraging: blockMeshParams.contextualAveraging,
            fallable: 'do-nothing',
            resolution: blockMeshParams.resolution,
            materialFilter,
            blockFilter: false,
            maxBlockTypes: 0,
            calculateLighting: blockMeshParams.calculateLighting,
            hasColourGrading:
                (blockMeshParams.brightnessOffset ?? 0) !== 0 ||
                (blockMeshParams.saturationOffset ?? 0) !== 0 ||
                (blockMeshParams.contrastOffset ?? 0) !== 0 ||
                (blockMeshParams.temperatureOffset ?? 0) !== 0 ||
                (blockMeshParams.colourStyle !== undefined && blockMeshParams.colourStyle !== 'none'),
            activePalette: fallbackFullBlocks.length > 0 ?
                fallbackFullBlocks.map((b) => b.name) :
                families.map((f) => f.key),
        };
        this._blockAssignMeta.clear();

        const voxels = this._voxelMesh.getVoxels();
        const taskHandle = ProgressManager.Get.start('Assigning');
        const hasGrading = this._assignMeta.hasColourGrading;
        const contextualAveraging = blockMeshParams.contextualAveraging;

        interface IPlacedStairCell {
            hash: number;
            x: number;
            y: number;
            z: number;
            baseId: string;
            facing: TStairFacing;
            half: TStairHalf;
            subMask: number;
            initialName: string;
        }
        const stairCells: IPlacedStairCell[] = [];
        const stairByHash = new Map<number, IPlacedStairCell>();

        for (let i = 0; i < voxels.length; ++i) {
            if ((i & 511) === 0) {
                ProgressManager.Get.progress(taskHandle, i / Math.max(1, voxels.length));
            }
            const voxel = voxels[i];
            const baseColour = this._getEffectiveVoxelColour(voxel);
            const targetColour = hasGrading ? applyColourGrading(baseColour, {
                brightnessOffset: blockMeshParams.brightnessOffset,
                saturationOffset: blockMeshParams.saturationOffset,
                contrastOffset: blockMeshParams.contrastOffset,
                temperatureOffset: blockMeshParams.temperatureOffset,
                colourStyle: blockMeshParams.colourStyle,
                colourStyleStrength: blockMeshParams.colourStyleStrength,
            }) : baseColour;

            const faceVisibility = contextualAveraging ?
                this._voxelMesh.getFaceVisibility(voxel.position) :
                0;
            const subMask = this._voxelMesh.getSubVoxelMaskAt(voxel.position) ?? OCTANT_MASK_FULL;
            const picked = selectBestSlabStairBlock(targetColour, subMask, families, {
                contextualAveraging,
                faceVisibility,
                fallbackFullBlocks,
                familyKeySet,
                fullFallbackCohesionBonus: 2.0,
            });

            const blockInfo: BlockInfo = {
                name: picked.blockName,
                colour: picked.blockInfo.colour,
                faces: picked.blockInfo.faces,
            };

            const hash = voxel.position.hash();
            this._blocks.set(hash, {
                voxel,
                blockInfo,
            });
            this._blocksUsed.add(blockInfo.name);
            this._blockAssignMeta.set(hash, {
                faceVisibility,
                isFallableBlocked: false,
                isGrassBlocked: false,
            });

            if (picked.shape.kind === 'stair') {
                const parsed = parseStairState(picked.blockName);
                if (parsed) {
                    const cell: IPlacedStairCell = {
                        hash,
                        x: voxel.position.x,
                        y: voxel.position.y,
                        z: voxel.position.z,
                        baseId: parsed.baseId,
                        facing: parsed.facing,
                        half: parsed.half,
                        subMask,
                        initialName: picked.blockName,
                    };
                    stairCells.push(cell);
                    stairByHash.set(VoxelMesh.hashCoords(voxel.position.x, voxel.position.y, voxel.position.z), cell);
                }
            }
        }

        // Pass 2: Enforce real Minecraft Java Edition stair auto-connecting rules.
        // Every corner mask (inner/outer) is symmetric between two (facing, shape) pairs;
        // try all 4 facings on cells whose current Minecraft-resolved shape does not yet
        // match their raw 8-bit octant mask, then finalize every stair's exact legal shape
        // so isolated stairs stay straight, same-facing side rows stay straight, and corners
        // chain accurately off straight or already-turned same-half neighbors.
        if (stairCells.length > 0) {
            const getStairAt = (nx: number, ny: number, nz: number): IStairNeighborInfo | undefined =>
                stairByHash.get(VoxelMesh.hashCoords(nx, ny, nz));

            for (let pass = 0; pass < 2; ++pass) {
                let changedFacing = false;
                for (let i = 0; i < stairCells.length; ++i) {
                    const cell = stairCells[i];
                    const currentShape = resolveMinecraftStairShape(
                        cell.x,
                        cell.y,
                        cell.z,
                        cell.facing,
                        cell.half,
                        getStairAt,
                    );
                    const currentMask = getCanonicalMaskForShape('stair', cell.facing, cell.half, currentShape);
                    if (currentMask === (cell.subMask & 0xff)) {
                        continue;
                    }
                    const best = pickBestMinecraftFacingForStairMask(
                        cell.subMask,
                        cell.x,
                        cell.y,
                        cell.z,
                        cell.half,
                        cell.facing,
                        getStairAt,
                    );
                    if (best.facing !== cell.facing) {
                        cell.facing = best.facing;
                        changedFacing = true;
                    }
                }
                if (!changedFacing) {
                    break;
                }
            }

            let anyNameChanged = false;
            for (let i = 0; i < stairCells.length; ++i) {
                const cell = stairCells[i];
                const finalShape = resolveMinecraftStairShape(
                    cell.x,
                    cell.y,
                    cell.z,
                    cell.facing,
                    cell.half,
                    getStairAt,
                );
                const finalName = formatStairBlockName(cell.baseId, cell.facing, cell.half, finalShape);
                if (finalName !== cell.initialName) {
                    const placed = this._blocks.get(cell.hash);
                    if (placed) {
                        placed.blockInfo.name = finalName;
                        anyNameChanged = true;
                    }
                }
            }

            if (anyNameChanged) {
                this._blocksUsed.clear();
                this._blocks.forEach((placed) => {
                    this._blocksUsed.add(placed.blockInfo.name);
                });
            }
        }

        ProgressManager.Get.end(taskHandle);
    }

    private _assignBlocks(blockMeshParams: AssignParams.Input) {
        const hasSubVoxels = typeof this._voxelMesh.hasSubVoxelData === 'function' && this._voxelMesh.hasSubVoxelData();
        const isSlabStairAlgo = blockMeshParams.blockSelectionAlgorithm === SLAB_STAIR_ALGORITHM;
        ASSERT(
            hasSubVoxels === isSlabStairAlgo,
            isSlabStairAlgo ?
                'Slab/stair block selection requires the slab-stair voxeliser.' :
                'Slab/stair voxel meshes only support the slab-stair block selection algorithm.',
        );

        const isMultiBlockWeighted =
            blockMeshParams.blockSelectionAlgorithm === 'dichrome' ||
            blockMeshParams.blockSelectionAlgorithm === 'monochrome' ||
            blockMeshParams.blockSelectionAlgorithm === 'dichrome-dither' ||
            blockMeshParams.blockSelectionAlgorithm === 'polychrome';
        const atlas = Atlas.load(
            isMultiBlockWeighted ?
                'vanilla' :
                blockMeshParams.textureAtlas,
        );
        ASSERT(atlas !== undefined, 'Could not load atlas');
        this._atlas = atlas;

        if (isSlabStairAlgo) {
            this._assignSlabStairBlocks(blockMeshParams);
            return;
        }

        const hasColourGrading =
            (blockMeshParams.brightnessOffset ?? 0) !== 0 ||
            (blockMeshParams.saturationOffset ?? 0) !== 0 ||
            (blockMeshParams.contrastOffset ?? 0) !== 0 ||
            (blockMeshParams.temperatureOffset ?? 0) !== 0 ||
            (blockMeshParams.colourStyle !== undefined && blockMeshParams.colourStyle !== 'none');

        if (isMultiBlockWeighted) {
            ASSERT(blockMeshParams.blockPalette.length >= 2, 'Requires at least two selected palette blocks');
            const selectedBlocks = blockMeshParams.blockPalette.map((blockName) => {
                const namespacedBlock = AppUtil.Text.namespaceBlock(blockName);
                const block = atlas.getBlocks().get(namespacedBlock);
                ASSERT(block !== undefined, `Selected block is unavailable in the texture atlas: ${namespacedBlock}`);
                return block as BlockInfo;
            });
            this._assignMeta = {
                algorithm: blockMeshParams.blockSelectionAlgorithm,
                dithering: blockMeshParams.blockSelectionAlgorithm === 'dichrome-dither' ? 'error-diffusion' : 'off',
                errorWeight: 0,
                contextualAveraging: blockMeshParams.contextualAveraging,
                fallable: 'do-nothing',
                resolution: blockMeshParams.resolution,
                materialFilter: blockMeshParams.materialFilter ?? 'all',
                blockFilter: false,
                maxBlockTypes: 0,
                calculateLighting: blockMeshParams.calculateLighting,
                hasColourGrading,
                activePalette: selectedBlocks.map((b) => b.name),
            };
            this._blockAssignMeta.clear();
            if (blockMeshParams.blockSelectionAlgorithm === 'polychrome') {
                this._assignPolychromeBlocks(blockMeshParams, selectedBlocks);
            } else if (blockMeshParams.blockSelectionAlgorithm === 'monochrome') {
                this._assignMonochromePatternBlocks(blockMeshParams, selectedBlocks);
            } else if (blockMeshParams.blockSelectionAlgorithm === 'dichrome-dither') {
                this._assignDichromeDitherBlocks(blockMeshParams, selectedBlocks);
            } else {
                this._assignDichromeBlocks(blockMeshParams, selectedBlocks);
            }
            return;
        }

        const targetVersion = getMinecraftVersionFromAtlasId(blockMeshParams.textureAtlas);
        const palette = Palette.create();
        const rawPaletteBlocks = blockMeshParams.blockPalette.length === 0 ?
            PALETTE_ALL_RELEASE :
            blockMeshParams.blockPalette;
        const materialFilteredBlocks = filterBlockNamesForMinecraftVersion(
            filterBlockNamesByMaterialStyle(
                rawPaletteBlocks,
                blockMeshParams.materialFilter ?? 'all',
            ),
            targetVersion,
        );
        palette.add(materialFilteredBlocks);
        ASSERT(palette !== undefined, 'Could not load palette');

        this._assignMeta = {
            algorithm: blockMeshParams.blockSelectionAlgorithm,
            dithering: blockMeshParams.dithering,
            errorWeight: blockMeshParams.errorWeight,
            contextualAveraging: blockMeshParams.contextualAveraging,
            fallable: blockMeshParams.fallable,
            resolution: blockMeshParams.resolution,
            materialFilter: blockMeshParams.materialFilter ?? 'all',
            blockFilter: blockMeshParams.blockFilter,
            maxBlockTypes: blockMeshParams.maxBlockTypes ?? 0,
            calculateLighting: blockMeshParams.calculateLighting,
            hasColourGrading,
            activePalette: materialFilteredBlocks.slice(),
        };
        this._blockAssignMeta.clear();

        const atlasPalette = new AtlasPalette(atlas, palette);
        const allBlockCollection = atlasPalette.createBlockCollection([]);
        const nonFallableBlockCollection = atlasPalette.createBlockCollection(Array.from(AppRuntimeConstants.Get.FALLABLE_BLOCKS));
        const nonGrassLikeBlockCollection = atlasPalette.createBlockCollection(Array.from(AppRuntimeConstants.Get.GRASS_LIKE_BLOCKS));
        const nonGrassAndFallableBlockCollection = atlasPalette.createBlockCollection([
            ...Array.from(AppRuntimeConstants.Get.GRASS_LIKE_BLOCKS),
            ...Array.from(AppRuntimeConstants.Get.FALLABLE_BLOCKS),
        ]);
        const voxels = this._voxelMesh.getVoxels();

        this._luminanceRemap = null;
        if (blockMeshParams.blockSelectionAlgorithm === 'palette-quantized') {
            const rawColours = voxels.map((v) => applyColourGrading(this._getEffectiveVoxelColour(v), {
                brightnessOffset: blockMeshParams.brightnessOffset,
                saturationOffset: blockMeshParams.saturationOffset,
                contrastOffset: blockMeshParams.contrastOffset,
                temperatureOffset: blockMeshParams.temperatureOffset,
                colourStyle: blockMeshParams.colourStyle,
                colourStyleStrength: blockMeshParams.colourStyleStrength,
            }));
            const paletteColours = Array.from(allBlockCollection.blocks.values()).map((blk) => blk.colour);
            this._luminanceRemap = computeLuminanceStretchParams(rawColours, paletteColours, 0.65);
        }

        let countFalling = 0;
        const taskHandle = ProgressManager.Get.start('Assigning');
        const useAtkinson = blockMeshParams.dithering === 'atkinson';
        const useErrorDiffusion = blockMeshParams.dithering === 'error-diffusion' || useAtkinson;
        const useExactFloatColour =
            !useErrorDiffusion &&
            blockMeshParams.dithering === 'off' &&
            blockMeshParams.resolution >= 255 &&
            this._luminanceRemap === null &&
            !blockMeshParams.blockFilter;

        const orderedVoxels = useErrorDiffusion ?
            voxels.slice().sort((a, b) => {
                if (a.position.y !== b.position.y) return a.position.y - b.position.y;
                if (a.position.z !== b.position.z) return a.position.z - b.position.z;
                const serpentine = ((a.position.y + a.position.z) & 1) === 0 ? 1 : -1;
                return (a.position.x - b.position.x) * serpentine;
            }) :
            voxels;

        const diffusionErrors = useErrorDiffusion ? new Map<number, [number, number, number]>() : undefined;
        const diffusionStrength = Math.max(0, Math.min(1, (blockMeshParams.ditheringMagnitude ?? 32) / 64));

        const applyErrorDiffusion = (voxel: Voxel, baseColour: RGBA_255, faceVisibility: EFaceVisibility): { block: BlockInfo; targetColour: RGBA_255 } => {
            const hash = voxel.position.hash();
            const targetColour = RGBAUtil.copy255(baseColour);
            const accErr = diffusionErrors?.get(hash);
            if (accErr) {
                targetColour.r = Math.round(Math.max(0, Math.min(255, targetColour.r + accErr[0])));
                targetColour.g = Math.round(Math.max(0, Math.min(255, targetColour.g + accErr[1])));
                targetColour.b = Math.round(Math.max(0, Math.min(255, targetColour.b + accErr[2])));
                diffusionErrors!.delete(hash);
            }

            let chosen = atlasPalette.getBlock(
                targetColour,
                allBlockCollection,
                faceVisibility,
                blockMeshParams.errorWeight,
                blockMeshParams.blockSelectionAlgorithm,
                undefined,
                blockMeshParams.contextualAveraging,
            );

            const isBlockFallable = AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(chosen.name);
            const isBlockSupported = this._voxelMesh.isVoxelAt(Vector3.add(voxel.position, new Vector3(0, -1, 0)));
            const shouldReplaceBlock =
                (blockMeshParams.fallable === 'replace-fallable' && isBlockFallable) ||
                (blockMeshParams.fallable === 'replace-falling' && isBlockFallable && !isBlockSupported);
            if (shouldReplaceBlock) {
                chosen = atlasPalette.getBlock(
                    targetColour,
                    nonFallableBlockCollection,
                    faceVisibility,
                    blockMeshParams.errorWeight,
                    blockMeshParams.blockSelectionAlgorithm,
                    undefined,
                    blockMeshParams.contextualAveraging,
                );
            }

            const matchedColour = blockMeshParams.contextualAveraging ?
                AtlasPalette.getContextualFaceColour(chosen, faceVisibility) :
                chosen.colour;
            const errR = Math.max(-48, Math.min(48, (targetColour.r - matchedColour.r * 255) * diffusionStrength));
            const errG = Math.max(-48, Math.min(48, (targetColour.g - matchedColour.g * 255) * diffusionStrength));
            const errB = Math.max(-48, Math.min(48, (targetColour.b - matchedColour.b * 255) * diffusionStrength));
            const baseFloatColour = RGBAUtil.fromRGBA255(baseColour);

            const dirX: 1 | -1 = ((voxel.position.y + voxel.position.z) & 1) === 0 ? 1 : -1;
            const pushErr = (nx: number, ny: number, nz: number, weight: number) => {
                const nPos = new Vector3(nx, ny, nz);
                const nVoxel = this._voxelMesh.getVoxelAt(nPos);
                if (!nVoxel) {
                    return;
                }
                const nFloatColour = this._getAdjustedVoxelColour(nVoxel, blockMeshParams);
                const edgeFactor = computeEdgeAwareDiffusionFactor(baseFloatColour, nFloatColour);
                const scaledWeight = weight * edgeFactor;
                const nHash = nPos.hash();
                const prev = diffusionErrors!.get(nHash) ?? [0, 0, 0];
                diffusionErrors!.set(nHash, [
                    Math.max(-48, Math.min(48, prev[0] + errR * scaledWeight)),
                    Math.max(-48, Math.min(48, prev[1] + errG * scaledWeight)),
                    Math.max(-48, Math.min(48, prev[2] + errB * scaledWeight)),
                ]);
            };

            if (useAtkinson) {
                const atkinsonOffsets = getAtkinsonOffsets(dirX);
                for (let k = 0; k < atkinsonOffsets.length; ++k) {
                    const off = atkinsonOffsets[k];
                    pushErr(voxel.position.x + off.dx, voxel.position.y + off.dy, voxel.position.z + off.dz, off.weight);
                }
            } else {
                pushErr(voxel.position.x + dirX, voxel.position.y, voxel.position.z, 7 / 16);
                pushErr(voxel.position.x, voxel.position.y, voxel.position.z + 1, 5 / 16);
                pushErr(voxel.position.x, voxel.position.y + 1, voxel.position.z, 4 / 16);
            }

            return { block: chosen, targetColour };
        };

        if (blockMeshParams.blockFilter) {
            // STEP 1: Filter phase (clean initial model first before dithering)
            for (let voxelIndex = 0; voxelIndex < voxels.length; ++voxelIndex) {
                ProgressManager.Get.progress(taskHandle, (voxelIndex / voxels.length) * 0.4);
                const voxel = voxels[voxelIndex];
                const voxelColour = this._getAdjustedVoxelColour(voxel, blockMeshParams);
                const binnedColour = RGBAUtil.bin(voxelColour, blockMeshParams.resolution);
                const baseColour255: RGBA_255 = RGBAUtil.copy255(binnedColour);
                const faceVisibility = blockMeshParams.contextualAveraging ?
                    this._voxelMesh.getFaceVisibility(voxel.position) :
                    VoxelMesh.getFullFaceVisibility();
                const block = atlasPalette.getBlock(
                    baseColour255,
                    allBlockCollection,
                    faceVisibility,
                    blockMeshParams.errorWeight,
                    blockMeshParams.blockSelectionAlgorithm,
                    undefined,
                    blockMeshParams.contextualAveraging,
                );

                this._blocks.set(voxel.position.hash(), {
                    voxel: voxel,
                    blockInfo: block,
                });
                this._blocksUsed.add(block.name);
            }

            // Apply spatial filter on the initial un-dithered model to consolidate similar shades and accentuate contours
            this._filterSimilarBlocks(
                blockMeshParams.blockSelectionAlgorithm,
                blockMeshParams.blockFilterThreshold,
                blockMeshParams.fallable,
            );

            // STEP 2: Dithering and remaining parameters layered on top of the filtered result
            const grassLikeBlocksBuffer: GrassLikeBlock[] = [];
            this._blocksUsed.clear();

            for (let voxelIndex = 0; voxelIndex < orderedVoxels.length; ++voxelIndex) {
                ProgressManager.Get.progress(taskHandle, 0.4 + (voxelIndex / orderedVoxels.length) * 0.6);
                const voxel = orderedVoxels[voxelIndex];
                const hash = voxel.position.hash();
                const currentBlock = this._blocks.get(hash);
                ASSERT(currentBlock !== undefined);

                let finalBlock = currentBlock.blockInfo;
                const faceVisibility = blockMeshParams.contextualAveraging ?
                    this._voxelMesh.getFaceVisibility(voxel.position) :
                    VoxelMesh.getFullFaceVisibility();

                const step2BaseColour = blockMeshParams.contextualAveraging ?
                    AtlasPalette.getContextualFaceColour(finalBlock, faceVisibility) :
                    finalBlock.colour;
                let finalColour = RGBAUtil.toRGBA255(step2BaseColour);
                if (useErrorDiffusion) {
                    const diffused = applyErrorDiffusion(voxel, finalColour, faceVisibility);
                    finalBlock = diffused.block;
                    finalColour = diffused.targetColour;
                } else if (blockMeshParams.dithering !== 'off') {
                    if (blockMeshParams.dithering === 'random') {
                        Ditherer.ditherRandom(finalColour, blockMeshParams.ditheringMagnitude);
                    } else if (blockMeshParams.dithering === 'ordered') {
                        Ditherer.ditherOrdered(finalColour, voxel.position, blockMeshParams.ditheringMagnitude);
                    }
                    finalBlock = atlasPalette.getBlock(
                        finalColour,
                        allBlockCollection,
                        faceVisibility,
                        blockMeshParams.errorWeight,
                        blockMeshParams.blockSelectionAlgorithm,
                        undefined,
                        blockMeshParams.contextualAveraging,
                    );
                }

                const isBlockFallable = AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(finalBlock.name);
                const isBlockSupported = this._voxelMesh.isVoxelAt(Vector3.add(voxel.position, new Vector3(0, -1, 0)));
                const isFallableBlocked =
                    blockMeshParams.fallable === 'replace-fallable' ||
                    (blockMeshParams.fallable === 'replace-falling' && !isBlockSupported);

                if (isBlockFallable && !isBlockSupported) {
                    ++countFalling;
                }

                const shouldReplaceBlock = isFallableBlocked && isBlockFallable;

                if (!useErrorDiffusion && shouldReplaceBlock) {
                    finalBlock = atlasPalette.getBlock(
                        finalColour,
                        nonFallableBlockCollection,
                        faceVisibility,
                        blockMeshParams.errorWeight,
                        blockMeshParams.blockSelectionAlgorithm,
                        undefined,
                        blockMeshParams.contextualAveraging,
                    );
                }

                this._blockAssignMeta.set(hash, {
                    faceVisibility: blockMeshParams.contextualAveraging ? faceVisibility : 0,
                    isFallableBlocked,
                    isGrassBlocked: false,
                });

                if (AppRuntimeConstants.Get.GRASS_LIKE_BLOCKS.has(finalBlock.name)) {
                    grassLikeBlocksBuffer.push({
                        hash: hash,
                        voxelColour: finalColour,
                        errWeight: blockMeshParams.errorWeight,
                        faceVisibility: faceVisibility,
                        isFallableBlocked,
                    });
                }

                currentBlock.blockInfo = finalBlock;
                this._blocksUsed.add(finalBlock.name);
            }

            if (grassLikeBlocksBuffer.length > 0) {
                for (let index = 0; index < grassLikeBlocksBuffer.length; index++) {
                    const examined = grassLikeBlocksBuffer[index];
                    const examinedBlock = this._blocks.get(examined.hash);
                    ASSERT(examinedBlock, 'Missing examined block');

                    const topBlockPosition = Vector3.add(examinedBlock.voxel.position, new Vector3(0, 1, 0));
                    const topBlock = this._blocks.get(topBlockPosition.hash());
                    if (topBlock !== undefined) {
                        if (!AppRuntimeConstants.Get.TRANSPARENT_BLOCKS.has(topBlock.blockInfo.name)) {
                            const replacementCollection = examined.isFallableBlocked ?
                                nonGrassAndFallableBlockCollection :
                                nonGrassLikeBlockCollection;
                            const block = atlasPalette.getBlock(
                                examined.voxelColour,
                                replacementCollection,
                                examined.faceVisibility,
                                examined.errWeight,
                                blockMeshParams.blockSelectionAlgorithm,
                                undefined,
                                blockMeshParams.contextualAveraging,
                            );
                            examinedBlock.blockInfo = block;
                            this._blocks.set(examined.hash, examinedBlock);
                            this._blocksUsed.add(block.name);
                            const prevMeta = this._blockAssignMeta.get(examined.hash);
                            if (prevMeta) {
                                prevMeta.isGrassBlocked = true;
                            }
                        }
                    }
                }
            }
        } else {
            // Standard assignment without filter
            const grassLikeBlocksBuffer: GrassLikeBlock[] = [];
            for (let voxelIndex = 0; voxelIndex < orderedVoxels.length; ++voxelIndex) {
                ProgressManager.Get.progress(taskHandle, voxelIndex / orderedVoxels.length);

                const voxel = orderedVoxels[voxelIndex];
                const hash = voxel.position.hash();
                const faceVisibility = blockMeshParams.contextualAveraging ?
                    this._voxelMesh.getFaceVisibility(voxel.position) :
                    VoxelMesh.getFullFaceVisibility();

                let voxelColour: RGBA_255;
                let exactFloatColour: RGBA | undefined;
                let block: BlockInfo;
                if (useErrorDiffusion) {
                    const base = RGBAUtil.copy255(RGBAUtil.bin(this._getAdjustedVoxelColour(voxel, blockMeshParams), blockMeshParams.resolution));
                    const diffused = applyErrorDiffusion(voxel, base, faceVisibility);
                    block = diffused.block;
                    voxelColour = diffused.targetColour;
                } else {
                    const adjusted = this._getAdjustedVoxelColour(voxel, blockMeshParams);
                    exactFloatColour = useExactFloatColour ? adjusted : undefined;
                    voxelColour = this._getFinalVoxelColour(voxel, blockMeshParams);
                    block = atlasPalette.getBlock(
                        voxelColour,
                        allBlockCollection,
                        faceVisibility,
                        blockMeshParams.errorWeight,
                        blockMeshParams.blockSelectionAlgorithm,
                        exactFloatColour,
                        blockMeshParams.contextualAveraging,
                    );
                }

                const isBlockFallable = AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(block.name);
                const isBlockSupported = this._voxelMesh.isVoxelAt(Vector3.add(voxel.position, new Vector3(0, -1, 0)));
                const isFallableBlocked =
                    blockMeshParams.fallable === 'replace-fallable' ||
                    (blockMeshParams.fallable === 'replace-falling' && !isBlockSupported);

                if (isBlockFallable && !isBlockSupported) {
                    ++countFalling;
                }

                const shouldReplaceBlock = isFallableBlocked && isBlockFallable;

                if (!useErrorDiffusion && shouldReplaceBlock) {
                    block = atlasPalette.getBlock(
                        voxelColour,
                        nonFallableBlockCollection,
                        faceVisibility,
                        blockMeshParams.errorWeight,
                        blockMeshParams.blockSelectionAlgorithm,
                        exactFloatColour,
                        blockMeshParams.contextualAveraging,
                    );
                }

                this._blockAssignMeta.set(hash, {
                    faceVisibility: blockMeshParams.contextualAveraging ? faceVisibility : 0,
                    isFallableBlocked,
                    isGrassBlocked: false,
                });

                if (AppRuntimeConstants.Get.GRASS_LIKE_BLOCKS.has(block.name)) {
                    grassLikeBlocksBuffer.push({
                        hash,
                        voxelColour: voxelColour,
                        exactFloatColour,
                        errWeight: blockMeshParams.errorWeight,
                        faceVisibility: faceVisibility,
                        isFallableBlocked,
                    });
                }

                this._blocks.set(hash, {
                    voxel: voxel,
                    blockInfo: block,
                });
                this._blocksUsed.add(block.name);
            }

            if (grassLikeBlocksBuffer.length > 0) {
                for (let index = 0; index < grassLikeBlocksBuffer.length; index++) {
                    ProgressManager.Get.progress(taskHandle, index / grassLikeBlocksBuffer.length);
                    const examined = grassLikeBlocksBuffer[index];
                    const examinedBlock = this._blocks.get(examined.hash);
                    ASSERT(examinedBlock, 'Missing examined block');

                    const topBlockPosition = Vector3.add(examinedBlock.voxel.position, new Vector3(0, 1, 0));
                    const topBlock = this._blocks.get(topBlockPosition.hash());
                    if (topBlock !== undefined) {
                        if (!AppRuntimeConstants.Get.TRANSPARENT_BLOCKS.has(topBlock.blockInfo.name)) {
                            const replacementCollection = examined.isFallableBlocked ?
                                nonGrassAndFallableBlockCollection :
                                nonGrassLikeBlockCollection;
                            const block = atlasPalette.getBlock(
                                examined.voxelColour,
                                replacementCollection,
                                examined.faceVisibility,
                                examined.errWeight,
                                blockMeshParams.blockSelectionAlgorithm,
                                examined.exactFloatColour,
                                blockMeshParams.contextualAveraging,
                            );
                            examinedBlock.blockInfo = block;
                            this._blocks.set(examined.hash, examinedBlock);
                            this._blocksUsed.add(block.name);
                            const prevMeta = this._blockAssignMeta.get(examined.hash);
                            if (prevMeta) {
                                prevMeta.isGrassBlocked = true;
                            }
                        }
                    }
                }
            }
        }
        ProgressManager.Get.end(taskHandle);

        if (blockMeshParams.blockSelectionAlgorithm === 'spatial-coherent') {
            this._refineSpatiallyCoherent(
                atlasPalette,
                allBlockCollection,
                nonFallableBlockCollection,
                blockMeshParams,
            );
        }

        if (blockMeshParams.blockSelectionAlgorithm === 'character-statue') {
            const pruneResult = this._pruneRareOutlierBlocks(blockMeshParams.fallable, blockMeshParams);
            if (pruneResult.prunedTypes > 0) {
                StatusHandler.info(LOC('assign.pruned_rare_blocks', {
                    types: pruneResult.prunedTypes,
                    blocks: pruneResult.prunedBlocks,
                }));
            }
        }

        const maxTypes = blockMeshParams.maxBlockTypes ?? 0;
        if (maxTypes >= 2) {
            const capResult = this._capMaxBlockTypes(maxTypes, blockMeshParams.fallable, blockMeshParams);
            if (capResult.reducedTypes > 0) {
                StatusHandler.info(LOC('assign.capped_block_types', {
                    cap: capResult.keptTypes,
                    merged: capResult.replacedBlocks,
                    removed: capResult.reducedTypes,
                }));
            }
        }

        if (blockMeshParams.fallable === 'do-nothing' && countFalling > 0) {
            StatusHandler.warning(LOC('assign.falling_blocks', { count: countFalling }));
        }
    }

    private _capMaxBlockTypes(
        maxTypes: number,
        fallable: FallableBehaviour,
        blockMeshParams: AssignParams.Input,
    ): { keptTypes: number; reducedTypes: number; replacedBlocks: number } {
        const counts = new Map<string, number>();
        const sampleInfos = new Map<string, BlockInfo>();
        const sampleColours = new Map<string, RGBA>();

        this._blocks.forEach((b) => {
            const name = b.blockInfo.name;
            counts.set(name, (counts.get(name) ?? 0) + 1);
            if (!sampleInfos.has(name)) {
                sampleInfos.set(name, b.blockInfo);
                sampleColours.set(name, b.blockInfo.colour);
            }
        });

        if (counts.size <= maxTypes) {
            return { keptTypes: counts.size, reducedTypes: 0, replacedBlocks: 0 };
        }

        const retainedNames = selectRetainedBlockNamesForCap(counts, sampleColours, maxTypes);
        const retainedInfos: BlockInfo[] = [];
        retainedNames.forEach((name) => {
            const info = sampleInfos.get(name);
            if (info) retainedInfos.push(info);
        });
        if (retainedInfos.length === 0) {
            return { keptTypes: counts.size, reducedTypes: 0, replacedBlocks: 0 };
        }

        const nonFallableRetained = retainedInfos.filter((b) => !AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(b.name));
        const offsets = [
            new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0), new Vector3(0, -1, 0),
            new Vector3(0, 0, 1), new Vector3(0, 0, -1),
        ];

        let replacedBlocks = 0;
        this._blocks.forEach((entry) => {
            if (retainedNames.has(entry.blockInfo.name)) {
                return;
            }

            const pos = entry.voxel.position;
            const neighborCounts = new Map<string, number>();
            for (const offset of offsets) {
                const neighbor = this._blocks.get(Vector3.add(pos, offset).hash());
                if (neighbor && retainedNames.has(neighbor.blockInfo.name)) {
                    const nName = neighbor.blockInfo.name;
                    neighborCounts.set(nName, (neighborCounts.get(nName) ?? 0) + 1);
                }
            }

            let candidatePool = retainedInfos;
            if (nonFallableRetained.length > 0) {
                if (fallable === 'replace-fallable') {
                    candidatePool = nonFallableRetained;
                } else if (fallable === 'replace-falling' && !this._voxelMesh.isVoxelAt(Vector3.add(pos, new Vector3(0, -1, 0)))) {
                    candidatePool = nonFallableRetained;
                }
            }

            const adjusted = this._getAdjustedVoxelColour(entry.voxel, blockMeshParams);
            entry.blockInfo = pickBestRetainedBlock(adjusted, candidatePool, neighborCounts);
            ++replacedBlocks;
        });

        this._blocksUsed.clear();
        this._blocks.forEach((b) => {
            this._blocksUsed.add(b.blockInfo.name);
        });

        return {
            keptTypes: this._blocksUsed.size,
            reducedTypes: Math.max(0, counts.size - this._blocksUsed.size),
            replacedBlocks,
        };
    }

    /**
     * Consolidates rare outlier block types that appear in insignificant quantities into
     * the dominant blocks in the model. This is critical for character statues and survival builds
     * where players do not want to hunt down/craft a block type for just a handful of voxels.
     */
    public _pruneRareOutlierBlocks(
        fallable: FallableBehaviour,
        blockMeshParams?: Pick<
            AssignParams.Input,
            'brightnessOffset' | 'saturationOffset' | 'contrastOffset' | 'temperatureOffset' | 'colourStyle' | 'colourStyleStrength'
        >,
    ): { prunedTypes: number, prunedBlocks: number } {
        if (this._blocks.size === 0) {
            return { prunedTypes: 0, prunedBlocks: 0 };
        }

        const totalVoxels = this._blocks.size;

        // 1. Calculate frequency histogram of block types
        const blockCounts = new Map<string, number>();
        const blockSample = new Map<string, BlockInfo>();

        this._blocks.forEach((b) => {
            const name = b.blockInfo.name;
            blockCounts.set(name, (blockCounts.get(name) ?? 0) + 1);
            if (!blockSample.has(name)) {
                blockSample.set(name, b.blockInfo);
            }
        });

        const uniqueBlockCount = blockCounts.size;
        if (uniqueBlockCount <= 1) {
            // Only one block type in the model
            return { prunedTypes: 0, prunedBlocks: 0 };
        }

        // 2. Determine outlier threshold
        // Insignificant blocks: count < threshold
        // Adaptive threshold: min 3 blocks, up to ~0.8% of model or max 30 blocks.
        const minThreshold = totalVoxels < 100 ? 2 :
            Math.max(4, Math.min(30, Math.ceil(totalVoxels * 0.008)));

        // Sort blocks by count descending
        const sortedBlocks = Array.from(blockCounts.entries()).sort((a, b) => b[1] - a[1]);

        // Dominant blocks: the primary blocks that make up the main body of the statue.
        // Always protect at least the top block, and all blocks with count >= minThreshold.
        const dominantBlockNames = new Set<string>();
        for (let i = 0; i < sortedBlocks.length; ++i) {
            const [name, count] = sortedBlocks[i];
            if (i === 0 || count >= minThreshold) {
                dominantBlockNames.add(name);
            }
        }

        // Outlier block types to prune
        const outlierBlockNames = new Set<string>();
        sortedBlocks.forEach(([name]) => {
            if (!dominantBlockNames.has(name)) {
                outlierBlockNames.add(name);
            }
        });

        if (outlierBlockNames.size === 0) {
            return { prunedTypes: 0, prunedBlocks: 0 };
        }

        // Precompute candidate dominant block infos
        const dominantInfos: BlockInfo[] = [];
        dominantBlockNames.forEach((name) => {
            const info = blockSample.get(name);
            if (info) dominantInfos.push(info);
        });

        if (dominantInfos.length === 0) {
            return { prunedTypes: 0, prunedBlocks: 0 };
        }

        const nonFallableDominant = dominantInfos.filter((b) => !AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(b.name));

        let prunedBlocksCount = 0;
        const offsets = [
            new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0), new Vector3(0, -1, 0),
            new Vector3(0, 0, 1), new Vector3(0, 0, -1),
        ];

        // 3. For each voxel with an outlier block, replace with the best dominant block
        this._blocks.forEach((blockEntry) => {
            if (outlierBlockNames.has(blockEntry.blockInfo.name)) {
                const voxelPos = blockEntry.voxel.position;
                const voxelColour = blockMeshParams ?
                    this._getAdjustedVoxelColour(blockEntry.voxel, blockMeshParams as AssignParams.Input) :
                    this._getEffectiveVoxelColour(blockEntry.voxel);

                // Check neighbor dominant blocks to reward local contour cohesion
                const neighborDominantCounts = new Map<string, number>();
                for (const offset of offsets) {
                    const neighborPos = Vector3.add(voxelPos, offset);
                    const neighbor = this._blocks.get(neighborPos.hash());
                    if (neighbor && dominantBlockNames.has(neighbor.blockInfo.name)) {
                        const nName = neighbor.blockInfo.name;
                        neighborDominantCounts.set(nName, (neighborDominantCounts.get(nName) ?? 0) + 1);
                    }
                }

                let candidatePool = dominantInfos;
                if (nonFallableDominant.length > 0) {
                    if (fallable === 'replace-fallable') {
                        candidatePool = nonFallableDominant;
                    } else if (
                        fallable === 'replace-falling' &&
                        this._voxelMesh &&
                        !this._voxelMesh.isVoxelAt(Vector3.add(voxelPos, new Vector3(0, -1, 0)))
                    ) {
                        candidatePool = nonFallableDominant;
                    }
                }

                // Choose best dominant block considering color perceptual distance + local neighbor cohesion
                let bestDominant = candidatePool[0];
                let minScore = Infinity;

                for (const dom of candidatePool) {
                    const dist = RGBAUtil.characterStatueDistance(voxelColour, dom.colour);
                    const localBonus = (neighborDominantCounts.get(dom.name) ?? 0) * 0.05;
                    const score = dist - localBonus;
                    if (score < minScore) {
                        minScore = score;
                        bestDominant = dom;
                    }
                }

                blockEntry.blockInfo = bestDominant;
                ++prunedBlocksCount;
            }
        });

        // 4. Update _blocksUsed
        this._blocksUsed.clear();
        this._blocks.forEach((b) => {
            this._blocksUsed.add(b.blockInfo.name);
        });

        return {
            prunedTypes: outlierBlockNames.size,
            prunedBlocks: prunedBlocksCount,
        };
    }

    private static readonly _NEIGHBOR_OFFSETS: { dx: number, dy: number, dz: number, weight: number }[] = (() => {
        const offsets: { dx: number, dy: number, dz: number, weight: number }[] = [];
        for (let dx = -2; dx <= 2; ++dx) {
            for (let dy = -2; dy <= 2; ++dy) {
                for (let dz = -2; dz <= 2; ++dz) {
                    if (dx === 0 && dy === 0 && dz === 0) {
                        continue;
                    }
                    const distSq = dx * dx + dy * dy + dz * dz;
                    // Spherical neighborhood up to distance sqrt(5) ~ 2.24 (56 neighbors)
                    if (distSq <= 5) {
                        const dist = Math.sqrt(distSq);
                        offsets.push({ dx, dy, dz, weight: 1.0 / dist });
                    }
                }
            }
        }
        return offsets;
    })();

    private _refineSpatiallyCoherent(
        atlasPalette: AtlasPalette,
        allBlockCollection: TBlockCollection,
        nonFallableBlockCollection: TBlockCollection,
        blockMeshParams: AssignParams.Input,
    ) {
        if (this._blocks.size <= 1) {
            return;
        }
        const offsets = [
            new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0), new Vector3(0, -1, 0),
            new Vector3(0, 0, 1), new Vector3(0, 0, -1),
        ];

        for (let pass = 0; pass < 2; ++pass) {
            const nextAssignments = new Map<number, BlockInfo>();

            this._blocks.forEach((entry, hash) => {
                const pos = entry.voxel.position;
                const centerAdjusted = this._getAdjustedVoxelColour(entry.voxel, blockMeshParams);
                const binned = RGBAUtil.bin(centerAdjusted, blockMeshParams.resolution);
                const faceVisibility = blockMeshParams.contextualAveraging ?
                    this._voxelMesh.getFaceVisibility(pos) :
                    VoxelMesh.getFullFaceVisibility();

                const isFallableCurrent = AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(entry.blockInfo.name);
                const isSupported = this._voxelMesh.isVoxelAt(Vector3.add(pos, new Vector3(0, -1, 0)));
                const mustAvoidFallable =
                    blockMeshParams.fallable === 'replace-fallable' ||
                    (blockMeshParams.fallable === 'replace-falling' && !isSupported);
                const collection = (mustAvoidFallable && isFallableCurrent) ?
                    nonFallableBlockCollection :
                    (mustAvoidFallable ? nonFallableBlockCollection : allBlockCollection);

                const topCandidates = atlasPalette.getTopCandidates(
                    binned,
                    collection,
                    faceVisibility,
                    blockMeshParams.errorWeight,
                    6,
                    'spatial-coherent',
                    blockMeshParams.contextualAveraging,
                );
                if (topCandidates.length <= 1) {
                    return;
                }

                const neighborScores: Array<{ name: string; colourSimilarity: number }> = [];
                for (let i = 0; i < offsets.length; ++i) {
                    const nEntry = this._blocks.get(Vector3.add(pos, offsets[i]).hash());
                    if (!nEntry) continue;
                    const nColour = this._getAdjustedVoxelColour(nEntry.voxel, blockMeshParams);
                    const cDist = RGBAUtil.oklabDistance(centerAdjusted, nColour);
                    if (cDist <= 0.095) {
                        neighborScores.push({
                            name: nEntry.blockInfo.name,
                            colourSimilarity: Math.max(0.1, 1.0 - cDist / 0.095),
                        });
                    }
                }
                if (neighborScores.length === 0) {
                    return;
                }

                const wrappedCandidates = topCandidates.map((c) => ({
                    name: c.block.name,
                    colourError: c.colourError,
                    stdPenalty: c.stdPenalty,
                    block: c.block,
                }));
                const winner = selectSpatialCoherentCandidate(
                    wrappedCandidates,
                    neighborScores,
                    blockMeshParams.errorWeight,
                    0.065,
                );
                if (winner.name !== entry.blockInfo.name) {
                    nextAssignments.set(hash, winner.block);
                }
            });

            if (nextAssignments.size === 0) {
                break;
            }
            nextAssignments.forEach((info, hash) => {
                const b = this._blocks.get(hash);
                if (b) b.blockInfo = info;
            });
        }

        this._blocksUsed.clear();
        this._blocks.forEach((b) => this._blocksUsed.add(b.blockInfo.name));
    }

    private _getColourDistance(colourA: RGBA, colourB: RGBA, algorithm: TBlockSelectionAlgorithm): number {
        if (algorithm === 'character-statue') {
            return RGBAUtil.characterStatueDistance(colourA, colourB) * 100;
        }
        if (algorithm === 'ciede2000') {
            return ciede2000Distance(colourA, colourB) * 100;
        }
        if (algorithm === 'hue-preserve') {
            return huePreserveDistance(colourA, colourB) * 165;
        }
        if (
            algorithm === 'color-chart-match' ||
            algorithm === 'spatial-coherent' ||
            algorithm === 'palette-quantized' ||
            algorithm === 'texture-smooth' ||
            algorithm === 'edge-contour'
        ) {
            return RGBAUtil.oklabWeightedDistance(colourA, colourB) * 165;
        }
        return RGBAUtil.oklabDistance(colourA, colourB) * 165;
    }

    private _filterSimilarBlocks(algorithm: TBlockSelectionAlgorithm, threshold: number, fallable: FallableBehaviour) {
        if (this._blocks.size === 0) {
            return;
        }

        // Cache block infos and global frequencies for stable tie-breaking
        const blockInfoMap = new Map<string, BlockInfo>();
        const globalCounts = new Map<string, number>();
        this._blocks.forEach((block) => {
            const name = block.blockInfo.name;
            globalCounts.set(name, (globalCounts.get(name) ?? 0) + 1);
            if (!blockInfoMap.has(name)) {
                blockInfoMap.set(name, block.blockInfo);
            }
        });

        const uniqueNames = Array.from(blockInfoMap.keys());
        if (uniqueNames.length <= 1) {
            return;
        }

        // Precompute pairwise colour distance matrix for fast lookup
        const distMatrix = new Map<string, Map<string, number>>();
        for (let i = 0; i < uniqueNames.length; ++i) {
            const nameA = uniqueNames[i];
            const colourA = blockInfoMap.get(nameA)!.colour;
            let row = distMatrix.get(nameA);
            if (!row) {
                row = new Map<string, number>();
                distMatrix.set(nameA, row);
            }
            row.set(nameA, 0);

            for (let j = i + 1; j < uniqueNames.length; ++j) {
                const nameB = uniqueNames[j];
                const colourB = blockInfoMap.get(nameB)!.colour;
                const dist = this._getColourDistance(colourA, colourB, algorithm);
                row.set(nameB, dist);

                let rowB = distMatrix.get(nameB);
                if (!rowB) {
                    rowB = new Map<string, number>();
                    distMatrix.set(nameB, rowB);
                }
                rowB.set(nameA, dist);
            }
        }

        const getDist = (a: string, b: string): number => {
            if (a === b) return 0;
            return distMatrix.get(a)?.get(b) ?? Infinity;
        };

        const offsets = BlockMesh._NEIGHBOR_OFFSETS;
        let totalVoxelsReplaced = 0;

        // Perform up to 3 synchronous (double-buffered) passes of spatial filtering.
        // Pass 1 cleans isolated speckles and boundary spikes.
        // Pass 2 removes 2-3 voxel clumps while strictly preserving contours.
        // Pass 3 resolves any remaining ripple artifacts in similar color families.
        const MAX_PASSES = 3;
        for (let pass = 0; pass < MAX_PASSES; ++pass) {
            const replacements = new Map<number, BlockInfo>();

            this._blocks.forEach((block, hash) => {
                const currentInfo = block.blockInfo;
                const currentName = currentInfo.name;
                const pos = block.voxel.position;

                // Center voxel gets base weight. A small inertia (1.05) ensures
                // perfectly tied boundaries remain stable and do not oscillate.
                const candidateWeights = new Map<string, number>();
                candidateWeights.set(currentName, 1.05);

                for (let i = 0; i < offsets.length; ++i) {
                    const offset = offsets[i];
                    const nx = pos.x + offset.dx;
                    const ny = pos.y + offset.dy;
                    const nz = pos.z + offset.dz;
                    const nHash = new Vector3(nx, ny, nz).hash();

                    const nBlock = this._blocks.get(nHash);
                    if (nBlock === undefined) {
                        continue;
                    }

                    const nName = nBlock.blockInfo.name;
                    const dist = getDist(currentName, nName);

                    // Strictly gate by threshold: distinct contours/materials are excluded and never bled
                    if (dist <= threshold) {
                        candidateWeights.set(nName, (candidateWeights.get(nName) ?? 0) + offset.weight);
                    }
                }

                const currentWeight = candidateWeights.get(currentName) ?? 1.05;

                let bestName = currentName;
                let bestWeight = currentWeight;

                candidateWeights.forEach((weight, name) => {
                    if (name === currentName) {
                        return;
                    }
                    if (weight > bestWeight) {
                        bestWeight = weight;
                        bestName = name;
                    } else if (weight === bestWeight && bestName !== currentName) {
                        const countBest = globalCounts.get(bestName) ?? 0;
                        const countCandidate = globalCounts.get(name) ?? 0;
                        if (countCandidate > countBest || (countCandidate === countBest && name.localeCompare(bestName) < 0)) {
                            bestName = name;
                        }
                    }
                });

                if (bestName !== currentName && bestWeight > currentWeight) {
                    // Respect fallable block constraints if fallable replacement is requested
                    const isWinnerFallable = AppRuntimeConstants.Get.FALLABLE_BLOCKS.has(bestName);
                    if (isWinnerFallable && (fallable === 'replace-falling' || fallable === 'replace-fallable')) {
                        const isSupported = this._voxelMesh.isVoxelAt(Vector3.add(pos, new Vector3(0, -1, 0)));
                        if (fallable === 'replace-fallable' || !isSupported) {
                            return;
                        }
                    }

                    const replacementInfo = blockInfoMap.get(bestName);
                    if (
                        replacementInfo !== undefined &&
                        canReplaceInFilterPass(block.voxel.colour, currentInfo.colour, replacementInfo.colour, threshold)
                    ) {
                        replacements.set(hash, replacementInfo);
                    }
                }
            });

            if (replacements.size === 0) {
                break;
            }

            // Apply buffered replacements
            replacements.forEach((newInfo, hash) => {
                const block = this._blocks.get(hash);
                if (block !== undefined) {
                    block.blockInfo = newInfo;
                }
            });

            totalVoxelsReplaced += replacements.size;
        }

        // Recompute set of used blocks
        this._blocksUsed.clear();
        this._blocks.forEach((block) => {
            this._blocksUsed.add(block.blockInfo.name);
        });

        if (totalVoxelsReplaced > 0) {
            StatusHandler.info(LOC('assign.filtered_blocks', { merged: totalVoxelsReplaced, count: totalVoxelsReplaced }));
        }
    }

    // Face order: ['north', 'south', 'up', 'down', 'east', 'west']
    public getBlockLighting(position: Vector3) {
        // TODO: Shouldn't only use sunlight value, take max of either
        return [
            this._lighting.getMaxLightLevel(new Vector3(1, 0, 0).add(position)),
            this._lighting.getMaxLightLevel(new Vector3(-1, 0, 0).add(position)),
            this._lighting.getMaxLightLevel(new Vector3(0, 1, 0).add(position)),
            this._lighting.getMaxLightLevel(new Vector3(0, -1, 0).add(position)),
            this._lighting.getMaxLightLevel(new Vector3(0, 0, 1).add(position)),
            this._lighting.getMaxLightLevel(new Vector3(0, 0, -1).add(position)),
        ];
    }

    public setEmissiveBlock(pos: Vector3): boolean {
        return this.setSpecificEmissiveBlock(pos, 'minecraft:glowstone');
    }

    public setSpecificEmissiveBlock(pos: Vector3, blockName: string): boolean {
        const namespaced = AppUtil.Text.namespaceBlock(blockName);
        const blockData = this._atlas.getBlocks().get(namespaced) ?? this._atlas.getBlocks().get(blockName);

        const block = this._blocks.get(pos.hash());
        ASSERT(block !== undefined, 'Target block does not exist');

        // Emissive light-source blocks must never replace slabs or stairs.
        if (isSlabOrStairBlockName(block.blockInfo.name) || this.isTorchBlockName(block.blockInfo.name)) {
            return false;
        }

        if (blockData !== undefined) {
            block.blockInfo = blockData;
            this._blocksUsed.add(blockData.name);
            return true;
        }

        const template = this._findEmissiveTemplate();
        block.blockInfo = {
            name: namespaced,
            colour: template.colour,
            faces: template.faces,
        };
        this._blocksUsed.add(namespaced);
        return true;
    }

    private _findEmissiveTemplate(): { faces: any, colour: RGBA } {
        const glowstone = this._atlas.getBlocks().get('minecraft:glowstone');
        if (glowstone) {
            return { faces: glowstone.faces, colour: glowstone.colour };
        }
        let result: { faces: any, colour: RGBA } | undefined;
        AppRuntimeConstants.Get.EMISSIVE_BLOCKS.forEach((emissiveName) => {
            if (!result) {
                const blockData = this._atlas.getBlocks().get(emissiveName);
                if (blockData) {
                    result = { faces: blockData.faces, colour: blockData.colour };
                }
            }
        });
        if (result) {
            return result;
        }
        const fallback = this._atlas.getBlocks().values().next().value;
        ASSERT(fallback !== undefined, 'No atlas blocks available');
        return { faces: fallback.faces, colour: fallback.colour };
    }

    private _addTorchBlock(position: Vector3, name: string, template: { faces: any, colour: RGBA }, torchColour: RGBA) {
        this._blocks.set(position.hash(), {
            voxel: {
                position: position.copy(),
                colour: torchColour,
                collisions: 1,
                neighbours: 0,
                dichromeValue: 1.0,
            },
            blockInfo: {
                name: name,
                colour: torchColour,
                faces: template.faces,
            },
        });
        this._blocksUsed.add(name);
    }

    private _placeTorch(candidatePos: Vector3): { placed: boolean, position: Vector3 } {
        // The candidate is the ordinary support block. It must never be replaced,
        // and torches must never be placed on slabs, stairs, or other torches.
        const supportBlock = this._blocks.get(candidatePos.hash());
        if (!supportBlock || isSlabOrStairBlockName(supportBlock.blockInfo.name) || this.isTorchBlockName(supportBlock.blockInfo.name)) {
            return { placed: false, position: candidatePos.copy() };
        }

        const template = this._findEmissiveTemplate();
        const torchColour: RGBA = { r: 1.0, g: 0.85, b: 0.35, a: 1.0 };

        // Floor torch: occupy the air cell directly above the support block.
        const upPos = Vector3.add(candidatePos, new Vector3(0, 1, 0));
        if (!this._blocks.has(upPos.hash())) {
            this._addTorchBlock(upPos, 'minecraft:torch', template, torchColour);
            return { placed: true, position: upPos };
        }

        // Wall torches lean outwards from the support. Prefer cells beyond the
        // model's outer bounds instead of always selecting the first free
        // direction (+Z). This matters at corners and on negative-X/-Z faces:
        // a fixed direction order can put a torch into an interior gap while
        // leaving the visible outer face without one.
        const wallOptions = [
            { offset: new Vector3(0, 0, 1), facing: 'south' },
            { offset: new Vector3(0, 0, -1), facing: 'north' },
            { offset: new Vector3(1, 0, 0), facing: 'east' },
            { offset: new Vector3(-1, 0, 0), facing: 'west' },
        ];
        const bounds = this._voxelMesh.getBounds();
        const centreX = (bounds.min.x + bounds.max.x) / 2;
        const centreZ = (bounds.min.z + bounds.max.z) / 2;

        const availableWallPositions = wallOptions
            .map((option) => {
                const position = Vector3.add(candidatePos, option.offset);
                const outsideBounds =
                    position.x < bounds.min.x || position.x > bounds.max.x ||
                    position.z < bounds.min.z || position.z > bounds.max.z;
                const distanceFromCentre =
                    Math.pow(position.x - centreX, 2) +
                    Math.pow(position.z - centreZ, 2);

                return {
                    ...option,
                    position,
                    outsideBounds,
                    distanceFromCentre,
                    lightLevel: this._lighting.getMaxLightLevel(position),
                };
            })
            .filter((option) => !this._blocks.has(option.position.hash()))
            .sort((a, b) => {
                if (a.outsideBounds !== b.outsideBounds) {
                    return Number(b.outsideBounds) - Number(a.outsideBounds);
                }
                return 0;
            });

        const bestWallPosition = availableWallPositions[0];
        if (bestWallPosition !== undefined) {
            const torchName = `minecraft:wall_torch[facing=${bestWallPosition.facing}]`;
            this._addTorchBlock(bestWallPosition.position, torchName, template, torchColour);
            return { placed: true, position: bestWallPosition.position };
        }

        // No legal attachment cell exists. Keep the support block and skip this candidate.
        return { placed: false, position: candidatePos.copy() };
    }

    public setLightBlock(pos: Vector3, lightBlockChoice: string): { placed: boolean, position: Vector3 } {
        if (lightBlockChoice === 'minecraft:torch') {
            return this._placeTorch(pos);
        } else if (lightBlockChoice === 'auto') {
            const success = this.setEmissiveBlock(pos);
            return { placed: success, position: pos };
        } else {
            const success = this.setSpecificEmissiveBlock(pos, lightBlockChoice);
            return { placed: success, position: pos };
        }
    }

    public isSurfaceBlock(pos: Vector3): boolean {
        const offsets = [
            new Vector3(1, 0, 0),
            new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0),
            new Vector3(0, -1, 0),
            new Vector3(0, 0, 1),
            new Vector3(0, 0, -1),
        ];
        for (const offset of offsets) {
            const nPos = Vector3.add(pos, offset);
            if (!this._blocks.has(nPos.hash())) {
                return true;
            }
        }
        return false;
    }

    public getBlockAt(pos: Vector3): TOptional<Block> {
        return this._blocks.get(pos.hash());
    }

    public getBlocks(): Block[] {
        return Array.from(this._blocks.values());
    }

    public getBlockPalette(): string[] {
        const uniqueBlocks = new Set<string>();
        this._blocks.forEach((block) => {
            uniqueBlocks.add(block.blockInfo.name);
        });
        return Array.from(uniqueBlocks);
    }

    public getBounds(): Bounds {
        const voxelBounds = this._voxelMesh.getBounds();
        const bounds = new Bounds(voxelBounds.min.copy(), voxelBounds.max.copy());
        this._blocks.forEach((block) => bounds.extendByPoint(block.voxel.position));
        return bounds;
    }

    public getVoxelMesh() {
        ASSERT(this._voxelMesh !== undefined, 'Block mesh has no voxel mesh');
        return this._voxelMesh;
    }

    public getAtlas() {
        return this._atlas;
    }

    public getAssignMeta(): TAssignInspectMeta | undefined {
        return this._assignMeta;
    }

    public getBlockInspectMeta(posHash: number) {
        return this._blockAssignMeta.get(posHash);
    }

    public getBlockSummary(): {
        total: number;
        unique: number;
        blocks: {
            name: string;
            count: number;
            hexColour: string;
            percentage: number;
        }[];
        } {
        const counts = new Map<string, { count: number, hexColour: string }>();
        let total = 0;
        this._blocks.forEach((block) => {
            const name = block.blockInfo.name;
            const existing = counts.get(name);
            if (existing) {
                existing.count++;
            } else {
                counts.set(name, {
                    count: 1,
                    hexColour: RGBAUtil.toHexString(block.blockInfo.colour),
                });
            }
            total++;
        });

        const blocks: {
            name: string;
            count: number;
            hexColour: string;
            percentage: number;
        }[] = [];

        counts.forEach((info, name) => {
            blocks.push({
                name: name,
                count: info.count,
                hexColour: info.hexColour,
                percentage: total > 0 ? (info.count / total) * 100 : 0,
            });
        });

        blocks.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

        return {
            total: total,
            unique: blocks.length,
            blocks: blocks,
        };
    }

    public canUndoReplace(): boolean {
        return (this._undoHistory?.length ?? 0) > 0;
    }

    private _isBlockInReplaceScope(block: Block, scope: TReplaceScope, sliceY?: number): boolean {
        if (scope === 'layer' && sliceY !== undefined) {
            return block.voxel.position.y === sliceY;
        }
        if (scope === 'hidden' || scope === 'surface') {
            const p = block.voxel.position;
            const isEnclosed = this._blocks.has(new Vector3(p.x + 1, p.y, p.z).hash()) &&
                this._blocks.has(new Vector3(p.x - 1, p.y, p.z).hash()) &&
                this._blocks.has(new Vector3(p.x, p.y + 1, p.z).hash()) &&
                this._blocks.has(new Vector3(p.x, p.y - 1, p.z).hash()) &&
                this._blocks.has(new Vector3(p.x, p.y, p.z + 1).hash()) &&
                this._blocks.has(new Vector3(p.x, p.y, p.z - 1).hash());
            return scope === 'hidden' ? isEnclosed : !isEnclosed;
        }
        return true;
    }

    /**
     * Replaces matching occurrences of `sourceBlock` (or `options.sourceBlocks`) in this BlockMesh
     * with `targetBlock` (or auto-fits per-voxel best palette matches with spatial neighbor cohesion),
     * supporting scope filtering ('all' | 'layer' | 'surface' | 'hidden') and 1-click Undo history.
     */
    public replaceBlockType(
        sourceBlock: string,
        targetBlock: string,
        options?: {
            scope?: TReplaceScope;
            sliceY?: number;
            mode?: 'swap' | 'auto-palette';
            activePalette?: string[];
            sourceBlocks?: string[];
        },
    ): ReplaceBlockParams.Output {
        if (!this._undoHistory) {
            this._undoHistory = [];
        }

        const scope: TReplaceScope = options?.scope ?? 'all';
        const mode = options?.mode ?? 'swap';
        const rawSources = (options?.sourceBlocks && options.sourceBlocks.length > 0) ?
            options.sourceBlocks :
            (sourceBlock.trim() ? [sourceBlock] : []);
        const sourceSet = new Set<string>();
        const rawSourceSet = new Set<string>();
        const sourceList: string[] = [];
        for (const raw of rawSources) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            const ns = AppUtil.Text.namespaceBlock(trimmed);
            if (!sourceSet.has(ns)) {
                sourceSet.add(ns);
                sourceList.push(ns);
            }
            rawSourceSet.add(trimmed);
        }
        const sourceNamespaced = sourceList[0] ?? AppUtil.Text.namespaceBlock(sourceBlock.trim());
        const atlasBlocks = this._atlas.getBlocks();

        let targetData: BlockInfo | undefined;
        const autoCandidates: BlockInfo[] = [];

        if (mode === 'auto-palette') {
            const rawPool = options?.activePalette && options.activePalette.length > 0 ?
                options.activePalette :
                PALETTE_ALL_RELEASE;
            const seen = new Set<string>();
            for (const name of rawPool) {
                const ns = AppUtil.Text.namespaceBlock(name.trim());
                if (sourceSet.has(ns) || seen.has(ns)) continue;
                const info = atlasBlocks.get(ns) ?? atlasBlocks.get(name.trim());
                if (info) {
                    seen.add(ns);
                    autoCandidates.push(info as BlockInfo);
                }
            }
            if (autoCandidates.length === 0) {
                atlasBlocks.forEach((info, name) => {
                    const ns = AppUtil.Text.namespaceBlock(name);
                    if (!sourceSet.has(ns)) {
                        autoCandidates.push(info as BlockInfo);
                    }
                });
            }
            if (autoCandidates.length === 0) {
                return {
                    replacedCount: 0,
                    sourceName: sourceNamespaced,
                    targetName: sourceNamespaced,
                    canUndo: this._undoHistory.length > 0,
                };
            }
        } else {
            const targetNamespaced = AppUtil.Text.namespaceBlock(targetBlock.trim());
            targetData = (atlasBlocks.get(targetNamespaced) ?? atlasBlocks.get(targetBlock.trim())) as BlockInfo | undefined;
            ASSERT(targetData !== undefined, `Target block '${targetNamespaced}' not found in atlas`);

            if (sourceSet.size <= 1 && sourceNamespaced === targetData.name) {
                return {
                    replacedCount: 0,
                    sourceName: sourceNamespaced,
                    targetName: targetData.name,
                    canUndo: this._undoHistory.length > 0,
                };
            }
        }

        const neighborOffsets = mode === 'auto-palette' ? [
            new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0), new Vector3(0, -1, 0),
            new Vector3(0, 0, 1), new Vector3(0, 0, -1),
        ] : [];

        const prevSnapshot = new Map<number, BlockInfo>();
        let replacedCount = 0;
        const rebuiltUsed = new Set<string>();
        const targetNamesUsed = new Map<string, number>();

        this._blocks.forEach((block, hash) => {
            const currentNamespaced = AppUtil.Text.namespaceBlock(block.blockInfo.name);
            const matchesSource = sourceSet.has(currentNamespaced) || rawSourceSet.has(block.blockInfo.name);
            const isSameSwapTarget = mode === 'swap' && targetData !== undefined && currentNamespaced === targetData.name;
            if (matchesSource && !isSameSwapTarget && this._isBlockInReplaceScope(block, scope, options?.sliceY)) {
                prevSnapshot.set(hash, block.blockInfo);

                let replacement: BlockInfo;
                if (mode === 'auto-palette') {
                    const neighborCounts = new Map<string, number>();
                    const pos = block.voxel.position;
                    for (let i = 0; i < neighborOffsets.length; ++i) {
                        const nBlock = this._blocks.get(Vector3.add(pos, neighborOffsets[i]).hash());
                        if (!nBlock) continue;
                        const nNs = AppUtil.Text.namespaceBlock(nBlock.blockInfo.name);
                        if (sourceSet.has(nNs) || rawSourceSet.has(nBlock.blockInfo.name)) continue;
                        neighborCounts.set(nBlock.blockInfo.name, (neighborCounts.get(nBlock.blockInfo.name) ?? 0) + 1);
                    }
                    replacement = pickBestRetainedBlock(this._getEffectiveVoxelColour(block.voxel), autoCandidates, neighborCounts);
                } else {
                    replacement = targetData!;
                }

                block.blockInfo = {
                    name: replacement.name,
                    colour: replacement.colour,
                    faces: replacement.faces,
                };
                targetNamesUsed.set(replacement.name, (targetNamesUsed.get(replacement.name) ?? 0) + 1);
                replacedCount++;
            }
            rebuiltUsed.add(block.blockInfo.name);
        });

        this._blocksUsed = rebuiltUsed;
        if (replacedCount > 0) {
            this._undoHistory.push(prevSnapshot);
            if (this._undoHistory.length > 10) {
                this._undoHistory.shift();
            }
            this._bufferChunks = [];
        }

        const summarySource = sourceList.length > 1 ?
            `${sourceNamespaced} (+${sourceList.length - 1})` :
            sourceNamespaced;

        let summaryTarget = targetData ? targetData.name : sourceNamespaced;
        if (mode === 'auto-palette' && targetNamesUsed.size > 0) {
            const top = Array.from(targetNamesUsed.entries()).sort((a, b) => b[1] - a[1])[0];
            summaryTarget = targetNamesUsed.size > 1 ?
                `${top[0]} (+${targetNamesUsed.size - 1})` :
                top[0];
        }

        return {
            replacedCount,
            sourceName: summarySource,
            targetName: summaryTarget,
            canUndo: this._undoHistory.length > 0,
        };
    }

    public undoLastReplace(): ReplaceBlockParams.Output {
        if (!this._undoHistory || this._undoHistory.length === 0) {
            return {
                replacedCount: 0,
                sourceName: '',
                targetName: '',
                canUndo: false,
                undone: true,
            };
        }

        const snapshot = this._undoHistory.pop()!;
        let restored = 0;
        snapshot.forEach((prevInfo, hash) => {
            const block = this._blocks.get(hash);
            if (block) {
                block.blockInfo = prevInfo;
                restored++;
            }
        });

        const rebuiltUsed = new Set<string>();
        this._blocks.forEach((b) => rebuiltUsed.add(b.blockInfo.name));
        this._blocksUsed = rebuiltUsed;
        if (restored > 0) {
            this._bufferChunks = [];
        }

        return {
            replacedCount: restored,
            sourceName: '',
            targetName: '',
            canUndo: this._undoHistory.length > 0,
            undone: true,
        };
    }

    public isTorchBlockName(name: string): boolean {
        return name === 'minecraft:torch' ||
            name === 'minecraft:wall_torch' ||
            name.startsWith('minecraft:wall_torch[');
    }

    public isSlabStairMode(): boolean {
        return this._assignMeta?.algorithm === SLAB_STAIR_ALGORITHM ||
            (typeof this._voxelMesh.hasSubVoxelData === 'function' && this._voxelMesh.hasSubVoxelData());
    }

    public isNonLightableBlockAt(pos: Vector3): boolean {
        const block = this._blocks.get(pos.hash());
        if (!block) {
            return true;
        }
        return isSlabOrStairBlockName(block.blockInfo.name) || this.isTorchBlockName(block.blockInfo.name);
    }

    public isEmissiveBlock(block: Block) {
        return AppRuntimeConstants.Get.EMISSIVE_BLOCKS.has(block.blockInfo.name);
    }

    public isTransparentBlock(block: Block) {
        const name = block.blockInfo.name;
        return this.isTorchBlockName(name) ||
            isSlabOrStairBlockName(name) ||
            AppRuntimeConstants.Get.TRANSPARENT_BLOCKS.has(name);
    }

    /*
    private _buffer?: TBlockMeshBufferDescription;
    public getBuffer(): TBlockMeshBufferDescription {
        //ASSERT(this._renderParams, 'Called BlockMesh.getBuffer() without setting render params');
        if (this._buffer === undefined) {
            this._buffer = BufferGenerator.fromBlockMesh(this);
            //this._recreateBuffer = false;
        }
        return this._buffer;
    }
    */

    private _bufferChunks: Array<TBlockMeshBufferDescription & {
        moreBlocksToBuffer: boolean;
        progress: number;
        inspectEntries: TBlockInspectChunkEntry[];
    }> = [];
    public getChunkedBuffer(chunkIndex: number): TBlockMeshBufferDescription & {
        moreBlocksToBuffer: boolean;
        progress: number;
        inspectEntries: TBlockInspectChunkEntry[];
    } {
        if (this._bufferChunks[chunkIndex] === undefined) {
            LOGF(`[BlockMesh]: getChunkedBuffer: ci: ${chunkIndex} not cached`);
            this._bufferChunks[chunkIndex] = ChunkedBufferGenerator.fromBlockMesh(this, chunkIndex);
        } else {
            LOGF(`[BlockMesh]: getChunkedBuffer: ci: ${chunkIndex} not cached`);
        }
        return this._bufferChunks[chunkIndex];
    }

    public getAllChunkedBuffers() {
        return this._bufferChunks;
    }
}
