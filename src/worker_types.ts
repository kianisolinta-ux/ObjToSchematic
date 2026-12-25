import { FallableBehaviour } from './block_mesh';
import { TMaterialFilter } from './block_styles';
import { Bounds } from './bounds';
import { TBlockMeshBufferDescription, TMeshBufferDescription, TVoxelMeshBufferDescription } from './buffer';
import { RGBA, RGBAUtil } from './colour';
import { TColourStyle } from './colour_styles';
import { TStructureExport } from './exporters/base_exporter';
import { TExporters } from './exporters/exporters';
import { LitematicExportOptions } from './exporters/litematic_exporter';
import { TDelightAlgorithm } from './intrinsic_delight';
import { IMeshDelightState, MaterialMap } from './mesh';
import { MeshRepairStats } from './mesh_repair';
import { TMinecraftTargetVersion } from './minecraft_versions';
import { IMonochromeAssignSnapshot } from './monochrome_patterns';
import { ISceneLightingBakeParams } from './scene_lights';
import { TMessage } from './ui/console';
import { ColourSpace } from './util';
import { AppError } from './util/error_util';
import { TAxis, TDichromeThresholdMode } from './util/type_util';
import { TBlockSelectionAlgorithm, TDithering, TLightingPlacement, TLightingScope } from './util/type_util';
import { Vector3 } from './vector';
import { TVoxelOverlapRule } from './voxel_mesh';
import { TVoxelModelMeta } from './voxel_model_io';
import { IMorphModifierStep, TMorphMode, TVoxelMirrorAxis } from './voxel_postprocess';
import { TVoxelRotationAlgorithm } from './voxel_rotate_types';
import { TVoxelisers } from './voxelisers/voxelisers';

export namespace InitParams {
    export type Input = {
    }

    export type Output = {
    }
}

export namespace SettingsParams {
    export type Input = {
        language: string,
    }

    export type Output = {
    }
}

export namespace ImportParams {
    export type Input = {
        file: File,
        rotation: Vector3,
    }

    export type Output = {
        triangleCount: number,
        dimensions: Vector3,
        materials: MaterialMap,
    }
}

export namespace RenderMeshParams {
    export type Input = {

    }

    export type Output = {
        buffers: TMeshBufferDescription[],
        dimensions: Vector3
    }
}

export namespace SetMaterialsParams {
    export type Input = {
        materials: MaterialMap
    }

    export type Output = {
        materials: MaterialMap,
        materialsChanged: string[],
    }
}

export namespace VoxeliseParams {
    export type Input = {
        constraintAxis: TAxis,
        voxeliser: TVoxelisers,
        size: number,
        useMultisampleColouring: boolean,
        enableAmbientOcclusion: boolean,
        voxelOverlapRule: TVoxelOverlapRule,
        surfaceRadius?: number,
        coverageThreshold?: number,
        morphMode?: TMorphMode,
        morphPasses?: number,
        morphStack?: IMorphModifierStep[],
        voxelMirror?: TVoxelMirrorAxis,
        addBasePlinth?: boolean,
        plinthThickness?: number,
        plinthRadius?: number,
        plinthPadding?: number,
        plinthEmbed?: number,
        hollow?: boolean,
        wallThickness?: number,
        removeFloatingIslands?: boolean,
        minIslandSize?: number,
        sceneLighting?: ISceneLightingBakeParams,
    }

    export type Output = {

    }
}

/*
export namespace RenderVoxelMeshParams {
    export type Input = {
        desiredHeight: number,
        enableAmbientOcclusion: boolean,
    }

    export type Output = {
        buffer: TVoxelMeshBufferDescription,
        dimensions: Vector3,
        voxelSize: number,
    }
}
*/

export namespace RenderNextVoxelMeshChunkParams {
    export type Input = {
        desiredHeight: number,
        enableAmbientOcclusion: boolean,
        resetChunkIndex?: boolean,
    }

    export type Output = {
        buffer: TVoxelMeshBufferDescription,
        dimensions: Vector3,
        voxelSize: number,
        enableAmbientOcclusion?: boolean,
        hasSubVoxels?: boolean,
        moreVoxelsToBuffer: boolean,
        isFirstChunk: boolean,
    }
}

export namespace SaveVoxelModelParams {
    export type Input = {
        modelName?: string,
        constraintAxis?: TAxis,
        size?: number,
        enableAmbientOcclusion?: boolean,
        voxelOverlapRule?: TVoxelOverlapRule,
    }

    export type Output = {
        content: string,
        voxelCount: number,
        dimensions: Vector3,
    }
}

export namespace LoadVoxelModelParams {
    export type Input = {
        jsonText: string,
        enableAmbientOcclusion?: boolean,
    }

    export type Output = {
        voxelCount: number,
        dimensions: Vector3,
        desiredHeight: number,
        meta: TVoxelModelMeta,
    }
}

export namespace VoxelPostParams {
    export type Input = {
        rotation: Vector3,
        algorithm?: TVoxelRotationAlgorithm,
        closeHoles?: boolean,
    }

    export type Output = {
        voxelCount: number,
        dimensions: Vector3,
    }
}

export type TVoxelDeltaRecord = {
    x: number,
    y: number,
    z: number,
    colour: RGBA | null,
};

export namespace ApplyVoxelDeltasParams {
    export type Input = {
        deltas: TVoxelDeltaRecord[],
        commitToBase?: boolean,
    }

    export type Output = {
        voxelCount: number,
        modifiedCount: number,
        dimensions: Vector3,
    }
}

export type TAtlasId = string;
export type TPaletteId = string;

export interface TDichromeToneConfig {
    mode: 'weights' | 'percentages';
    values: number[];
    percentages: number[];
}

export namespace AssignParams {
    export type Input = {
        textureAtlas: TAtlasId,
        blockPalette: string[],
        blockSelectionAlgorithm: TBlockSelectionAlgorithm,
        dichromeToneBias?: number | { x: number, y: number } | TDichromeToneConfig,
        dichromeThresholdMode?: TDichromeThresholdMode,
        dithering: TDithering,
        ditheringMagnitude: number,
        blockFilter: boolean,
        blockFilterThreshold: number,
        colourSpace: ColourSpace,
        fallable: FallableBehaviour,
        resolution: RGBAUtil.TColourAccuracy,
        calculateLighting: boolean,
        lightThreshold: number,
        lightingPlacement: TLightingPlacement,
        lightingScope: TLightingScope,
        lightingLightBlock: string,
        contextualAveraging: boolean,
        errorWeight: number,
        brightnessOffset?: number,
        saturationOffset?: number,
        contrastOffset?: number,
        temperatureOffset?: number,
        colourStyle?: TColourStyle,
        colourStyleStrength?: number,
        materialFilter?: TMaterialFilter,
        flammabilityFilter?: 'all' | 'flammable' | 'non-flammable',
        maxBlockTypes?: number,
        dichromeMonochromeMode?: boolean,
        dichromeMonochromeSettings?: IMonochromeAssignSnapshot,
        dichromeMonochromeData?: {
            coords: Int32Array;
            states: Uint8Array;
        },
    }

    export type Output = {

    }
}

export type TAssignInspectMeta = {
    algorithm: TBlockSelectionAlgorithm,
    dithering: TDithering,
    errorWeight: number,
    contextualAveraging: boolean,
    fallable: FallableBehaviour,
    resolution: RGBAUtil.TColourAccuracy,
    materialFilter: TMaterialFilter,
    blockFilter: boolean,
    maxBlockTypes: number,
    calculateLighting: boolean,
    hasColourGrading: boolean,
    activePalette: string[],
};

export type TBlockInspectChunkEntry = {
    faceVisibility: number,
    isFallableBlocked: boolean,
    isGrassBlocked: boolean,
    colourError: number,
};

export namespace RenderNextBlockMeshChunkParams {
    export type Input = {
        textureAtlas: TAtlasId,
        resetChunkIndex?: boolean,
    }

    export type Output = {
        buffer: TBlockMeshBufferDescription,
        bounds: Bounds,
        atlasTexturePath: string,
        atlasSize: number,
        moreBlocksToBuffer: boolean,
        isFirstChunk: boolean,
        assignMeta?: TAssignInspectMeta,
        blockInspectMeta?: TBlockInspectChunkEntry[],
    }
}

/*
export namespace RenderBlockMeshParams {
    export type Input = {
        textureAtlas: TAtlasId,
    }

    export type Output = {
        buffer: TBlockMeshBufferDescription,
        dimensions: Vector3,
        atlasTexturePath: string,
        atlasSize: number,
    }
}
*/

export type TBlockSummaryItem = {
    name: string;
    count: number;
    hexColour: string;
    percentage: number;
};

export namespace PreviewParams {
    export type Input = {
    }

    export type Output = {
        total: number;
        unique: number;
        blocks: TBlockSummaryItem[];
    }
}

export namespace ExportParams {
    export type Input = {
        exporter: TExporters,
        minecraftVersion?: TMinecraftTargetVersion,
        litematicOptions?: LitematicExportOptions,
    }

    export type Output = {
        files: TStructureExport
    }
}

export namespace ExportGlbParams {
    export type Input = {
        modelName?: string,
        groundAndCenter?: boolean,
        preserveCurrentGeometry?: boolean,
        forceRecomputeNormals?: boolean,
        removeSmallIslands?: boolean,
        minIslandTriangles?: number,
    }

    export type Output = {
        glbBytes: Uint8Array,
        stats: MeshRepairStats,
    }
}

export type TReplaceScope = 'all' | 'layer' | 'surface' | 'hidden';
export type TReplaceMode = 'swap' | 'auto-palette' | 'undo';

export namespace ReplaceBlockParams {
    export type Input = {
        sourceBlock: string,
        sourceBlocks?: string[],
        targetBlock: string,
        scope?: TReplaceScope,
        sliceY?: number,
        mode?: TReplaceMode,
        activePalette?: string[],
    }

    export type Output = {
        replacedCount: number,
        sourceName: string,
        targetName: string,
        canUndo?: boolean,
        undone?: boolean,
    }
}

export type TaskParams =
    | { type: 'Started', taskId: string }
    | { type: 'Progress', taskId: string, percentage: number }
    | { type: 'Finished', taskId: string }

export namespace ApplyDelightParams {
    export type Input = {
        algorithm: TDelightAlgorithm;
        strength: number;
        specularRemoval: number;
        shadowLift: number;
        aoRays?: number;
        brightnessOffset?: number;
    };
    export type Output = {
        buffers: TMeshBufferDescription[];
        dimensions: Vector3;
        delightState: IMeshDelightState;
    };
}

export namespace ToggleDelightTextureParams {
    export type Input = {
        useDelighted: boolean;
    };
    export type Output = {
        buffers: TMeshBufferDescription[];
        dimensions: Vector3;
        delightState?: IMeshDelightState;
    };
}

export type TToWorkerMessage =
    | { action: 'Init', params: InitParams.Input }
    | { action: 'Settings', params: SettingsParams.Input }
    | { action: 'Import', params: ImportParams.Input }
    | { action: 'SetMaterials', params: SetMaterialsParams.Input }
    | { action: 'RenderMesh', params: RenderMeshParams.Input }
    | { action: 'ApplyDelight', params: ApplyDelightParams.Input }
    | { action: 'ToggleDelightTexture', params: ToggleDelightTextureParams.Input }
    | { action: 'ExportGlb', params: ExportGlbParams.Input }
    | { action: 'Voxelise', params: VoxeliseParams.Input }
    | { action: 'SaveVoxelModel', params: SaveVoxelModelParams.Input }
    | { action: 'LoadVoxelModel', params: LoadVoxelModelParams.Input }
    | { action: 'VoxelPost', params: VoxelPostParams.Input }
    | { action: 'ApplyVoxelDeltas', params: ApplyVoxelDeltasParams.Input }
    //| { action: 'RenderVoxelMesh', params: RenderVoxelMeshParams.Input }
    | { action: 'RenderNextVoxelMeshChunk', params: RenderNextVoxelMeshChunkParams.Input }
    | { action: 'Assign', params: AssignParams.Input }
    //| { action: 'RenderBlockMesh', params: RenderBlockMeshParams.Input }
    | { action: 'RenderNextBlockMeshChunk', params: RenderNextBlockMeshChunkParams.Input }
    | { action: 'ReplaceBlock', params: ReplaceBlockParams.Input }
    | { action: 'Preview', params: PreviewParams.Input }
    | { action: 'Export', params: ExportParams.Input }

export type TFromWorkerMessage =
    | { action: 'KnownError', error: AppError }
    | { action: 'UnknownError', error: Error }
    | { action: 'Progress', payload: TaskParams }
    | ({ messages: TMessage[] } & (
        | { action: 'Init', result: InitParams.Output }
        | { action: 'Settings', result: SettingsParams.Output }
        | { action: 'Import', result: ImportParams.Output }
        | { action: 'SetMaterials', result: SetMaterialsParams.Output }
        | { action: 'RenderMesh', result: RenderMeshParams.Output }
        | { action: 'ApplyDelight', result: ApplyDelightParams.Output }
        | { action: 'ToggleDelightTexture', result: ToggleDelightTextureParams.Output }
        | { action: 'ExportGlb', result: ExportGlbParams.Output }
        | { action: 'Voxelise', result: VoxeliseParams.Output }
        | { action: 'SaveVoxelModel', result: SaveVoxelModelParams.Output }
        | { action: 'LoadVoxelModel', result: LoadVoxelModelParams.Output }
        | { action: 'VoxelPost', result: VoxelPostParams.Output }
        | { action: 'ApplyVoxelDeltas', result: ApplyVoxelDeltasParams.Output }
        //| { action: 'RenderVoxelMesh', result: RenderVoxelMeshParams.Output }
        | { action: 'RenderNextVoxelMeshChunk', result: RenderNextVoxelMeshChunkParams.Output }
        | { action: 'Assign', result: AssignParams.Output }
        //| { action: 'RenderBlockMesh', result: RenderBlockMeshParams.Output }
        | { action: 'RenderNextBlockMeshChunk', result: RenderNextBlockMeshChunkParams.Output }
        | { action: 'ReplaceBlock', result: ReplaceBlockParams.Output }
        | { action: 'Preview', result: PreviewParams.Output }
        | { action: 'Export', result: ExportParams.Output }));

