import * as twgl from 'twgl.js';

import TORCH_TEXTURE from '../res/minecraft/assets/textures/block/torch.png';
import VANILLA_TEXTURE from '../res/minecraft/atlases/blocks.png';
import ENTITIES_TEXTURE from '../res/minecraft/atlases/entities_atlas.png';
import FULL_BLOCKS_TEXTURE from '../res/minecraft/atlases/full_blocks.png';
import { Atlas } from './atlas';
import { EFaceVisibility } from './block_assigner';
import { BlockMesh } from './block_mesh';
import { Bounds } from './bounds';
import { BufferGenerator } from './buffer';
import { IBuildBlockRecord } from './build_planner';
import { ArcballCamera } from './camera';
import {
    computeHorizonGridOriginXZ,
    computeOriginAxisWorldScale,
    MIN_ORBIT_DISTANCE,
    ORIGIN_AXIS_ARROW_LENGTH,
    wrapHorizonGridAnchoredCells,
} from './camera_scale';
import { computeGroundedGridOffset, IBlockCollider } from './character_camera';
import { RGBA, RGBAUtil } from './colour';
import { AppConfig } from './config';
import { AppRuntimeConstants } from './constants';
import { ICameraUniformProvider } from './experimental_viewport';
import { DebugGeometryTemplates } from './geometry';
import { InteractionManager } from './interaction';
import { buildMcEntitiesMesh } from './mc_entities_render';
import { buildMcExtraBlocksSplitMesh, isInvisibleMcBlock, shouldRenderAsMcExtraBlock } from './mc_extra_blocks';
import {
    buildCulledOpaqueBlockChunks,
    IChunkAabb,
    IMapOpaqueBlockRecord,
    isOpaqueFullCubeShortName,
    isWorldAabbVisibleInWvp,
} from './mc_map_mesher';
import { IExperimentalMeshMonochromeModifier, MaterialType, Mesh, SolidMaterial, TexturedMaterial } from './mesh';
import {
    buildMonochromeSnapshotSignature,
    clampMonoBrightness,
    clampMonoContrast,
    clampMonoRotationDeg,
    clampMonoScale,
    computeMonochromeStateGrid,
    computeMonoTileSizeFromDefaultPx,
    DEFAULT_MONOCHROME_SETTINGS,
    getCustomMonochromePatternById,
    getMonochromePatternDescriptor,
    IMonochromeAssignSnapshot,
    isBuiltinMonochromePatternId,
    isColourToneSupportedForMesh,
    loadCustomMonochromePatterns,
    patternBytesToRGBA,
    projectionToInt,
    TColourToneMode,
    TMonochromePatternId,
    TMonochromeProjection,
} from './monochrome_patterns';
import { RenderBuffer } from './render_buffer';
import {
    AXIS_NORMALS,
    buildPreviewDeltaMat4,
    clampAngleDegrees,
    computeCompactGizmoRadius,
    computeGizmoVisibility,
    computeRingDragStepDegrees,
    hitTestRotationCircles,
    IRotationAngles,
    TRotationAxis,
} from './rotation_gizmo_helpers';
import {
    applyLightAxisMove,
    applyLightAxisRotate,
    applyLightScreenMove,
    clampDelightBrightness,
    computeLightBasis,
    computeLightRenderMetrics,
    createDefaultSceneLight,
    hexToRgbUnit,
    hitTestSceneLights,
    ISceneLight,
    ISceneLightHitResult,
    ISceneLightPatch,
    ISceneLightUniformArrays,
    MAX_SCENE_LIGHTS,
    packSceneLightUniforms,
    patchSceneLight,
    TSceneLightHitPart,
} from './scene_lights';
import { ShaderManager } from './shaders';
import {
    computeSliceLayerBlockSummary,
    computeSliceLayerStats,
    SliceLayerBlockSummary,
    SliceLayerStats,
} from './slice_stats';
import { EImageChannel } from './texture';
import { UI } from './ui/layout';
import { LOG_ERROR } from './util/log_util';
import { TAxis } from './util/type_util';
import { UIUtil } from './util/ui_util';
import { Vector3 } from './vector';
import {
    applyVoxelOps,
    buildSpatialChunkMeshData,
    encodeVoxelKey,
    VoxelEditGrid,
    VoxelEditHistory,
    VoxelEditInput,
    VoxelMaskSet,
} from './voxel_edit_engine';
import { VoxelMesh } from './voxel_mesh';
import {
    disableAllVertexAttribArrays,
    normalizeMaxVertexAttribs,
    resolveMeshTypeAfterClearBlockMesh,
} from './webgl_state';
import { RenderMeshParams, RenderNextBlockMeshChunkParams, RenderNextVoxelMeshChunkParams, TAssignInspectMeta, TVoxelDeltaRecord } from './worker_types';

export interface IBlockInspectData {
    gridPos: [number, number, number];
    blockName: string;
    sourceColour: RGBA;
    colourError: number;
    faceVisibility?: number;
    isFallableBlocked?: boolean;
    isGrassBlocked?: boolean;
}

/* eslint-disable */
export enum MeshType {
    None,
    TriangleMesh,
    VoxelMesh,
    BlockMesh
}
/* eslint-enable */

/* eslint-disable */

enum EDebugBufferComponents {
    Wireframe,
    Normals,
    Bounds,
    Dev,
}
/* eslint-enable */

/**
 * Dedicated type for passing to shaders for solid materials
 */
type InternalSolidMaterial = {
    type: MaterialType.solid,
    colourArray: number[],
}

/**
 * Dedicated type for passing to shaders for textured materials
 */
type InternalTextureMaterial = {
    type: MaterialType.textured,
    diffuseTexture: WebGLTexture,
    // The texture to sample alpha values from (if is using a texture map)
    alphaTexture: WebGLTexture,
    // What texture channel to sample the alpha value from
    alphaChannel: EImageChannel,
    // What alpha value to use (only used if using constant transparency mode)
    alphaValue: number,
    tintColour: number[],
    alphaCutoff: number,
};

export type IExperimentalGpuScene =
    | {
        kind: 'mesh';
        monoCenter: [number, number, number];
        monoScale: number;
        boundsCenter: [number, number, number];
        boundsRadius: number;
        delight: {
            enabled: boolean;
            brightness: number;
        };
        sceneLights: ISceneLight[];
        packedLights?: ISceneLightUniformArrays;
        shadowDirty: boolean;
        monochrome?: IExperimentalMeshMonochromeModifier;
        parts: Array<{
            material: InternalSolidMaterial | InternalTextureMaterial;
            buffer: twgl.BufferInfo;
            numElements: number;
        }>;
    }
    | {
        kind: 'voxels';
        voxelSize: number;
        gridOffset: [number, number, number];
        enableAO: boolean;
        collider: IBlockCollider;
        chunks: Array<{
            buffer: twgl.BufferInfo;
            numElements: number;
        }>;
    }
    | {
        kind: 'blocks';
        voxelSize: number;
        gridOffset: [number, number, number];
        atlasSize: number;
        colorChart: boolean;
        useBlockLighting: boolean;
        collider: IBlockCollider;
        chunks: Array<{
            buffer: twgl.BufferInfo;
            numElements: number;
            blockCoords: Int32Array;
            blockStageData: Float32Array;
            bounds?: IChunkAabb;
            vertsPerEntry?: number;
        }>;
        extraBlocksBuffer?: {
            buffer: twgl.BufferInfo;
            numElements: number;
        };
        extraBlocksTranslucentBuffer?: {
            buffer: twgl.BufferInfo;
            numElements: number;
        };
        entitiesBuffer?: {
            buffer: twgl.BufferInfo;
            numElements: number;
        };
    };

export interface IBuildStagePreviewState {
    activeStage?: number;
    maxVisibleY: number;
    highlightMinY: number;
    highlightMaxY: number;
    selectedBlockNames?: string[];
}

export class Renderer {
    public _gl: WebGL2RenderingContext;
    private _maxVertexAttribs: number = 16;

    private _backgroundColour: RGBA = { r: 0.125, g: 0.125, b: 0.125, a: 1.0 };
    private _atlasTexture?: WebGLTexture;
    private _torchTexture?: WebGLTexture;
    private _fullBlocksTexture?: WebGLTexture;
    private _entitiesTexture?: WebGLTexture;

    private _atlasSize: number = 1.0;
    private _meshToUse: MeshType = MeshType.None;
    private _voxelSize: number = 1.0;
    private _gridOffset: Vector3 = new Vector3(0, 0, 0);
    private _sliceHeight: number = 0.0;

    private _modelsAvailable: number;

    private _materialBuffers: Map<string, {
        material: InternalSolidMaterial | InternalTextureMaterial,
        buffer: twgl.BufferInfo,
        numElements: number,
        materialName: string,
    }>;
    private _delightMaterialCache: Map<string, {
        originalTexture?: WebGLTexture;
        delightedTexture?: WebGLTexture;
        originalColour?: number[];
        delightedColour?: number[];
    }> = new Map();
    private _meshBuffersData: Array<{
        positions: Float32Array;
        indices: Uint32Array;
        texcoords: Float32Array;
        materialName: string;
    }> = [];
    public _voxelBuffer?: twgl.BufferInfo[];
    private _voxelDataCache: Array<{ position: [number, number, number] }> | null = null;
    private _voxelEditGrid: VoxelEditGrid = new VoxelEditGrid();
    private _voxelEditHistory: VoxelEditHistory = new VoxelEditHistory(100);
    private _voxelMaskSet: VoxelMaskSet = new VoxelMaskSet();
    private _spatialVoxelChunks: Map<number, {
        bufferInfo: twgl.BufferInfo;
        numElements: number;
        faceCount: number;
        faceVoxelKeys: Float64Array;
        monoWhiteData: Float32Array;
    }> = new Map();
    private _voxelAmbientOcclusion: boolean = true;
    private _maskOverlayBuffer?: RenderBuffer;
    private _maskOverlayVersion: number = -1;
    private _editPreviewVoxels: Array<{ x: number; y: number; z: number; colour: RGBA }> = [];
    private _editPreviewBuffer?: RenderBuffer;
    private _onVoxelEditsCommitted?: (info: {
        deltas: TVoxelDeltaRecord[];
        voxelCount: number;
        boundsChanged: boolean;
    }) => void;
    private _blockBuffer?: twgl.BufferInfo[];
    private _blockChunkStages: Array<{
        bufferInfo: twgl.BufferInfo;
        blockCoords: Int32Array;
        stageData: Float32Array;
    }> = [];
    private _buildStageMap: Map<string, number> = new Map();
    private _expEmptyBlockIds: Float32Array = new Float32Array(64);
    private _expStageSelectBlockIds: Float32Array = new Float32Array(64);
    private _blockSelectionData: Array<{ position: [number, number, number], id: number }> = [];
    private _blockColliderKeys: Set<number> = new Set();
    private _blockInspectData: Map<number, IBlockInspectData> = new Map();
    private _assignInspectMeta?: TAssignInspectMeta;
    private _blockEditGrid: VoxelEditGrid = new VoxelEditGrid();
    private _blockYs: number[] = [];
    private _selectedBlockNames: Set<string> = new Set<string>();
    private _stageSelectedIteration: number = 0;
    private _stageSelectedBlockNames: Set<string> = new Set<string>();
    private _selectionOutlineBuffer: RenderBuffer;
    private _selectionOutlineCount: number = 0;
    private _blockBounds: Bounds;
    private _axisBuffer: RenderBuffer;

    private _axisHighlightBuffer: {
        x: { enabled: boolean, buffer: RenderBuffer },
        y: { enabled: boolean, buffer: RenderBuffer },
        z: { enabled: boolean, buffer: RenderBuffer },
    };

    private _isGridComponentEnabled: { [bufferComponent: string]: boolean };
    private _axesEnabled: boolean;
    private _nightVisionEnabled: boolean;
    private _sliceViewEnabled: boolean;
    private _buildStagePreview: IBuildStagePreviewState | null = null;
    private _colorChartEnabled: boolean = false;
    private _colourToneMode: TColourToneMode = 'normal';
    private _monoPatternId: TMonochromePatternId = DEFAULT_MONOCHROME_SETTINGS.patternId;
    private _monoPatternScale: number = DEFAULT_MONOCHROME_SETTINGS.scale;
    private _monoRotationDeg: number = DEFAULT_MONOCHROME_SETTINGS.rotationDeg;
    private _monoContrast: number = DEFAULT_MONOCHROME_SETTINGS.contrast;
    private _monoBrightness: number = DEFAULT_MONOCHROME_SETTINGS.brightness;
    private _monoProjection: TMonochromeProjection = DEFAULT_MONOCHROME_SETTINGS.projection;
    private _meshMonoCenter: [number, number, number] = [0, 0, 0];
    private _meshMonoScale: number = 1.0;
    private _monoPatternTextures: Map<TMonochromePatternId, WebGLTexture> = new Map();
    private _voxelMonoCacheKey: string = '';
    private _voxelMonoValues: Map<number, 0 | 1> = new Map();
    private _voxelMonoCoords: Int32Array = new Int32Array(0);
    private _voxelMonoStates: Uint8Array = new Uint8Array(0);

    private _gridBuffers: {
        x: { [meshType: string]: RenderBuffer };
        y: { [meshType: string]: RenderBuffer };
        z: { [meshType: string]: RenderBuffer };
    };
    private _gridEnabled: boolean;
    private _meshWireframeBuffer?: RenderBuffer;
    private _horizonGroundBuffer?: twgl.BufferInfo;
    private _characterVerticalLinesBuffer?: twgl.BufferInfo;
    private _characterVerticalLinesCount = 0;

    private _rotationGizmoEnabled: boolean = false;
    private _appliedVoxelRotation: IRotationAngles = { x: 0, y: 0, z: 0 };
    private _previewVoxelRotation: IRotationAngles = { x: 0, y: 0, z: 0 };
    private _gizmoPivot: Vector3 = new Vector3(0, 0, 0);
    private _gizmoRadius: number = 0.16;
    private _hoveredGizmoAxis: TRotationAxis | null = null;
    private _activeGizmoDragAxis: TRotationAxis | null = null;
    private _gizmoDragHitPoint: Vector3 | null = null;
    private _gizmoDragAccumulatedAngle: number = 0;
    private _gizmoDragDirty: boolean = false;
    private _gizmoCallbacks?: {
        getRotation: () => Vector3;
        onPreviewAngleChange: (rot: IRotationAngles) => void;
        onCircleDragEnd: (rot: IRotationAngles) => void;
        canInteract: () => boolean;
    };
    private _gizmoRingBuffers?: Record<TRotationAxis, {
        normal: RenderBuffer;
        highlight: RenderBuffer;
    }>;

    private _placedImageItems: Array<{
        id: string;
        canvasId: string;
        revision: number;
        selected: boolean;
        visible: boolean;
        opacity: number;
        centerWorld: Vector3;
        right: Vector3;
        up: Vector3;
        normal: Vector3;
        widthWorld: number;
        heightWorld: number;
        pixels: Uint8ClampedArray;
        imgWidth: number;
        imgHeight: number;
    }> = [];
    private _placedImageTextureCache: Map<string, { revision: number; width: number; height: number; texture: WebGLTexture }> = new Map();
    private _placedImageShowHandles: boolean = false;

    private _unlitFlatMode: boolean = false;
    private _delightBrightness: number = 0;
    private _sceneLights: ISceneLight[] = [];
    private _selectedLightId: string | null = null;
    private _hoveredLightHit: ISceneLightHitResult | null = null;
    private _aimPickLightId: string | null = null;
    private _activeLightDrag: {
        lightId: string;
        part: TSceneLightHitPart;
        hitWorldPoint: Vector3;
        startPos: { x: number; y: number; z: number };
        startRot: IRotationAngles;
        startMousePx: { x: number; y: number };
        prevMousePx: { x: number; y: number };
        prevRay: { origin: Vector3; dir: Vector3 };
        hasMovedBeyondThreshold: boolean;
    } | null = null;
    private _lightNextIndex: number = 1;
    private _onOpenLightSettings?: (lightId: string, clientPos?: { x: number; y: number }) => void;
    private _onLightsChanged?: (lights: readonly ISceneLight[], selectedLightId: string | null) => void;
    private _canInteractSceneLights?: () => boolean;
    private _shadowAtlasTexture?: WebGLTexture;
    private _shadowAtlasFbo?: WebGLFramebuffer;
    private _shadowAtlasDepthRb?: WebGLRenderbuffer;
    private _shadowAtlasDirty: boolean = true;
    private _sceneBoundsCenter: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
    private _sceneBoundsRadius: number = 1.2;
    private _experimentalTextureRevision: number = 0;
    private _experimentalShadowOwner: IExperimentalGpuScene | null = null;

    private static _instance: Renderer;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private constructor() {
        const webgl2Context = (<HTMLCanvasElement>document.getElementById('canvas')).getContext('webgl2', {
            alpha: false,
        });

        if (webgl2Context === null) {
            throw new Error('Could not get WebGL2');
        }

        this._gl = webgl2Context;
        this._maxVertexAttribs = normalizeMaxVertexAttribs(
            this._gl.getParameter(this._gl.MAX_VERTEX_ATTRIBS),
        );
        twgl.addExtensionsToContext(this._gl);

        this._backgroundColour = AppConfig.Get.VIEWPORT_BACKGROUND_COLOUR;

        this._modelsAvailable = 0;
        this._materialBuffers = new Map();

        this._gridBuffers = { x: {}, y: {}, z: {} };
        this._gridEnabled = true;

        this._isGridComponentEnabled = {};
        this._axesEnabled = true;
        this._nightVisionEnabled = true;
        this._sliceViewEnabled = false;

        this._blockBounds = new Bounds(new Vector3(0, 0, 0), new Vector3(0, 0, 0));

        this._selectionOutlineBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        this._axisBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        this._axisBuffer.add(DebugGeometryTemplates.arrow(new Vector3(0, 0, 0), new Vector3(ORIGIN_AXIS_ARROW_LENGTH, 0, 0), { r: 0.96, g: 0.21, b: 0.32, a: 1.0 }));
        this._axisBuffer.add(DebugGeometryTemplates.arrow(new Vector3(0, 0, 0), new Vector3(0, ORIGIN_AXIS_ARROW_LENGTH, 0), { r: 0.44, g: 0.64, b: 0.11, a: 1.0 }));
        this._axisBuffer.add(DebugGeometryTemplates.arrow(new Vector3(0, 0, 0), new Vector3(0, 0, ORIGIN_AXIS_ARROW_LENGTH), { r: 0.18, g: 0.52, b: 0.89, a: 1.0 }));

        const resizeObserver = new ResizeObserver(() => {
            this.forceRedraw();
        });

        resizeObserver.observe(UIUtil.getElementById('canvas'));

        {
            this._axisHighlightBuffer = {
                x: {
                    enabled: false, buffer: new RenderBuffer([
                        { name: 'position', numComponents: 3 },
                        { name: 'colour', numComponents: 4 },
                    ]),
                },
                y: {
                    enabled: false, buffer: new RenderBuffer([
                        { name: 'position', numComponents: 3 },
                        { name: 'colour', numComponents: 4 },
                    ]),
                },
                z: {
                    enabled: false, buffer: new RenderBuffer([
                        { name: 'position', numComponents: 3 },
                        { name: 'colour', numComponents: 4 },
                    ]),
                },
            };

            this._axisHighlightBuffer.x.buffer.add(DebugGeometryTemplates.line(new Vector3(-10, 0, 0), new Vector3(10, 0, 0), { r: 0.96, g: 0.21, b: 0.32, a: 1.0 }));
            this._axisHighlightBuffer.y.buffer.add(DebugGeometryTemplates.line(new Vector3(0, -10, 0), new Vector3(0, 10, 0), { r: 0.44, g: 0.64, b: 0.11, a: 1.0 }));
            this._axisHighlightBuffer.z.buffer.add(DebugGeometryTemplates.line(new Vector3(0, 0, -10), new Vector3(0, 0, 10), { r: 0.18, g: 0.52, b: 0.89, a: 1.0 }));
        }

        const textureSrc = (typeof VANILLA_TEXTURE === 'object' && (VANILLA_TEXTURE as any)?.default) ?
            (VANILLA_TEXTURE as any).default :
            VANILLA_TEXTURE;

        this._atlasTexture = twgl.createTexture(this._gl, {
            src: textureSrc,
            mag: this._gl.NEAREST,
        }, (err) => {
            if (err) {
                LOG_ERROR(`Atlas texture load error: ${err}`);
            }
            this._experimentalTextureRevision++;
            this.forceRedraw();
        });

        this._ensureTorchTexture();
    }

    private _ensureTorchTexture() {
        if (this._torchTexture) {
            return;
        }
        const torchSrc = (typeof TORCH_TEXTURE === 'object' && (TORCH_TEXTURE as any)?.default) ?
            (TORCH_TEXTURE as any).default :
            TORCH_TEXTURE;

        this._torchTexture = twgl.createTexture(this._gl, {
            src: torchSrc,
            mag: this._gl.NEAREST,
            min: this._gl.NEAREST,
            wrapS: this._gl.CLAMP_TO_EDGE,
            wrapT: this._gl.CLAMP_TO_EDGE,
        }, (err) => {
            if (err) {
                LOG_ERROR(`Torch texture load error: ${err}`);
            }
            this._experimentalTextureRevision++;
            this.forceRedraw();
        });
    }

    private _ensureFullBlocksTexture() {
        if (this._fullBlocksTexture) {
            return;
        }
        const src = (typeof FULL_BLOCKS_TEXTURE === 'object' && (FULL_BLOCKS_TEXTURE as any)?.default) ?
            (FULL_BLOCKS_TEXTURE as any).default :
            FULL_BLOCKS_TEXTURE;
        this._fullBlocksTexture = twgl.createTexture(this._gl, {
            src,
            mag: this._gl.NEAREST,
            min: this._gl.NEAREST,
            wrapS: this._gl.CLAMP_TO_EDGE,
            wrapT: this._gl.CLAMP_TO_EDGE,
        }, (err) => {
            if (err) {
                LOG_ERROR(`Full blocks texture load error: ${err}`);
            }
            this._experimentalTextureRevision++;
            this.forceRedraw();
        });
    }

    private _ensureEntitiesTexture() {
        if (this._entitiesTexture) {
            return;
        }
        const src = (typeof ENTITIES_TEXTURE === 'object' && (ENTITIES_TEXTURE as any)?.default) ?
            (ENTITIES_TEXTURE as any).default :
            ENTITIES_TEXTURE;
        this._entitiesTexture = twgl.createTexture(this._gl, {
            src,
            mag: this._gl.NEAREST,
            min: this._gl.NEAREST,
            wrapS: this._gl.CLAMP_TO_EDGE,
            wrapT: this._gl.CLAMP_TO_EDGE,
        }, (err) => {
            if (err) {
                LOG_ERROR(`Entities texture load error: ${err}`);
            }
            this._experimentalTextureRevision++;
            this.forceRedraw();
        });
    }

    public getExperimentalTextureRevision(): number {
        return this._experimentalTextureRevision;
    }

    public update() {
        ArcballCamera.Get.updateCamera();
    }

    private _redraw = true;
    public forceRedraw() {
        this._redraw = true;
    }

    public draw() {
        if (this._redraw || ArcballCamera.Get.isMoving()) {
            let sceneLightUniforms: ISceneLightUniformArrays | null = null;
            if (this._meshToUse === MeshType.TriangleMesh) {
                sceneLightUniforms = packSceneLightUniforms(
                    this._sceneLights,
                    this._sceneBoundsCenter,
                    this._sceneBoundsRadius,
                );
                this._renderShadowAtlas(sceneLightUniforms);
            }

            this._setupScene();

            switch (this._meshToUse) {
                case MeshType.TriangleMesh:
                    this._drawMesh(sceneLightUniforms ?? undefined);
                    break;
                case MeshType.VoxelMesh:
                    this._drawVoxelMesh();
                    break;
                case MeshType.BlockMesh:
                    this._drawBlockMesh();
                    break;
            };

            this._drawDebug();
            this._syncGizmoDebugDataset();
            this._redraw = false;
        }
    }

    // /////////////////////////////////////////////////////////////////////////

    public isSliceViewerEnabled() {
        return this._sliceViewEnabled && this._meshToUse === MeshType.BlockMesh;
    }

    public toggleSliceViewerEnabled() {
        this._sliceViewEnabled = !this._sliceViewEnabled;
        if (this._selectedBlockNames.size > 0) {
            this._rebuildSelectionOutline();
        }
        this.forceRedraw();
    }

    public canIncrementSliceHeight() {
        return this._blockBounds.max.y > this._sliceHeight;
    }

    public canDecrementSliceHeight() {
        return this._blockBounds.min.y < this._sliceHeight;
    }

    public incrementSliceHeight() {
        if (this.canIncrementSliceHeight()) {
            ++this._sliceHeight;
            if (this._selectedBlockNames.size > 0) {
                this._rebuildSelectionOutline();
            }
            this.forceRedraw();
        }
    }

    public decrementSliceHeight() {
        if (this.canDecrementSliceHeight()) {
            --this._sliceHeight;
            if (this._selectedBlockNames.size > 0) {
                this._rebuildSelectionOutline();
            }
            this.forceRedraw();
        }
    }

    private _lightingAvailable: boolean = false;
    public setLightingAvailable(isAvailable: boolean) {
        this._lightingAvailable = isAvailable;
        if (!isAvailable) {
            this._nightVisionEnabled = true;
        }
    }

    public toggleIsGridEnabled() {
        if (ArcballCamera.Get.isCharacterMode() && this._gridEnabled) {
            return;
        }
        this._gridEnabled = !this._gridEnabled;
        this.forceRedraw();
    }

    public isGridEnabled() {
        return this._gridEnabled;
    }

    public isAxesEnabled() {
        return this._axesEnabled;
    }

    public toggleIsAxesEnabled() {
        this._axesEnabled = !this._axesEnabled;
        if (!this._axesEnabled) {
            this._hoveredGizmoAxis = null;
            this._activeGizmoDragAxis = null;
        }
        this._syncGizmoDebugDataset();
        this.forceRedraw();
    }

    public canToggleNightVision() {
        return this._lightingAvailable;
    }

    public toggleIsNightVisionEnabled() {
        this._nightVisionEnabled = !this._nightVisionEnabled;
        if (!this._lightingAvailable) {
            this._nightVisionEnabled = true;
        }
        this.forceRedraw();
    }

    public isNightVisionEnabled() {
        return this._nightVisionEnabled;
    }

    public toggleIsWireframeEnabled() {
        const isEnabled = !this._isGridComponentEnabled[EDebugBufferComponents.Wireframe];
        this._isGridComponentEnabled[EDebugBufferComponents.Wireframe] = isEnabled;
        this.forceRedraw();
    }

    public isWireframeEnabled(): boolean {
        return Boolean(this._isGridComponentEnabled[EDebugBufferComponents.Wireframe]);
    }

    private _buildWireframeLinesFromBuffers(
        list: Array<{ positions: Float32Array; indices: Uint32Array }>,
        colour: RGBA,
        maxTrianglesPerMesh = 12000,
    ): RenderBuffer {
        const rb = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        for (let m = 0; m < list.length; ++m) {
            const { positions, indices } = list[m];
            const triTotal = Math.floor(indices.length / 3);
            const step = triTotal > maxTrianglesPerMesh ? Math.ceil(triTotal / maxTrianglesPerMesh) : 1;
            for (let t = 0; t < triTotal; t += step) {
                const i0 = indices[t * 3] * 3;
                const i1 = indices[t * 3 + 1] * 3;
                const i2 = indices[t * 3 + 2] * 3;
                const p0 = new Vector3(positions[i0], positions[i0 + 1], positions[i0 + 2]);
                const p1 = new Vector3(positions[i1], positions[i1 + 1], positions[i1 + 2]);
                const p2 = new Vector3(positions[i2], positions[i2 + 1], positions[i2 + 2]);
                rb.add(DebugGeometryTemplates.line(p0, p1, colour));
                rb.add(DebugGeometryTemplates.line(p1, p2, colour));
                rb.add(DebugGeometryTemplates.line(p2, p0, colour));
            }
        }
        return rb;
    }

    public toggleIsNormalsEnabled() {
        const isEnabled = !this._isGridComponentEnabled[EDebugBufferComponents.Normals];
        this._isGridComponentEnabled[EDebugBufferComponents.Normals] = isEnabled;
        this.forceRedraw();
    }

    public toggleIsDevDebugEnabled() {
        const isEnabled = !this._isGridComponentEnabled[EDebugBufferComponents.Dev];
        this._isGridComponentEnabled[EDebugBufferComponents.Dev] = isEnabled;
        this.forceRedraw();
    }

    public disposeBufferInfo(bufferInfo?: twgl.BufferInfo): void {
        if (!bufferInfo) return;
        // Clear any enabled vertex attribute bindings in the active VAO before
        // deleting buffers so subsequent shaders never inherit dangling/null slots.
        disableAllVertexAttribArrays(this._gl, this._maxVertexAttribs);
        if (bufferInfo.attribs) {
            for (const key of Object.keys(bufferInfo.attribs)) {
                const attrib = bufferInfo.attribs[key];
                if (attrib && attrib.buffer) {
                    this._gl.deleteBuffer(attrib.buffer);
                }
            }
        }
        if (bufferInfo.indices) {
            this._gl.deleteBuffer(bufferInfo.indices);
        }
    }

    private _disposeBufferInfo(bufferInfo?: twgl.BufferInfo): void {
        this.disposeBufferInfo(bufferInfo);
    }

    private _disposeDelightMaterialCacheEntry(materialName: string): void {
        const cached = this._delightMaterialCache.get(materialName);
        if (!cached) return;
        const deleted = new Set<WebGLTexture>();
        if (cached.originalTexture && !deleted.has(cached.originalTexture)) {
            this._gl.deleteTexture(cached.originalTexture);
            deleted.add(cached.originalTexture);
        }
        if (cached.delightedTexture && !deleted.has(cached.delightedTexture)) {
            this._gl.deleteTexture(cached.delightedTexture);
            deleted.add(cached.delightedTexture);
        }
        this._delightMaterialCache.delete(materialName);
    }

    private _clearDelightMaterialCache(): void {
        Array.from(this._delightMaterialCache.keys()).forEach((name) => {
            this._disposeDelightMaterialCacheEntry(name);
        });
    }

    private _disposeMaterialBuffers(): void {
        this._clearDelightMaterialCache();
        this._materialBuffers.forEach((entry) => {
            this.disposeBufferInfo(entry.buffer);
        });
        this._materialBuffers.clear();
    }

    private _disposeGizmoRingBuffers(): void {
        if (!this._gizmoRingBuffers) return;
        (['x', 'y', 'z'] as TRotationAxis[]).forEach((axis) => {
            this._gizmoRingBuffers?.[axis].normal.dispose();
            this._gizmoRingBuffers?.[axis].highlight.dispose();
        });
        this._gizmoRingBuffers = undefined;
    }

    private _disposeRawVoxelBuffers(): void {
        if (this._voxelBuffer) {
            for (let i = 0; i < this._voxelBuffer.length; ++i) {
                this._disposeBufferInfo(this._voxelBuffer[i]);
            }
            this._voxelBuffer = undefined;
        }
    }

    private _disposeSpatialVoxelChunks(): void {
        this._spatialVoxelChunks.forEach((entry) => {
            this._disposeBufferInfo(entry.bufferInfo);
        });
        this._spatialVoxelChunks.clear();
    }

    private _disposeBlockBuffers(): void {
        if (this._blockBuffer) {
            for (let i = 0; i < this._blockBuffer.length; ++i) {
                this._disposeBufferInfo(this._blockBuffer[i]);
            }
            this._blockBuffer = undefined;
        }
        this._blockChunkStages = [];
        this._blockInspectData.clear();
        this._blockColliderKeys.clear();
        this._assignInspectMeta = undefined;
    }

    public clearMesh() {
        this._disposeMaterialBuffers();
        this._meshBuffersData = [];
        this._meshWireframeBuffer?.dispose();
        this._meshWireframeBuffer = undefined;
        this._disposeRawVoxelBuffers();
        this._disposeSpatialVoxelChunks();
        this._voxelEditGrid.clear();
        this._voxelEditHistory.clear();
        this._voxelMaskSet.clear();
        this._maskOverlayBuffer?.dispose();
        this._maskOverlayBuffer = undefined;
        this._maskOverlayVersion = -1;
        this._editPreviewVoxels = [];
        this._editPreviewBuffer?.dispose();
        this._editPreviewBuffer = undefined;
        this._voxelDataCache = null;
        this._invalidateVoxelMonoCache();
        this._disposeBlockBuffers();
        this._blockSelectionData = [];
        this._blockEditGrid.clear();
        this._selectionOutlineBuffer.dispose();
        this._appliedVoxelRotation = { x: 0, y: 0, z: 0 };
        this._previewVoxelRotation = { x: 0, y: 0, z: 0 };
        this._hoveredGizmoAxis = null;
        this._activeGizmoDragAxis = null;
        this._disposeGizmoRingBuffers();
        this._aimPickLightId = null;
        this._sceneBoundsCenter = { x: 0, y: 0, z: 0 };
        this._sceneBoundsRadius = 1.2;
        this._markShadowsDirty();

        this._modelsAvailable = 0;
        this.setModelToUse(MeshType.None);
        this._syncGizmoDebugDataset();
    }

    private _createInternalMaterial(
        material: SolidMaterial | TexturedMaterial,
        onTextureLoaded?: () => void,
    ): (InternalSolidMaterial | InternalTextureMaterial) {
        if (material.type === MaterialType.solid) {
            return {
                type: MaterialType.solid,
                colourArray: RGBAUtil.toArray(material.colour),
            };
        } else {
            const handleLoaded = () => {
                this.forceRedraw();
                onTextureLoaded?.();
            };

            const blankTexture = twgl.createTexture(this._gl, {
                min: this._gl.NEAREST,
                mag: this._gl.NEAREST,
                src: [
                    255, 0, 255, 255,
                ],
            }, handleLoaded);

            let diffuseTexture = blankTexture;
            let alphaTexture = diffuseTexture;

            if (material.diffuse !== undefined && material.diffuse.raw !== '') {
                diffuseTexture = twgl.createTexture(this._gl, {
                    src: material.diffuse?.raw, // TODO Unimplemented
                    min: material.interpolation === 'linear' ? this._gl.LINEAR : this._gl.NEAREST,
                    mag: material.interpolation === 'linear' ? this._gl.LINEAR : this._gl.NEAREST,
                    wrap: material.extension === 'clamp' ? this._gl.CLAMP_TO_EDGE : this._gl.REPEAT,
                }, handleLoaded);
            }

            if (material.transparency.type === 'UseAlphaMap') {
                alphaTexture = blankTexture;
                if (material.transparency.alpha !== undefined && material.transparency.alpha.raw !== '') {
                    alphaTexture = twgl.createTexture(this._gl, {
                        src: material.transparency.alpha.raw, // TODO Unimplemented
                        min: material.interpolation === 'linear' ? this._gl.LINEAR : this._gl.NEAREST,
                        mag: material.interpolation === 'linear' ? this._gl.LINEAR : this._gl.NEAREST,
                        wrap: material.extension === 'clamp' ? this._gl.CLAMP_TO_EDGE : this._gl.REPEAT,
                    }, handleLoaded);
                }
            }

            const alphaValue = material.transparency.type === 'UseAlphaValue' ?
                material.transparency.alpha : 1.0;

            let alphaChannel: EImageChannel = EImageChannel.MAX;
            switch (material.transparency.type) {
                case 'None':
                    alphaChannel = EImageChannel.MAX;
                    break;
                case 'UseAlphaValue':
                    alphaChannel = EImageChannel.MAX;
                    break;
                case 'UseDiffuseMapAlphaChannel':
                    alphaChannel = EImageChannel.A;
                    break;
                case 'UseAlphaMap':
                    alphaChannel = material.transparency.channel;
                    break;
            }

            return {
                type: MaterialType.textured,
                diffuseTexture: diffuseTexture,
                alphaTexture: alphaTexture,
                alphaValue: alphaValue,
                alphaChannel: alphaChannel,
                tintColour: material.tint ? RGBAUtil.toArray(material.tint) : [1, 1, 1, 1],
                alphaCutoff: material.alphaCutoff ?? -1.0,
            };
        }
    }

    public recreateMaterialBuffer(materialName: string, material: SolidMaterial | TexturedMaterial) {
        const oldBuffer = this._materialBuffers.get(materialName);
        if (!oldBuffer) {
            return;
        }

        this._disposeDelightMaterialCacheEntry(materialName);
        const internalMaterial = this._createInternalMaterial(material);
        this._materialBuffers.set(materialName, {
            buffer: oldBuffer.buffer,
            material: internalMaterial,
            numElements: oldBuffer.numElements,
            materialName: materialName,
        });
        this.forceRedraw();
    }

    /**
     * Caches both original and delighted GPU textures (or solid colours) per material
     * so switching between Original and Delighted is an instant pointer swap.
     */
    public cacheAndApplyDelightMaterials(
        materials: Array<{ materialName: string; material: SolidMaterial | TexturedMaterial }>,
        useDelighted: boolean,
    ): boolean {
        let updatedAny = false;
        const onTexLoaded = () => {
            this.forceRedraw();
        };

        for (const { materialName, material } of materials) {
            const entry = this._materialBuffers.get(materialName);
            if (!entry) continue;

            if (material.type === MaterialType.solid && entry.material.type === MaterialType.solid) {
                const origArr = RGBAUtil.toArray(material.originalColour ?? material.colour);
                const delArr = RGBAUtil.toArray(material.delightedColour ?? material.colour);
                this._delightMaterialCache.set(materialName, {
                    originalColour: origArr,
                    delightedColour: delArr,
                });
                entry.material.colourArray = useDelighted ? delArr : origArr;
                updatedAny = true;
                continue;
            }

            if (material.type === MaterialType.textured && entry.material.type === MaterialType.textured) {
                const prev = this._delightMaterialCache.get(materialName);
                const minMag = material.interpolation === 'linear' ? this._gl.LINEAR : this._gl.NEAREST;
                const wrap = material.extension === 'clamp' ? this._gl.CLAMP_TO_EDGE : this._gl.REPEAT;

                let originalTexture = prev?.originalTexture;
                if (!originalTexture) {
                    // Reuse currently bound original texture when available to avoid re-decoding it
                    if (entry.material.diffuseTexture && entry.material.diffuseTexture !== prev?.delightedTexture) {
                        originalTexture = entry.material.diffuseTexture;
                    } else if (material.originalDiffuse && material.originalDiffuse.raw !== '') {
                        originalTexture = twgl.createTexture(this._gl, {
                            src: material.originalDiffuse.raw,
                            min: minMag,
                            mag: minMag,
                            wrap,
                        }, onTexLoaded);
                    }
                }

                // Dispose only the previous delighted texture (keep original cached)
                if (prev?.delightedTexture && prev.delightedTexture !== originalTexture) {
                    this._gl.deleteTexture(prev.delightedTexture);
                }

                let delightedTexture: WebGLTexture | undefined;
                if (material.delightedDiffuse && material.delightedDiffuse.raw !== '') {
                    delightedTexture = twgl.createTexture(this._gl, {
                        src: material.delightedDiffuse.raw,
                        min: minMag,
                        mag: minMag,
                        wrap,
                    }, onTexLoaded);
                }

                this._delightMaterialCache.set(materialName, {
                    originalTexture,
                    delightedTexture,
                });

                const targetTex = useDelighted ? (delightedTexture ?? originalTexture) : (originalTexture ?? delightedTexture);
                if (targetTex) {
                    entry.material.diffuseTexture = targetTex;
                    if (material.transparency.type !== 'UseAlphaMap') {
                        entry.material.alphaTexture = targetTex;
                    }
                }
                updatedAny = true;
            }
        }

        if (updatedAny) {
            this.forceRedraw();
        }
        return updatedAny;
    }

    /**
     * Instantly swaps all cached materials between their Original and Delighted GPU textures/colours.
     */
    public swapDelightMaterials(useDelighted: boolean): boolean {
        let swappedAny = false;
        this._delightMaterialCache.forEach((cached, materialName) => {
            const entry = this._materialBuffers.get(materialName);
            if (!entry) return;

            if (entry.material.type === MaterialType.solid) {
                const target = useDelighted ? cached.delightedColour : cached.originalColour;
                if (target) {
                    entry.material.colourArray = target;
                    swappedAny = true;
                }
            } else if (entry.material.type === MaterialType.textured) {
                const target = useDelighted ? cached.delightedTexture : cached.originalTexture;
                if (target) {
                    const followsDiffuse = entry.material.alphaTexture === entry.material.diffuseTexture;
                    entry.material.diffuseTexture = target;
                    if (followsDiffuse) {
                        entry.material.alphaTexture = target;
                    }
                    swappedAny = true;
                }
            }
        });

        if (swappedAny) {
            this.forceRedraw();
        }
        return swappedAny;
    }

    public useMesh(params: RenderMeshParams.Output) {
        this._disposeMaterialBuffers();
        this._meshWireframeBuffer?.dispose();
        this._meshWireframeBuffer = undefined;
        this._meshBuffersData = params.buffers.map((b) => ({
            positions: b.buffer.position.data,
            indices: b.buffer.indices.data,
            texcoords: b.buffer.texcoord.data,
            materialName: b.materialName,
        }));

        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;
        for (const b of params.buffers) {
            const pos = b.buffer.position.data;
            for (let i = 0; i < pos.length; i += 3) {
                const x = pos[i + 0];
                const y = pos[i + 1];
                const z = pos[i + 2];
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (z < minZ) minZ = z;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
                if (z > maxZ) maxZ = z;
            }
        }
        if (Number.isFinite(minX)) {
            const groundShiftY = Number.isFinite(minY) ? -minY : 0;
            if (Math.abs(groundShiftY) > 1e-7) {
                for (const b of params.buffers) {
                    const pos = b.buffer.position.data;
                    for (let i = 1; i < pos.length; i += 3) {
                        pos[i] += groundShiftY;
                    }
                }
                minY += groundShiftY;
                maxY += groundShiftY;
            }
            this._meshMonoCenter = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
            this._meshMonoScale = Math.max(0.001, maxX - minX, maxY - minY, maxZ - minZ);
            this._sceneBoundsCenter = {
                x: this._meshMonoCenter[0],
                y: this._meshMonoCenter[1],
                z: this._meshMonoCenter[2],
            };
            this._sceneBoundsRadius = Math.max(
                0.5,
                Math.hypot((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5),
            );
        } else {
            this._meshMonoCenter = [0, 0, 0];
            this._meshMonoScale = 1.0;
            this._sceneBoundsCenter = { x: 0, y: 0, z: 0 };
            this._sceneBoundsRadius = 1.2;
        }
        this._markShadowsDirty();

        for (const { material, buffer, numElements, materialName } of params.buffers) {
            const internalMaterial = this._createInternalMaterial(material);
            this._materialBuffers.set(materialName, {
                buffer: twgl.createBufferInfoFromArrays(this._gl, buffer),
                material: internalMaterial,
                numElements: numElements,
                materialName: materialName,
            });
        }

        this._gridBuffers.x[MeshType.TriangleMesh] = DebugGeometryTemplates.gridX(params.dimensions);
        this._gridBuffers.y[MeshType.TriangleMesh] = DebugGeometryTemplates.gridY(params.dimensions);
        this._gridBuffers.z[MeshType.TriangleMesh] = DebugGeometryTemplates.gridZ(params.dimensions);
        this._meshWireframeBuffer = this._buildWireframeLinesFromBuffers(
            this._meshBuffersData,
            { r: 0.12, g: 0.13, b: 0.16, a: 0.48 },
            14000,
        );

        this._modelsAvailable = 1;
        this.setModelToUse(MeshType.TriangleMesh);
    }

    private _updateVoxelGridGroundOffset(): void {
        const vBounds = this._voxelEditGrid.getBounds();
        if (!vBounds) {
            return;
        }
        const grounded = computeGroundedGridOffset(vBounds);
        this._gridOffset.y = grounded[1];
    }

    private _rebuildSpatialVoxelChunks(chunkKeys: readonly number[]): void {
        for (let i = 0; i < chunkKeys.length; ++i) {
            const chunkKey = chunkKeys[i];
            const prev = this._spatialVoxelChunks.get(chunkKey);
            if (prev) {
                this._disposeBufferInfo(prev.bufferInfo);
                this._spatialVoxelChunks.delete(chunkKey);
            }
            const chunkMesh = buildSpatialChunkMeshData(this._voxelEditGrid, chunkKey, {
                enableAmbientOcclusion: this._voxelAmbientOcclusion,
                overrideCorner: AppConfig.Get.AMBIENT_OCCLUSION_OVERRIDE_CORNER,
                getVoxelMonoWhite: (vKey) => (this._voxelMonoValues.get(vKey) ?? 0),
            });
            if (chunkMesh && chunkMesh.numElements > 0) {
                const bufferInfo = twgl.createBufferInfoFromArrays(this._gl, chunkMesh.buffer);
                this._spatialVoxelChunks.set(chunkKey, {
                    bufferInfo,
                    numElements: chunkMesh.numElements,
                    faceCount: chunkMesh.faceCount,
                    faceVoxelKeys: chunkMesh.faceVoxelKeys,
                    monoWhiteData: chunkMesh.monoWhiteData,
                });
            }
        }
    }

    private _allVoxelChunks = false;
    public useVoxelMeshChunk(params: RenderNextVoxelMeshChunkParams.Output) {
        if (params.isFirstChunk) {
            this._disposeRawVoxelBuffers();
            this._disposeSpatialVoxelChunks();
            this._voxelEditGrid.clear();
            this._voxelEditHistory.clear();
            this._voxelMaskSet.clear();
            this._maskOverlayBuffer = undefined;
            this._maskOverlayVersion = -1;
            this._editPreviewVoxels = [];
            this._editPreviewBuffer = undefined;
            this._voxelDataCache = null;
            this._invalidateVoxelMonoCache();
            this._voxelAmbientOcclusion = params.enableAmbientOcclusion ?? true;
            this._voxelBuffer = [];
        }

        const voxPosData = params.buffer.buffer.voxelPosition.data as Float32Array;
        const posData = params.buffer.buffer.position.data as Float32Array;
        const colData = params.buffer.buffer.colour.data as Float32Array;
        const numBoxes = Math.floor(posData.length / 72);
        const hasSubVoxels = Boolean(params.hasSubVoxels);
        let prevVx = NaN;
        let prevVy = NaN;
        let prevVz = NaN;
        for (let i = 0; i < numBoxes; ++i) {
            const base = i * 72;
            const vx = Math.round(voxPosData.length >= base + 3 ? voxPosData[base + 0] : posData[base + 0]);
            const vy = Math.round(voxPosData.length >= base + 3 ? voxPosData[base + 1] : posData[base + 1]);
            const vz = Math.round(voxPosData.length >= base + 3 ? voxPosData[base + 2] : posData[base + 2]);
            if (vx === prevVx && vy === prevVy && vz === prevVz) {
                continue;
            }
            prevVx = vx;
            prevVy = vy;
            prevVz = vz;
            const cBase = i * 96;
            this._voxelEditGrid.setVoxel(
                vx,
                vy,
                vz,
                {
                    r: colData[cBase + 0],
                    g: colData[cBase + 1],
                    b: colData[cBase + 2],
                    a: colData[cBase + 3],
                },
                false,
            );
        }

        this._allVoxelChunks = !params.moreVoxelsToBuffer;
        this._voxelSize = params.voxelSize;

        if (hasSubVoxels) {
            // Keep real slab, stair (2-box L-shape), and full-block WebGL buffers directly;
            // _rebuildSpatialVoxelChunks only generates plain 1x1x1 cubes and would wipe out relief.
            this._voxelBuffer?.push(twgl.createBufferInfoFromArrays(this._gl, params.buffer.buffer));
            if (!params.moreVoxelsToBuffer && this._colourToneMode === 'monochrome') {
                this._ensureVoxelMonochromeCache();
            }
        } else if (params.moreVoxelsToBuffer) {
            this._voxelBuffer?.push(twgl.createBufferInfoFromArrays(this._gl, params.buffer.buffer));
        } else {
            this._disposeRawVoxelBuffers();
            if (this._colourToneMode === 'monochrome') {
                this._ensureVoxelMonochromeCache();
            }
            this._rebuildSpatialVoxelChunks(this._voxelEditGrid.getChunkKeys());
        }

        if (params.isFirstChunk) {
            const voxelSize = this._voxelSize;
            const dimensions = new Vector3(0, 0, 0);
            dimensions.setFrom(params.dimensions);
            const initialMinY = this._voxelEditGrid.getBounds()?.minY ?? 0;

            this._gridOffset = new Vector3(
                dimensions.x % 2 === 0 ? 0 : -0.5,
                0.5 - initialMinY,
                dimensions.z % 2 === 0 ? 0 : -0.5,
            );
            dimensions.add(1);

            this._gridBuffers.x[MeshType.VoxelMesh] = DebugGeometryTemplates.gridX(Vector3.mulScalar(dimensions, voxelSize), voxelSize);
            this._gridBuffers.y[MeshType.VoxelMesh] = DebugGeometryTemplates.gridY(Vector3.mulScalar(dimensions, voxelSize), voxelSize);
            this._gridBuffers.z[MeshType.VoxelMesh] = DebugGeometryTemplates.gridZ(Vector3.mulScalar(dimensions, voxelSize), voxelSize);

            this._modelsAvailable = 2;
            this.setModelToUse(MeshType.VoxelMesh);
        }

        if (!params.moreVoxelsToBuffer) {
            this._updateVoxelGridGroundOffset();
            this._recomputeGizmoBounds();
            this._markShadowsDirty();
            this._syncGizmoDebugDataset();
        }

        this.forceRedraw();
    }

    public clearBlockMesh() {
        this._disposeBlockBuffers();
        this._blockSelectionData = [];
        this._blockInspectData.clear();
        this._blockColliderKeys.clear();
        this._blockEditGrid.clear();
        this._blockYs = [];
        this._selectedBlockNames.clear();
        this._stageSelectedIteration = 0;
        this._stageSelectedBlockNames.clear();
        this._selectionOutlineCount = 0;
        this._selectionOutlineBuffer.dispose();
        this._selectionOutlineBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        this._blockBounds = new Bounds(new Vector3(0, 0, 0), new Vector3(0, 0, 0));

        const meshState = resolveMeshTypeAfterClearBlockMesh(
            this._meshToUse,
            this._modelsAvailable,
            MeshType.VoxelMesh,
        );
        this._modelsAvailable = meshState.nextModelsAvailable;
        this._sliceViewEnabled = false;
        this._sliceHeight = 0.0;
        this._buildStagePreview = null;
        this._buildStageMap.clear();
        this._colorChartEnabled = false;
        if (meshState.changedMeshToUse) {
            this.setModelToUse(meshState.nextMeshToUse as MeshType);
        }
        this._updateVoxelGridGroundOffset();
        this._recomputeGizmoBounds();
        this.forceRedraw();
    }

    public useBlockMeshChunk(params: RenderNextBlockMeshChunkParams.Output) {
        if (params.isFirstChunk) {
            this._disposeBlockBuffers();
            this._blockBuffer = [];
            this._blockChunkStages = [];
            this._blockSelectionData = [];
            this._blockInspectData.clear();
            this._blockColliderKeys.clear();
            this._blockEditGrid.clear();
            this._blockYs = [];
            this._buildStagePreview = null;
            this._buildStageMap.clear();
            this._assignInspectMeta = params.assignMeta;

            // re-create objects, due to serialization.
            const min = new Vector3(0, 0, 0);
            const max = new Vector3(0, 0, 0);
            min.setFrom(params.bounds['_min']);
            max.setFrom(params.bounds['_max']);

            this._blockBounds = new Bounds(min, max);
            this._sliceHeight = this._blockBounds.min.y;
        } else if (params.assignMeta) {
            this._assignInspectMeta = params.assignMeta;
        }

        const chunkBufferInfo = twgl.createBufferInfoFromArrays(this._gl, params.buffer.buffer);
        this._blockBuffer?.push(chunkBufferInfo);

        const blockPositions = params.buffer.buffer.blockPosition.data as Float32Array;
        const blockTypeIds = params.buffer.buffer.blockTypeId.data as Float32Array;
        const blockColours = params.buffer.buffer.colour.data as Float32Array;
        const blockErrors = params.buffer.buffer.colourError.data as Float32Array;
        const numChunkBlocks = Math.floor(blockTypeIds.length / 24);
        const chunkCoords = new Int32Array(numChunkBlocks * 3);
        const chunkStageData = new Float32Array(numChunkBlocks * 24);
        const chunkInspectMeta = params.blockInspectMeta;
        const opaqueDummy = { r: 1, g: 1, b: 1, a: 1 };
        for (let i = 0; i < blockTypeIds.length; i += 24) {
            const blockIdx = i / 24;
            const bx = blockPositions[blockIdx * 72];
            const by = blockPositions[blockIdx * 72 + 1];
            const bz = blockPositions[blockIdx * 72 + 2];
            const typeId = blockTypeIds[i];
            this._blockSelectionData.push({
                position: [bx, by, bz],
                id: typeId,
            });
            const ix = Math.round(bx);
            const iy = Math.round(by);
            const iz = Math.round(bz);
            chunkCoords[blockIdx * 3 + 0] = ix;
            chunkCoords[blockIdx * 3 + 1] = iy;
            chunkCoords[blockIdx * 3 + 2] = iz;
            const vKey = encodeVoxelKey(ix, iy, iz);
            this._blockColliderKeys.add(vKey);
            const cOff = blockIdx * 96;
            const fallbackVoxel = this._voxelEditGrid.get(ix, iy, iz);
            const sourceColour: RGBA = blockColours.length >= cOff + 4 ?
                {
                    r: blockColours[cOff + 0],
                    g: blockColours[cOff + 1],
                    b: blockColours[cOff + 2],
                    a: blockColours[cOff + 3],
                } :
                (fallbackVoxel ? { ...fallbackVoxel.colour } : { ...opaqueDummy });
            const inspectMeta = chunkInspectMeta?.[blockIdx];
            this._blockInspectData.set(vKey, {
                gridPos: [ix, iy, iz],
                blockName: BufferGenerator.getBlockNameById(typeId) ?? 'minecraft:stone',
                sourceColour,
                colourError: inspectMeta?.colourError ?? (blockErrors[i] ?? 0),
                faceVisibility: inspectMeta?.faceVisibility,
                isFallableBlocked: inspectMeta?.isFallableBlocked,
                isGrassBlocked: inspectMeta?.isGrassBlocked,
            });
            this._blockEditGrid.setVoxel(bx, by, bz, opaqueDummy, false);
            this._blockYs.push(by);
        }
        this._blockChunkStages.push({
            bufferInfo: chunkBufferInfo,
            blockCoords: chunkCoords,
            stageData: chunkStageData,
        });
        this._rebuildSelectionOutline();

        if (params.isFirstChunk) {
            if (!this._atlasTexture) {
                const textureSrc = (typeof VANILLA_TEXTURE === 'object' && (VANILLA_TEXTURE as any)?.default) ?
                    (VANILLA_TEXTURE as any).default :
                    VANILLA_TEXTURE;

                this._atlasTexture = twgl.createTexture(this._gl, {
                    src: textureSrc,
                    mag: this._gl.NEAREST,
                }, (err) => {
                    if (err) {
                        LOG_ERROR(`Atlas texture load error: ${err}`);
                    }
                    this.forceRedraw();
                });
            }
            this._ensureTorchTexture();

            this._atlasSize = params.atlasSize;

            this._gridBuffers.y[MeshType.BlockMesh] = this._gridBuffers.y[MeshType.VoxelMesh];
            if (Number.isFinite(this._blockBounds.min.y)) {
                this._gridOffset.y = 0.5 - this._blockBounds.min.y;
                if (this._voxelEditGrid.size === 0) {
                    const bDims = this._blockBounds.getDimensions();
                    this._gridOffset.x = Math.round(bDims.x) % 2 === 0 ? 0 : -0.5;
                    this._gridOffset.z = Math.round(bDims.z) % 2 === 0 ? 0 : -0.5;
                }
            }

            this._modelsAvailable = 3;
            this.setModelToUse(MeshType.BlockMesh);
        }

        if (!params.moreBlocksToBuffer) {
            this._recomputeGizmoBounds();
            this._rebuildSelectionOutline();
        }

        this.forceRedraw();
    }

    // /////////////////////////////////////////////////////////////////////////

    public setAxisToHighlight(axis: TAxis) {
        this.clearAxisToHighlight();
        this._axisHighlightBuffer[axis].enabled = true;
        this.forceRedraw();
    }

    public clearAxisToHighlight() {
        this._axisHighlightBuffer.x.enabled = false;
        this._axisHighlightBuffer.y.enabled = false;
        this._axisHighlightBuffer.z.enabled = false;
        this.forceRedraw();
    }

    private _drawDebug() {
        // Draw debug modes
        {
            //this._gl.disable(this._gl.DEPTH_TEST);

            const axes: TAxis[] = ['x', 'y', 'z'];
            axes.forEach((axis) => {
                if (this._axisHighlightBuffer[axis].enabled) {
                    this._drawBuffer(this._gl.LINES, this._axisHighlightBuffer[axis].buffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                        u_worldViewProjection: ArcballCamera.Get.getWorldViewProjection(),
                    });
                }
            });


            //this._gl.enable(this._gl.DEPTH_TEST);
        }

        // Draw horizon surface at y = 0 (fractal grid in Orbit mode, glassy slate-blue floor in Character mode)
        if (this._gridEnabled || ArcballCamera.Get.isCharacterMode()) {
            this._drawHorizonGround(
                ArcballCamera.Get,
                ArcballCamera.Get.getEye(),
                this.getSceneBlockUnit(),
                ArcballCamera.Get.getDistance(),
                ArcballCamera.Get.isCharacterMode(),
                ArcballCamera.Get.isOrthographic(),
            );
        }

        if (this._meshToUse === MeshType.TriangleMesh && this._isGridComponentEnabled[EDebugBufferComponents.Wireframe] && this._meshWireframeBuffer && this._meshWireframeBuffer.getCount() > 0) {
            this._gl.enable(this._gl.DEPTH_TEST);
            this._gl.depthFunc(this._gl.LEQUAL);
            this._gl.depthMask(false);
            this._drawBuffer(this._gl.LINES, this._meshWireframeBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: ArcballCamera.Get.getWorldViewProjection(),
                u_worldOffset: [0, 0, 0],
            });
            this._gl.depthMask(true);
            this._gl.depthFunc(this._gl.LESS);
        }

        this._drawEditOverlays();
        this._drawInteractionHighlights();
        this._drawPlacedImages();
        this._drawSceneLights();

        // Draw center origin axis and optional 3D rotation circles
        const visibility = computeGizmoVisibility({
            gizmoFlagEnabled: this._rotationGizmoEnabled,
            axesEnabled: this._axesEnabled,
            hasModel: this._hasActiveVoxelOrBlockModel(),
        });

        if (visibility.showRotationCircles) {
            // Clear depth so the compact central gizmo (circles + center axis) renders
            // cleanly over the center of the model while rings self-occlude each other.
            this._gl.clear(this._gl.DEPTH_BUFFER_BIT);
            this._drawRotationCircles();
        }

        if (visibility.showOriginArrows) {
            const pivot: readonly [number, number, number] = visibility.showRotationCircles ?
                [this._gizmoPivot.x, this._gizmoPivot.y, this._gizmoPivot.z] :
                [0, 0, 0];
            this._drawOriginAxes(ArcballCamera.Get, pivot);
        }
    }

    private _getColourFilterModeInt(): number {
        if (!isColourToneSupportedForMesh(this._meshToUse)) {
            return 0;
        }
        if (this._colourToneMode === 'grayscale') {
            return 1;
        }
        if (this._colourToneMode === 'monochrome') {
            return 2;
        }
        return 0;
    }

    private _getOrCreateMonoPatternTexture(patternId: TMonochromePatternId): WebGLTexture {
        const cached = this._monoPatternTextures.get(patternId);
        if (cached) {
            return cached;
        }
        const customPatterns = loadCustomMonochromePatterns();
        const desc = getMonochromePatternDescriptor(patternId, customPatterns);
        const rgba = patternBytesToRGBA(desc.bytes);
        const filter = desc.nearest ? this._gl.NEAREST : this._gl.LINEAR;
        const texture = twgl.createTexture(this._gl, {
            src: rgba,
            width: desc.size,
            height: desc.size,
            wrap: this._gl.REPEAT,
            min: filter,
            mag: filter,
            auto: false,
        });
        this._monoPatternTextures.set(patternId, texture);
        return texture;
    }

    public invalidateCustomMonochromeTexture(patternId?: string): void {
        if (patternId) {
            const tex = this._monoPatternTextures.get(patternId);
            if (tex) {
                this._gl.deleteTexture(tex);
                this._monoPatternTextures.delete(patternId);
            }
        } else {
            for (const [id, tex] of Array.from(this._monoPatternTextures.entries())) {
                if (!isBuiltinMonochromePatternId(id)) {
                    this._gl.deleteTexture(tex);
                    this._monoPatternTextures.delete(id);
                }
            }
        }
        if (patternId && this._monoPatternId === patternId) {
            const exists = Boolean(getCustomMonochromePatternById(patternId));
            if (!exists) {
                this._monoPatternId = 'circles';
            }
        }
        this.forceRedraw();
    }

    private _getMonoSharedUniforms(modelCenter: [number, number, number], modelScale: number) {
        const customPatterns = loadCustomMonochromePatterns();
        const desc = getMonochromePatternDescriptor(this._monoPatternId, customPatterns);
        const monoTex = this._getOrCreateMonoPatternTexture(this._monoPatternId);
        const monoTileSize = computeMonoTileSizeFromDefaultPx(desc.defaultTilePx, this._monoPatternScale);
        const rad = (this._monoRotationDeg * Math.PI) / 180.0;
        return {
            u_colourFilterMode: this._getColourFilterModeInt(),
            u_monoPatternTex: monoTex,
            u_monoTileSize: monoTileSize,
            u_monoModelCenter: modelCenter,
            u_monoModelScale: modelScale,
            u_monoCosSin: [Math.cos(rad), Math.sin(rad)],
            u_monoContrast: this._monoContrast,
            u_monoBrightness: this._monoBrightness,
            u_monoProjection: projectionToInt(this._monoProjection),
            u_monoUse3DNoise: desc.use3DNoise,
            u_monoPatternScale: this._monoPatternScale,
        };
    }

    private _markShadowsDirty(): void {
        this._shadowAtlasDirty = true;
    }

    private _ensureShadowResources(): { texture: WebGLTexture; fbo: WebGLFramebuffer } {
        const gl = this._gl;
        if (!this._shadowAtlasTexture) {
            const tex = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2048, 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.bindTexture(gl.TEXTURE_2D, null);
            this._shadowAtlasTexture = tex;
        }
        if (!this._shadowAtlasDepthRb) {
            const rb = gl.createRenderbuffer()!;
            gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 2048, 1024);
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            this._shadowAtlasDepthRb = rb;
        }
        if (!this._shadowAtlasFbo) {
            const fbo = gl.createFramebuffer()!;
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._shadowAtlasTexture, 0);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this._shadowAtlasDepthRb);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            this._shadowAtlasFbo = fbo;
        }
        return { texture: this._shadowAtlasTexture, fbo: this._shadowAtlasFbo };
    }

    private _renderShadowAtlas(lightUniforms: ISceneLightUniformArrays): void {
        const { fbo } = this._ensureShadowResources();
        if (!this._shadowAtlasDirty || lightUniforms.u_sceneLightCount <= 0) {
            return;
        }

        let anyShadowLight = false;
        for (let i = 0; i < lightUniforms.u_sceneLightCount; ++i) {
            if (lightUniforms.u_sceneLightShadowParams[i * 4] > 0.001) {
                anyShadowLight = true;
                break;
            }
        }
        if (!anyShadowLight) {
            this._shadowAtlasDirty = false;
            return;
        }

        const gl = this._gl;
        const shadowShader = ShaderManager.Get.shadowProgram;

        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
        gl.enable(gl.SCISSOR_TEST);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2.0);

        gl.viewport(0, 0, 2048, 1024);
        gl.scissor(0, 0, 2048, 1024);
        gl.clearColor(1.0, 1.0, 1.0, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        gl.useProgram(shadowShader.program);
        const gridOffsetArr = this._gridOffset.toArray();

        for (let i = 0; i < lightUniforms.u_sceneLightCount; ++i) {
            if (lightUniforms.u_sceneLightShadowParams[i * 4] <= 0.001) {
                continue;
            }
            const col = i % 4;
            const row = Math.floor(i / 4);
            gl.viewport(col * 512, row * 512, 512, 512);
            gl.scissor(col * 512, row * 512, 512, 512);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            const vpSlice = lightUniforms.u_sceneLightViewProj.subarray(i * 16, i * 16 + 16);
            const commonUniforms = {
                u_lightViewProj: vpSlice,
                u_voxelSize: this._voxelSize,
                u_gridOffset: gridOffsetArr,
                u_isVoxelShadow: false,
            };

            this._materialBuffers.forEach((matBuf) => {
                disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                twgl.setBuffersAndAttributes(gl, shadowShader, matBuf.buffer);
                twgl.setUniforms(shadowShader, commonUniforms);
                gl.drawElements(gl.TRIANGLES, matBuf.numElements, gl.UNSIGNED_INT, 0);
            });
        }

        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
        gl.enable(gl.BLEND);
        gl.clearColor(this._backgroundColour.r, this._backgroundColour.g, this._backgroundColour.b, 1.0);
        this._shadowAtlasDirty = false;
    }

    private _getSceneLightingUniforms(prepacked?: ISceneLightUniformArrays) {
        const packed = prepacked ?? packSceneLightUniforms(
            this._sceneLights,
            this._sceneBoundsCenter,
            this._sceneBoundsRadius,
        );
        const { texture } = this._ensureShadowResources();
        return {
            u_unlitFlatMode: this._unlitFlatMode,
            u_delightBrightness: this._delightBrightness,
            u_shadowAtlas: texture,
            ...packed,
        };
    }

    private _drawMesh(prepackedLights?: ISceneLightUniformArrays) {
        const monoUniforms = this._getMonoSharedUniforms(this._meshMonoCenter, this._meshMonoScale);
        const lightUniforms = this._getSceneLightingUniforms(prepackedLights);

        this._materialBuffers.forEach((materialBuffer) => {
            if (materialBuffer.material.type === MaterialType.textured) {
                this._drawMeshBuffer(materialBuffer.buffer, materialBuffer.numElements, ShaderManager.Get.textureTriProgram, {
                    u_lightWorldPos: ArcballCamera.Get.getCameraPosition(-Math.PI/4, 0.0).toArray(),
                    u_worldViewProjection: ArcballCamera.Get.getWorldViewProjection(),
                    u_worldInverseTranspose: ArcballCamera.Get.getWorldInverseTranspose(),
                    u_texture: materialBuffer.material.diffuseTexture,
                    u_alpha: materialBuffer.material.alphaTexture ?? materialBuffer.material.diffuseTexture,
                    u_alphaChannel: materialBuffer.material.alphaChannel,
                    u_alphaFactor: materialBuffer.material.alphaValue,
                    u_alphaCutoff: materialBuffer.material.alphaCutoff,
                    u_tintColour: materialBuffer.material.tintColour,
                    u_cameraDir: ArcballCamera.Get.getCameraDirection().toArray(),
                    u_fresnelExponent: AppConfig.Get.FRESNEL_EXPONENT,
                    u_fresnelMix: AppConfig.Get.FRESNEL_MIX,
                    ...monoUniforms,
                    ...lightUniforms,
                });
            } else {
                this._drawMeshBuffer(materialBuffer.buffer, materialBuffer.numElements, ShaderManager.Get.solidTriProgram, {
                    u_lightWorldPos: ArcballCamera.Get.getCameraPosition(-Math.PI/4, 0.0).toArray(),
                    u_worldViewProjection: ArcballCamera.Get.getWorldViewProjection(),
                    u_worldInverseTranspose: ArcballCamera.Get.getWorldInverseTranspose(),
                    u_fillColour: materialBuffer.material.colourArray,
                    u_cameraDir: ArcballCamera.Get.getCameraDirection().toArray(),
                    u_fresnelExponent: AppConfig.Get.FRESNEL_EXPONENT,
                    u_fresnelMix: AppConfig.Get.FRESNEL_MIX,
                    ...monoUniforms,
                    ...lightUniforms,
                });
            }
        });
    }

    private _invalidateVoxelMonoCache(): void {
        this._voxelMonoCacheKey = '';
        this._voxelMonoValues.clear();
        this._voxelMonoCoords = new Int32Array(0);
        this._voxelMonoStates = new Uint8Array(0);
    }

    private _syncSpatialChunksMonoAttribute(): void {
        if (this._spatialVoxelChunks.size === 0) {
            return;
        }
        let rebound = false;
        this._spatialVoxelChunks.forEach((entry) => {
            const attrib = entry.bufferInfo.attribs?.monoWhite;
            if (!attrib || !attrib.buffer) {
                return;
            }
            const data = entry.monoWhiteData;
            const keys = entry.faceVoxelKeys;
            for (let f = 0; f < entry.faceCount; ++f) {
                const val = this._voxelMonoValues.get(keys[f]) ?? 0;
                const base = f * 4;
                data[base + 0] = val;
                data[base + 1] = val;
                data[base + 2] = val;
                data[base + 3] = val;
            }
            this._gl.bindBuffer(this._gl.ARRAY_BUFFER, attrib.buffer);
            this._gl.bufferSubData(this._gl.ARRAY_BUFFER, 0, data);
            rebound = true;
        });
        if (rebound) {
            this._gl.bindBuffer(this._gl.ARRAY_BUFFER, null);
        }
    }

    private _ensureVoxelMonochromeCache(): void {
        const snapshot = this.getMonochromeAssignSnapshot();
        const cacheKey = `${this._voxelEditGrid.version}|${buildMonochromeSnapshotSignature(snapshot)}`;
        if (this._voxelMonoCacheKey === cacheKey) {
            return;
        }

        const bounds = this._voxelEditGrid.getBounds();
        if (!bounds || this._voxelEditGrid.size === 0) {
            this._voxelMonoValues.clear();
            this._voxelMonoCoords = new Int32Array(0);
            this._voxelMonoStates = new Uint8Array(0);
            this._voxelMonoCacheKey = cacheKey;
            return;
        }

        const computed = computeMonochromeStateGrid(
            this._voxelEditGrid,
            bounds,
            snapshot,
        );
        this._voxelMonoValues = computed.valuesByKey;
        this._voxelMonoCoords = computed.coords;
        this._voxelMonoStates = computed.states;
        this._voxelMonoCacheKey = cacheKey;
        this._syncSpatialChunksMonoAttribute();
    }

    public getPrecomputedVoxelMonochromeData() {
        this._ensureVoxelMonochromeCache();
        return {
            snapshot: this.getMonochromeAssignSnapshot(),
            coords: this._voxelMonoCoords,
            states: this._voxelMonoStates,
        };
    }

    private _drawVoxelMesh() {
        this._gl.enable(this._gl.CULL_FACE);
        const shader = ShaderManager.Get.voxelProgram;
        const filterMode = this._getColourFilterModeInt();
        if (filterMode === 2 && this._voxelEditGrid.size > 0 && this._allVoxelChunks) {
            this._ensureVoxelMonochromeCache();
        }
        const uniforms = {
            u_worldViewProjection: this.getPreviewWorldViewProjection(),
            u_voxelSize: this._voxelSize,
            u_gridOffset: this._gridOffset.toArray(),
            u_ambientOcclusion: this._voxelAmbientOcclusion && this._allVoxelChunks,
            u_colourFilterMode: filterMode,
        };
        if (this._spatialVoxelChunks.size > 0) {
            this._gl.useProgram(shader.program);
            this._spatialVoxelChunks.forEach((chunk) => {
                disableAllVertexAttribArrays(this._gl, this._maxVertexAttribs);
                twgl.setBuffersAndAttributes(this._gl, shader, chunk.bufferInfo);
                twgl.setUniforms(shader, uniforms);
                this._gl.drawElements(this._gl.TRIANGLES, chunk.numElements, this._gl.UNSIGNED_INT, 0);
            });
        } else {
            this._voxelBuffer?.forEach((buffer) => {
                this._gl.useProgram(shader.program);
                disableAllVertexAttribArrays(this._gl, this._maxVertexAttribs);
                twgl.setBuffersAndAttributes(this._gl, shader, buffer);
                twgl.setUniforms(shader, uniforms);
                this._gl.drawElements(this._gl.TRIANGLES, buffer.numElements, this._gl.UNSIGNED_INT, 0);
            });
        }
        this._gl.disable(this._gl.CULL_FACE);
    }

    private _drawBlockMesh() {
        this._gl.enable(this._gl.CULL_FACE);
        const shader = ShaderManager.Get.blockProgram;
        const selectedIds = Array.from(this._selectedBlockNames).map((name) => this._getBlockTypeId(name)).slice(0, 64);
        const selectedBlockIds = new Float32Array(64);
        selectedIds.forEach((id, index) => {
            selectedBlockIds[index] = id;
        });

        const stage = this._buildStagePreview;
        const hasExactStageFilter = Boolean(stage && (stage.activeStage ?? 0) > 0 && this._buildStageMap.size > 0);
        const stageSelectedIds = (hasExactStageFilter && this._stageSelectedIteration > 0 && this._stageSelectedBlockNames.size > 0) ?
            Array.from(this._stageSelectedBlockNames).map((name) => this._getBlockTypeId(name)).slice(0, 64) :
            [];
        const stageSelectBlockIds = new Float32Array(64);
        stageSelectedIds.forEach((id, index) => {
            stageSelectBlockIds[index] = id;
        });
        const stageSelectEnabled = stageSelectedIds.length > 0 && this._stageSelectedIteration > 0;
        const focusEnabled = !stageSelectEnabled && selectedIds.length > 0;
        const anyFocus = stageSelectEnabled || focusEnabled;

        const effectiveSliceHeight = Math.min(
            this._sliceViewEnabled ? this._sliceHeight : 1e9,
            (stage && !hasExactStageFilter) ? stage.maxVisibleY : 1e9,
        );

        const baseUniforms = {
            u_worldViewProjection: this.getPreviewWorldViewProjection(),
            u_colorChart: this._colorChartEnabled,
            u_texture: this._atlasTexture,
            u_torchTexture: this._torchTexture ?? this._atlasTexture,
            u_voxelSize: this._voxelSize,
            u_atlasSize: this._atlasSize,
            u_gridOffset: this._gridOffset.toArray(),
            u_nightVision: this.isNightVisionEnabled(),
            u_sliceHeight: effectiveSliceHeight,
            u_stageHighlightEnabled: stage !== null,
            u_stageHighlightMinY: stage ? stage.highlightMinY : 0.0,
            u_stageHighlightMaxY: stage ? stage.highlightMaxY : 0.0,
            u_activeBuildStage: (hasExactStageFilter && stage?.activeStage) ? stage.activeStage : 0.0,
            u_focusEnabled: focusEnabled,
            u_selectedBlockIds: selectedBlockIds,
            u_selectedCount: selectedIds.length,
            u_stageSelectEnabled: stageSelectEnabled,
            u_stageSelectIteration: stageSelectEnabled ? this._stageSelectedIteration : 0.0,
            u_stageSelectBlockIds: stageSelectBlockIds,
            u_stageSelectCount: stageSelectedIds.length,
        };

        const drawBlocksWithPass = (passNumber: number) => {
            const uniforms = { ...baseUniforms, u_renderPass: passNumber };
            this._blockBuffer?.forEach((buffer) => {
                this._gl.useProgram(shader.program);
                disableAllVertexAttribArrays(this._gl, this._maxVertexAttribs);
                twgl.setBuffersAndAttributes(this._gl, shader, buffer);
                twgl.setUniforms(shader, uniforms);
                this._gl.drawElements(this._gl.TRIANGLES, buffer.numElements, this._gl.UNSIGNED_INT, 0);
            });
        };

        if (anyFocus) {
            // Pass 1: Render unselected blocks transparently first. They must not
            // overwrite the selected blocks' textures in the later opaque pass.
            this._gl.depthMask(false);
            this._gl.enable(this._gl.BLEND);
            this._gl.blendFuncSeparate(this._gl.SRC_ALPHA, this._gl.ONE_MINUS_SRC_ALPHA, this._gl.ONE, this._gl.ONE_MINUS_SRC_ALPHA);
            drawBlocksWithPass(2);

            // Pass 2: Render selected blocks opaquely last so their textures remain
            // fully visible instead of being blended with unselected block textures.
            this._gl.depthFunc(this._gl.LESS);
            this._gl.depthMask(true);
            drawBlocksWithPass(1);

            // Draw the selection contour after both block passes.
            if (this._selectionOutlineCount > 0) {
                this._gl.enable(this._gl.DEPTH_TEST);
                this._gl.depthFunc(this._gl.LEQUAL);
                this._gl.depthMask(false);
                this._drawBuffer(this._gl.LINES, this._selectionOutlineBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                    u_worldViewProjection: this.getPreviewWorldViewProjection(),
                    u_worldOffset: [0, 0, 0],
                });
            }

            this._gl.depthMask(true);
            this._gl.depthFunc(this._gl.LESS);
        } else {
            this._gl.depthMask(true);
            this._gl.depthFunc(this._gl.LESS);
            drawBlocksWithPass(0);
        }

        this._gl.disable(this._gl.CULL_FACE);
    }

    private _getBlockTypeId(name: string): number {
        return BufferGenerator.getBlockTypeId(name);
    }

    public setBuildStageMap(stageMap: ReadonlyMap<string, number> | null): void {
        this._buildStageMap.clear();
        if (stageMap) {
            stageMap.forEach((val, key) => {
                this._buildStageMap.set(key, val);
            });
        }
        this._syncBlockChunksStageAttribute(this._blockChunkStages, this._buildStageMap);
        this._rebuildSelectionOutline();
        this.forceRedraw();
    }

    public syncExperimentalBlockStageMap(
        scene: IExperimentalGpuScene | null,
        stageMap: ReadonlyMap<string, number> | null,
    ): void {
        if (!scene || scene.kind !== 'blocks') {
            return;
        }
        const entries = scene.chunks.map((c) => ({
            bufferInfo: c.buffer,
            blockCoords: c.blockCoords,
            stageData: c.blockStageData,
            vertsPerEntry: c.vertsPerEntry,
        }));
        this._syncBlockChunksStageAttribute(entries, stageMap);
    }

    private _syncBlockChunksStageAttribute(
        chunks: ReadonlyArray<{
            bufferInfo: twgl.BufferInfo;
            blockCoords: Int32Array;
            stageData: Float32Array;
            vertsPerEntry?: number;
        }>,
        stageMap: ReadonlyMap<string, number> | null,
    ): void {
        if (chunks.length === 0) {
            return;
        }
        let rebound = false;
        for (let ci = 0; ci < chunks.length; ++ci) {
            const entry = chunks[ci];
            const attrib = entry.bufferInfo.attribs?.blockStage;
            if (!attrib || !attrib.buffer) {
                continue;
            }
            const numEntries = Math.floor(entry.blockCoords.length / 3);
            const vertsPerEntry = entry.vertsPerEntry ?? 24;
            const data = entry.stageData;
            if (!stageMap || stageMap.size === 0) {
                data.fill(0);
            } else {
                for (let b = 0; b < numEntries; ++b) {
                    const x = entry.blockCoords[b * 3 + 0];
                    const y = entry.blockCoords[b * 3 + 1];
                    const z = entry.blockCoords[b * 3 + 2];
                    const stageVal = stageMap.get(`${x},${y},${z}`) ?? 0;
                    data.fill(stageVal, b * vertsPerEntry, (b + 1) * vertsPerEntry);
                }
            }
            this._gl.bindBuffer(this._gl.ARRAY_BUFFER, attrib.buffer);
            this._gl.bufferSubData(this._gl.ARRAY_BUFFER, 0, data);
            rebound = true;
        }
        if (rebound) {
            this._gl.bindBuffer(this._gl.ARRAY_BUFFER, null);
        }
    }

    public setBuildStagePreview(stage: IBuildStagePreviewState | null): void {
        const prev = this._buildStagePreview;
        const unchanged = (prev === null && stage === null) || (
            prev !== null &&
            stage !== null &&
            (prev.activeStage ?? 0) === (stage.activeStage ?? 0) &&
            prev.maxVisibleY === stage.maxVisibleY &&
            prev.highlightMinY === stage.highlightMinY &&
            prev.highlightMaxY === stage.highlightMaxY
        );
        if (unchanged) {
            return;
        }
        this._buildStagePreview = stage ? { ...stage } : null;
        if (!stage) {
            this._stageSelectedIteration = 0;
            this._stageSelectedBlockNames.clear();
        }
        this._rebuildSelectionOutline();
        this.forceRedraw();
    }

    public getBuildStagePreview(): IBuildStagePreviewState | null {
        return this._buildStagePreview ? { ...this._buildStagePreview } : null;
    }

    public setSelectedBlockNames(names: string[]) {
        this._selectedBlockNames = new Set(names);
        this._rebuildSelectionOutline();
        this.forceRedraw();
    }

    public setBuildStageSelectedBlocks(iteration: number | null, names: string[]): void {
        if (iteration === null || iteration <= 0 || names.length === 0) {
            if (this._stageSelectedIteration === 0 && this._stageSelectedBlockNames.size === 0) {
                return;
            }
            this._stageSelectedIteration = 0;
            this._stageSelectedBlockNames.clear();
        } else {
            this._stageSelectedIteration = iteration;
            this._stageSelectedBlockNames = new Set(names);
        }
        this._rebuildSelectionOutline();
        this.forceRedraw();
    }

    private _rebuildSelectionOutline() {
        const buffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        let outlineCount = 0;

        const hasExactStageFilter = Boolean(
            this._buildStagePreview &&
            (this._buildStagePreview.activeStage ?? 0) > 0 &&
            this._buildStageMap.size > 0,
        );
        const stageSelectActive =
            hasExactStageFilter &&
            this._stageSelectedIteration > 0 &&
            this._stageSelectedBlockNames.size > 0;

        const activeNames = stageSelectActive ? this._stageSelectedBlockNames : this._selectedBlockNames;
        if (activeNames.size > 0) {
            const selectedIds = new Set(Array.from(activeNames).map((name) => this._getBlockTypeId(name)));
            const white = { r: 1, g: 1, b: 1, a: 1 };
            const activeStage = this._buildStagePreview?.activeStage ?? 0;
            const effectiveMaxY = Math.min(
                this._sliceViewEnabled ? this._sliceHeight : Infinity,
                (this._buildStagePreview && !hasExactStageFilter) ? this._buildStagePreview.maxVisibleY : Infinity,
            );

            for (let i = 0; i < this._blockSelectionData.length; ++i) {
                const block = this._blockSelectionData[i];
                if (!selectedIds.has(block.id)) {
                    continue;
                }
                if (stageSelectActive) {
                    const bx = Math.round(block.position[0]);
                    const by = Math.round(block.position[1]);
                    const bz = Math.round(block.position[2]);
                    const st = this._buildStageMap.get(`${bx},${by},${bz}`) ?? 0;
                    if (st !== this._stageSelectedIteration) {
                        continue;
                    }
                } else if (hasExactStageFilter) {
                    const bx = Math.round(block.position[0]);
                    const by = Math.round(block.position[1]);
                    const bz = Math.round(block.position[2]);
                    const st = this._buildStageMap.get(`${bx},${by},${bz}`) ?? 0;
                    if (st <= 0 || st > activeStage) {
                        continue;
                    }
                }
                if (block.position[1] > effectiveMaxY) {
                    continue;
                }
                const centre = new Vector3(
                    (block.position[0] + this._gridOffset.x) * this._voxelSize,
                    (block.position[1] + this._gridOffset.y) * this._voxelSize,
                    (block.position[2] + this._gridOffset.z) * this._voxelSize,
                );
                buffer.add(DebugGeometryTemplates.cube(centre, this._voxelSize * 1.002, white));
                ++outlineCount;
            }
        }

        this._selectionOutlineBuffer.dispose();
        this._selectionOutlineBuffer = buffer;
        this._selectionOutlineCount = outlineCount;
    }

    // /////////////////////////////////////////////////////////////////////////

    private _drawMeshBuffer(register: twgl.BufferInfo, numElements: number, shaderProgram: twgl.ProgramInfo, uniforms: any) {
        this._drawBuffer(this._gl.TRIANGLES, { buffer: register, numElements: numElements }, shaderProgram, uniforms);
    }

    public setModelToUse(meshType: MeshType) {
        const isModelAvailable = this._modelsAvailable >= meshType;
        if (isModelAvailable) {
            this._meshToUse = meshType;
            InteractionManager.Get.onModelChanged();
            if (meshType !== MeshType.BlockMesh) {
                this._colorChartEnabled = false;
            }
            if (meshType !== MeshType.BlockMesh && this._selectedBlockNames.size > 0) {
                this._selectedBlockNames.clear();
                this._rebuildSelectionOutline();
                UI.Get.clearPreviewSelection();
            }
        }
        this._hoveredGizmoAxis = null;
        this._hoveredLightHit = null;
        if (this._activeLightDrag) {
            this._activeLightDrag = null;
            ArcballCamera.Get.isRotationLocked = false;
            ArcballCamera.Get.isUserRotating = false;
        }
        this._aimPickLightId = null;
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
    }

    private _setupScene() {
        twgl.resizeCanvasToDisplaySize(<HTMLCanvasElement>this._gl.canvas);
        const w = Math.max(1, this._gl.canvas.width);
        const h = Math.max(1, this._gl.canvas.height);
        this._gl.viewport(0, 0, w, h);
        ArcballCamera.Get.setAspect(w / h);
        this._gl.blendFuncSeparate(this._gl.SRC_ALPHA, this._gl.ONE_MINUS_SRC_ALPHA, this._gl.ONE, this._gl.ONE_MINUS_SRC_ALPHA);

        this._gl.enable(this._gl.DEPTH_TEST);
        this._gl.enable(this._gl.BLEND);
        this._gl.clearColor(this._backgroundColour.r, this._backgroundColour.g, this._backgroundColour.b, 1.0);
        this._gl.clear(this._gl.COLOR_BUFFER_BIT | this._gl.DEPTH_BUFFER_BIT);
    }

    private _drawBuffer(drawMode: number, buffer: { numElements: number, buffer: twgl.BufferInfo }, shader: twgl.ProgramInfo, uniforms: any) {
        this._gl.useProgram(shader.program);
        disableAllVertexAttribArrays(this._gl, this._maxVertexAttribs);
        twgl.setBuffersAndAttributes(this._gl, shader, buffer.buffer);
        twgl.setUniforms(shader, uniforms);
        this._gl.drawElements(drawMode, buffer.numElements, this._gl.UNSIGNED_INT, 0);
    }

    private _isOpaqueInspectedBlockAt(ix: number, iy: number, iz: number): boolean {
        const neighbor = this._blockInspectData.get(encodeVoxelKey(ix, iy, iz));
        if (!neighbor) {
            return false;
        }
        return !AppRuntimeConstants.Get.TRANSPARENT_BLOCKS.has(neighbor.blockName) && neighbor.sourceColour.a >= 0.99;
    }

    public getAssignInspectMeta(): TAssignInspectMeta | undefined {
        return this._assignInspectMeta;
    }

    public getBlockInspectData(x: number, y: number, z: number): IBlockInspectData | undefined {
        const ix = Math.round(x);
        const iy = Math.round(y);
        const iz = Math.round(z);
        const data = this._blockInspectData.get(encodeVoxelKey(ix, iy, iz));
        if (!data) {
            return undefined;
        }
        let faceVisibility = data.faceVisibility;
        if (faceVisibility === undefined) {
            faceVisibility = 0;
            if (!this._isOpaqueInspectedBlockAt(ix, iy + 1, iz)) faceVisibility |= EFaceVisibility.Up;
            if (!this._isOpaqueInspectedBlockAt(ix, iy - 1, iz)) faceVisibility |= EFaceVisibility.Down;
            if (!this._isOpaqueInspectedBlockAt(ix + 1, iy, iz)) faceVisibility |= EFaceVisibility.North;
            if (!this._isOpaqueInspectedBlockAt(ix - 1, iy, iz)) faceVisibility |= EFaceVisibility.South;
            if (!this._isOpaqueInspectedBlockAt(ix, iy, iz + 1)) faceVisibility |= EFaceVisibility.East;
            if (!this._isOpaqueInspectedBlockAt(ix, iy, iz - 1)) faceVisibility |= EFaceVisibility.West;
        }
        return {
            ...data,
            faceVisibility,
        };
    }

    public getBlockRecords(): IBuildBlockRecord[] {
        const records: IBuildBlockRecord[] = [];
        this._blockInspectData.forEach((data) => {
            records.push({
                x: data.gridPos[0],
                y: data.gridPos[1],
                z: data.gridPos[2],
                blockName: data.blockName,
            });
        });
        return records;
    }

    public toggleColorChart() {
        if (this._modelsAvailable < MeshType.BlockMesh) {
            this._colorChartEnabled = false;
            return;
        }
        if (this._meshToUse !== MeshType.BlockMesh) {
            this._meshToUse = MeshType.BlockMesh;
        }
        this._colorChartEnabled = !this._colorChartEnabled;
        if (this._colorChartEnabled) {
            this._colourToneMode = 'normal';
        } else if (!InteractionManager.Get.isEnabled()) {
            InteractionManager.Get.onModelChanged();
        }
        this.forceRedraw();
    }

    public isColorChartEnabled() {
        return this._colorChartEnabled && this._meshToUse === MeshType.BlockMesh;
    }

    public toggleGrayscaleMode(): boolean {
        if (!isColourToneSupportedForMesh(this._meshToUse)) {
            return false;
        }
        const nextMode: TColourToneMode = this._colourToneMode === 'grayscale' ? 'normal' : 'grayscale';
        this._colourToneMode = nextMode;
        if (nextMode === 'grayscale') {
            this._colorChartEnabled = false;
            if (!InteractionManager.Get.isEnabled()) {
                InteractionManager.Get.onModelChanged();
            }
        }
        this.forceRedraw();
        return this._colourToneMode === 'grayscale';
    }

    public toggleMonochromeMode(): boolean {
        if (!isColourToneSupportedForMesh(this._meshToUse)) {
            return false;
        }
        const nextMode: TColourToneMode = this._colourToneMode === 'monochrome' ? 'normal' : 'monochrome';
        this._colourToneMode = nextMode;
        if (nextMode === 'monochrome') {
            this._colorChartEnabled = false;
            if (!InteractionManager.Get.isEnabled()) {
                InteractionManager.Get.onModelChanged();
            }
        }
        this.forceRedraw();
        return this._colourToneMode === 'monochrome';
    }

    public isGrayscaleEnabled(): boolean {
        return isColourToneSupportedForMesh(this._meshToUse) && this._colourToneMode === 'grayscale';
    }

    public isMonochromeEnabled(): boolean {
        return isColourToneSupportedForMesh(this._meshToUse) && this._colourToneMode === 'monochrome';
    }

    public getColourToneMode(): TColourToneMode {
        return this._colourToneMode;
    }

    public getMonochromePattern(): TMonochromePatternId {
        return this._monoPatternId;
    }

    public setMonochromePattern(patternId: TMonochromePatternId, applySavedTuning = true): void {
        if (!isBuiltinMonochromePatternId(patternId)) {
            const custom = getCustomMonochromePatternById(patternId);
            if (custom) {
                this._monoPatternId = custom.id;
                if (applySavedTuning) {
                    if (custom.scale !== undefined) this._monoPatternScale = clampMonoScale(custom.scale);
                    if (custom.rotationDeg !== undefined) this._monoRotationDeg = clampMonoRotationDeg(custom.rotationDeg);
                    if (custom.contrast !== undefined) this._monoContrast = clampMonoContrast(custom.contrast);
                    if (custom.brightness !== undefined) this._monoBrightness = clampMonoBrightness(custom.brightness);
                    if (custom.projection !== undefined) this._monoProjection = custom.projection;
                }
            } else {
                this._monoPatternId = 'circles';
            }
        } else {
            this._monoPatternId = patternId;
        }
        this.forceRedraw();
    }

    public getMonochromeAssignSnapshot(): IMonochromeAssignSnapshot {
        const customPatterns = loadCustomMonochromePatterns();
        const desc = getMonochromePatternDescriptor(this._monoPatternId, customPatterns);
        return {
            patternId: desc.id,
            scale: this._monoPatternScale,
            rotationDeg: this._monoRotationDeg,
            contrast: this._monoContrast,
            brightness: this._monoBrightness,
            projection: this._monoProjection,
            patternBytes: desc.use3DNoise ? undefined : Array.from(desc.bytes),
            patternSize: desc.size,
            patternNearest: desc.nearest,
            patternDefaultTilePx: desc.defaultTilePx,
            use3DNoise: desc.use3DNoise,
        };
    }

    public getMonochromeScale(): number {
        return this._monoPatternScale;
    }

    public setMonochromeScale(scale: number): void {
        this._monoPatternScale = clampMonoScale(scale);
        this.forceRedraw();
    }

    public getMonochromeRotation(): number {
        return this._monoRotationDeg;
    }

    public setMonochromeRotation(deg: number): void {
        this._monoRotationDeg = clampMonoRotationDeg(deg);
        this.forceRedraw();
    }

    public getMonochromeContrast(): number {
        return this._monoContrast;
    }

    public setMonochromeContrast(contrast: number): void {
        this._monoContrast = clampMonoContrast(contrast);
        this.forceRedraw();
    }

    public getMonochromeBrightness(): number {
        return this._monoBrightness;
    }

    public setMonochromeBrightness(brightness: number): void {
        this._monoBrightness = clampMonoBrightness(brightness);
        this.forceRedraw();
    }

    public getMonochromeProjection(): TMonochromeProjection {
        return this._monoProjection;
    }

    public setMonochromeProjection(projection: TMonochromeProjection): void {
        this._monoProjection = projection;
        this.forceRedraw();
    }

    public resetMonochromeSettings(): void {
        this._monoPatternScale = DEFAULT_MONOCHROME_SETTINGS.scale;
        this._monoRotationDeg = DEFAULT_MONOCHROME_SETTINGS.rotationDeg;
        this._monoContrast = DEFAULT_MONOCHROME_SETTINGS.contrast;
        this._monoBrightness = DEFAULT_MONOCHROME_SETTINGS.brightness;
        this._monoProjection = DEFAULT_MONOCHROME_SETTINGS.projection;
        this.forceRedraw();
    }

    public getModelsAvailable() {
        return this._modelsAvailable;
    }

    public getActiveMeshType() {
        return this._meshToUse;
    }

    public getGridOffset(): Vector3 {
        return this._gridOffset;
    }

    public getVoxelSize(): number {
        return this._voxelSize;
    }

    public getSceneBlockUnit(scene?: IExperimentalGpuScene | null): number {
        if (scene) {
            if (scene.kind === 'voxels' || scene.kind === 'blocks') {
                return scene.voxelSize;
            }
            const desiredHeight = Math.max(3, Number(UI.Get?._ui?.voxelise?.components?.size?.getValue?.()) || 80);
            return 1.0 / desiredHeight;
        }
        if (this._meshToUse === MeshType.VoxelMesh || this._meshToUse === MeshType.BlockMesh) {
            return this._voxelSize;
        }
        if (this._meshToUse === MeshType.TriangleMesh) {
            const desiredHeight = Math.max(3, Number(UI.Get?._ui?.voxelise?.components?.size?.getValue?.()) || 80);
            return 1.0 / desiredHeight;
        }
        return 0.05;
    }

    public getActiveBlockCollider(): IBlockCollider | null {
        if (this._meshToUse === MeshType.VoxelMesh && this._voxelEditGrid.size > 0) {
            const gridOffset: [number, number, number] = [
                this._gridOffset.x,
                this._gridOffset.y,
                this._gridOffset.z,
            ];
            return {
                gridOffset,
                hasSolidBlock: (ix: number, iy: number, iz: number) => this._voxelEditGrid.has(ix, iy, iz),
            };
        }
        if (this._meshToUse === MeshType.BlockMesh && this._blockColliderKeys.size > 0) {
            const gridOffset: [number, number, number] = [
                this._gridOffset.x,
                this._gridOffset.y,
                this._gridOffset.z,
            ];
            return {
                gridOffset,
                hasSolidBlock: (ix: number, iy: number, iz: number) => this._blockColliderKeys.has(encodeVoxelKey(ix, iy, iz)),
            };
        }
        return null;
    }

    public getSceneCollider(scene?: IExperimentalGpuScene | null): IBlockCollider | null {
        if (!scene) {
            return null;
        }
        if (scene.kind === 'voxels' || scene.kind === 'blocks') {
            return scene.collider;
        }
        return null;
    }

    private _getOrCreateHorizonGroundBuffer(): twgl.BufferInfo {
        const gl = this._gl;
        if (!this._horizonGroundBuffer) {
            this._horizonGroundBuffer = twgl.createBufferInfoFromArrays(gl, {
                position: {
                    numComponents: 3,
                    data: new Float32Array([
                        -1, 0, -1,
                        1, 0, -1,
                        1, 0, 1,
                        -1, 0, 1,
                    ]),
                },
                indices: {
                    numComponents: 3,
                    data: new Uint16Array([0, 1, 2, 0, 2, 3]),
                },
            });
        }
        return this._horizonGroundBuffer;
    }

    private _getOrCreateCharacterVerticalLinesBuffer(): twgl.BufferInfo {
        const gl = this._gl;
        if (!this._characterVerticalLinesBuffer) {
            const radiusCells = 14;
            const positions: number[] = [];
            const colours: number[] = [];
            for (let ix = -radiusCells; ix <= radiusCells; ++ix) {
                for (let iz = -radiusCells; iz <= radiusCells; ++iz) {
                    const distNorm = Math.hypot(ix, iz) / radiusCells;
                    if (distNorm > 1.0) {
                        continue;
                    }
                    const s = Math.max(0, Math.min(1, (distNorm - 0.35) / 0.65));
                    const radialFade = 1.0 - s * s * (3.0 - 2.0 * s);
                    const wx = ix * 4;
                    const wz = iz * 4;
                    positions.push(wx, 0.0, wz, wx, -1.0, wz);
                    colours.push(
                        0.12, 0.84, 0.42, 0.36 * radialFade,
                        0.06, 0.52, 0.24, 0.0,
                    );
                }
            }
            this._characterVerticalLinesCount = positions.length / 3;
            this._characterVerticalLinesBuffer = twgl.createBufferInfoFromArrays(gl, {
                position: { numComponents: 3, data: new Float32Array(positions) },
                colour: { numComponents: 4, data: new Float32Array(colours) },
            });
        }
        return this._characterVerticalLinesBuffer;
    }

    private _drawOriginAxes(
        camera: ICameraUniformProvider,
        pivot: readonly [number, number, number] = [0, 0, 0],
    ): void {
        const isCharMode = typeof camera.isCharacterMode === 'function' ? camera.isCharacterMode() : false;
        const dist = typeof camera.getDistance === 'function' ? camera.getDistance() : 4.0;
        const worldScale = computeOriginAxisWorldScale(dist, isCharMode);
        const hasRelWvp = typeof camera.getRelativeWorldViewProjection === 'function';
        const wvp = hasRelWvp ?
            camera.getRelativeWorldViewProjection!(pivot, worldScale) :
            camera.getWorldViewProjection();

        this._gl.disable(this._gl.DEPTH_TEST);
        this._drawBuffer(this._gl.LINES, this._axisBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
            u_worldViewProjection: wvp,
            u_worldOffset: hasRelWvp ? [0, 0, 0] : [pivot[0], pivot[1], pivot[2]],
        });
        this._gl.enable(this._gl.DEPTH_TEST);
    }

    private _drawHorizonGround(
        camera: ICameraUniformProvider,
        eyePos: readonly [number, number, number],
        blockUnit: number,
        camDist: number,
        isCharacterMode: boolean,
        isOrthographic = false,
    ): void {
        const gl = this._gl;
        const buffer = this._getOrCreateHorizonGroundBuffer();
        const shader = ShaderManager.Get.groundProgram;

        const wasCullFace = gl.isEnabled(gl.CULL_FACE);
        const wasBlend = gl.isEnabled(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

        const safeBlockUnit = Math.max(1e-7, blockUnit);
        const safeDist = Math.max(MIN_ORBIT_DISTANCE, camDist);
        const scaleRef = isCharacterMode ?
            Math.max(safeDist, Math.abs(eyePos[1]), safeBlockUnit * 2.0) :
            Math.max(safeDist, Math.abs(eyePos[1]));
        const groundHalfExtent = isCharacterMode ?
            Math.max(180.0, scaleRef * 50.0) :
            scaleRef * 50.0;

        const [originX, originZ] = computeHorizonGridOriginXZ();

        if (isCharacterMode) {
            const vLines = this._getOrCreateCharacterVerticalLinesBuffer();
            const step4 = 4.0 * safeBlockUnit;
            const snapX = originX + Math.round((eyePos[0] - originX) / step4) * step4;
            const snapZ = originZ + Math.round((eyePos[2] - originZ) / step4) * step4;
            const depthWorld = 10.0 * safeBlockUnit;
            const modelMat = twgl.m4.scale(
                twgl.m4.translation([snapX, 0, snapZ]),
                [safeBlockUnit, depthWorld, safeBlockUnit],
            );
            const linesWvp = twgl.m4.multiply(camera.getWorldViewProjection(), modelMat);
            const vShader = ShaderManager.Get.debugProgram;
            gl.useProgram(vShader.program);
            disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
            twgl.setBuffersAndAttributes(gl, vShader, vLines);
            twgl.setUniforms(vShader, {
                u_worldViewProjection: linesWvp,
                u_worldOffset: [0, 0, 0],
            });
            gl.drawArrays(gl.LINES, 0, this._characterVerticalLinesCount);
        }

        const viewScale = isOrthographic ? (safeDist / 3.6) * 2.0 : safeDist * 0.55;
        const desiredCellWorld = Math.max(MIN_ORBIT_DISTANCE * 0.01, groundHalfExtent / 1e6, viewScale * 0.055);
        const logLevel = Math.log(desiredCellWorld / safeBlockUnit) / Math.log(4.0);
        const baseLevel = Math.floor(logLevel);
        const lodFrac = logLevel - baseLevel;
        const cellSize0 = Math.max(Number.MIN_VALUE, safeBlockUnit * Math.pow(4.0, baseLevel));

        const centerOffsetCellsX = isCharacterMode ?
            wrapHorizonGridAnchoredCells(eyePos[0], originX, safeBlockUnit, 16.0) :
            wrapHorizonGridAnchoredCells(eyePos[0], originX, cellSize0, 256.0);
        const centerOffsetCellsZ = isCharacterMode ?
            wrapHorizonGridAnchoredCells(eyePos[2], originZ, safeBlockUnit, 16.0) :
            wrapHorizonGridAnchoredCells(eyePos[2], originZ, cellSize0, 256.0);

        const wvp = typeof camera.getRelativeWorldViewProjection === 'function' ?
            camera.getRelativeWorldViewProjection([eyePos[0], 0.0, eyePos[2]], groundHalfExtent) :
            twgl.m4.multiply(
                camera.getWorldViewProjection(),
                twgl.m4.scale(
                    twgl.m4.translation([eyePos[0], 0.0, eyePos[2]]),
                    [groundHalfExtent, 1.0, groundHalfExtent],
                ),
            );

        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.0, 1.0);

        gl.useProgram(shader.program);
        disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
        twgl.setBuffersAndAttributes(gl, shader, buffer);
        twgl.setUniforms(shader, {
            u_worldViewProjection: wvp,
            u_halfExtentInCells: groundHalfExtent / cellSize0,
            u_centerOffsetInCells: [centerOffsetCellsX, centerOffsetCellsZ],
            u_lodFrac: lodFrac,
            u_charHalfExtentBlocks: groundHalfExtent / safeBlockUnit,
            u_charOffsetInBlocks: [centerOffsetCellsX, centerOffsetCellsZ],
            u_camHeightInBlocks: eyePos[1] / safeBlockUnit,
            u_isCharacterMode: isCharacterMode ? 1.0 : 0.0,
        });
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);

        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.depthMask(true);
        if (!wasBlend) {
            gl.disable(gl.BLEND);
        }
        if (wasCullFace) {
            gl.enable(gl.CULL_FACE);
        }
    }

    public getGizmoPivot(): Vector3 {
        return this._gizmoPivot;
    }

    public setPlacedImageRenderItems(
        items: Array<{
            id: string;
            canvasId: string;
            revision: number;
            selected: boolean;
            visible: boolean;
            opacity: number;
            centerWorld: Vector3;
            right: Vector3;
            up: Vector3;
            normal: Vector3;
            widthWorld: number;
            heightWorld: number;
            pixels: Uint8ClampedArray;
            imgWidth: number;
            imgHeight: number;
        }>,
        showHandles: boolean,
    ): void {
        this._placedImageItems = items;
        this._placedImageShowHandles = showHandles;
        this.forceRedraw();
    }

    private _getOrUpdatePlacedImageTexture(
        canvasId: string,
        revision: number,
        width: number,
        height: number,
        pixels: Uint8ClampedArray,
    ): WebGLTexture {
        const cached = this._placedImageTextureCache.get(canvasId);
        if (cached && cached.revision === revision && cached.width === width && cached.height === height) {
            return cached.texture;
        }
        const gl = this._gl;
        const texture = cached?.texture ?? gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this._placedImageTextureCache.set(canvasId, { revision, width, height, texture });
        return texture;
    }

    private _drawPlacedImages(): void {
        if (this._placedImageItems.length === 0) {
            return;
        }

        const wvp = ArcballCamera.Get.getWorldViewProjection();
        const gl = this._gl;
        const shader = ShaderManager.Get.imagePlaneProgram;
        const overlayLines = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        gl.disable(gl.CULL_FACE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);

        for (let i = 0; i < this._placedImageItems.length; ++i) {
            const item = this._placedImageItems[i];
            if (!item.visible || item.imgWidth <= 0 || item.imgHeight <= 0) {
                continue;
            }

            const hw = item.widthWorld * 0.5;
            const hh = item.heightWorld * 0.5;

            const c = item.centerWorld;
            const rx = item.right.x * hw;
            const ry = item.right.y * hw;
            const rz = item.right.z * hw;
            const ux = item.up.x * hh;
            const uy = item.up.y * hh;
            const uz = item.up.z * hh;

            // Top-Left, Top-Right, Bottom-Right, Bottom-Left
            const tl = new Vector3(c.x - rx + ux, c.y - ry + uy, c.z - rz + uz);
            const tr = new Vector3(c.x + rx + ux, c.y + ry + uy, c.z + rz + uz);
            const br = new Vector3(c.x + rx - ux, c.y + ry - uy, c.z + rz - uz);
            const bl = new Vector3(c.x - rx - ux, c.y - ry - uy, c.z - rz - uz);

            const texture = this._getOrUpdatePlacedImageTexture(
                item.canvasId,
                item.revision,
                item.imgWidth,
                item.imgHeight,
                item.pixels,
            );

            const quadBuf = twgl.createBufferInfoFromArrays(gl, {
                position: {
                    numComponents: 3,
                    data: new Float32Array([
                        tl.x, tl.y, tl.z,
                        tr.x, tr.y, tr.z,
                        br.x, br.y, br.z,
                        bl.x, bl.y, bl.z,
                    ]),
                },
                texcoord: {
                    numComponents: 2,
                    data: new Float32Array([
                        0, 0,
                        1, 0,
                        1, 1,
                        0, 1,
                    ]),
                },
                indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
            });

            gl.useProgram(shader.program);
            disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
            twgl.setBuffersAndAttributes(gl, shader, quadBuf);
            twgl.setUniforms(shader, {
                u_worldViewProjection: wvp,
                u_texture: texture,
                u_opacity: item.opacity,
            });
            gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
            this._disposeBufferInfo(quadBuf);

            // Border & Normal arrow
            const borderCol: RGBA = item.selected ?
                { r: 0.14, g: 0.85, b: 0.96, a: 1.0 } :
                { r: 0.8, g: 0.85, b: 0.92, a: 0.75 };
            overlayLines.add(DebugGeometryTemplates.line(tl, tr, borderCol));
            overlayLines.add(DebugGeometryTemplates.line(tr, br, borderCol));
            overlayLines.add(DebugGeometryTemplates.line(br, bl, borderCol));
            overlayLines.add(DebugGeometryTemplates.line(bl, tl, borderCol));

            const arrowLen = Math.max(0.16, Math.min(0.65, Math.max(item.widthWorld, item.heightWorld) * 0.45));
            const normalTip = Vector3.add(c, Vector3.mulScalar(item.normal, arrowLen));
            const arrowCol: RGBA = item.selected ?
                { r: 1.0, g: 0.78, b: 0.18, a: 1.0 } :
                { r: 0.96, g: 0.65, b: 0.16, a: 0.85 };
            overlayLines.add(DebugGeometryTemplates.arrow(c, normalTip, arrowCol));

            // Projection ray guide further along +normal
            const guideEnd = Vector3.add(normalTip, Vector3.mulScalar(item.normal, arrowLen * 0.85));
            overlayLines.add(DebugGeometryTemplates.line(normalTip, guideEnd, {
                r: arrowCol.r,
                g: arrowCol.g,
                b: arrowCol.b,
                a: 0.35,
            }));

            if (item.selected && this._placedImageShowHandles) {
                const handleSize = Math.max(0.02, Math.min(0.07, Math.max(item.widthWorld, item.heightWorld) * 0.06));
                const cornerCol: RGBA = { r: 0.14, g: 0.85, b: 0.96, a: 1.0 };
                const propCol: RGBA = { r: 0.45, g: 0.95, b: 0.45, a: 1.0 };
                const tipCol: RGBA = { r: 1.0, g: 0.82, b: 0.2, a: 1.0 };

                overlayLines.add(DebugGeometryTemplates.cube(tl, handleSize, cornerCol));
                overlayLines.add(DebugGeometryTemplates.cube(tr, handleSize, cornerCol));
                overlayLines.add(DebugGeometryTemplates.cube(br, handleSize, cornerCol));
                overlayLines.add(DebugGeometryTemplates.cube(bl, handleSize, cornerCol));

                const midTop = Vector3.add(c, Vector3.mulScalar(item.up, hh));
                const midBottom = Vector3.sub(c, Vector3.mulScalar(item.up, hh));
                const midLeft = Vector3.sub(c, Vector3.mulScalar(item.right, hw));
                const midRight = Vector3.add(c, Vector3.mulScalar(item.right, hw));

                overlayLines.add(DebugGeometryTemplates.cube(midTop, handleSize * 0.9, propCol));
                overlayLines.add(DebugGeometryTemplates.cube(midBottom, handleSize * 0.9, propCol));
                overlayLines.add(DebugGeometryTemplates.cube(midLeft, handleSize * 0.9, propCol));
                overlayLines.add(DebugGeometryTemplates.cube(midRight, handleSize * 0.9, propCol));
                overlayLines.add(DebugGeometryTemplates.cube(normalTip, handleSize * 1.15, tipCol));
            }
        }

        gl.depthMask(true);

        if (overlayLines.getCount() > 0) {
            this._drawBuffer(gl.LINES, overlayLines.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: wvp,
                u_worldOffset: [0, 0, 0],
            });
            this._disposeBufferInfo(overlayLines.getWebGLBuffer().buffer);
        }
        gl.depthFunc(gl.LESS);
    }

    public getBlockSelectionData(): Array<{ position: [number, number, number], id: number }> {
        return this._blockSelectionData;
    }

    public getBlockEditGrid(): VoxelEditGrid {
        return this._blockEditGrid;
    }

    public getVoxelEditGrid(): VoxelEditGrid {
        return this._voxelEditGrid;
    }

    public getVoxelEditHistory(): VoxelEditHistory {
        return this._voxelEditHistory;
    }

    public getVoxelMaskSet(): VoxelMaskSet {
        return this._voxelMaskSet;
    }

    public getVoxelData(): Array<{ position: [number, number, number] }> {
        if (!this._voxelDataCache) {
            this._voxelDataCache = this._voxelEditGrid.toPositionArray();
        }
        return this._voxelDataCache;
    }

    public setOnVoxelEditsCommitted(
        cb?: (info: { deltas: TVoxelDeltaRecord[]; voxelCount: number; boundsChanged: boolean }) => void,
    ): void {
        this._onVoxelEditsCommitted = cb;
    }

    public applyVoxelEdits(
        edits: readonly VoxelEditInput[],
        label = 'edit',
    ): {
        applied: boolean;
        addedCount: number;
        removedCount: number;
        recoloredCount: number;
        dirtyChunkCount: number;
    } {
        if (this._modelsAvailable < MeshType.VoxelMesh) {
            return { applied: false, addedCount: 0, removedCount: 0, recoloredCount: 0, dirtyChunkCount: 0 };
        }
        const res = applyVoxelOps(this._voxelEditGrid, edits, label);
        if (!res.transaction) {
            return { applied: false, addedCount: 0, removedCount: 0, recoloredCount: 0, dirtyChunkCount: 0 };
        }

        this._voxelEditHistory.push(res.transaction);
        this._voxelDataCache = null;
        if (this.isMonochromeEnabled()) {
            this._ensureVoxelMonochromeCache();
        }
        this._rebuildSpatialVoxelChunks(res.dirtyChunks);

        if (this._voxelMaskSet.pruneMissing(this._voxelEditGrid) > 0) {
            this._maskOverlayBuffer = undefined;
        }
        if (res.boundsChanged) {
            this._updateVoxelGridGroundOffset();
            this._recomputeGizmoBounds();
        }
        if (this._modelsAvailable >= MeshType.BlockMesh) {
            this.clearBlockMesh();
            if (this._meshToUse !== MeshType.VoxelMesh) {
                this.setModelToUse(MeshType.VoxelMesh);
            }
        }

        this._syncGizmoDebugDataset();
        this._markShadowsDirty();
        this.forceRedraw();

        this._onVoxelEditsCommitted?.({
            deltas: res.transaction.ops.map((op) => ({
                x: op.x,
                y: op.y,
                z: op.z,
                colour: op.nextColour,
            })),
            voxelCount: this._voxelEditGrid.size,
            boundsChanged: res.boundsChanged,
        });

        return {
            applied: true,
            addedCount: res.addedCount,
            removedCount: res.removedCount,
            recoloredCount: res.recoloredCount,
            dirtyChunkCount: res.dirtyChunks.length,
        };
    }

    public undoVoxelEdit(): boolean {
        const res = this._voxelEditHistory.undo(this._voxelEditGrid);
        if (!res) return false;
        this._voxelDataCache = null;
        if (this.isMonochromeEnabled()) {
            this._ensureVoxelMonochromeCache();
        }
        this._rebuildSpatialVoxelChunks(res.dirtyChunks);
        if (this._voxelMaskSet.pruneMissing(this._voxelEditGrid) > 0) {
            this._maskOverlayBuffer = undefined;
        }
        if (res.boundsChanged) {
            this._updateVoxelGridGroundOffset();
            this._recomputeGizmoBounds();
        }
        if (this._modelsAvailable >= MeshType.BlockMesh) {
            this.clearBlockMesh();
            if (this._meshToUse !== MeshType.VoxelMesh) {
                this.setModelToUse(MeshType.VoxelMesh);
            }
        }
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this.forceRedraw();
        this._onVoxelEditsCommitted?.({
            deltas: res.deltas,
            voxelCount: this._voxelEditGrid.size,
            boundsChanged: res.boundsChanged,
        });
        return true;
    }

    public redoVoxelEdit(): boolean {
        const res = this._voxelEditHistory.redo(this._voxelEditGrid);
        if (!res) return false;
        this._voxelDataCache = null;
        if (this.isMonochromeEnabled()) {
            this._ensureVoxelMonochromeCache();
        }
        this._rebuildSpatialVoxelChunks(res.dirtyChunks);
        if (this._voxelMaskSet.pruneMissing(this._voxelEditGrid) > 0) {
            this._maskOverlayBuffer = undefined;
        }
        if (res.boundsChanged) {
            this._updateVoxelGridGroundOffset();
            this._recomputeGizmoBounds();
        }
        if (this._modelsAvailable >= MeshType.BlockMesh) {
            this.clearBlockMesh();
            if (this._meshToUse !== MeshType.VoxelMesh) {
                this.setModelToUse(MeshType.VoxelMesh);
            }
        }
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this.forceRedraw();
        this._onVoxelEditsCommitted?.({
            deltas: res.deltas,
            voxelCount: this._voxelEditGrid.size,
            boundsChanged: res.boundsChanged,
        });
        return true;
    }

    public setVoxelMaskPositions(
        positions: ReadonlyArray<{ x: number; y: number; z: number }>,
        mode: 'replace' | 'add' | 'remove' | 'toggle' = 'replace',
    ): void {
        let changed = false;
        if (mode === 'replace') {
            changed = this._voxelMaskSet.clear();
            if (this._voxelMaskSet.addPositions(positions) > 0) {
                changed = true;
            }
        } else if (mode === 'add') {
            changed = this._voxelMaskSet.addPositions(positions) > 0;
        } else if (mode === 'remove') {
            changed = this._voxelMaskSet.removePositions(positions) > 0;
        } else if (mode === 'toggle') {
            for (let i = 0; i < positions.length; ++i) {
                this._voxelMaskSet.toggle(positions[i].x, positions[i].y, positions[i].z);
                changed = true;
            }
        }
        if (changed) {
            this._maskOverlayBuffer = undefined;
            this.forceRedraw();
        }
    }

    public clearVoxelMask(): void {
        if (this._voxelMaskSet.clear()) {
            this._maskOverlayBuffer = undefined;
            this.forceRedraw();
        }
    }

    public setVoxelEditPreview(cells: ReadonlyArray<{ x: number; y: number; z: number; colour: RGBA }>): void {
        this._editPreviewVoxels = cells.map((c) => ({
            x: Math.round(c.x),
            y: Math.round(c.y),
            z: Math.round(c.z),
            colour: { ...c.colour },
        }));
        if (this._editPreviewVoxels.length === 0) {
            this._editPreviewBuffer = undefined;
        } else {
            const rb = new RenderBuffer([
                { name: 'position', numComponents: 3 },
                { name: 'colour', numComponents: 4 },
            ]);
            for (let i = 0; i < this._editPreviewVoxels.length; ++i) {
                const c = this._editPreviewVoxels[i];
                const centre = new Vector3(
                    (c.x + this._gridOffset.x) * this._voxelSize,
                    (c.y + this._gridOffset.y) * this._voxelSize,
                    (c.z + this._gridOffset.z) * this._voxelSize,
                );
                rb.add(DebugGeometryTemplates.cube(centre, this._voxelSize * 1.004, c.colour));
            }
            this._editPreviewBuffer = rb;
        }
        this.forceRedraw();
    }

    public getMeshBuffersData(): Array<{
        positions: Float32Array;
        indices: Uint32Array;
        texcoords: Float32Array;
        materialName: string;
    }> {
        return this._meshBuffersData;
    }

    public getSliceHeight(): number {
        return this._sliceHeight;
    }

    public getSliceLayerStats(): SliceLayerStats {
        return computeSliceLayerStats(
            this._blockYs,
            this._blockBounds.min.y,
            this._blockBounds.max.y,
            this._sliceHeight,
        );
    }

    public getSliceLayerBlockSummary(colourLookup?: ReadonlyMap<string, string>): SliceLayerBlockSummary {
        const clampedY = Math.max(
            this._blockBounds.min.y,
            Math.min(this._blockBounds.max.y, Math.round(this._sliceHeight)),
        );
        const blocks: Array<{ y: number; name: string }> = [];
        for (let i = 0; i < this._blockSelectionData.length; ++i) {
            const item = this._blockSelectionData[i];
            const name = BufferGenerator.getBlockNameById(item.id);
            if (name) {
                blocks.push({ y: item.position[1], name });
            }
        }
        return computeSliceLayerBlockSummary(blocks, clampedY, colourLookup);
    }

    public setSliceState(enabled: boolean, height: number) {
        if (this._modelsAvailable < MeshType.BlockMesh) {
            return;
        }
        this._sliceViewEnabled = enabled;
        this._sliceHeight = Math.max(this._blockBounds.min.y, Math.min(this._blockBounds.max.y, height));
        this._rebuildSelectionOutline();
        this.forceRedraw();
    }


    private _drawEditOverlays(): void {
        if (!this._hasActiveVoxelOrBlockModel()) return;

        if (this._voxelMaskSet.size > 0 && (this._maskOverlayBuffer === undefined || this._maskOverlayVersion !== this._voxelMaskSet.version)) {
            const rb = new RenderBuffer([
                { name: 'position', numComponents: 3 },
                { name: 'colour', numComponents: 4 },
            ]);
            const maskColour: RGBA = { r: 0.25, g: 0.80, b: 1.0, a: 0.92 };
            const positions = this._voxelMaskSet.getPositions();
            for (let i = 0; i < positions.length; ++i) {
                const [vx, vy, vz] = positions[i];
                const centre = new Vector3(
                    (vx + this._gridOffset.x) * this._voxelSize,
                    (vy + this._gridOffset.y) * this._voxelSize,
                    (vz + this._gridOffset.z) * this._voxelSize,
                );
                rb.add(DebugGeometryTemplates.cube(centre, this._voxelSize * 1.003, maskColour));
            }
            this._maskOverlayBuffer = rb;
            this._maskOverlayVersion = this._voxelMaskSet.version;
        }

        const drawOverlayBuffer = (rb?: RenderBuffer) => {
            if (!rb || rb.getCount() === 0) return;
            this._gl.enable(this._gl.DEPTH_TEST);
            this._gl.depthFunc(this._gl.LEQUAL);
            this._gl.depthMask(false);
            this._drawBuffer(this._gl.LINES, rb.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: this.getPreviewWorldViewProjection(),
                u_worldOffset: [0, 0, 0],
            });
            this._gl.depthMask(true);
            this._gl.depthFunc(this._gl.LESS);
        };

        if (this._voxelMaskSet.size > 0) {
            drawOverlayBuffer(this._maskOverlayBuffer);
        }
        if (this._editPreviewBuffer) {
            drawOverlayBuffer(this._editPreviewBuffer);
        }
    }

    private _drawInteractionHighlights() {
        const interaction = InteractionManager.Get;
        const colorChartActive = this.isColorChartEnabled();
        if (!interaction.isEnabled() && !colorChartActive) return;
        const activeType = this._meshToUse;
        if (activeType === MeshType.None) return;
        if (!interaction.isEnabled() && activeType !== MeshType.BlockMesh) return;

        const hovered = interaction.hoveredTarget;
        const selected = interaction.selectedTarget;

        if (!hovered && !selected) return;

        const darkInk: RGBA = { r: 0.03, g: 0.05, b: 0.09, a: 0.96 };
        const cyanBright: RGBA = { r: 0.13, g: 0.88, b: 1.0, a: 1.0 };
        const cyanTintCube: RGBA = { r: 0.13, g: 0.83, b: 0.95, a: 0.18 };
        const cyanTintFace: RGBA = { r: 0.16, g: 0.88, b: 1.0, a: 0.30 };
        const white: RGBA = { r: 1.0, g: 1.0, b: 1.0, a: 1.0 };
        const selectedTintCube: RGBA = { r: 1.0, g: 1.0, b: 1.0, a: 0.22 };
        const selectedTintFace: RGBA = { r: 0.35, g: 0.95, b: 1.0, a: 0.38 };

        const lineBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        const triBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        const half = this._voxelSize * 0.5;
        const camDist = ArcballCamera.Get.getDistance();
        const dotRadius = Math.max(0.0005, camDist * 0.00375);

        const addBoxTargetHighlight = (
            center: Vector3,
            faceNormal: readonly [number, number, number] | undefined,
            isSelected: boolean,
        ) => {
            if (isSelected) {
                triBuffer.add(DebugGeometryTemplates.solidCube(center, this._voxelSize * 1.003, selectedTintCube));
                if (faceNormal) {
                    triBuffer.add(DebugGeometryTemplates.faceFillQuad(center, faceNormal, half, 0.86, selectedTintFace, 1.008));
                    triBuffer.add(DebugGeometryTemplates.faceFrameRibbon(center, faceNormal, half, 1.02, 0.28, darkInk, 1.011));
                    triBuffer.add(DebugGeometryTemplates.faceFrameRibbon(center, faceNormal, half, 0.99, 0.18, white, 1.013));
                    triBuffer.add(DebugGeometryTemplates.faceFrameRibbon(center, faceNormal, half, 0.91, 0.09, cyanBright, 1.015));
                }
                lineBuffer.add(DebugGeometryTemplates.cube(center, this._voxelSize * 1.004, darkInk));
                lineBuffer.add(DebugGeometryTemplates.cube(center, this._voxelSize * 1.007, white));
                lineBuffer.add(DebugGeometryTemplates.cube(center, this._voxelSize * 1.011, cyanBright));
            } else {
                triBuffer.add(DebugGeometryTemplates.solidCube(center, this._voxelSize * 1.002, cyanTintCube));
                if (faceNormal) {
                    triBuffer.add(DebugGeometryTemplates.faceFillQuad(center, faceNormal, half, 0.88, cyanTintFace, 1.007));
                    triBuffer.add(DebugGeometryTemplates.faceFrameRibbon(center, faceNormal, half, 1.01, 0.22, darkInk, 1.010));
                    triBuffer.add(DebugGeometryTemplates.faceFrameRibbon(center, faceNormal, half, 0.98, 0.14, cyanBright, 1.012));
                }
                lineBuffer.add(DebugGeometryTemplates.cube(center, this._voxelSize * 1.003, darkInk));
                lineBuffer.add(DebugGeometryTemplates.cube(center, this._voxelSize * 1.006, cyanBright));
            }
        };

        // 1. Draw hovered if present and different from selected
        if (hovered && (!selected || !interaction.targetsEqual(hovered, selected))) {
            if (activeType === MeshType.TriangleMesh && hovered.type === 'mesh') {
                lineBuffer.add(DebugGeometryTemplates.dot(hovered.position, dotRadius * 1.15, cyanBright, hovered.normal));
            } else if (activeType === MeshType.VoxelMesh && hovered.type === 'voxel') {
                addBoxTargetHighlight(hovered.center, hovered.faceNormal, false);
            } else if (activeType === MeshType.BlockMesh && hovered.type === 'block') {
                addBoxTargetHighlight(hovered.center, hovered.faceNormal, false);
            }
        }

        // 2. Draw selected if present
        if (selected) {
            if (activeType === MeshType.TriangleMesh && selected.type === 'mesh') {
                lineBuffer.add(DebugGeometryTemplates.dot(selected.position, dotRadius * 1.35, white, selected.normal));
            } else if (activeType === MeshType.VoxelMesh && selected.type === 'voxel') {
                addBoxTargetHighlight(selected.center, selected.faceNormal, true);
            } else if (activeType === MeshType.BlockMesh && selected.type === 'block') {
                addBoxTargetHighlight(selected.center, selected.faceNormal, true);
            }
        }

        const wvp = (activeType === MeshType.VoxelMesh || activeType === MeshType.BlockMesh) ?
            this.getPreviewWorldViewProjection() :
            ArcballCamera.Get.getWorldViewProjection();

        if (triBuffer.getCount() > 0 || lineBuffer.getCount() > 0) {
            this._gl.enable(this._gl.DEPTH_TEST);
            this._gl.depthFunc(this._gl.LEQUAL);
            this._gl.depthMask(false);
            this._gl.enable(this._gl.BLEND);
            this._gl.blendFuncSeparate(
                this._gl.SRC_ALPHA,
                this._gl.ONE_MINUS_SRC_ALPHA,
                this._gl.ONE,
                this._gl.ONE_MINUS_SRC_ALPHA,
            );

            if (triBuffer.getCount() > 0) {
                const wasCullFace = this._gl.isEnabled(this._gl.CULL_FACE);
                this._gl.disable(this._gl.CULL_FACE);
                this._drawBuffer(this._gl.TRIANGLES, triBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                    u_worldViewProjection: wvp,
                    u_worldOffset: [0, 0, 0],
                });
                if (wasCullFace) {
                    this._gl.enable(this._gl.CULL_FACE);
                }
            }

            if (lineBuffer.getCount() > 0) {
                this._drawBuffer(this._gl.LINES, lineBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                    u_worldViewProjection: wvp,
                    u_worldOffset: [0, 0, 0],
                });
            }

            this._gl.depthMask(true);
            this._gl.depthFunc(this._gl.LESS);
        }

        triBuffer.dispose();
        lineBuffer.dispose();
    }

    // /////////////////////////////////////////////////////////////////////////
    // Rotation Gizmo & Rigid Preview Transform

    private _hasActiveVoxelOrBlockModel(): boolean {
        return this._meshToUse === MeshType.VoxelMesh || this._meshToUse === MeshType.BlockMesh;
    }

    public getPreviewWorldViewProjection(): twgl.m4.Mat4 {
        const baseWvp = ArcballCamera.Get.getWorldViewProjection();
        if (!this._hasActiveVoxelOrBlockModel()) {
            return baseWvp;
        }
        const eps = 1e-4;
        if (
            Math.abs(this._previewVoxelRotation.x - this._appliedVoxelRotation.x) < eps &&
            Math.abs(this._previewVoxelRotation.y - this._appliedVoxelRotation.y) < eps &&
            Math.abs(this._previewVoxelRotation.z - this._appliedVoxelRotation.z) < eps
        ) {
            return baseWvp;
        }
        const deltaMat = buildPreviewDeltaMat4(
            this._previewVoxelRotation,
            this._appliedVoxelRotation,
            this._gizmoPivot,
        );
        return twgl.m4.multiply(baseWvp, deltaMat);
    }

    public setRotationGizmoEnabled(enabled: boolean): void {
        this._rotationGizmoEnabled = Boolean(enabled);
        if (!this._rotationGizmoEnabled) {
            this._hoveredGizmoAxis = null;
            this._activeGizmoDragAxis = null;
        }
        this._syncGizmoDebugDataset();
        this.forceRedraw();
    }

    public isRotationGizmoEnabled(): boolean {
        return this._rotationGizmoEnabled;
    }

    public setVoxelPreviewRotation(rot: IRotationAngles | Vector3): void {
        this._previewVoxelRotation = {
            x: clampAngleDegrees(rot.x),
            y: clampAngleDegrees(rot.y),
            z: clampAngleDegrees(rot.z),
        };
        this._syncGizmoDebugDataset();
        this.forceRedraw();
    }

    public setAppliedVoxelRotation(rot: IRotationAngles | Vector3): void {
        this._appliedVoxelRotation = {
            x: clampAngleDegrees(rot.x),
            y: clampAngleDegrees(rot.y),
            z: clampAngleDegrees(rot.z),
        };
        this._previewVoxelRotation = { ...this._appliedVoxelRotation };
        this._syncGizmoDebugDataset();
        this.forceRedraw();
    }

    public resetVoxelRotationPreview(): void {
        this._appliedVoxelRotation = { x: 0, y: 0, z: 0 };
        this._previewVoxelRotation = { x: 0, y: 0, z: 0 };
        this._syncGizmoDebugDataset();
        this.forceRedraw();
    }

    public getHoveredGizmoAxis(): TRotationAxis | null {
        return this._hoveredGizmoAxis;
    }

    public isGizmoDragging(): boolean {
        return this._activeGizmoDragAxis !== null;
    }

    private _recomputeGizmoBounds(): void {
        const voxelBounds = this._voxelEditGrid.getBounds();
        if (voxelBounds) {
            const minWx = (voxelBounds.minX + this._gridOffset.x) * this._voxelSize;
            const maxWx = (voxelBounds.maxX + this._gridOffset.x) * this._voxelSize;
            const minWy = (voxelBounds.minY + this._gridOffset.y) * this._voxelSize;
            const maxWy = (voxelBounds.maxY + this._gridOffset.y) * this._voxelSize;
            const minWz = (voxelBounds.minZ + this._gridOffset.z) * this._voxelSize;
            const maxWz = (voxelBounds.maxZ + this._gridOffset.z) * this._voxelSize;

            this._gizmoPivot = new Vector3(
                (minWx + maxWx) * 0.5,
                (minWy + maxWy) * 0.5,
                (minWz + maxWz) * 0.5,
            );
            const hx = (maxWx - minWx) * 0.5 + this._voxelSize * 0.5;
            const hy = (maxWy - minWy) * 0.5 + this._voxelSize * 0.5;
            const hz = (maxWz - minWz) * 0.5 + this._voxelSize * 0.5;
            const maxHalfAxis = Math.max(hx, hy, hz);
            const halfDiag = Math.hypot(hx, hy, hz);
            this._gizmoRadius = computeCompactGizmoRadius(maxHalfAxis, halfDiag);
            this._sceneBoundsCenter = {
                x: this._gizmoPivot.x,
                y: this._gizmoPivot.y,
                z: this._gizmoPivot.z,
            };
            this._sceneBoundsRadius = Math.max(0.5, halfDiag);
        } else if (this._blockSelectionData.length > 0) {
            let minX = Infinity; let minY = Infinity; let minZ = Infinity;
            let maxX = -Infinity; let maxY = -Infinity; let maxZ = -Infinity;
            for (let i = 0; i < this._blockSelectionData.length; ++i) {
                const p = this._blockSelectionData[i].position;
                const wx = (p[0] + this._gridOffset.x) * this._voxelSize;
                const wy = (p[1] + this._gridOffset.y) * this._voxelSize;
                const wz = (p[2] + this._gridOffset.z) * this._voxelSize;
                if (wx < minX) minX = wx;
                if (wx > maxX) maxX = wx;
                if (wy < minY) minY = wy;
                if (wy > maxY) maxY = wy;
                if (wz < minZ) minZ = wz;
                if (wz > maxZ) maxZ = wz;
            }
            this._gizmoPivot = new Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
            const hx = (maxX - minX) * 0.5 + this._voxelSize * 0.5;
            const hy = (maxY - minY) * 0.5 + this._voxelSize * 0.5;
            const hz = (maxZ - minZ) * 0.5 + this._voxelSize * 0.5;
            const halfDiag = Math.hypot(hx, hy, hz);
            this._gizmoRadius = computeCompactGizmoRadius(Math.max(hx, hy, hz), halfDiag);
            this._sceneBoundsCenter = {
                x: this._gizmoPivot.x,
                y: this._gizmoPivot.y,
                z: this._gizmoPivot.z,
            };
            this._sceneBoundsRadius = Math.max(0.5, halfDiag);
        } else {
            this._gizmoPivot = new Vector3(0, 0, 0);
            this._gizmoRadius = 0.16;
        }

        this._rebuildGizmoRingBuffers();
    }

    private _createRingBuffer(axis: TRotationAxis, minorRadius: number, colour: RGBA): RenderBuffer {
        const rb = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        rb.add(DebugGeometryTemplates.torusRing(
            this._gizmoPivot,
            AXIS_NORMALS[axis],
            this._gizmoRadius,
            minorRadius,
            colour,
            72,
            10,
        ));
        return rb;
    }

    private _rebuildGizmoRingBuffers(): void {
        const normalMinor = Math.max(0.0042, this._gizmoRadius * 0.025);
        const highlightMinor = Math.max(0.0078, this._gizmoRadius * 0.048);

        const makeAxisSet = (axis: TRotationAxis, base: RGBA, hi: RGBA) => ({
            normal: this._createRingBuffer(axis, normalMinor, { ...base, a: 0.94 }),
            highlight: this._createRingBuffer(axis, highlightMinor, { ...hi, a: 1.0 }),
        });

        this._gizmoRingBuffers = {
            x: makeAxisSet('x', { r: 0.96, g: 0.21, b: 0.32, a: 1.0 }, { r: 1.0, g: 0.54, b: 0.60, a: 1.0 }),
            y: makeAxisSet('y', { r: 0.44, g: 0.78, b: 0.16, a: 1.0 }, { r: 0.74, g: 1.0, b: 0.44, a: 1.0 }),
            z: makeAxisSet('z', { r: 0.18, g: 0.55, b: 0.95, a: 1.0 }, { r: 0.54, g: 0.84, b: 1.0, a: 1.0 }),
        };
    }

    private _drawRotationCircles(): void {
        if (!this._gizmoRingBuffers) {
            this._rebuildGizmoRingBuffers();
        }
        if (!this._gizmoRingBuffers) {
            return;
        }

        const wvp = ArcballCamera.Get.getWorldViewProjection();
        const axes: TRotationAxis[] = ['x', 'y', 'z'];

        this._gl.enable(this._gl.DEPTH_TEST);
        this._gl.depthMask(true);
        this._gl.depthFunc(this._gl.LEQUAL);
        this._gl.enable(this._gl.BLEND);
        this._gl.blendFuncSeparate(this._gl.SRC_ALPHA, this._gl.ONE_MINUS_SRC_ALPHA, this._gl.ONE, this._gl.ONE_MINUS_SRC_ALPHA);

        for (const axis of axes) {
            const set = this._gizmoRingBuffers[axis];
            const isHighlighted = this._activeGizmoDragAxis === axis ||
                (this._activeGizmoDragAxis === null && this._hoveredGizmoAxis === axis);
            const buf = isHighlighted ? set.highlight : set.normal;

            this._drawBuffer(this._gl.TRIANGLES, buf.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: wvp,
                u_worldOffset: [0, 0, 0],
            });
        }

        this._gl.depthFunc(this._gl.LESS);
    }

    private _syncGizmoDebugDataset(): void {
        if (typeof document === 'undefined') {
            return;
        }
        const staleBottom = document.getElementById('bottom-axes-gizmo');
        if (staleBottom) {
            staleBottom.remove();
        }

        const colCanvas = document.getElementById('col-canvas');
        if (colCanvas) {
            const activeHoverOrDrag = this._activeGizmoDragAxis ?? this._hoveredGizmoAxis;
            colCanvas.dataset.hoveredGizmoAxis = activeHoverOrDrag ?? '';
            colCanvas.dataset.previewRotation = `${this._previewVoxelRotation.x},${this._previewVoxelRotation.y},${this._previewVoxelRotation.z}`;
            colCanvas.dataset.gizmoRadius = this._gizmoRadius.toFixed(4);
            colCanvas.dataset.voxelCount = String(this._voxelEditGrid.size);
            colCanvas.dataset.spatialChunkCount = String(this._spatialVoxelChunks.size);
            let totalExposedFaces = 0;
            this._spatialVoxelChunks.forEach((chunk) => {
                totalExposedFaces += chunk.faceCount;
            });
            colCanvas.dataset.exposedFaceCount = String(totalExposedFaces);
            colCanvas.dataset.sceneLightCount = String(this._sceneLights.length);
            colCanvas.dataset.selectedLightId = this._selectedLightId ?? '';
            colCanvas.dataset.unlitFlatMode = String(this._unlitFlatMode);
            colCanvas.dataset.delightBrightness = this._delightBrightness.toFixed(2);
            colCanvas.dataset.activeMeshType = String(this._meshToUse);
            colCanvas.dataset.aimPickLightId = this._aimPickLightId ?? '';
            const selectedLight = this._selectedLightId ? this.getSceneLight(this._selectedLightId) : undefined;
            colCanvas.dataset.selectedLightLocked = String(Boolean(selectedLight?.lockedTarget));
        }
    }

    public initGizmoInteraction(callbacks: {
        getRotation: () => Vector3;
        onPreviewAngleChange: (rot: IRotationAngles) => void;
        onCircleDragEnd: (rot: IRotationAngles) => void;
        canInteract: () => boolean;
    }): void {
        this._gizmoCallbacks = callbacks;
        if (typeof document === 'undefined') {
            return;
        }
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) {
            return;
        }

        let prevRay: { origin: Vector3; dir: Vector3 } | null = null;
        let prevMousePx: { x: number; y: number } | null = null;

        const pickCircleAt = (clientX: number, clientY: number) => {
            const visibility = computeGizmoVisibility({
                gizmoFlagEnabled: this._rotationGizmoEnabled,
                axesEnabled: this._axesEnabled,
                hasModel: this._hasActiveVoxelOrBlockModel(),
            });
            if (!visibility.showRotationCircles || !this._gizmoCallbacks?.canInteract()) {
                return null;
            }
            const rect = canvas.getBoundingClientRect();
            if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
                return null;
            }
            return hitTestRotationCircles({
                mouseX: clientX - rect.left,
                mouseY: clientY - rect.top,
                canvasWidth: rect.width,
                canvasHeight: rect.height,
                worldViewProj: ArcballCamera.Get.getWorldViewProjection(),
                pivot: this._gizmoPivot,
                radius: this._gizmoRadius,
                hitThresholdPx: 10,
            });
        };

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (ArcballCamera.Get.isCharacterMode()) {
                return;
            }
            if (e.button !== 0) {
                return;
            }
            const hit = pickCircleAt(e.clientX, e.clientY);
            if (!hit) {
                return;
            }

            e.stopPropagation();
            e.preventDefault();

            const currentRot = this._gizmoCallbacks?.getRotation();
            const startAngles: IRotationAngles = currentRot ?
                { x: currentRot.x, y: currentRot.y, z: currentRot.z } :
                { ...this._previewVoxelRotation };

            this._activeGizmoDragAxis = hit.axis;
            this._hoveredGizmoAxis = hit.axis;
            this._gizmoDragHitPoint = hit.hitWorldPoint;
            this._gizmoDragAccumulatedAngle = startAngles[hit.axis];
            this._gizmoDragDirty = false;

            prevRay = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
            prevMousePx = { x: e.clientX, y: e.clientY };

            ArcballCamera.Get.isRotationLocked = true;
            ArcballCamera.Get.isUserRotating = false;
            this._syncGizmoDebugDataset();
            this.forceRedraw();
        }, { capture: true });

        document.addEventListener('mousemove', (e: MouseEvent) => {
            if (this._activeGizmoDragAxis !== null && this._gizmoDragHitPoint && prevRay && prevMousePx) {
                const axis = this._activeGizmoDragAxis;
                const rect = canvas.getBoundingClientRect();
                const currRay = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
                const currMousePx = { x: e.clientX, y: e.clientY };

                const deltaDeg = computeRingDragStepDegrees({
                    axis,
                    pivot: this._gizmoPivot,
                    hitWorldPoint: this._gizmoDragHitPoint,
                    prevRay,
                    currRay,
                    prevMousePx,
                    currMousePx,
                    worldViewProj: ArcballCamera.Get.getWorldViewProjection(),
                    canvasWidth: rect.width,
                    canvasHeight: rect.height,
                });

                this._gizmoDragAccumulatedAngle += deltaDeg;
                const nextAngle = clampAngleDegrees(this._gizmoDragAccumulatedAngle);
                const nextRot: IRotationAngles = {
                    ...this._previewVoxelRotation,
                    [axis]: nextAngle,
                };

                if (Math.abs(deltaDeg) > 1e-4) {
                    this._gizmoDragDirty = true;
                }

                prevRay = currRay;
                prevMousePx = currMousePx;

                this._previewVoxelRotation = nextRot;
                this._gizmoCallbacks?.onPreviewAngleChange(nextRot);
                this._syncGizmoDebugDataset();
                this.forceRedraw();
                return;
            }

            if (ArcballCamera.Get.isUserRotating || ArcballCamera.Get.isUserTranslating) {
                if (this._hoveredGizmoAxis !== null) {
                    this._hoveredGizmoAxis = null;
                    this._syncGizmoDebugDataset();
                    this.forceRedraw();
                }
                return;
            }

            const hit = pickCircleAt(e.clientX, e.clientY);
            const nextHover = hit ? hit.axis : null;
            if (nextHover !== this._hoveredGizmoAxis) {
                this._hoveredGizmoAxis = nextHover;
                this._syncGizmoDebugDataset();
                this.forceRedraw();
            }
        });

        document.addEventListener('mouseup', (e: MouseEvent) => {
            if (this._activeGizmoDragAxis === null || e.button !== 0) {
                return;
            }

            const shouldApply = this._gizmoDragDirty;
            const finalRot = { ...this._previewVoxelRotation };

            this._activeGizmoDragAxis = null;
            this._gizmoDragHitPoint = null;
            this._gizmoDragDirty = false;
            prevRay = null;
            prevMousePx = null;

            ArcballCamera.Get.isRotationLocked = false;
            ArcballCamera.Get.isUserRotating = false;

            const hoverHit = pickCircleAt(e.clientX, e.clientY);
            this._hoveredGizmoAxis = hoverHit ? hoverHit.axis : null;
            this._syncGizmoDebugDataset();
            this.forceRedraw();

            if (shouldApply) {
                this._gizmoCallbacks?.onCircleDragEnd(finalRot);
            }
        });
    }

    // /////////////////////////////////////////////////////////////////////////
    // Scene Lights (Block 2.5): Delighting Mode & Interactive 3D Lights

    public isUnlitFlatMode(): boolean {
        return this._unlitFlatMode;
    }

    public setUnlitFlatMode(enabled: boolean): void {
        const next = Boolean(enabled);
        if (this._unlitFlatMode === next) {
            return;
        }
        this._unlitFlatMode = next;
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
    }

    public toggleUnlitFlatMode(): boolean {
        this.setUnlitFlatMode(!this._unlitFlatMode);
        return this._unlitFlatMode;
    }

    public getDelightBrightness(): number {
        return this._delightBrightness;
    }

    public setDelightBrightness(val: number): void {
        const next = Math.round(clampDelightBrightness(val) * 100) / 100;
        if (Math.abs(this._delightBrightness - next) < 1e-4) {
            return;
        }
        this._delightBrightness = next;
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
    }

    public getSceneLights(): readonly ISceneLight[] {
        return this._sceneLights;
    }

    public getSceneLight(id: string): ISceneLight | undefined {
        return this._sceneLights.find((l) => l.id === id);
    }

    public getSelectedLightId(): string | null {
        return this._selectedLightId;
    }

    public getAimPickLightId(): string | null {
        return this._aimPickLightId;
    }

    public cancelAimPick(): void {
        if (this._aimPickLightId !== null) {
            this._aimPickLightId = null;
            this._syncGizmoDebugDataset();
            this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
            this.forceRedraw();
        }
    }

    public setAimPickLightId(lightId: string | null): void {
        if (lightId !== null) {
            const target = this.getSceneLight(lightId);
            if (!target || target.type === 'point') {
                lightId = null;
            }
        }
        if (this._aimPickLightId === lightId) {
            return;
        }
        this._aimPickLightId = lightId;
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
    }

    public selectSceneLight(id: string | null): void {
        if (id !== null && !this._sceneLights.some((l) => l.id === id)) {
            id = null;
        }
        if (this._selectedLightId === id) {
            return;
        }
        this._selectedLightId = id;
        if (this._aimPickLightId && this._aimPickLightId !== id) {
            this._aimPickLightId = null;
        }
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
    }

    public addSceneLight(): ISceneLight | null {
        if (this._meshToUse !== MeshType.TriangleMesh || this._sceneLights.length >= MAX_SCENE_LIGHTS) {
            return null;
        }
        let targetCenter = { x: 0, y: 0.4, z: 0 };
        let modelScale = 1.0;
        if (this._modelsAvailable >= MeshType.TriangleMesh) {
            targetCenter = {
                x: this._meshMonoCenter[0],
                y: this._meshMonoCenter[1],
                z: this._meshMonoCenter[2],
            };
            modelScale = Math.max(0.8, this._meshMonoScale);
        }

        const camDirVec = ArcballCamera.Get.getCameraDirection();
        const light = createDefaultSceneLight(
            this._sceneLights,
            targetCenter,
            modelScale,
            this._lightNextIndex++,
            {
                distance: ArcballCamera.Get.getDistance(),
                cameraDir: { x: camDirVec.x, y: camDirVec.y, z: camDirVec.z },
            },
        );
        this._sceneLights.push(light);
        this._selectedLightId = light.id;
        this._aimPickLightId = null;
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
        return light;
    }

    public updateSceneLight(id: string, patch: ISceneLightPatch): ISceneLight | null {
        const idx = this._sceneLights.findIndex((l) => l.id === id);
        if (idx === -1) {
            return null;
        }
        const updated = patchSceneLight(this._sceneLights[idx], patch);
        this._sceneLights[idx] = updated;
        if (updated.type === 'point' && this._aimPickLightId === id) {
            this._aimPickLightId = null;
        }
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
        return updated;
    }

    public deleteSceneLight(id: string): boolean {
        const idx = this._sceneLights.findIndex((l) => l.id === id);
        if (idx === -1) {
            return false;
        }
        this._sceneLights.splice(idx, 1);
        if (this._hoveredLightHit?.lightId === id) {
            this._hoveredLightHit = null;
        }
        if (this._aimPickLightId === id) {
            this._aimPickLightId = null;
        }
        if (this._activeLightDrag?.lightId === id) {
            this._activeLightDrag = null;
            ArcballCamera.Get.isRotationLocked = false;
            ArcballCamera.Get.isUserRotating = false;
        }
        if (this._selectedLightId === id) {
            this._selectedLightId = this._sceneLights.length > 0 ?
                this._sceneLights[Math.min(idx, this._sceneLights.length - 1)].id :
                null;
        }
        this._markShadowsDirty();
        this._syncGizmoDebugDataset();
        this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
        this.forceRedraw();
        return true;
    }

    public pickSceneModelPoint(clientX: number, clientY: number): { x: number; y: number; z: number } | null {
        if (typeof document === 'undefined' || this._meshToUse !== MeshType.TriangleMesh || this._meshBuffersData.length === 0) {
            return null;
        }
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) {
            return null;
        }
        const ray = ArcballCamera.Get.getRayFromScreen(clientX, clientY, canvas);
        const orig = ray.origin;
        const dir = ray.dir;

        let bestT = Infinity;
        for (let m = 0; m < this._meshBuffersData.length; ++m) {
            const { positions, indices } = this._meshBuffersData[m];
            for (let t = 0; t < indices.length; t += 3) {
                const i0 = indices[t + 0] * 3;
                const i1 = indices[t + 1] * 3;
                const i2 = indices[t + 2] * 3;

                const v0x = positions[i0 + 0]; const v0y = positions[i0 + 1]; const v0z = positions[i0 + 2];
                const e1x = positions[i1 + 0] - v0x; const e1y = positions[i1 + 1] - v0y; const e1z = positions[i1 + 2] - v0z;
                const e2x = positions[i2 + 0] - v0x; const e2y = positions[i2 + 1] - v0y; const e2z = positions[i2 + 2] - v0z;

                const px = dir.y * e2z - dir.z * e2y;
                const py = dir.z * e2x - dir.x * e2z;
                const pz = dir.x * e2y - dir.y * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (Math.abs(det) < 1e-8) continue;

                const invDet = 1.0 / det;
                const tx = orig.x - v0x; const ty = orig.y - v0y; const tz = orig.z - v0z;
                const u = (tx * px + ty * py + tz * pz) * invDet;
                if (u < 0.0 || u > 1.0) continue;

                const qx = ty * e1z - tz * e1y;
                const qy = tz * e1x - tx * e1z;
                const qz = tx * e1y - ty * e1x;
                const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
                if (v < 0.0 || u + v > 1.0) continue;

                const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
                if (dist > 0.001 && dist < bestT) {
                    bestT = dist;
                }
            }
        }
        if (Number.isFinite(bestT)) {
            return {
                x: orig.x + dir.x * bestT,
                y: orig.y + dir.y * bestT,
                z: orig.z + dir.z * bestT,
            };
        }
        return null;
    }

    public isSceneLightInteracting(): boolean {
        return this._activeLightDrag !== null;
    }

    public getHoveredSceneLightHit(): ISceneLightHitResult | null {
        return this._hoveredLightHit;
    }

    public setOnOpenLightSettings(cb?: (lightId: string, clientPos?: { x: number; y: number }) => void): void {
        this._onOpenLightSettings = cb;
    }

    public setOnLightsChanged(cb?: (lights: readonly ISceneLight[], selectedLightId: string | null) => void): void {
        this._onLightsChanged = cb;
    }

    private _drawSceneLights(): void {
        if (this._meshToUse !== MeshType.TriangleMesh || this._sceneLights.length === 0) {
            return;
        }

        const triBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);
        const lineBuffer = new RenderBuffer([
            { name: 'position', numComponents: 3 },
            { name: 'colour', numComponents: 4 },
        ]);

        const metrics = computeLightRenderMetrics(ArcballCamera.Get.getDistance());
        const axisColours: Record<TRotationAxis, RGBA> = {
            x: { r: 0.96, g: 0.25, b: 0.34, a: 1.0 },
            y: { r: 0.44, g: 0.86, b: 0.22, a: 1.0 },
            z: { r: 0.22, g: 0.62, b: 0.98, a: 1.0 },
        };
        const axisHighlightColours: Record<TRotationAxis, RGBA> = {
            x: { r: 1.0, g: 0.62, b: 0.68, a: 1.0 },
            y: { r: 0.78, g: 1.0, b: 0.56, a: 1.0 },
            z: { r: 0.62, g: 0.88, b: 1.0, a: 1.0 },
        };

        for (let i = 0; i < this._sceneLights.length; ++i) {
            const light = this._sceneLights[i];
            const center = new Vector3(light.position.x, light.position.y, light.position.z);
            const [cr, cg, cb] = hexToRgbUnit(light.colorHex);
            const isSelected = light.id === this._selectedLightId;
            const isLocked = light.lockedTarget !== null;
            const isPickingAim = this._aimPickLightId === light.id;
            const activePart = this._activeLightDrag?.lightId === light.id ?
                this._activeLightDrag.part :
                (this._hoveredLightHit?.lightId === light.id ? this._hoveredLightHit.part : null);

            const bodyColour: RGBA = light.enabled ?
                { r: cr, g: cg, b: cb, a: 0.96 } :
                { r: 0.36, g: 0.39, b: 0.45, a: 0.75 };
            triBuffer.add(DebugGeometryTemplates.solidCube(center, metrics.cubeSize, bodyColour));

            const frameColour: RGBA = isSelected ?
                { r: 1.0, g: 0.84, b: 0.22, a: 1.0 } :
                (activePart === 'body' ? { r: 0.16, g: 0.88, b: 1.0, a: 1.0 } : { r: 0.08, g: 0.10, b: 0.14, a: 0.94 });
            lineBuffer.add(DebugGeometryTemplates.cube(center, metrics.cubeSize * (isSelected ? 1.15 : 1.05), frameColour));

            if (light.type !== 'point') {
                const basis = computeLightBasis(light.rotationDeg);
                const aimTip = Vector3.add(center, Vector3.mulScalar(basis.forward, metrics.aimLength));
                const beamColour: RGBA = isLocked ?
                    { r: 0.98, g: 0.34, b: 0.86, a: isSelected ? 0.96 : 0.72 } :
                    (light.enabled ?
                        { r: Math.min(1, cr * 0.8 + 0.2), g: Math.min(1, cg * 0.8 + 0.2), b: Math.min(1, cb * 0.8 + 0.2), a: isSelected ? 0.95 : 0.65 } :
                        { r: 0.5, g: 0.54, b: 0.6, a: 0.45 });
                lineBuffer.add(DebugGeometryTemplates.arrow(center, aimTip, beamColour));

                if (light.lockedTarget) {
                    const targetVec = new Vector3(light.lockedTarget.x, light.lockedTarget.y, light.lockedTarget.z);
                    lineBuffer.add(DebugGeometryTemplates.line(aimTip, targetVec, { r: 0.98, g: 0.32, b: 0.86, a: 0.45 }));
                    if (isSelected) {
                        triBuffer.add(DebugGeometryTemplates.solidCube(
                            targetVec,
                            metrics.aimTipSize * 0.75,
                            { r: 0.98, g: 0.32, b: 0.86, a: 0.95 },
                        ));
                    }
                }

                if (light.type === 'spot') {
                    const coneDist = metrics.aimLength * 0.92;
                    const halfSpread = Math.tan((light.spotAngleDeg * Math.PI) / 180) * coneDist * 0.55;
                    const coneCenter = Vector3.add(center, Vector3.mulScalar(basis.forward, coneDist));
                    const dirs = [
                        Vector3.mulScalar(basis.right, halfSpread),
                        Vector3.mulScalar(basis.right, -halfSpread),
                        Vector3.mulScalar(basis.up, halfSpread),
                        Vector3.mulScalar(basis.up, -halfSpread),
                    ];
                    const coneCol: RGBA = { r: beamColour.r, g: beamColour.g, b: beamColour.b, a: isSelected ? 0.55 : 0.28 };
                    for (let c = 0; c < dirs.length; ++c) {
                        const rimPt = Vector3.add(coneCenter, dirs[c]);
                        lineBuffer.add(DebugGeometryTemplates.line(center, rimPt, coneCol));
                    }
                    lineBuffer.add(DebugGeometryTemplates.line(Vector3.add(coneCenter, dirs[0]), Vector3.add(coneCenter, dirs[2]), coneCol));
                    lineBuffer.add(DebugGeometryTemplates.line(Vector3.add(coneCenter, dirs[2]), Vector3.add(coneCenter, dirs[1]), coneCol));
                    lineBuffer.add(DebugGeometryTemplates.line(Vector3.add(coneCenter, dirs[1]), Vector3.add(coneCenter, dirs[3]), coneCol));
                    lineBuffer.add(DebugGeometryTemplates.line(Vector3.add(coneCenter, dirs[3]), Vector3.add(coneCenter, dirs[0]), coneCol));
                }

                if (isSelected) {
                    const aimHi = activePart === 'aim-tip';
                    let tipCol: RGBA;
                    if (isPickingAim) {
                        tipCol = { r: 0.14, g: 0.92, b: 1.0, a: 1.0 };
                    } else if (isLocked) {
                        tipCol = aimHi ? { r: 1.0, g: 0.56, b: 0.95, a: 1.0 } : { r: 0.96, g: 0.24, b: 0.84, a: 0.98 };
                    } else {
                        tipCol = aimHi ? { r: 1.0, g: 0.95, b: 0.5, a: 1.0 } : { r: 1.0, g: 0.78, b: 0.16, a: 0.98 };
                    }
                    triBuffer.add(DebugGeometryTemplates.solidCube(
                        aimTip,
                        metrics.aimTipSize * (aimHi || isPickingAim ? 1.28 : 1.05),
                        tipCol,
                    ));
                    lineBuffer.add(DebugGeometryTemplates.cube(
                        aimTip,
                        metrics.aimTipSize * (isPickingAim ? 1.42 : 1.2),
                        { r: 0.08, g: 0.09, b: 0.12, a: 0.96 },
                    ));
                }
            }

            if (isSelected) {
                const axes: TRotationAxis[] = ['x', 'y', 'z'];
                // Always render XYZ move arrows
                for (const axis of axes) {
                    const isHi = activePart === `axis-${axis}`;
                    const col = isHi ? axisHighlightColours[axis] : axisColours[axis];
                    const n = AXIS_NORMALS[axis];
                    const start = Vector3.add(center, Vector3.mulScalar(n, metrics.cubeSize * 0.65));
                    const end = Vector3.add(center, Vector3.mulScalar(n, metrics.axisLength));
                    lineBuffer.add(DebugGeometryTemplates.arrow(start, end, col));
                    if (isHi) {
                        triBuffer.add(DebugGeometryTemplates.solidCube(end, metrics.aimTipSize * 0.85, col));
                    }
                }
                // Always render all 3 rotation circles simultaneously (dimmed when aim-locked)
                const minor = Math.max(0.0032, metrics.ringRadius * 0.032);
                for (const axis of axes) {
                    const isHi = !isLocked && activePart === `ring-${axis}`;
                    const col: RGBA = isLocked ?
                        { r: 0.45, g: 0.48, b: 0.54, a: 0.24 } :
                        (isHi ? axisHighlightColours[axis] : { ...axisColours[axis], a: 0.86 });
                    triBuffer.add(DebugGeometryTemplates.torusRing(
                        center,
                        AXIS_NORMALS[axis],
                        metrics.ringRadius,
                        isHi ? minor * 1.65 : minor,
                        col,
                        40,
                        8,
                    ));
                }
            }
        }

        const wvp = ArcballCamera.Get.getWorldViewProjection();
        this._gl.enable(this._gl.DEPTH_TEST);
        this._gl.depthFunc(this._gl.LEQUAL);
        this._gl.depthMask(true);
        this._gl.enable(this._gl.BLEND);
        this._gl.blendFuncSeparate(this._gl.SRC_ALPHA, this._gl.ONE_MINUS_SRC_ALPHA, this._gl.ONE, this._gl.ONE_MINUS_SRC_ALPHA);

        if (triBuffer.getCount() > 0) {
            const wasCull = this._gl.isEnabled(this._gl.CULL_FACE);
            this._gl.disable(this._gl.CULL_FACE);
            this._drawBuffer(this._gl.TRIANGLES, triBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: wvp,
                u_worldOffset: [0, 0, 0],
            });
            if (wasCull) {
                this._gl.enable(this._gl.CULL_FACE);
            }
        }

        if (lineBuffer.getCount() > 0) {
            this._drawBuffer(this._gl.LINES, lineBuffer.getWebGLBuffer(), ShaderManager.Get.debugProgram, {
                u_worldViewProjection: wvp,
                u_worldOffset: [0, 0, 0],
            });
        }

        this._gl.depthFunc(this._gl.LESS);
        triBuffer.dispose();
        lineBuffer.dispose();
    }

    public initSceneLightInteraction(options?: { canInteract?: () => boolean }): void {
        this._canInteractSceneLights = options?.canInteract;
        if (typeof document === 'undefined') {
            return;
        }
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) {
            return;
        }

        const pickAt = (clientX: number, clientY: number): ISceneLightHitResult | null => {
            if (this._meshToUse !== MeshType.TriangleMesh || this._sceneLights.length === 0) {
                return null;
            }
            if (this._canInteractSceneLights && !this._canInteractSceneLights()) {
                return null;
            }
            const rect = canvas.getBoundingClientRect();
            if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
                return null;
            }
            return hitTestSceneLights({
                lights: this._sceneLights,
                selectedLightId: this._selectedLightId,
                mouseX: clientX - rect.left,
                mouseY: clientY - rect.top,
                canvasWidth: rect.width,
                canvasHeight: rect.height,
                worldViewProj: ArcballCamera.Get.getWorldViewProjection(),
                camDist: ArcballCamera.Get.getDistance(),
            });
        };

        document.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Escape' && this._aimPickLightId !== null) {
                this.cancelAimPick();
            }
        });

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (ArcballCamera.Get.isCharacterMode()) {
                return;
            }
            if (e.button !== 0 || this._activeGizmoDragAxis !== null) {
                return;
            }
            if (this._meshToUse !== MeshType.TriangleMesh) {
                if (this._aimPickLightId !== null) {
                    this.cancelAimPick();
                }
                return;
            }

            if (this._aimPickLightId !== null) {
                const pickLightId = this._aimPickLightId;
                const gizmoHit = pickAt(e.clientX, e.clientY);
                if (gizmoHit && gizmoHit.part === 'aim-tip' && gizmoHit.lightId === pickLightId) {
                    e.stopPropagation();
                    e.preventDefault();
                    this.cancelAimPick();
                    return;
                }
                const modelPt = this.pickSceneModelPoint(e.clientX, e.clientY);
                e.stopPropagation();
                e.preventDefault();
                this._aimPickLightId = null;
                if (modelPt) {
                    this.updateSceneLight(pickLightId, { lockedTarget: modelPt });
                } else {
                    this._syncGizmoDebugDataset();
                    this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
                    this.forceRedraw();
                }
                canvas.style.cursor = '';
                return;
            }

            const hit = pickAt(e.clientX, e.clientY);
            if (!hit) {
                return;
            }
            const light = this.getSceneLight(hit.lightId);
            if (!light) {
                return;
            }

            e.stopPropagation();
            e.preventDefault();

            this._selectedLightId = light.id;
            this._hoveredLightHit = hit;
            this._activeLightDrag = {
                lightId: light.id,
                part: hit.part,
                hitWorldPoint: hit.hitWorldPoint,
                startPos: { ...light.position },
                startRot: { ...light.rotationDeg },
                startMousePx: { x: e.clientX, y: e.clientY },
                prevMousePx: { x: e.clientX, y: e.clientY },
                prevRay: ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas),
                hasMovedBeyondThreshold: false,
            };

            ArcballCamera.Get.isRotationLocked = true;
            ArcballCamera.Get.isUserRotating = false;
            this._syncGizmoDebugDataset();
            this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
            this.forceRedraw();
        }, { capture: true });

        document.addEventListener('mousemove', (e: MouseEvent) => {
            if (this._activeLightDrag) {
                const drag = this._activeLightDrag;
                const light = this.getSceneLight(drag.lightId);
                if (!light) {
                    this._activeLightDrag = null;
                    ArcballCamera.Get.isRotationLocked = false;
                    return;
                }

                // Aim tip no longer rotates on drag; it toggles target picking on click/release
                if (drag.part === 'aim-tip') {
                    return;
                }

                const distFromStart = Math.hypot(
                    e.clientX - drag.startMousePx.x,
                    e.clientY - drag.startMousePx.y,
                );
                if (!drag.hasMovedBeyondThreshold && distFromStart < 3.5) {
                    return;
                }
                drag.hasMovedBeyondThreshold = true;

                const rect = canvas.getBoundingClientRect();
                const currRay = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
                const currMousePx = { x: e.clientX, y: e.clientY };
                const camDir = ArcballCamera.Get.getCameraDirection();
                const metrics = computeLightRenderMetrics(ArcballCamera.Get.getDistance());
                const wvp = ArcballCamera.Get.getWorldViewProjection();

                if (drag.part === 'body') {
                    const nextPos = applyLightScreenMove(drag.startPos, drag.hitWorldPoint, currRay, camDir);
                    if (nextPos) {
                        this.updateSceneLight(light.id, { position: nextPos });
                    }
                } else if (drag.part.startsWith('axis-')) {
                    const axis = drag.part.slice(5) as TRotationAxis;
                    const nextPos = applyLightAxisMove({
                        startPos: light.position,
                        axis,
                        prevMousePx: drag.prevMousePx,
                        currMousePx,
                        worldViewProj: wvp,
                        canvasWidth: rect.width,
                        canvasHeight: rect.height,
                        axisLength: metrics.axisLength,
                    });
                    this.updateSceneLight(light.id, { position: nextPos });
                } else if (drag.part.startsWith('ring-') && light.lockedTarget === null) {
                    const axis = drag.part.slice(5) as TRotationAxis;
                    const nextRot = applyLightAxisRotate({
                        startRot: light.rotationDeg,
                        axis,
                        pivot: new Vector3(light.position.x, light.position.y, light.position.z),
                        hitWorldPoint: drag.hitWorldPoint,
                        prevRay: drag.prevRay,
                        currRay,
                        prevMousePx: drag.prevMousePx,
                        currMousePx,
                        worldViewProj: wvp,
                        canvasWidth: rect.width,
                        canvasHeight: rect.height,
                    });
                    this.updateSceneLight(light.id, { rotationDeg: nextRot });
                }

                drag.prevMousePx = currMousePx;
                drag.prevRay = currRay;
                return;
            }

            if (this._aimPickLightId !== null) {
                canvas.style.cursor = 'crosshair';
            } else if (canvas.style.cursor === 'crosshair') {
                canvas.style.cursor = '';
            }

            if (ArcballCamera.Get.isUserRotating || ArcballCamera.Get.isUserTranslating || this._activeGizmoDragAxis !== null) {
                if (this._hoveredLightHit !== null) {
                    this._hoveredLightHit = null;
                    this.forceRedraw();
                }
                return;
            }

            const hit = pickAt(e.clientX, e.clientY);
            const changed =
                hit?.lightId !== this._hoveredLightHit?.lightId ||
                hit?.part !== this._hoveredLightHit?.part;
            if (changed) {
                this._hoveredLightHit = hit;
                this.forceRedraw();
            }
        });

        document.addEventListener('mouseup', (e: MouseEvent) => {
            if (!this._activeLightDrag || e.button !== 0) {
                return;
            }
            const finishedDrag = this._activeLightDrag;
            this._activeLightDrag = null;
            ArcballCamera.Get.isRotationLocked = false;
            ArcballCamera.Get.isUserRotating = false;

            if (finishedDrag.part === 'aim-tip') {
                const light = this.getSceneLight(finishedDrag.lightId);
                if (light) {
                    if (light.lockedTarget !== null) {
                        this.updateSceneLight(light.id, { lockedTarget: null });
                        this._aimPickLightId = null;
                    } else {
                        this.setAimPickLightId(this._aimPickLightId === light.id ? null : light.id);
                    }
                }
            }

            this._hoveredLightHit = pickAt(e.clientX, e.clientY);
            this._syncGizmoDebugDataset();
            this.forceRedraw();
        });

        canvas.addEventListener('dblclick', (e: MouseEvent) => {
            const hit = pickAt(e.clientX, e.clientY);
            if (!hit) {
                return;
            }
            e.stopPropagation();
            e.preventDefault();
            this._selectedLightId = hit.lightId;
            this._hoveredLightHit = hit;
            this._syncGizmoDebugDataset();
            this._onLightsChanged?.(this._sceneLights, this._selectedLightId);
            this._onOpenLightSettings?.(hit.lightId, { x: e.clientX, y: e.clientY });
            this.forceRedraw();
        }, { capture: true });
    }

    // /////////////////////////////////////////////////////////////////////////
    // Experimental Multi-Camera Offscreen Rendering Helpers

    public createExperimentalSceneFromMesh(mesh: Mesh): IExperimentalGpuScene {
        const buffers = BufferGenerator.fromMesh(mesh);

        let minX = Infinity;
        let minY = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let maxZ = -Infinity;
        for (const b of buffers) {
            const pos = b.buffer.position.data;
            for (let i = 0; i < pos.length; i += 3) {
                const x = pos[i + 0];
                const y = pos[i + 1];
                const z = pos[i + 2];
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (z < minZ) minZ = z;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
                if (z > maxZ) maxZ = z;
            }
        }
        const hasBounds = Number.isFinite(minX);
        if (hasBounds) {
            const groundShiftY = Number.isFinite(minY) ? -minY : 0;
            if (Math.abs(groundShiftY) > 1e-7) {
                for (const b of buffers) {
                    const pos = b.buffer.position.data;
                    for (let i = 1; i < pos.length; i += 3) {
                        pos[i] += groundShiftY;
                    }
                }
                minY += groundShiftY;
                maxY += groundShiftY;
            }
        }
        const monoCenter: [number, number, number] = hasBounds ?
            [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5] :
            [0, 0, 0];
        const monoScale = hasBounds ?
            Math.max(0.001, maxX - minX, maxY - minY, maxZ - minZ) :
            1.0;
        const boundsRadius = hasBounds ?
            Math.max(0.5, Math.hypot((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5)) :
            1.2;

        const onTexLoaded = () => {
            this._experimentalTextureRevision++;
        };

        const parts = buffers.map(({ material, buffer, numElements }) => ({
            material: this._createInternalMaterial(material, onTexLoaded),
            buffer: twgl.createBufferInfoFromArrays(this._gl, buffer),
            numElements,
        }));

        const mods = mesh.experimentalModifiers;
        const delight = mods?.delight ?
            {
                enabled: Boolean(mods.delight.enabled),
                brightness: clampDelightBrightness(mods.delight.brightness),
            } :
            { enabled: false, brightness: 0 };
        const sceneLights: ISceneLight[] = (mods?.sceneLights ?? []).map((light) => ({
            ...light,
            position: { ...light.position },
            rotationDeg: { ...light.rotationDeg },
            lockedTarget: light.lockedTarget ? { ...light.lockedTarget } : null,
        }));
        const monochrome = mods?.monochrome ? { ...mods.monochrome } : undefined;

        return {
            kind: 'mesh',
            monoCenter,
            monoScale,
            boundsCenter: monoCenter,
            boundsRadius,
            delight,
            sceneLights,
            shadowDirty: sceneLights.length > 0,
            monochrome,
            parts,
        };
    }

    public createExperimentalSceneFromVoxels(voxelMesh: VoxelMesh, enableAO: boolean): IExperimentalGpuScene {
        const bounds = voxelMesh.getBounds();
        const dims = bounds.getDimensions();
        const desiredHeight = Math.max(1, dims.y + 1);
        const voxelSize = 1.0 / desiredHeight;
        const minY = Number.isFinite(bounds.min.y) ? bounds.min.y : 0;
        const gridOffset: [number, number, number] = [
            dims.x % 2 === 0 ? 0 : -0.5,
            0.5 - minY,
            dims.z % 2 === 0 ? 0 : -0.5,
        ];

        const grid = new VoxelEditGrid();
        const voxels = voxelMesh.getVoxels();
        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            grid.setVoxel(v.position.x, v.position.y, v.position.z, v.colour, false);
        }

        const chunks: Array<{ buffer: twgl.BufferInfo; numElements: number }> = [];
        const chunkKeys = grid.getChunkKeys();
        for (let i = 0; i < chunkKeys.length; ++i) {
            const chunkMesh = buildSpatialChunkMeshData(grid, chunkKeys[i], {
                enableAmbientOcclusion: enableAO,
                overrideCorner: AppConfig.Get.AMBIENT_OCCLUSION_OVERRIDE_CORNER,
            });
            if (chunkMesh && chunkMesh.numElements > 0) {
                chunks.push({
                    buffer: twgl.createBufferInfoFromArrays(this._gl, chunkMesh.buffer),
                    numElements: chunkMesh.numElements,
                });
            }
        }

        return {
            kind: 'voxels',
            voxelSize,
            gridOffset,
            enableAO,
            collider: {
                gridOffset,
                hasSolidBlock: (ix: number, iy: number, iz: number) => grid.has(ix, iy, iz),
            },
            chunks,
        };
    }

    public createExperimentalSceneFromBlocks(blockMesh: BlockMesh): IExperimentalGpuScene | null {
        const blocks = blockMesh.getBlocks();
        if (blocks.length === 0) {
            return null;
        }
        const atlas = Atlas.load('vanilla');
        if (!atlas) {
            return null;
        }
        const voxelMesh = blockMesh.getVoxelMesh();
        const voxelBounds = voxelMesh.getBounds();
        const dims = voxelBounds.getDimensions();
        const desiredHeight = Math.max(1, dims.y + 1);
        if (!voxelMesh.hasRenderParams()) {
            voxelMesh.setRenderParams({
                desiredHeight,
                enableAmbientOcclusion: voxelMesh.isAmbientOcclusionEnabled(),
            });
        }
        const voxelSize = 1.0 / desiredHeight;
        let minBlockY = Infinity;
        for (let i = 0; i < blocks.length; ++i) {
            const by = blocks[i].voxel.position.y;
            if (by < minBlockY) {
                minBlockY = by;
            }
        }
        if (!Number.isFinite(minBlockY)) {
            minBlockY = Number.isFinite(voxelBounds.min.y) ? voxelBounds.min.y : 0;
        }
        const gridOffset: [number, number, number] = [
            dims.x % 2 === 0 ? 0 : -0.5,
            0.5 - minBlockY,
            dims.z % 2 === 0 ? 0 : -0.5,
        ];

        const blockColliderKeys = new Set<number>();
        const opaqueNeighborKeys = new Set<number>();
        const atlasBlocks = atlas.getBlocks();
        const useMcExtra = Boolean(blockMesh.experimentalUseMcExtraModels);
        const extraRecords: Array<{ x: number; y: number; z: number; blockName: string }> = [];
        const legacyOpaqueRecords: IMapOpaqueBlockRecord[] = [];
        const useFastCulledMapMesher = useMcExtra && !blockMesh.experimentalShowHeatmap;

        const blockMetaCache = new Map<string, {
            isInvisible: boolean;
            isExtra: boolean;
            isOpaqueCuller: boolean;
            blockTypeId: number;
        }>();
        const getBlockMeta = (bName: string) => {
            let meta = blockMetaCache.get(bName);
            if (meta === undefined) {
                const bracketIdx = bName.indexOf('[');
                const baseName = bracketIdx === -1 ? bName : bName.slice(0, bracketIdx);
                const shortId = baseName.startsWith('minecraft:') ? baseName.slice(10) : baseName;
                const legacyHasBase = atlasBlocks.has(baseName);
                const isInvisible = useMcExtra && isInvisibleMcBlock(bName);
                const isExtra = useMcExtra && shouldRenderAsMcExtraBlock(bName, legacyHasBase);
                const isOpaqueCuller = !isInvisible && isOpaqueFullCubeShortName(shortId);
                meta = {
                    isInvisible,
                    isExtra,
                    isOpaqueCuller,
                    blockTypeId: BufferGenerator.getBlockTypeId(bName),
                };
                blockMetaCache.set(bName, meta);
            }
            return meta;
        };

        for (let i = 0; i < blocks.length; ++i) {
            const b = blocks[i];
            const vp = b.voxel.position;
            const bName = b.blockInfo.name;
            const meta = getBlockMeta(bName);
            if (!meta.isInvisible) {
                const key = encodeVoxelKey(vp.x, vp.y, vp.z);
                blockColliderKeys.add(key);
                if (useMcExtra && meta.isOpaqueCuller) {
                    opaqueNeighborKeys.add(key);
                }
            }
            if (useMcExtra) {
                if (meta.isExtra) {
                    extraRecords.push({
                        x: vp.x,
                        y: vp.y,
                        z: vp.z,
                        blockName: bName,
                    });
                } else if (useFastCulledMapMesher) {
                    legacyOpaqueRecords.push({
                        x: vp.x,
                        y: vp.y,
                        z: vp.z,
                        blockInfo: b.blockInfo,
                        blockTypeId: meta.blockTypeId,
                    });
                }
            }
        }

        const chunks: Array<{
            buffer: twgl.BufferInfo;
            numElements: number;
            blockCoords: Int32Array;
            blockStageData: Float32Array;
            bounds?: IChunkAabb;
            vertsPerEntry?: number;
        }> = [];

        if (useFastCulledMapMesher) {
            if (legacyOpaqueRecords.length > 0) {
                const culledChunks = buildCulledOpaqueBlockChunks(legacyOpaqueRecords, opaqueNeighborKeys);
                for (let ci = 0; ci < culledChunks.length; ++ci) {
                    const c = culledChunks[ci];
                    chunks.push({
                        buffer: twgl.createBufferInfoFromArrays(this._gl, c.arrays),
                        numElements: c.numElements,
                        blockCoords: c.blockCoords,
                        blockStageData: c.blockStageData,
                        bounds: c.bounds,
                        vertsPerEntry: 4,
                    });
                }
            }
        } else {
            const opaqueMeshSource = (useMcExtra && extraRecords.length > 0) ?
                blockMesh.createFilteredBlockView((bName) => !getBlockMeta(bName).isExtra) :
                blockMesh;

            if (opaqueMeshSource.getBlocks().length > 0) {
                let chunkIndex = 0;
                let moreBlocksToBuffer = true;
                while (moreBlocksToBuffer) {
                    const chunk = opaqueMeshSource.getChunkedBuffer(chunkIndex);
                    const blockPosData = chunk.buffer.blockPosition.data as Float32Array;
                    const numChunkBlocks = Math.floor(blockPosData.length / 72);
                    const blockCoords = new Int32Array(numChunkBlocks * 3);
                    for (let b = 0; b < numChunkBlocks; ++b) {
                        blockCoords[b * 3 + 0] = Math.round(blockPosData[b * 72 + 0]);
                        blockCoords[b * 3 + 1] = Math.round(blockPosData[b * 72 + 1]);
                        blockCoords[b * 3 + 2] = Math.round(blockPosData[b * 72 + 2]);
                    }
                    chunks.push({
                        buffer: twgl.createBufferInfoFromArrays(this._gl, chunk.buffer),
                        numElements: chunk.numElements,
                        blockCoords,
                        blockStageData: new Float32Array(numChunkBlocks * 24),
                    });
                    moreBlocksToBuffer = chunk.moreBlocksToBuffer;
                    chunkIndex++;
                }
            }
        }

        let extraBlocksBuffer: { buffer: twgl.BufferInfo; numElements: number } | undefined;
        let extraBlocksTranslucentBuffer: { buffer: twgl.BufferInfo; numElements: number } | undefined;
        if (extraRecords.length > 0) {
            this._ensureFullBlocksTexture();
            const splitExtra = buildMcExtraBlocksSplitMesh(extraRecords, { opaqueNeighborKeys });
            if (splitExtra.opaque && splitExtra.opaque.numElements > 0) {
                const built = splitExtra.opaque;
                extraBlocksBuffer = {
                    buffer: twgl.createBufferInfoFromArrays(this._gl, {
                        position: built.position,
                        normal: built.normal,
                        texcoord: built.texcoord,
                        tint: built.tint,
                        blockPosition: built.blockPosition,
                        indices: built.indices,
                    }),
                    numElements: built.numElements,
                };
            }
            if (splitExtra.translucent && splitExtra.translucent.numElements > 0) {
                const built = splitExtra.translucent;
                extraBlocksTranslucentBuffer = {
                    buffer: twgl.createBufferInfoFromArrays(this._gl, {
                        position: built.position,
                        normal: built.normal,
                        texcoord: built.texcoord,
                        tint: built.tint,
                        blockPosition: built.blockPosition,
                        indices: built.indices,
                    }),
                    numElements: built.numElements,
                };
            }
        }

        let entitiesBuffer: { buffer: twgl.BufferInfo; numElements: number } | undefined;
        if (blockMesh.experimentalEntities && blockMesh.experimentalEntities.length > 0) {
            this._ensureEntitiesTexture();
            const builtEntities = buildMcEntitiesMesh(blockMesh.experimentalEntities);
            if (builtEntities && builtEntities.numElements > 0) {
                entitiesBuffer = {
                    buffer: twgl.createBufferInfoFromArrays(this._gl, {
                        position: builtEntities.position,
                        normal: builtEntities.normal,
                        texcoord: builtEntities.texcoord,
                        tint: builtEntities.tint,
                        blockPosition: builtEntities.blockPosition,
                        indices: builtEntities.indices,
                    }),
                    numElements: builtEntities.numElements,
                };
            }
        }

        return {
            kind: 'blocks',
            voxelSize,
            gridOffset,
            atlasSize: atlas.getAtlasSize(),
            colorChart: Boolean(blockMesh.experimentalShowHeatmap),
            useBlockLighting: Boolean(blockMesh.experimentalHasLighting),
            collider: {
                gridOffset,
                hasSolidBlock: (ix: number, iy: number, iz: number) => blockColliderKeys.has(encodeVoxelKey(ix, iy, iz)),
            },
            chunks,
            extraBlocksBuffer,
            extraBlocksTranslucentBuffer,
            entitiesBuffer,
        };
    }

    public disposeExperimentalScene(scene: IExperimentalGpuScene | null | undefined): void {
        if (!scene) return;
        if (this._experimentalShadowOwner === scene) {
            this._experimentalShadowOwner = null;
        }
        if (scene.kind === 'mesh') {
            const textures = new Set<WebGLTexture>();
            for (let i = 0; i < scene.parts.length; ++i) {
                const part = scene.parts[i];
                this.disposeBufferInfo(part.buffer);
                if (part.material.type === MaterialType.textured) {
                    textures.add(part.material.diffuseTexture);
                    if (part.material.alphaTexture) {
                        textures.add(part.material.alphaTexture);
                    }
                }
            }
            textures.forEach((tex) => {
                this._gl.deleteTexture(tex);
            });
        } else {
            for (let i = 0; i < scene.chunks.length; ++i) {
                this.disposeBufferInfo(scene.chunks[i].buffer);
            }
            if (scene.kind === 'blocks') {
                if (scene.extraBlocksBuffer) {
                    this.disposeBufferInfo(scene.extraBlocksBuffer.buffer);
                }
                if (scene.extraBlocksTranslucentBuffer) {
                    this.disposeBufferInfo(scene.extraBlocksTranslucentBuffer.buffer);
                }
                if (scene.entitiesBuffer) {
                    this.disposeBufferInfo(scene.entitiesBuffer.buffer);
                }
            }
        }
    }

    private _renderExperimentalShadowAtlas(
        parts: Array<{ buffer: twgl.BufferInfo; numElements: number }>,
        lightUniforms: ISceneLightUniformArrays,
    ): void {
        const { fbo } = this._ensureShadowResources();
        if (lightUniforms.u_sceneLightCount <= 0) {
            return;
        }

        let anyShadowLight = false;
        for (let i = 0; i < lightUniforms.u_sceneLightCount; ++i) {
            if (lightUniforms.u_sceneLightShadowParams[i * 4] > 0.001) {
                anyShadowLight = true;
                break;
            }
        }
        if (!anyShadowLight) {
            return;
        }

        const gl = this._gl;
        const shadowShader = ShaderManager.Get.shadowProgram;

        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.depthFunc(gl.LESS);
        gl.enable(gl.SCISSOR_TEST);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1.5, 2.0);

        gl.viewport(0, 0, 2048, 1024);
        gl.scissor(0, 0, 2048, 1024);
        gl.clearColor(1.0, 1.0, 1.0, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        gl.useProgram(shadowShader.program);
        const gridOffsetArr = [0, 0, 0];

        for (let i = 0; i < lightUniforms.u_sceneLightCount; ++i) {
            if (lightUniforms.u_sceneLightShadowParams[i * 4] <= 0.001) {
                continue;
            }
            const col = i % 4;
            const row = Math.floor(i / 4);
            gl.viewport(col * 512, row * 512, 512, 512);
            gl.scissor(col * 512, row * 512, 512, 512);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            const vpSlice = lightUniforms.u_sceneLightViewProj.subarray(i * 16, i * 16 + 16);
            const commonUniforms = {
                u_lightViewProj: vpSlice,
                u_voxelSize: 1.0,
                u_gridOffset: gridOffsetArr,
                u_isVoxelShadow: false,
            };

            for (let p = 0; p < parts.length; ++p) {
                const part = parts[p];
                disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                twgl.setBuffersAndAttributes(gl, shadowShader, part.buffer);
                twgl.setUniforms(shadowShader, commonUniforms);
                gl.drawElements(gl.TRIANGLES, part.numElements, gl.UNSIGNED_INT, 0);
            }
        }

        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.enable(gl.BLEND);
        // Mark standard-mode shadow atlas dirty so exiting Experimental Mode re-renders cleanly
        this._shadowAtlasDirty = true;
    }

    public renderExperimentalView(
        scene: IExperimentalGpuScene | null,
        camera: ICameraUniformProvider,
        targetCanvas: HTMLCanvasElement,
        width: number,
        height: number,
        stagePreview?: IBuildStagePreviewState | null,
    ): void {
        const targetW = Math.max(1, Math.round(width));
        const targetH = Math.max(1, Math.round(height));
        const gl = this._gl;
        const glCanvas = gl.canvas as HTMLCanvasElement;

        if (glCanvas.width !== targetW || glCanvas.height !== targetH) {
            glCanvas.width = targetW;
            glCanvas.height = targetH;
        }

        let packedMeshLights: ISceneLightUniformArrays | undefined;
        if (scene && scene.kind === 'mesh') {
            if (!scene.packedLights) {
                scene.packedLights = packSceneLightUniforms(
                    scene.sceneLights,
                    {
                        x: scene.boundsCenter[0],
                        y: scene.boundsCenter[1],
                        z: scene.boundsCenter[2],
                    },
                    scene.boundsRadius,
                );
            }
            packedMeshLights = scene.packedLights;
            if (scene.sceneLights.length > 0 && (scene.shadowDirty || this._experimentalShadowOwner !== scene)) {
                this._renderExperimentalShadowAtlas(scene.parts, packedMeshLights);
                scene.shadowDirty = false;
                this._experimentalShadowOwner = scene;
            }
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, targetW, targetH);
        camera.setAspect(targetW / targetH);

        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.enable(gl.BLEND);
        gl.disable(gl.CULL_FACE);

        gl.clearColor(this._backgroundColour.r, this._backgroundColour.g, this._backgroundColour.b, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        const wvp = camera.getWorldViewProjection();

        if (scene) {
            if (scene.kind === 'mesh') {
                const wit = camera.getWorldInverseTranspose();
                const lightPos = camera.getCameraPosition(-Math.PI / 4, 0.0).toArray();
                const camDir = camera.getCameraDirection().toArray();
                const shadowTex = this._ensureShadowResources().texture;

                const mono = scene.monochrome;
                const colourFilterMode = mono?.mode === 'monochrome' ? 2 : (mono?.mode === 'grayscale' ? 1 : 0);
                const patternId = mono?.patternId ?? 'circles';
                const customPatterns = loadCustomMonochromePatterns();
                const patternDesc = getMonochromePatternDescriptor(patternId, customPatterns);
                const monoTex = this._getOrCreateMonoPatternTexture(patternId);
                const monoScale = clampMonoScale(mono?.scale ?? 1.0);
                const monoTileSize = computeMonoTileSizeFromDefaultPx(patternDesc.defaultTilePx, monoScale);
                const monoRad = (clampMonoRotationDeg(mono?.rotationDeg ?? 0) * Math.PI) / 180.0;
                const monoProjection = projectionToInt(mono?.projection ?? 'auto');

                const lightArrays = packedMeshLights ?? packSceneLightUniforms(
                    scene.sceneLights,
                    {
                        x: scene.boundsCenter[0],
                        y: scene.boundsCenter[1],
                        z: scene.boundsCenter[2],
                    },
                    scene.boundsRadius,
                );

                const meshUniforms = {
                    u_unlitFlatMode: scene.delight.enabled,
                    u_delightBrightness: scene.delight.enabled ? clampDelightBrightness(scene.delight.brightness) : 0.0,
                    ...lightArrays,
                    u_shadowAtlas: shadowTex,
                    u_colourFilterMode: colourFilterMode,
                    u_monoPatternTex: monoTex,
                    u_monoTileSize: monoTileSize,
                    u_monoModelCenter: scene.monoCenter,
                    u_monoModelScale: scene.monoScale,
                    u_monoCosSin: [Math.cos(monoRad), Math.sin(monoRad)],
                    u_monoContrast: clampMonoContrast(mono?.contrast ?? 1.0),
                    u_monoBrightness: clampMonoBrightness(mono?.brightness ?? 0.0),
                    u_monoProjection: monoProjection,
                    u_monoUse3DNoise: patternDesc.use3DNoise,
                    u_monoPatternScale: monoScale,
                };

                for (let i = 0; i < scene.parts.length; ++i) {
                    const part = scene.parts[i];
                    if (part.material.type === MaterialType.textured) {
                        this._drawMeshBuffer(part.buffer, part.numElements, ShaderManager.Get.textureTriProgram, {
                            u_lightWorldPos: lightPos,
                            u_worldViewProjection: wvp,
                            u_worldInverseTranspose: wit,
                            u_texture: part.material.diffuseTexture,
                            u_alpha: part.material.alphaTexture ?? part.material.diffuseTexture,
                            u_alphaChannel: part.material.alphaChannel,
                            u_alphaFactor: part.material.alphaValue,
                            u_alphaCutoff: part.material.alphaCutoff,
                            u_tintColour: part.material.tintColour,
                            u_cameraDir: camDir,
                            u_fresnelExponent: AppConfig.Get.FRESNEL_EXPONENT,
                            u_fresnelMix: AppConfig.Get.FRESNEL_MIX,
                            ...meshUniforms,
                        });
                    } else {
                        this._drawMeshBuffer(part.buffer, part.numElements, ShaderManager.Get.solidTriProgram, {
                            u_lightWorldPos: lightPos,
                            u_worldViewProjection: wvp,
                            u_worldInverseTranspose: wit,
                            u_fillColour: part.material.colourArray,
                            u_cameraDir: camDir,
                            u_fresnelExponent: AppConfig.Get.FRESNEL_EXPONENT,
                            u_fresnelMix: AppConfig.Get.FRESNEL_MIX,
                            ...meshUniforms,
                        });
                    }
                }
            } else if (scene.kind === 'voxels') {
                gl.enable(gl.CULL_FACE);
                const shader = ShaderManager.Get.voxelProgram;
                const uniforms = {
                    u_worldViewProjection: wvp,
                    u_voxelSize: scene.voxelSize,
                    u_gridOffset: scene.gridOffset,
                    u_ambientOcclusion: scene.enableAO,
                    u_colourFilterMode: 0,
                };
                gl.useProgram(shader.program);
                for (let i = 0; i < scene.chunks.length; ++i) {
                    const chunk = scene.chunks[i];
                    disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                    twgl.setBuffersAndAttributes(gl, shader, chunk.buffer);
                    twgl.setUniforms(shader, uniforms);
                    gl.drawElements(gl.TRIANGLES, chunk.numElements, gl.UNSIGNED_INT, 0);
                }
                gl.disable(gl.CULL_FACE);
            } else if (scene.kind === 'blocks') {
                gl.enable(gl.CULL_FACE);
                const shader = ShaderManager.Get.blockProgram;
                const stage = stagePreview ?? null;
                const activeStage = stage?.activeStage ?? 0;
                const stageSelectedIds = (activeStage > 0 && stage?.selectedBlockNames && stage.selectedBlockNames.length > 0) ?
                    stage.selectedBlockNames.map((name) => this._getBlockTypeId(name)).slice(0, 64) :
                    [];
                const stageSelectBlockIds = this._expStageSelectBlockIds;
                if (stageSelectedIds.length > 0) {
                    stageSelectBlockIds.fill(0);
                    for (let idx = 0; idx < stageSelectedIds.length; ++idx) {
                        stageSelectBlockIds[idx] = stageSelectedIds[idx];
                    }
                }
                const stageSelectEnabled = stageSelectedIds.length > 0;
                const voxelSize = scene.voxelSize;
                const gox = scene.gridOffset[0];
                const goy = scene.gridOffset[1];
                const goz = scene.gridOffset[2];
                const baseUniforms = {
                    u_worldViewProjection: wvp,
                    u_colorChart: scene.colorChart,
                    u_texture: this._atlasTexture,
                    u_torchTexture: this._torchTexture ?? this._atlasTexture,
                    u_voxelSize: voxelSize,
                    u_atlasSize: scene.atlasSize,
                    u_gridOffset: scene.gridOffset,
                    u_nightVision: !scene.useBlockLighting,
                    u_sliceHeight: stage ? (activeStage > 0 ? 1e9 : stage.maxVisibleY) : 1e9,
                    u_stageHighlightEnabled: stage !== null,
                    u_stageHighlightMinY: stage ? stage.highlightMinY : 0.0,
                    u_stageHighlightMaxY: stage ? stage.highlightMaxY : 0.0,
                    u_activeBuildStage: activeStage,
                    u_focusEnabled: false,
                    u_selectedBlockIds: this._expEmptyBlockIds,
                    u_selectedCount: 0,
                    u_stageSelectEnabled: stageSelectEnabled,
                    u_stageSelectIteration: stageSelectEnabled ? activeStage : 0.0,
                    u_stageSelectBlockIds: stageSelectBlockIds,
                    u_stageSelectCount: stageSelectedIds.length,
                };
                const drawChunks = (passNumber: number) => {
                    gl.useProgram(shader.program);
                    twgl.setUniforms(shader, { ...baseUniforms, u_renderPass: passNumber });
                    for (let i = 0; i < scene.chunks.length; ++i) {
                        const chunk = scene.chunks[i];
                        if (chunk.bounds) {
                            const b = chunk.bounds;
                            if (!isWorldAabbVisibleInWvp(
                                wvp,
                                (b.minX + gox) * voxelSize,
                                (b.minY + goy) * voxelSize,
                                (b.minZ + goz) * voxelSize,
                                (b.maxX + gox) * voxelSize,
                                (b.maxY + goy) * voxelSize,
                                (b.maxZ + goz) * voxelSize,
                            )) {
                                continue;
                            }
                        }
                        disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                        twgl.setBuffersAndAttributes(gl, shader, chunk.buffer);
                        gl.drawElements(gl.TRIANGLES, chunk.numElements, gl.UNSIGNED_INT, 0);
                    }
                };
                if (stageSelectEnabled) {
                    gl.depthMask(false);
                    gl.enable(gl.BLEND);
                    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                    drawChunks(2);
                    gl.disable(gl.BLEND);
                    gl.depthFunc(gl.LESS);
                    gl.depthMask(true);
                    drawChunks(1);
                } else {
                    gl.disable(gl.BLEND);
                    gl.depthMask(true);
                    gl.depthFunc(gl.LESS);
                    drawChunks(0);
                }
                gl.disable(gl.CULL_FACE);

                const sliceHeight = stage ? (activeStage > 0 ? 1e9 : stage.maxVisibleY) : 1e9;
                const hasOpaqueExtra = Boolean(scene.extraBlocksBuffer && scene.extraBlocksBuffer.numElements > 0);
                const hasTransExtra = Boolean(scene.extraBlocksTranslucentBuffer && scene.extraBlocksTranslucentBuffer.numElements > 0);
                const hasEntities = Boolean(scene.entitiesBuffer && scene.entitiesBuffer.numElements > 0);

                // Render opaque cutout MC 26.4.1 extra blocks (grass_block, leaves, flowers, doors, fences, slabs, stairs, etc.) without blending
                if (hasOpaqueExtra || hasTransExtra) {
                    this._ensureFullBlocksTexture();
                    const extraShader = ShaderManager.Get.mcExtraProgram;
                    gl.useProgram(extraShader.program);
                    gl.depthMask(true);
                    gl.depthFunc(gl.LESS);
                    twgl.setUniforms(extraShader, {
                        u_worldViewProjection: wvp,
                        u_voxelSize: voxelSize,
                        u_gridOffset: scene.gridOffset,
                        u_sliceHeight: sliceHeight,
                        u_texture: this._fullBlocksTexture ?? this._atlasTexture,
                    });
                    if (hasOpaqueExtra && scene.extraBlocksBuffer) {
                        gl.disable(gl.BLEND);
                        disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                        twgl.setBuffersAndAttributes(gl, extraShader, scene.extraBlocksBuffer.buffer);
                        gl.drawElements(gl.TRIANGLES, scene.extraBlocksBuffer.numElements, gl.UNSIGNED_INT, 0);
                    }
                    if (hasTransExtra && scene.extraBlocksTranslucentBuffer) {
                        gl.enable(gl.BLEND);
                        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                        disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                        twgl.setBuffersAndAttributes(gl, extraShader, scene.extraBlocksTranslucentBuffer.buffer);
                        gl.drawElements(gl.TRIANGLES, scene.extraBlocksTranslucentBuffer.numElements, gl.UNSIGNED_INT, 0);
                        gl.disable(gl.BLEND);
                    }
                }

                // Render captured entities/mobs using real MC 26.4.1 entity textures
                if (hasEntities && scene.entitiesBuffer) {
                    this._ensureEntitiesTexture();
                    const extraShader = ShaderManager.Get.mcExtraProgram;
                    gl.useProgram(extraShader.program);
                    gl.disable(gl.BLEND);
                    gl.depthMask(true);
                    gl.depthFunc(gl.LESS);
                    disableAllVertexAttribArrays(gl, this._maxVertexAttribs);
                    twgl.setBuffersAndAttributes(gl, extraShader, scene.entitiesBuffer.buffer);
                    twgl.setUniforms(extraShader, {
                        u_worldViewProjection: wvp,
                        u_voxelSize: voxelSize,
                        u_gridOffset: scene.gridOffset,
                        u_sliceHeight: sliceHeight,
                        u_texture: this._entitiesTexture ?? this._atlasTexture,
                    });
                    gl.drawElements(gl.TRIANGLES, scene.entitiesBuffer.numElements, gl.UNSIGNED_INT, 0);
                }
                gl.enable(gl.BLEND);
            }
        }

        // Draw horizon surface at y = 0 (fractal grid in Orbit mode, glassy slate-blue floor in Character mode)
        const expIsCharacterMode = typeof camera.isCharacterMode === 'function' ? camera.isCharacterMode() : false;
        const expIsOrthographic = typeof camera.isOrthographic === 'function' ? camera.isOrthographic() : false;
        if (this._gridEnabled || expIsCharacterMode) {
            const expCamDist = typeof camera.getDistance === 'function' ?
                camera.getDistance() :
                4.0;
            this._drawHorizonGround(
                camera,
                camera.getEye(),
                this.getSceneBlockUnit(scene),
                expCamDist,
                expIsCharacterMode,
                expIsOrthographic,
            );
        }

        // Draw XYZ origin axis overlay
        this._drawOriginAxes(camera, [0, 0, 0]);

        if (targetCanvas.width !== targetW || targetCanvas.height !== targetH) {
            targetCanvas.width = targetW;
            targetCanvas.height = targetH;
        }
        const ctx = targetCanvas.getContext('2d');
        if (ctx) {
            ctx.clearRect(0, 0, targetW, targetH);
            ctx.drawImage(glCanvas, 0, 0, targetW, targetH, 0, 0, targetW, targetH);
        }
    }
}
