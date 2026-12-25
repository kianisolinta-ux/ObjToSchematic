import path from 'path';

import { Atlas } from './atlas';
import { BlockMesh } from './block_mesh';
import { BufferGenerator } from './buffer';
import { EAppEvent, EventManager } from './event';
import { IExporter } from './exporters/base_exporter';
import { ExporterFactory } from './exporters/exporters';
import { exportMeshToGlb } from './exporters/glb_exporter';
import { ImporterFactor } from './importers/importers';
import { LOC, Localiser } from './localiser';
import { Mesh } from './mesh';
import { applyDelightToMesh, setMeshDelightActive } from './mesh_delight';
import { countUnsupportedBlocksForVersion, getMinecraftDataVersion, resolveMinecraftVersion } from './minecraft_versions';
import { ProgressManager, TTaskHandle } from './progress';
import { StatusHandler } from './status';
import { AppError, ASSERT } from './util/error_util';
import { Vector3 } from './vector';
import { VoxelMesh } from './voxel_mesh';
import { parseVoxelModelJson, serializeVoxelModel } from './voxel_model_io';
import { IVoxeliser } from './voxelisers/base-voxeliser';
import { VoxeliserFactory } from './voxelisers/voxelisers';
import {
    ApplyDelightParams,
    ApplyVoxelDeltasParams,
    AssignParams,
    ExportGlbParams,
    ExportParams,
    ImportParams,
    InitParams,
    LoadVoxelModelParams,
    PreviewParams,
    RenderMeshParams,
    RenderNextBlockMeshChunkParams,
    RenderNextVoxelMeshChunkParams,
    ReplaceBlockParams,
    SaveVoxelModelParams,
    SetMaterialsParams,
    SettingsParams,
    TFromWorkerMessage,
    ToggleDelightTextureParams,
    VoxeliseParams,
    VoxelPostParams,
} from './worker_types';

export class WorkerClient {
    private static _instance: WorkerClient;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private constructor() {
    }

    private _loadedMesh?: Mesh;
    private _baseVoxelMesh?: VoxelMesh;
    private _loadedVoxelMesh?: VoxelMesh;
    private _loadedBlockMesh?: BlockMesh;
    private _rawVoxelCache?: {
        meshRef: Mesh;
        key: string;
        rawMesh: VoxelMesh;
    };

    /**
     * This function should only be called if the client is using the worker.
     */
    public async init(params: InitParams.Input): Promise<InitParams.Output> {
        EventManager.Get.add(EAppEvent.onTaskStart, (e: any) => {
            const message: TFromWorkerMessage = {
                action: 'Progress',
                payload: {
                    type: 'Started',
                    taskId: e[0],
                },
            };
            postMessage(message);
        });

        EventManager.Get.add(EAppEvent.onTaskProgress, (e: any) => {
            const message: TFromWorkerMessage = {
                action: 'Progress',
                payload: {
                    type: 'Progress',
                    taskId: e[0],
                    percentage: e[1],
                },
            };
            postMessage(message);
        });

        EventManager.Get.add(EAppEvent.onTaskEnd, (e: any) => {
            const message: TFromWorkerMessage = {
                action: 'Progress',
                payload: {
                    type: 'Finished',
                    taskId: e[0],
                },
            };
            postMessage(message);
        });

        await Localiser.Get.init();

        return {};
    }

    public async settings(params: SettingsParams.Input): Promise<SettingsParams.Output> {
        await Localiser.Get.changeLanguage(params.language);

        return {};
    }

    public async import(params: ImportParams.Input): Promise<ImportParams.Output> {
        const parsed = path.parse(params.file.name);

        const importer = ImporterFactor.GetImporter(parsed.ext === '.obj' ? 'obj' : 'gltf');
        this._loadedMesh = await importer.import(params.file);
        this._baseVoxelMesh = undefined;
        this._loadedVoxelMesh = undefined;
        this._loadedBlockMesh = undefined;
        this._rawVoxelCache = undefined;

        this._loadedMesh.processMesh(params.rotation.y, params.rotation.x, params.rotation.z);

        return {
            triangleCount: this._loadedMesh.getTriangleCount(),
            dimensions: this._loadedMesh.getBounds().getDimensions(),
            materials: this._loadedMesh.getMaterials(),
        };
    }

    public setMaterials(params: SetMaterialsParams.Input): SetMaterialsParams.Output {
        ASSERT(this._loadedMesh !== undefined);

        this._loadedMesh.setMaterials(params.materials);
        this._rawVoxelCache = undefined;

        return {
            materials: this._loadedMesh.getMaterials(),
            materialsChanged: Array.from(params.materials.keys()), // TODO: Change to actual materials changed
        };
    }

    public renderMesh(params: RenderMeshParams.Input): RenderMeshParams.Output {
        ASSERT(this._loadedMesh !== undefined);

        return {
            buffers: BufferGenerator.fromMesh(this._loadedMesh),
            dimensions: this._loadedMesh.getBounds().getDimensions(),
        };
    }

    public applyDelight(params: ApplyDelightParams.Input): ApplyDelightParams.Output {
        ASSERT(this._loadedMesh !== undefined);
        const taskHandle = ProgressManager.Get.start('Delighting');
        try {
            const delightState = applyDelightToMesh(this._loadedMesh, {
                algorithm: params.algorithm,
                strength: params.strength,
                specularRemoval: params.specularRemoval,
                shadowLift: params.shadowLift,
                aoRays: params.aoRays ?? 16,
                brightnessOffset: params.brightnessOffset ?? 0,
                onProgress: (ratio) => {
                    ProgressManager.Get.progress(taskHandle, ratio);
                },
            });
            this._rawVoxelCache = undefined;
            return {
                buffers: BufferGenerator.fromMesh(this._loadedMesh),
                dimensions: this._loadedMesh.getBounds().getDimensions(),
                delightState,
            };
        } finally {
            ProgressManager.Get.end(taskHandle);
        }
    }

    public toggleDelightTexture(params: ToggleDelightTextureParams.Input): ToggleDelightTextureParams.Output {
        ASSERT(this._loadedMesh !== undefined);
        const delightState = setMeshDelightActive(this._loadedMesh, params.useDelighted);
        this._rawVoxelCache = undefined;
        return {
            buffers: BufferGenerator.fromMesh(this._loadedMesh),
            dimensions: this._loadedMesh.getBounds().getDimensions(),
            delightState,
        };
    }


    public exportGlb(params: ExportGlbParams.Input): ExportGlbParams.Output {
        ASSERT(this._loadedMesh !== undefined);
        const groundAndCenter = params.preserveCurrentGeometry ?
            false :
            (params.groundAndCenter ?? true);
        return exportMeshToGlb(this._loadedMesh, {
            modelName: params.modelName,
            groundAndCenter,
            forceRecomputeNormals: params.forceRecomputeNormals ?? false,
            removeSmallIslands: params.removeSmallIslands ?? false,
            minIslandTriangles: params.minIslandTriangles ?? 16,
        });
    }

    private static _buildRawVoxelCacheKey(params: VoxeliseParams.Input): string {
        const sl = params.sceneLighting;
        const normalizedLighting = sl ? {
            delightMode: Boolean(sl.delightMode),
            delightBrightness: sl.delightBrightness ?? 0,
            lights: (sl.lights ?? []).filter((l) => l.enabled && l.intensity > 0.001),
        } : null;
        return JSON.stringify({
            constraintAxis: params.constraintAxis,
            voxeliser: params.voxeliser,
            size: params.size,
            useMultisampleColouring: params.useMultisampleColouring,
            voxelOverlapRule: params.voxelOverlapRule,
            surfaceRadius: params.surfaceRadius ?? null,
            coverageThreshold: params.coverageThreshold ?? null,
            sceneLighting: normalizedLighting,
        });
    }

    public voxelise(params: VoxeliseParams.Input): VoxeliseParams.Output {
        ASSERT(this._loadedMesh !== undefined);

        const rawKey = WorkerClient._buildRawVoxelCacheKey(params);
        let rawMesh: VoxelMesh;
        if (
            this._rawVoxelCache !== undefined &&
            this._rawVoxelCache.meshRef === this._loadedMesh &&
            this._rawVoxelCache.key === rawKey
        ) {
            rawMesh = this._rawVoxelCache.rawMesh;
            StatusHandler.info(LOC('voxelise.voxel_count', { count: rawMesh.getVoxelCount() }));
            const dim = rawMesh.getBounds().getDimensions().add(1);
            StatusHandler.info(LOC('voxelise.voxel_mesh_dimensions', { x: dim.x, y: dim.y, z: dim.z }));
        } else {
            const voxeliser: IVoxeliser = VoxeliserFactory.GetVoxeliser(params.voxeliser);
            rawMesh = voxeliser.voxelise(this._loadedMesh, params);
            this._rawVoxelCache = {
                meshRef: this._loadedMesh,
                key: rawKey,
                rawMesh,
            };
        }

        this._loadedVoxelMesh = rawMesh.clone();
        this._loadedVoxelMesh.setAmbientOcclusionEnabled(params.enableAmbientOcclusion);
        this._loadedBlockMesh = undefined;

        let modified = false;

        if (params.morphStack && params.morphStack.length > 0) {
            const enabledSteps = params.morphStack.filter((s) => s.enabled);
            if (enabledSteps.length > 0) {
                const { addedCount, removedCount, totalCount } = this._loadedVoxelMesh.applyMorphologyStack(enabledSteps);
                if (addedCount > 0 || removedCount > 0) {
                    modified = true;
                }
                StatusHandler.info(LOC('voxelise.morph_applied', {
                    added: addedCount,
                    removed: removedCount,
                    total: totalCount,
                }));
            }
        } else if (params.morphMode && params.morphMode !== 'none') {
            const { addedCount, removedCount, totalCount } = this._loadedVoxelMesh.applyMorphology(
                params.morphMode,
                params.morphPasses ?? 1,
            );
            if (addedCount > 0 || removedCount > 0) {
                modified = true;
            }
            StatusHandler.info(LOC('voxelise.morph_applied', {
                added: addedCount,
                removed: removedCount,
                total: totalCount,
            }));
        }

        if (params.voxelMirror && params.voxelMirror !== 'none') {
            const { addedCount, totalCount } = this._loadedVoxelMesh.mirrorVoxels(params.voxelMirror);
            if (addedCount > 0) {
                modified = true;
            }
            StatusHandler.info(LOC('voxelise.mirror_applied', {
                added: addedCount,
                total: totalCount,
            }));
        }

        if (params.removeFloatingIslands) {
            const { removedCount, keptCount, removedComponents } = this._loadedVoxelMesh.removeFloatingIslands(params.minIslandSize ?? 4);
            if (removedCount > 0) {
                modified = true;
            }
            StatusHandler.info(LOC('voxelise.islands_removed', {
                removed: removedCount,
                islands: removedComponents,
                kept: keptCount,
            }));
        }

        if (params.hollow) {
            const { removedCount, keptCount } = this._loadedVoxelMesh.hollow(params.wallThickness ?? 1);
            if (removedCount > 0) {
                modified = true;
            }
            StatusHandler.info(LOC('voxelise.hollow_removed', {
                removed: removedCount,
                kept: keptCount,
            }));
        }

        if (params.addBasePlinth) {
            const { addedCount, totalCount } = this._loadedVoxelMesh.addBasePlinth({
                radius: params.plinthRadius,
                extraPadding: params.plinthPadding ?? 2,
                thickness: params.plinthThickness ?? 2,
                embed: params.plinthEmbed ?? 0,
            });
            if (addedCount > 0) {
                modified = true;
            }
            StatusHandler.info(LOC('voxelise.plinth_added', {
                added: addedCount,
                total: totalCount,
            }));
        }

        if (modified) {
            StatusHandler.info(LOC('voxelise.final_voxel_count', { count: this._loadedVoxelMesh.getVoxelCount() }));
        }

        this._loadedVoxelMesh.calculateNeighbours();
        this._baseVoxelMesh = this._loadedVoxelMesh.clone();

        this._voxelMeshChunkIndex = 0;

        return {
        };
    }

    public saveVoxelModel(params: SaveVoxelModelParams.Input): SaveVoxelModelParams.Output {
        ASSERT(this._loadedVoxelMesh !== undefined, 'No voxel mesh available to save');

        const voxels = this._loadedVoxelMesh.getVoxels();
        const content = serializeVoxelModel(voxels, {
            modelName: params.modelName,
            constraintAxis: params.constraintAxis,
            size: params.size,
            enableAmbientOcclusion: params.enableAmbientOcclusion,
            voxelOverlapRule: params.voxelOverlapRule,
        });

        return {
            content,
            voxelCount: voxels.length,
            dimensions: this._loadedVoxelMesh.getBounds().getDimensions(),
        };
    }

    public loadVoxelModel(params: LoadVoxelModelParams.Input): LoadVoxelModelParams.Output {
        let parsed;
        try {
            parsed = parseVoxelModelJson(params.jsonText);
        } catch {
            throw new AppError(LOC('voxelise.invalid_voxel_file'));
        }

        const enableAO = params.enableAmbientOcclusion ?? parsed.meta.enableAmbientOcclusion ?? true;
        const nextVoxelMesh = new VoxelMesh({
            voxelOverlapRule: parsed.meta.voxelOverlapRule ?? 'average',
            enableAmbientOcclusion: enableAO,
        });
        nextVoxelMesh.loadSavedVoxels(parsed.voxels);
        nextVoxelMesh.calculateNeighbours();

        this._loadedVoxelMesh = nextVoxelMesh;
        this._baseVoxelMesh = nextVoxelMesh.clone();
        this._loadedBlockMesh = undefined;
        this._voxelMeshChunkIndex = 0;

        const dims = new Vector3(parsed.dimensions.x, parsed.dimensions.y, parsed.dimensions.z);
        StatusHandler.info(LOC('voxelise.voxel_count', { count: parsed.voxels.length }));
        StatusHandler.info(LOC('voxelise.voxel_mesh_dimensions', { x: dims.x, y: dims.y, z: dims.z }));

        return {
            voxelCount: parsed.voxels.length,
            dimensions: dims,
            desiredHeight: parsed.desiredHeight,
            meta: parsed.meta,
        };
    }

    public voxelPost(params: VoxelPostParams.Input): VoxelPostParams.Output {
        ASSERT(this._baseVoxelMesh !== undefined, 'No voxel mesh available for post-adjustment');

        const nextVoxelMesh = this._baseVoxelMesh.clone();
        const { voxelCount, boundsDimensions } = nextVoxelMesh.rotate(
            {
                x: params.rotation.x,
                y: params.rotation.y,
                z: params.rotation.z,
            },
            {
                algorithm: params.algorithm,
                closeHoles: params.closeHoles,
            },
        );

        this._loadedVoxelMesh = nextVoxelMesh;
        this._loadedBlockMesh = undefined;
        this._voxelMeshChunkIndex = 0;

        const blockDimensions = voxelCount > 0 ?
            new Vector3(
                Math.max(1, Math.round(boundsDimensions.x) + 1),
                Math.max(1, Math.round(boundsDimensions.y) + 1),
                Math.max(1, Math.round(boundsDimensions.z) + 1),
            ) :
            new Vector3(0, 0, 0);

        StatusHandler.info(LOC('voxelise.voxel_count', { count: voxelCount }));
        StatusHandler.info(LOC('voxelise.voxel_mesh_dimensions', {
            x: blockDimensions.x,
            y: blockDimensions.y,
            z: blockDimensions.z,
        }));

        return {
            voxelCount,
            dimensions: blockDimensions,
        };
    }

    public applyVoxelDeltas(params: ApplyVoxelDeltasParams.Input): ApplyVoxelDeltasParams.Output {
        ASSERT(this._loadedVoxelMesh !== undefined, 'No voxel mesh available for delta sync');

        const { voxelCount, modifiedCount } = this._loadedVoxelMesh.applyVoxelDeltas(params.deltas);
        if (modifiedCount > 0) {
            this._loadedBlockMesh = undefined;
            this._voxelMeshChunkIndex = 0;
            if (params.commitToBase !== false) {
                this._baseVoxelMesh = this._loadedVoxelMesh.clone();
            }
        }

        const boundsDimensions = this._loadedVoxelMesh.getBounds().getDimensions();
        const blockDimensions = voxelCount > 0 ?
            new Vector3(
                Math.max(1, Math.round(boundsDimensions.x) + 1),
                Math.max(1, Math.round(boundsDimensions.y) + 1),
                Math.max(1, Math.round(boundsDimensions.z) + 1),
            ) :
            new Vector3(0, 0, 0);

        return {
            voxelCount,
            modifiedCount,
            dimensions: blockDimensions,
        };
    }

    private _voxelMeshChunkIndex = 0;
    private _voxelMeshProgressHandle?: TTaskHandle;
    public renderChunkedVoxelMesh(params: RenderNextVoxelMeshChunkParams.Input): RenderNextVoxelMeshChunkParams.Output {
        ASSERT(this._loadedVoxelMesh !== undefined);

        if (params.resetChunkIndex) {
            this._voxelMeshChunkIndex = 0;
        }
        const isFirstChunk = this._voxelMeshChunkIndex === 0;
        if (isFirstChunk) {
            this._voxelMeshProgressHandle = ProgressManager.Get.start('VoxelMeshBuffer');
            this._loadedVoxelMesh.setRenderParams(params);
        }

        const buffer = this._loadedVoxelMesh.getChunkedBuffer(this._voxelMeshChunkIndex);
        ++this._voxelMeshChunkIndex;

        if (this._voxelMeshProgressHandle !== undefined) {
            if (buffer.moreVoxelsToBuffer) {
                ProgressManager.Get.progress(this._voxelMeshProgressHandle, buffer.progress);
            } else {
                ProgressManager.Get.end(this._voxelMeshProgressHandle);
                this._voxelMeshProgressHandle = undefined;
            }
        }

        return {
            buffer: buffer,
            dimensions: this._loadedVoxelMesh.getBounds().getDimensions(),
            voxelSize: 1.0 / params.desiredHeight,
            enableAmbientOcclusion: params.enableAmbientOcclusion,
            hasSubVoxels: this._loadedVoxelMesh.hasSubVoxelData(),
            moreVoxelsToBuffer: buffer.moreVoxelsToBuffer,
            isFirstChunk: isFirstChunk,
        };
    }

    public assign(params: AssignParams.Input): AssignParams.Output {
        ASSERT(this._loadedVoxelMesh !== undefined);

        this._loadedBlockMesh = BlockMesh.createFromVoxelMesh(this._loadedVoxelMesh, params);

        this._blockMeshChunkIndex = 0;

        return {
        };
    }

    private _blockMeshChunkIndex = 0;
    //private _blockMeshProgressHandle?: TTaskHandle;
    public renderChunkedBlockMesh(params: RenderNextBlockMeshChunkParams.Input): RenderNextBlockMeshChunkParams.Output {
        ASSERT(this._loadedBlockMesh !== undefined);

        if (params.resetChunkIndex) {
            this._blockMeshChunkIndex = 0;
        }
        const isFirstChunk = this._blockMeshChunkIndex === 0;
        if (isFirstChunk) {
            //this._blockMeshProgressHandle = ProgressManager.Get.start('BlockMeshBuffer');
        }

        const buffer = this._loadedBlockMesh.getChunkedBuffer(this._blockMeshChunkIndex);
        ++this._blockMeshChunkIndex;

        /*
        if (this._blockMeshProgressHandle !== undefined) {
            if (buffer.moreBlocksToBuffer) {
                ProgressManager.Get.progress(this._blockMeshProgressHandle, buffer.progress);
            } else {
                ProgressManager.Get.end(this._blockMeshProgressHandle);
                this._blockMeshProgressHandle = undefined;
            }
        }
        */

        const atlas = Atlas.load(params.textureAtlas);
        ASSERT(atlas !== undefined);

        return {
            buffer: buffer,
            bounds: this._loadedBlockMesh.getBounds(),
            atlasTexturePath: atlas.getAtlasTexturePath(),
            atlasSize: atlas.getAtlasSize(),
            moreBlocksToBuffer: buffer.moreBlocksToBuffer,
            isFirstChunk: isFirstChunk,
            assignMeta: isFirstChunk ? this._loadedBlockMesh.getAssignMeta() : undefined,
            blockInspectMeta: buffer.inspectEntries,
        };
    }

    /*
    public renderBlockMesh(params: RenderBlockMeshParams.Input): RenderBlockMeshParams.Output {
        ASSERT(this._loadedBlockMesh !== undefined);

        const atlas = Atlas.load(params.textureAtlas);
        ASSERT(atlas !== undefined);

        return {
            buffer: this._loadedBlockMesh.getBuffer(),
            dimensions: this._loadedBlockMesh.getVoxelMesh().getBounds().getDimensions(),
            atlasTexturePath: atlas.getAtlasTexturePath(),
            atlasSize: atlas.getAtlasSize(),
        };
    }
    */

    public replaceBlock(params: ReplaceBlockParams.Input): ReplaceBlockParams.Output {
        ASSERT(this._loadedBlockMesh !== undefined, 'No block mesh assigned yet');
        const res = params.mode === 'undo' ?
            this._loadedBlockMesh.undoLastReplace() :
            this._loadedBlockMesh.replaceBlockType(params.sourceBlock, params.targetBlock, {
                sourceBlocks: params.sourceBlocks,
                scope: params.scope,
                sliceY: params.sliceY,
                mode: params.mode === 'auto-palette' ? 'auto-palette' : 'swap',
                activePalette: params.activePalette,
            });
        if (res.replacedCount > 0) {
            this._blockMeshChunkIndex = 0;
        }
        return res;
    }

    public preview(params: PreviewParams.Input): PreviewParams.Output {
        ASSERT(this._loadedBlockMesh !== undefined, 'No block mesh assigned yet');
        return this._loadedBlockMesh.getBlockSummary();
    }

    public export(params: ExportParams.Input): ExportParams.Output {
        ASSERT(this._loadedBlockMesh !== undefined);

        const targetVersion = resolveMinecraftVersion(params.minecraftVersion);
        const dataVersion = getMinecraftDataVersion(targetVersion);
        if (targetVersion === '26.3' && (params.exporter === 'litematic' || params.exporter === 'schem' || params.exporter === 'nbt')) {
            const unsupported = countUnsupportedBlocksForVersion(
                this._loadedBlockMesh.getBlocks().map((b) => b.blockInfo.name),
                targetVersion,
            );
            if (unsupported.count > 0) {
                StatusHandler.warning(LOC('export.unsupported_mc_version_blocks', {
                    count: unsupported.count,
                    unique: unsupported.unique.length,
                    version: targetVersion,
                }));
            }
        }

        const exporter: IExporter = ExporterFactory.GetExporter(params.exporter);
        const options = params.exporter === 'litematic' ?
            { ...params.litematicOptions, minecraftVersion: targetVersion, dataVersion } :
            (params.exporter === 'schem' || params.exporter === 'nbt') ?
                { minecraftVersion: targetVersion, dataVersion } :
                undefined;
        const files = exporter.export(this._loadedBlockMesh, options);

        return {
            files: files,
        };
    }
}
