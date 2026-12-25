import { FallableBehaviour } from './block_mesh';
import { TMaterialFilter } from './block_styles';
import { TColourStyle } from './colour_styles';
import {
    DEFAULT_MONOCHROME_SETTINGS,
    TMonochromeProjection,
} from './monochrome_patterns';
import { TBuiltinPalettePresetId } from './palette_presets';
import {
    clampDelightBrightness,
    createDefaultSceneLight,
    ISceneLight,
    MAX_SCENE_LIGHTS,
    patchSceneLight,
} from './scene_lights';
import {
    TAxis,
    TBlockSelectionAlgorithm,
    TDithering,
    TLightingPlacement,
    TLightingScope,
} from './util/type_util';
import { TVoxelOverlapRule } from './voxel_mesh';
import { TMorphMode, TVoxelMirrorAxis } from './voxel_postprocess';
import {
    ALL_VOXEL_ROTATION_ALGORITHMS,
    TVoxelRotationAlgorithm,
} from './voxel_rotate_types';
import { TVoxelisers } from './voxelisers/voxelisers';

export type TExperimentalNodeType =
    | 'load-mesh'
    | 'load-voxels'
    | 'load-blocks'
    | 'load-chunks'
    | 'voxelise'
    | 'voxel-rotate'
    | 'assign-blocks'
    | 'monochrome'
    | 'delight'
    | 'scene-lights'
    | 'block-diagram'
    | 'viewer'
    | 'export-blocks'
    | 'export-voxels'
    | 'export-mesh';

export type TNodeSocketDataType = 'mesh' | 'voxels' | 'blocks' | 'any';
export type TConcreteNodeDataType = 'mesh' | 'voxels' | 'blocks';
export type TExperimentalNodeCategory = 'input' | 'process' | 'analysis' | 'viewer' | 'output';

export interface INodeSocketSpec {
    id: string;
    dataType: TNodeSocketDataType;
    acceptedTypes?: readonly TConcreteNodeDataType[];
    labelKey: string;
    optional?: boolean;
}

export interface INodeExportFormatOption {
    value: string;
    labelKey: string;
}

export interface INodeTypeDefinition {
    type: TExperimentalNodeType;
    category: TExperimentalNodeCategory;
    titleKey: string;
    inputs: readonly INodeSocketSpec[];
    outputs: readonly INodeSocketSpec[];
    cardWidth?: number;
    importAccept?: string;
    formatsHint?: string;
    exportFormats?: readonly INodeExportFormatOption[];
    defaultExportFormat?: string;
}

export interface IVoxeliseNodeSettings {
    voxeliser: TVoxelisers;
    constraintAxis: TAxis;
    size: number;
    enableAmbientOcclusion: boolean;
    useMultisampleColouring: boolean;
    voxelOverlapRule: TVoxelOverlapRule;
    surfaceRadius: number;
    coverageThreshold: number;
    hollow: boolean;
    wallThickness: number;
    removeFloatingIslands: boolean;
    minIslandSize: number;
    morphMode: TMorphMode;
    morphPasses: number;
    voxelMirror: TVoxelMirrorAxis;
    addBasePlinth: boolean;
    plinthThickness: number;
    plinthRadius?: number;
    plinthEmbed?: number;
    advancedOpen?: boolean;
}

export interface IVoxelRotateNodeSettings {
    rotX: number;
    rotY: number;
    rotZ: number;
    algorithm: TVoxelRotationAlgorithm;
    closeHoles: boolean;
}

export interface IAssignBlocksNodeSettings {
    blockSelectionAlgorithm: TBlockSelectionAlgorithm;
    palettePreset: TBuiltinPalettePresetId;
    materialFilter: TMaterialFilter;
    dithering: TDithering;
    ditheringMagnitude: number;
    blockFilter: boolean;
    blockFilterThreshold: number;
    colourAccuracy: number;
    contextualAveraging: boolean;
    errorWeight: number;
    colourStyle: TColourStyle;
    colourStyleStrength: number;
    brightnessOffset: number;
    saturationOffset: number;
    contrastOffset: number;
    temperatureOffset: number;
    maxBlockTypes: number;
    fallable: FallableBehaviour;
    dichromeDarkBlock: string;
    dichromeLightBlock: string;
    dichromeToneBias: number;
    calculateLighting: boolean;
    lightThreshold: number;
    lightingPlacement: TLightingPlacement;
    lightingScope: TLightingScope;
    lightingLightBlock: string;
    advancedOpen?: boolean;
}

export type TMonochromeNodeMode = 'monochrome' | 'grayscale' | 'off';

export interface IMonochromeNodeSettings {
    mode: TMonochromeNodeMode;
    patternId: string;
    scale: number;
    rotationDeg: number;
    contrast: number;
    brightness: number;
    projection: TMonochromeProjection;
    darkBlock: string;
    lightBlock: string;
}

export interface IDelightNodeSettings {
    enabled: boolean;
    brightness: number;
}

export interface ISceneLightsNodeSettings {
    lights: ISceneLight[];
    selectedLightId: string | null;
}

export interface IBlockDiagramNodeSettings {
    contextualAveraging: boolean;
    showHeatmap: boolean;
}

export type TExperimentalNodeSettings =
    | IVoxeliseNodeSettings
    | IVoxelRotateNodeSettings
    | IAssignBlocksNodeSettings
    | IMonochromeNodeSettings
    | IDelightNodeSettings
    | ISceneLightsNodeSettings
    | IBlockDiagramNodeSettings;

export interface IExperimentalGraphNode {
    id: string;
    type: TExperimentalNodeType;
    x: number;
    y: number;
    exportFormat?: string;
    targetCameraPanelId?: string;
    settings?: TExperimentalNodeSettings;
}

export interface IExperimentalGraphEdge {
    id: string;
    fromNodeId: string;
    fromSocketId: string;
    toNodeId: string;
    toSocketId: string;
}

export interface IExperimentalNodeGraphView {
    zoom: number;
    panX: number;
    panY: number;
}

export interface IExperimentalNodeGraphState {
    nodes: IExperimentalGraphNode[];
    edges: IExperimentalGraphEdge[];
    nextNodeSeq: number;
    view?: IExperimentalNodeGraphView;
}

export const ALL_VOXELISER_ALGORITHMS: readonly TVoxelisers[] = [
    'ray-based',
    'bvh-ray',
    'bvh-ray-plus-thickness',
    'conservative-surface',
    'solid-fill',
    'hybrid-sat-ray',
    'sdf-shell',
    'supersample-grid',
    'flood-solid',
    'heightmap-relief',
    'ncrb',
    'slab-stair',
];

export const ALL_BLOCK_SELECTION_ALGORITHMS: readonly TBlockSelectionAlgorithm[] = [
    'nearest-color',
    'color-chart-match',
    'ciede2000',
    'hue-preserve',
    'texture-smooth',
    'edge-contour',
    'spatial-coherent',
    'palette-quantized',
    'character-statue',
    'dichrome',
    'polychrome',
    'slab-stair',
];

export const ALL_PALETTE_PRESETS: readonly TBuiltinPalettePresetId[] = [
    'all',
    'survival-33',
    'colourful',
    'greyscale',
    'schematic-friendly',
    'flammable',
    'non-flammable',
    'slab-stair-flammable',
    'slab-stair-non-flammable',
];

export const ALL_MATERIAL_FILTERS: readonly TMaterialFilter[] = [
    'all',
    'smooth-only',
    'architectural',
    'no-translucent',
    'organic-nature',
];

export const ALL_DITHERING_MODES: readonly TDithering[] = [
    'off',
    'ordered',
    'error-diffusion',
    'atkinson',
    'random',
];

export const ALL_COLOUR_STYLES: readonly TColourStyle[] = [
    'none',
    'vibrant',
    'pastel',
    'cel-shaded',
    'warm-vintage',
    'cool-noir',
    'sepia',
    'cyberpunk',
];

export const ALL_MORPH_MODES: readonly TMorphMode[] = [
    'none',
    'close',
    'smooth',
    'bevel',
    'fill-cavities',
    'dilate',
    'erode',
];

export const ALL_MIRROR_AXES: readonly TVoxelMirrorAxis[] = [
    'none',
    'x',
    'z',
    'xz',
];

export const NODE_CARD_WIDTH = 236;
export const NODE_STAGE_MIN_WIDTH = 2200;
export const NODE_STAGE_MIN_HEIGHT = 1400;
export const NODE_GRAPH_MIN_COORD = -4000;
export const NODE_GRAPH_MAX_COORD = 4000;
export const NODE_GRAPH_MIN_ZOOM = 0.25;
export const NODE_GRAPH_MAX_ZOOM = 2.0;
export const NODE_GRAPH_DEFAULT_ZOOM = 1.0;

export function createDefaultNodeGraphView(): IExperimentalNodeGraphView {
    return {
        zoom: NODE_GRAPH_DEFAULT_ZOOM,
        panX: 0,
        panY: 0,
    };
}

export function clampNodeGraphZoom(zoom: number): number {
    if (typeof zoom !== 'number' || !Number.isFinite(zoom)) {
        return NODE_GRAPH_DEFAULT_ZOOM;
    }
    const clamped = Math.max(NODE_GRAPH_MIN_ZOOM, Math.min(NODE_GRAPH_MAX_ZOOM, zoom));
    return Math.round(clamped * 10000) / 10000;
}

export function sanitizeNodeGraphView(raw: unknown): IExperimentalNodeGraphView {
    if (!raw || typeof raw !== 'object') {
        return createDefaultNodeGraphView();
    }
    const r = raw as Record<string, unknown>;
    const zoom = clampNodeGraphZoom(typeof r.zoom === 'number' ? r.zoom : NODE_GRAPH_DEFAULT_ZOOM);
    const panX = typeof r.panX === 'number' && Number.isFinite(r.panX) ?
        Math.max(-12000, Math.min(12000, Math.round(r.panX * 100) / 100)) :
        0;
    const panY = typeof r.panY === 'number' && Number.isFinite(r.panY) ?
        Math.max(-12000, Math.min(12000, Math.round(r.panY * 100) / 100)) :
        0;
    return { zoom, panX, panY };
}

export function getNodeGraphView(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphView {
    return sanitizeNodeGraphView(graph.view);
}

export function setNodeGraphView(
    graph: IExperimentalNodeGraphState,
    view: IExperimentalNodeGraphView,
): IExperimentalNodeGraphState {
    const cleanView = sanitizeNodeGraphView(view);
    const next = cloneNodeGraph(graph);
    next.view = cleanView;
    return next;
}

export function zoomNodeGraphViewAtPoint(
    view: IExperimentalNodeGraphView,
    nextZoomRaw: number,
    anchorX: number,
    anchorY: number,
): IExperimentalNodeGraphView {
    const current = sanitizeNodeGraphView(view);
    const nextZoom = clampNodeGraphZoom(nextZoomRaw);
    if (Math.abs(nextZoom - current.zoom) < 1e-6) {
        return current;
    }
    const safeAnchorX = Number.isFinite(anchorX) ? anchorX : 0;
    const safeAnchorY = Number.isFinite(anchorY) ? anchorY : 0;
    const worldX = (safeAnchorX - current.panX) / current.zoom;
    const worldY = (safeAnchorY - current.panY) / current.zoom;
    return sanitizeNodeGraphView({
        zoom: nextZoom,
        panX: safeAnchorX - worldX * nextZoom,
        panY: safeAnchorY - worldY * nextZoom,
    });
}

export function panNodeGraphViewBy(
    view: IExperimentalNodeGraphView,
    dx: number,
    dy: number,
): IExperimentalNodeGraphView {
    const current = sanitizeNodeGraphView(view);
    const addX = Number.isFinite(dx) ? dx : 0;
    const addY = Number.isFinite(dy) ? dy : 0;
    return sanitizeNodeGraphView({
        zoom: current.zoom,
        panX: current.panX + addX,
        panY: current.panY + addY,
    });
}

function clampNum(raw: unknown, min: number, max: number, fallback: number, roundInt = false): number {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return fallback;
    }
    const clamped = Math.max(min, Math.min(max, raw));
    return roundInt ? Math.round(clamped) : clamped;
}

function pickEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
    return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ?
        (raw as T) :
        fallback;
}

function sanitizeBlockName(raw: unknown, fallback: string): string {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    return trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
}

export function createDefaultVoxeliseSettings(): IVoxeliseNodeSettings {
    return {
        voxeliser: 'bvh-ray',
        constraintAxis: 'y',
        size: 64,
        enableAmbientOcclusion: true,
        useMultisampleColouring: true,
        voxelOverlapRule: 'average',
        surfaceRadius: 0.75,
        coverageThreshold: 0.25,
        hollow: false,
        wallThickness: 1,
        removeFloatingIslands: false,
        minIslandSize: 4,
        morphMode: 'none',
        morphPasses: 1,
        voxelMirror: 'none',
        addBasePlinth: false,
        plinthThickness: 1,
        advancedOpen: false,
    };
}

export function createDefaultVoxelRotateSettings(): IVoxelRotateNodeSettings {
    return {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        algorithm: 'rotsprite',
        closeHoles: true,
    };
}

export function createDefaultAssignBlocksSettings(): IAssignBlocksNodeSettings {
    return {
        blockSelectionAlgorithm: 'ciede2000',
        palettePreset: 'all',
        materialFilter: 'all',
        dithering: 'off',
        ditheringMagnitude: 32,
        blockFilter: false,
        blockFilterThreshold: 15,
        colourAccuracy: 7,
        contextualAveraging: true,
        errorWeight: 0.2,
        colourStyle: 'none',
        colourStyleStrength: 0.8,
        brightnessOffset: 0,
        saturationOffset: 0,
        contrastOffset: 0,
        temperatureOffset: 0,
        maxBlockTypes: 0,
        fallable: 'replace-falling',
        dichromeDarkBlock: 'minecraft:black_concrete',
        dichromeLightBlock: 'minecraft:white_concrete',
        dichromeToneBias: 0,
        calculateLighting: false,
        lightThreshold: 1,
        lightingPlacement: 'ordered',
        lightingScope: 'darkness',
        lightingLightBlock: 'auto',
        advancedOpen: false,
    };
}

export function createDefaultMonochromeSettings(): IMonochromeNodeSettings {
    return {
        mode: 'monochrome',
        patternId: DEFAULT_MONOCHROME_SETTINGS.patternId,
        scale: DEFAULT_MONOCHROME_SETTINGS.scale,
        rotationDeg: DEFAULT_MONOCHROME_SETTINGS.rotationDeg,
        contrast: DEFAULT_MONOCHROME_SETTINGS.contrast,
        brightness: DEFAULT_MONOCHROME_SETTINGS.brightness,
        projection: DEFAULT_MONOCHROME_SETTINGS.projection,
        darkBlock: 'minecraft:black_concrete',
        lightBlock: 'minecraft:white_concrete',
    };
}

export function createDefaultDelightSettings(): IDelightNodeSettings {
    return {
        enabled: true,
        brightness: 0,
    };
}

export function createDefaultSceneLightsSettings(): ISceneLightsNodeSettings {
    const starter = createDefaultSceneLight([], { x: 0, y: 0.2, z: 0 }, 1.0, 1);
    return {
        lights: [starter],
        selectedLightId: starter.id,
    };
}

export function createDefaultBlockDiagramSettings(): IBlockDiagramNodeSettings {
    return {
        contextualAveraging: true,
        showHeatmap: true,
    };
}

export function createDefaultNodeSettings(type: TExperimentalNodeType): TExperimentalNodeSettings | undefined {
    switch (type) {
        case 'voxelise': return createDefaultVoxeliseSettings();
        case 'voxel-rotate': return createDefaultVoxelRotateSettings();
        case 'assign-blocks': return createDefaultAssignBlocksSettings();
        case 'monochrome': return createDefaultMonochromeSettings();
        case 'delight': return createDefaultDelightSettings();
        case 'scene-lights': return createDefaultSceneLightsSettings();
        case 'block-diagram': return createDefaultBlockDiagramSettings();
        default: return undefined;
    }
}

export function cloneNodeSettings(settings: TExperimentalNodeSettings | undefined): TExperimentalNodeSettings | undefined {
    if (!settings) return undefined;
    if ('lights' in settings) {
        return {
            selectedLightId: settings.selectedLightId,
            lights: settings.lights.map((l) => ({
                ...l,
                position: { ...l.position },
                rotationDeg: { ...l.rotationDeg },
                lockedTarget: l.lockedTarget ? { ...l.lockedTarget } : null,
            })),
        };
    }
    return { ...settings };
}

export function sanitizeNodeSettings(
    type: TExperimentalNodeType,
    raw: unknown,
): TExperimentalNodeSettings | undefined {
    const def = createDefaultNodeSettings(type);
    if (!def) return undefined;
    if (!raw || typeof raw !== 'object') return def;
    const r = raw as Record<string, unknown>;

    switch (type) {
        case 'voxelise': {
            const d = def as IVoxeliseNodeSettings;
            return {
                voxeliser: pickEnum(r.voxeliser, ALL_VOXELISER_ALGORITHMS, d.voxeliser),
                constraintAxis: pickEnum(r.constraintAxis, ['x', 'y', 'z'] as const, d.constraintAxis),
                size: clampNum(r.size, 3, 512, d.size, true),
                enableAmbientOcclusion: typeof r.enableAmbientOcclusion === 'boolean' ? r.enableAmbientOcclusion : d.enableAmbientOcclusion,
                useMultisampleColouring: typeof r.useMultisampleColouring === 'boolean' ? r.useMultisampleColouring : d.useMultisampleColouring,
                voxelOverlapRule: pickEnum(r.voxelOverlapRule, ['average', 'dominant', 'first'] as const, d.voxelOverlapRule),
                surfaceRadius: clampNum(r.surfaceRadius, 0.5, 2.0, d.surfaceRadius),
                coverageThreshold: clampNum(r.coverageThreshold, 0.125, 0.875, d.coverageThreshold),
                hollow: typeof r.hollow === 'boolean' ? r.hollow : d.hollow,
                wallThickness: clampNum(r.wallThickness, 1, 4, d.wallThickness, true),
                removeFloatingIslands: typeof r.removeFloatingIslands === 'boolean' ? r.removeFloatingIslands : d.removeFloatingIslands,
                minIslandSize: clampNum(r.minIslandSize, 2, 64, d.minIslandSize, true),
                morphMode: pickEnum(r.morphMode, ALL_MORPH_MODES, d.morphMode),
                morphPasses: clampNum(r.morphPasses, 1, 3, d.morphPasses, true),
                voxelMirror: pickEnum(r.voxelMirror, ALL_MIRROR_AXES, d.voxelMirror),
                addBasePlinth: typeof r.addBasePlinth === 'boolean' ? r.addBasePlinth : d.addBasePlinth,
                plinthThickness: clampNum(r.plinthThickness, 1, 4, d.plinthThickness, true),
                advancedOpen: typeof r.advancedOpen === 'boolean' ? r.advancedOpen : false,
            };
        }
        case 'voxel-rotate': {
            const d = def as IVoxelRotateNodeSettings;
            return {
                rotX: clampNum(r.rotX, -180, 180, d.rotX, true),
                rotY: clampNum(r.rotY, -180, 180, d.rotY, true),
                rotZ: clampNum(r.rotZ, -180, 180, d.rotZ, true),
                algorithm: pickEnum(r.algorithm, ALL_VOXEL_ROTATION_ALGORITHMS, d.algorithm),
                closeHoles: typeof r.closeHoles === 'boolean' ? r.closeHoles : d.closeHoles,
            };
        }
        case 'assign-blocks': {
            const d = def as IAssignBlocksNodeSettings;
            const lightBlockRaw = typeof r.lightingLightBlock === 'string' && r.lightingLightBlock.trim() ?
                (r.lightingLightBlock.trim() === 'auto' ? 'auto' : sanitizeBlockName(r.lightingLightBlock, 'auto')) :
                d.lightingLightBlock;
            return {
                blockSelectionAlgorithm: pickEnum(r.blockSelectionAlgorithm, ALL_BLOCK_SELECTION_ALGORITHMS, d.blockSelectionAlgorithm),
                palettePreset: pickEnum(r.palettePreset, ALL_PALETTE_PRESETS, d.palettePreset),
                materialFilter: pickEnum(r.materialFilter, ALL_MATERIAL_FILTERS, d.materialFilter),
                dithering: pickEnum(r.dithering, ALL_DITHERING_MODES, d.dithering),
                ditheringMagnitude: clampNum(r.ditheringMagnitude, 1, 64, d.ditheringMagnitude, true),
                blockFilter: typeof r.blockFilter === 'boolean' ? r.blockFilter : d.blockFilter,
                blockFilterThreshold: clampNum(r.blockFilterThreshold, 1, 120, d.blockFilterThreshold, true),
                colourAccuracy: clampNum(r.colourAccuracy, 1, 8, d.colourAccuracy),
                contextualAveraging: typeof r.contextualAveraging === 'boolean' ? r.contextualAveraging : d.contextualAveraging,
                errorWeight: clampNum(r.errorWeight, 0, 2, d.errorWeight),
                colourStyle: pickEnum(r.colourStyle, ALL_COLOUR_STYLES, d.colourStyle),
                colourStyleStrength: clampNum(r.colourStyleStrength, 0.25, 1.0, d.colourStyleStrength),
                brightnessOffset: clampNum(r.brightnessOffset, -50, 50, d.brightnessOffset, true),
                saturationOffset: clampNum(r.saturationOffset, -50, 50, d.saturationOffset, true),
                contrastOffset: clampNum(r.contrastOffset, -40, 40, d.contrastOffset, true),
                temperatureOffset: clampNum(r.temperatureOffset, -40, 40, d.temperatureOffset, true),
                maxBlockTypes: clampNum(r.maxBlockTypes, 0, 32, d.maxBlockTypes, true),
                fallable: pickEnum(r.fallable, ['replace-falling', 'replace-fallable', 'do-nothing'] as const, d.fallable),
                dichromeDarkBlock: sanitizeBlockName(r.dichromeDarkBlock, d.dichromeDarkBlock),
                dichromeLightBlock: sanitizeBlockName(r.dichromeLightBlock, d.dichromeLightBlock),
                dichromeToneBias: clampNum(r.dichromeToneBias, -100, 100, d.dichromeToneBias, true),
                calculateLighting: typeof r.calculateLighting === 'boolean' ? r.calculateLighting : d.calculateLighting,
                lightThreshold: clampNum(r.lightThreshold, 0, 14, d.lightThreshold, true),
                lightingPlacement: pickEnum(r.lightingPlacement, ['ordered', 'random'] as const, d.lightingPlacement),
                lightingScope: pickEnum(r.lightingScope, ['darkness', 'all_surface'] as const, d.lightingScope),
                lightingLightBlock: lightBlockRaw,
                advancedOpen: typeof r.advancedOpen === 'boolean' ? r.advancedOpen : false,
            };
        }
        case 'monochrome': {
            const d = def as IMonochromeNodeSettings;
            return {
                mode: pickEnum(r.mode, ['monochrome', 'grayscale', 'off'] as const, d.mode),
                patternId: typeof r.patternId === 'string' && r.patternId.trim() ? r.patternId.trim() : d.patternId,
                scale: clampNum(r.scale, 0.25, 4.0, d.scale),
                rotationDeg: clampNum(r.rotationDeg, 0, 360, d.rotationDeg),
                contrast: clampNum(r.contrast, 0.4, 2.5, d.contrast),
                brightness: clampNum(r.brightness, -0.5, 0.5, d.brightness),
                projection: pickEnum(r.projection, ['auto', 'xy', 'xz', 'zy'] as const, d.projection),
                darkBlock: sanitizeBlockName(r.darkBlock, d.darkBlock),
                lightBlock: sanitizeBlockName(r.lightBlock, d.lightBlock),
            };
        }
        case 'delight': {
            const d = def as IDelightNodeSettings;
            return {
                enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
                brightness: clampDelightBrightness(typeof r.brightness === 'number' ? r.brightness : d.brightness),
            };
        }
        case 'scene-lights': {
            const rawLights = Array.isArray(r.lights) ? r.lights : [];
            const lights: ISceneLight[] = [];
            const seenIds = new Set<string>();
            for (let i = 0; i < rawLights.length && lights.length < MAX_SCENE_LIGHTS; ++i) {
                const entry = rawLights[i];
                if (!entry || typeof entry !== 'object') continue;
                const eObj = entry as Record<string, unknown>;
                const base = createDefaultSceneLight(lights, { x: 0, y: 0.2, z: 0 }, 1.0, lights.length + 1);
                const id = typeof eObj.id === 'string' && eObj.id.trim() && !seenIds.has(eObj.id.trim()) ?
                    eObj.id.trim() :
                    base.id;
                seenIds.add(id);
                const patched = patchSceneLight({ ...base, id }, eObj as Partial<ISceneLight>);
                lights.push(patched);
            }
            const selectedRaw = typeof r.selectedLightId === 'string' ? r.selectedLightId : null;
            const selectedLightId = selectedRaw && lights.some((l) => l.id === selectedRaw) ?
                selectedRaw :
                (lights[0]?.id ?? null);
            return { lights, selectedLightId };
        }
        case 'block-diagram': {
            const d = def as IBlockDiagramNodeSettings;
            return {
                contextualAveraging: typeof r.contextualAveraging === 'boolean' ? r.contextualAveraging : d.contextualAveraging,
                showHeatmap: typeof r.showHeatmap === 'boolean' ? r.showHeatmap : d.showHeatmap,
            };
        }
        default:
            return undefined;
    }
}

export const EXPERIMENTAL_NODE_DEFINITIONS: Record<TExperimentalNodeType, INodeTypeDefinition> = {
    'load-mesh': {
        type: 'load-mesh',
        category: 'input',
        titleKey: 'experimental.node_load_mesh',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'mesh', labelKey: 'experimental.socket_mesh' },
        ],
        importAccept: '.obj,.glb,.gltf',
        formatsHint: '.obj, .glb, .gltf',
        cardWidth: 228,
    },
    'load-voxels': {
        type: 'load-voxels',
        category: 'input',
        titleKey: 'experimental.node_load_voxels',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        importAccept: '.voxels.json,.json',
        formatsHint: '.voxels.json, .json',
        cardWidth: 228,
    },
    'load-blocks': {
        type: 'load-blocks',
        category: 'input',
        titleKey: 'experimental.node_load_blocks',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        importAccept: '.litematic,.schematic,.schem,.nbt,.json',
        formatsHint: '.litematic, .schematic, .schem, .nbt, .json',
        cardWidth: 228,
    },
    'load-chunks': {
        type: 'load-chunks',
        category: 'input',
        titleKey: 'experimental.node_load_chunks',
        inputs: [],
        outputs: [
            { id: 'out', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        importAccept: '.otschunks',
        formatsHint: '.otschunks',
        cardWidth: 236,
    },
    'voxelise': {
        type: 'voxelise',
        category: 'process',
        titleKey: 'experimental.node_voxelise',
        inputs: [
            { id: 'in', dataType: 'mesh', labelKey: 'experimental.socket_mesh' },
        ],
        outputs: [
            { id: 'out', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        cardWidth: 274,
    },
    'voxel-rotate': {
        type: 'voxel-rotate',
        category: 'process',
        titleKey: 'experimental.node_voxel_rotate',
        inputs: [
            { id: 'in', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        outputs: [
            { id: 'out', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        cardWidth: 248,
    },
    'assign-blocks': {
        type: 'assign-blocks',
        category: 'process',
        titleKey: 'experimental.node_assign_blocks',
        inputs: [
            { id: 'in', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        outputs: [
            { id: 'out', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        cardWidth: 284,
    },
    'monochrome': {
        type: 'monochrome',
        category: 'process',
        titleKey: 'experimental.node_monochrome',
        inputs: [
            {
                id: 'in',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels', 'blocks'],
                labelKey: 'experimental.socket_mono_input',
            },
        ],
        outputs: [
            {
                id: 'out',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels', 'blocks'],
                labelKey: 'experimental.socket_output_dynamic',
            },
        ],
        cardWidth: 266,
    },
    'delight': {
        type: 'delight',
        category: 'process',
        titleKey: 'experimental.node_delight',
        inputs: [
            {
                id: 'in',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels'],
                labelKey: 'experimental.socket_light_input',
            },
        ],
        outputs: [
            {
                id: 'out',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels'],
                labelKey: 'experimental.socket_output_dynamic',
            },
        ],
        cardWidth: 248,
    },
    'scene-lights': {
        type: 'scene-lights',
        category: 'process',
        titleKey: 'experimental.node_scene_lights',
        inputs: [
            {
                id: 'in',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels'],
                labelKey: 'experimental.socket_light_input',
            },
        ],
        outputs: [
            {
                id: 'out',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels'],
                labelKey: 'experimental.socket_output_dynamic',
            },
        ],
        cardWidth: 294,
    },
    'block-diagram': {
        type: 'block-diagram',
        category: 'analysis',
        titleKey: 'experimental.node_block_diagram',
        inputs: [
            { id: 'blocks', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
            { id: 'voxels', dataType: 'voxels', labelKey: 'experimental.socket_voxels_optional', optional: true },
        ],
        outputs: [
            { id: 'out', dataType: 'blocks', labelKey: 'experimental.socket_diagram_heatmap' },
        ],
        cardWidth: 300,
    },
    'viewer': {
        type: 'viewer',
        category: 'viewer',
        titleKey: 'experimental.node_viewer',
        inputs: [
            {
                id: 'in',
                dataType: 'any',
                acceptedTypes: ['mesh', 'voxels', 'blocks'],
                labelKey: 'experimental.socket_viewer_input',
            },
        ],
        outputs: [],
        cardWidth: 256,
    },
    'export-blocks': {
        type: 'export-blocks',
        category: 'output',
        titleKey: 'experimental.node_export_blocks',
        inputs: [
            { id: 'in', dataType: 'blocks', labelKey: 'experimental.socket_blocks' },
        ],
        outputs: [],
        cardWidth: 228,
        defaultExportFormat: 'litematic',
        exportFormats: [
            { value: 'litematic', labelKey: 'export.components.litematic' },
            { value: 'schematic', labelKey: 'export.components.schematic' },
            { value: 'schem', labelKey: 'export.components.sponge_schematic' },
            { value: 'nbt', labelKey: 'export.components.structure_blocks' },
            { value: 'indexed_json', labelKey: 'export.components.indexed_json' },
            { value: 'uncompressed_json', labelKey: 'export.components.uncompressed_json' },
        ],
    },
    'export-voxels': {
        type: 'export-voxels',
        category: 'output',
        titleKey: 'experimental.node_export_voxels',
        inputs: [
            { id: 'in', dataType: 'voxels', labelKey: 'experimental.socket_voxels' },
        ],
        outputs: [],
        cardWidth: 228,
        defaultExportFormat: 'voxels_json',
        exportFormats: [
            { value: 'voxels_json', labelKey: 'experimental.format_voxels_json' },
        ],
    },
    'export-mesh': {
        type: 'export-mesh',
        category: 'output',
        titleKey: 'experimental.node_export_mesh',
        inputs: [
            { id: 'in', dataType: 'mesh', labelKey: 'experimental.socket_mesh' },
        ],
        outputs: [],
        cardWidth: 228,
        defaultExportFormat: 'glb',
        exportFormats: [
            { value: 'glb', labelKey: 'experimental.format_glb' },
        ],
    },
};

export const EXPERIMENTAL_NODE_ORDER: readonly TExperimentalNodeType[] = [
    'load-mesh',
    'load-voxels',
    'load-blocks',
    'load-chunks',
    'voxelise',
    'voxel-rotate',
    'assign-blocks',
    'monochrome',
    'delight',
    'scene-lights',
    'block-diagram',
    'viewer',
    'export-blocks',
    'export-voxels',
    'export-mesh',
];

export const EXPERIMENTAL_CATALOG_GROUPS: ReadonlyArray<{
    category: TExperimentalNodeCategory;
    labelKey: string;
    types: readonly TExperimentalNodeType[];
}> = [
    {
        category: 'input',
        labelKey: 'experimental.nodes_catalog_input',
        types: ['load-mesh', 'load-voxels', 'load-blocks', 'load-chunks'],
    },
    {
        category: 'process',
        labelKey: 'experimental.nodes_catalog_process',
        types: ['voxelise', 'voxel-rotate', 'assign-blocks', 'monochrome', 'delight', 'scene-lights'],
    },
    {
        category: 'analysis',
        labelKey: 'experimental.nodes_catalog_analysis',
        types: ['block-diagram'],
    },
    {
        category: 'viewer',
        labelKey: 'experimental.nodes_catalog_viewer',
        types: ['viewer'],
    },
    {
        category: 'output',
        labelKey: 'experimental.nodes_catalog_output',
        types: ['export-blocks', 'export-voxels', 'export-mesh'],
    },
];

export function isValidExperimentalNodeType(value: unknown): value is TExperimentalNodeType {
    return typeof value === 'string' && value in EXPERIMENTAL_NODE_DEFINITIONS;
}

export function createEmptyNodeGraph(): IExperimentalNodeGraphState {
    return {
        nodes: [],
        edges: [],
        nextNodeSeq: 1,
        view: createDefaultNodeGraphView(),
    };
}

function cloneNodeGraph(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphState {
    return {
        nodes: graph.nodes.map((n) => ({
            ...n,
            ...(n.settings ? { settings: cloneNodeSettings(n.settings) } : {}),
        })),
        edges: graph.edges.map((e) => ({ ...e })),
        nextNodeSeq: graph.nextNodeSeq,
        view: sanitizeNodeGraphView(graph.view),
    };
}

export function getNodeSettings<T extends TExperimentalNodeSettings>(
    node: IExperimentalGraphNode,
): T {
    if (node.settings) {
        return node.settings as T;
    }
    return createDefaultNodeSettings(node.type) as T;
}

export function addGraphNode(
    graph: IExperimentalNodeGraphState,
    type: TExperimentalNodeType,
    x?: number,
    y?: number,
): { graph: IExperimentalNodeGraphState; nodeId: string } {
    const next = cloneNodeGraph(graph);
    const seq = next.nextNodeSeq++;
    const nodeId = `exp-node-${seq}`;
    const def = EXPERIMENTAL_NODE_DEFINITIONS[type];
    const indexOffset = (next.nodes.length % 8) * 28;
    const colOffset = Math.floor(next.nodes.length / 8) * 250;
    const posX = Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(x ?? (48 + colOffset + indexOffset))));
    const posY = Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(y ?? (40 + indexOffset))));
    const defaultSettings = createDefaultNodeSettings(type);

    const node: IExperimentalGraphNode = {
        id: nodeId,
        type,
        x: posX,
        y: posY,
        ...(def.defaultExportFormat ? { exportFormat: def.defaultExportFormat } : {}),
        ...(defaultSettings ? { settings: defaultSettings } : {}),
    };
    next.nodes.push(node);
    return { graph: next, nodeId };
}

export function moveGraphNode(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    x: number,
    y: number,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes[idx].x = Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(x)));
    next.nodes[idx].y = Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(y)));
    return next;
}

export function updateGraphNodeSettings(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    patch: Record<string, unknown>,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const node = graph.nodes[idx];
    const current = node.settings ?? createDefaultNodeSettings(node.type);
    if (!current) {
        return graph;
    }
    const merged = sanitizeNodeSettings(node.type, {
        ...(current as unknown as Record<string, unknown>),
        ...patch,
    });
    if (!merged) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes[idx].settings = merged;
    return next;
}

export function setGraphNodeExportFormat(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    format: string,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const node = graph.nodes[idx];
    const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
    if (!def.exportFormats || !def.exportFormats.some((opt) => opt.value === format)) {
        return graph;
    }
    if (node.exportFormat === format) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes[idx].exportFormat = format;
    return next;
}

export function setGraphNodeTargetCamera(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    targetCameraPanelId: string | undefined,
): IExperimentalNodeGraphState {
    const idx = graph.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1) {
        return graph;
    }
    const node = graph.nodes[idx];
    if (node.type !== 'viewer') {
        return graph;
    }
    const normalized = typeof targetCameraPanelId === 'string' && targetCameraPanelId.trim().length > 0 ?
        targetCameraPanelId.trim() :
        undefined;
    if (node.targetCameraPanelId === normalized) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    if (normalized) {
        next.nodes[idx].targetCameraPanelId = normalized;
    } else {
        delete next.nodes[idx].targetCameraPanelId;
    }
    return next;
}

export function removeGraphNode(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
): IExperimentalNodeGraphState {
    if (!graph.nodes.some((n) => n.id === nodeId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.nodes = next.nodes.filter((n) => n.id !== nodeId);
    next.edges = next.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId);
    return pruneIncompatibleEdges(next);
}

const ALL_CONCRETE_TYPES: readonly TConcreteNodeDataType[] = ['mesh', 'voxels', 'blocks'];

export function getSocketAcceptedTypes(spec: INodeSocketSpec): readonly TConcreteNodeDataType[] {
    if (spec.acceptedTypes && spec.acceptedTypes.length > 0) {
        return spec.acceptedTypes;
    }
    if (spec.dataType === 'any') {
        return ALL_CONCRETE_TYPES;
    }
    return [spec.dataType];
}

export function resolveNodeOutputAcceptedTypes(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    socketId: string = 'out',
    visited: Set<string> = new Set(),
): readonly TConcreteNodeDataType[] {
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) return [];
    const spec = EXPERIMENTAL_NODE_DEFINITIONS[node.type].outputs.find((s) => s.id === socketId);
    if (!spec) return [];
    if (spec.dataType !== 'any') {
        return [spec.dataType];
    }
    if (visited.has(nodeId)) {
        return getSocketAcceptedTypes(spec);
    }
    visited.add(nodeId);
    const inEdge = graph.edges.find((e) => e.toNodeId === nodeId && e.toSocketId === 'in');
    if (inEdge) {
        const upstreamTypes = resolveNodeOutputAcceptedTypes(graph, inEdge.fromNodeId, inEdge.fromSocketId, visited);
        const allowed = getSocketAcceptedTypes(spec);
        const intersection = upstreamTypes.filter((t) => allowed.includes(t));
        if (intersection.length > 0) {
            return intersection;
        }
    }
    return getSocketAcceptedTypes(spec);
}

export function resolveNodeOutputDataType(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    socketId: string = 'out',
): TNodeSocketDataType {
    const accepted = resolveNodeOutputAcceptedTypes(graph, nodeId, socketId);
    return accepted.length === 1 ? accepted[0] : 'any';
}

export function resolveNodeInputDataType(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    socketId: string = 'in',
): TNodeSocketDataType {
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node) return 'any';
    const spec = EXPERIMENTAL_NODE_DEFINITIONS[node.type].inputs.find((s) => s.id === socketId);
    if (!spec) return 'any';
    if (spec.dataType !== 'any') {
        return spec.dataType;
    }
    const edge = graph.edges.find((e) => e.toNodeId === nodeId && e.toSocketId === socketId);
    if (!edge) {
        return 'any';
    }
    return resolveNodeOutputDataType(graph, edge.fromNodeId, edge.fromSocketId);
}

export function isSocketDataTypeCompatible(
    outputType: TNodeSocketDataType,
    inputType: TNodeSocketDataType,
    outputAcceptedTypes?: readonly TConcreteNodeDataType[],
    inputAcceptedTypes?: readonly TConcreteNodeDataType[],
): boolean {
    const outSet = outputType !== 'any' ?
        [outputType] :
        (outputAcceptedTypes ?? ALL_CONCRETE_TYPES);
    const inSet = inputType !== 'any' ?
        [inputType] :
        (inputAcceptedTypes ?? ALL_CONCRETE_TYPES);

    if (outputType !== 'any' && inputType !== 'any') {
        return outputType === inputType;
    }
    if (outputType !== 'any') {
        return inSet.includes(outputType);
    }
    if (inputType !== 'any') {
        // An unresolved polymorphic output can connect to a strict concrete input only if compatible
        // and we check concrete overlap when dragging/connecting; disallow ambiguous multi-type 'any' into strict
        // exporter ONLY when no intersection exists, allow when outSet intersects inSet.
        return outSet.includes(inputType);
    }
    return outSet.some((t) => inSet.includes(t));
}

export function wouldCreateGraphCycle(
    graph: IExperimentalNodeGraphState,
    fromNodeId: string,
    toNodeId: string,
): boolean {
    if (fromNodeId === toNodeId) {
        return true;
    }
    // Check if fromNodeId already depends on toNodeId (walking upstream from fromNodeId)
    const stack: string[] = [fromNodeId];
    const visited = new Set<string>();
    while (stack.length > 0) {
        const cur = stack.pop()!;
        if (cur === toNodeId) {
            return true;
        }
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (let i = 0; i < graph.edges.length; ++i) {
            const edge = graph.edges[i];
            if (edge.toNodeId === cur && !visited.has(edge.fromNodeId)) {
                stack.push(edge.fromNodeId);
            }
        }
    }
    return false;
}

export function canConnectGraphSockets(
    graph: IExperimentalNodeGraphState,
    fromNodeId: string,
    fromSocketId: string,
    toNodeId: string,
    toSocketId: string,
): boolean {
    if (wouldCreateGraphCycle(graph, fromNodeId, toNodeId)) {
        return false;
    }
    const fromNode = graph.nodes.find((n) => n.id === fromNodeId);
    const toNode = graph.nodes.find((n) => n.id === toNodeId);
    if (!fromNode || !toNode) {
        return false;
    }
    const fromSpec = EXPERIMENTAL_NODE_DEFINITIONS[fromNode.type].outputs.find((s) => s.id === fromSocketId);
    const toSpec = EXPERIMENTAL_NODE_DEFINITIONS[toNode.type].inputs.find((s) => s.id === toSocketId);
    if (!fromSpec || !toSpec) {
        return false;
    }
    const resolvedOut = resolveNodeOutputDataType(graph, fromNodeId, fromSocketId);
    const resolvedOutSet = resolveNodeOutputAcceptedTypes(graph, fromNodeId, fromSocketId);
    const toSet = getSocketAcceptedTypes(toSpec);

    if (resolvedOut === 'any' && toSpec.dataType !== 'any') {
        // Strict concrete sinks (like exporters / voxelise / assign-blocks) require concrete or unambiguous upstream
        return false;
    }
    return isSocketDataTypeCompatible(resolvedOut, toSpec.dataType, resolvedOutSet, toSet);
}

function pruneIncompatibleEdges(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphState {
    let changed = true;
    while (changed) {
        changed = false;
        const kept: IExperimentalGraphEdge[] = [];
        for (let i = 0; i < graph.edges.length; ++i) {
            const edge = graph.edges[i];
            const fromNode = graph.nodes.find((n) => n.id === edge.fromNodeId);
            const toNode = graph.nodes.find((n) => n.id === edge.toNodeId);
            if (!fromNode || !toNode) {
                changed = true;
                continue;
            }
            const fromSpec = EXPERIMENTAL_NODE_DEFINITIONS[fromNode.type].outputs.find((s) => s.id === edge.fromSocketId);
            const toSpec = EXPERIMENTAL_NODE_DEFINITIONS[toNode.type].inputs.find((s) => s.id === edge.toSocketId);
            if (!fromSpec || !toSpec) {
                changed = true;
                continue;
            }
            const resolvedOut = resolveNodeOutputDataType(graph, edge.fromNodeId, edge.fromSocketId);
            const resolvedOutSet = resolveNodeOutputAcceptedTypes(graph, edge.fromNodeId, edge.fromSocketId);
            const toSet = getSocketAcceptedTypes(toSpec);
            const ok = (resolvedOut !== 'any' || toSpec.dataType === 'any') &&
                isSocketDataTypeCompatible(resolvedOut, toSpec.dataType, resolvedOutSet, toSet);
            if (ok) {
                kept.push(edge);
            } else {
                changed = true;
            }
        }
        if (changed) {
            graph.edges = kept;
        }
    }
    return graph;
}

export function connectGraphSockets(
    graph: IExperimentalNodeGraphState,
    fromNodeId: string,
    fromSocketId: string,
    toNodeId: string,
    toSocketId: string,
): IExperimentalNodeGraphState {
    if (!canConnectGraphSockets(graph, fromNodeId, fromSocketId, toNodeId, toSocketId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    // An input socket accepts one active upstream source at a time.
    next.edges = next.edges.filter((e) => !(e.toNodeId === toNodeId && e.toSocketId === toSocketId));
    next.edges.push({
        id: `edge-${fromNodeId}:${fromSocketId}->${toNodeId}:${toSocketId}`,
        fromNodeId,
        fromSocketId,
        toNodeId,
        toSocketId,
    });
    return pruneIncompatibleEdges(next);
}

export function disconnectGraphEdge(
    graph: IExperimentalNodeGraphState,
    edgeId: string,
): IExperimentalNodeGraphState {
    if (!graph.edges.some((e) => e.id === edgeId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.edges = next.edges.filter((e) => e.id !== edgeId);
    return pruneIncompatibleEdges(next);
}

export function disconnectInputSocket(
    graph: IExperimentalNodeGraphState,
    nodeId: string,
    socketId: string,
): IExperimentalNodeGraphState {
    if (!graph.edges.some((e) => e.toNodeId === nodeId && e.toSocketId === socketId)) {
        return graph;
    }
    const next = cloneNodeGraph(graph);
    next.edges = next.edges.filter((e) => !(e.toNodeId === nodeId && e.toSocketId === socketId));
    return pruneIncompatibleEdges(next);
}

export function getConnectedSourceForInput(
    graph: IExperimentalNodeGraphState,
    toNodeId: string,
    toSocketId: string = 'in',
): { edge: IExperimentalGraphEdge; sourceNode: IExperimentalGraphNode; sourceType: TConcreteNodeDataType } | null {
    const edge = graph.edges.find((e) => e.toNodeId === toNodeId && e.toSocketId === toSocketId);
    if (!edge) {
        return null;
    }
    const sourceNode = graph.nodes.find((n) => n.id === edge.fromNodeId);
    if (!sourceNode) {
        return null;
    }
    const resolvedType = resolveNodeOutputDataType(graph, edge.fromNodeId, edge.fromSocketId);
    if (resolvedType === 'any') {
        return null;
    }
    return {
        edge,
        sourceNode,
        sourceType: resolvedType,
    };
}

export function getTopologicalNodeOrder(graph: IExperimentalNodeGraphState): IExperimentalGraphNode[] {
    const inDegree = new Map<string, number>();
    const outgoing = new Map<string, string[]>();
    const nodeById = new Map<string, IExperimentalGraphNode>();

    for (let i = 0; i < graph.nodes.length; ++i) {
        const n = graph.nodes[i];
        nodeById.set(n.id, n);
        inDegree.set(n.id, 0);
        outgoing.set(n.id, []);
    }

    for (let i = 0; i < graph.edges.length; ++i) {
        const e = graph.edges[i];
        if (!nodeById.has(e.fromNodeId) || !nodeById.has(e.toNodeId)) continue;
        inDegree.set(e.toNodeId, (inDegree.get(e.toNodeId) ?? 0) + 1);
        outgoing.get(e.fromNodeId)!.push(e.toNodeId);
    }

    const queue: IExperimentalGraphNode[] = [];
    for (let i = 0; i < graph.nodes.length; ++i) {
        const n = graph.nodes[i];
        if ((inDegree.get(n.id) ?? 0) === 0) {
            queue.push(n);
        }
    }

    const ordered: IExperimentalGraphNode[] = [];
    while (queue.length > 0) {
        const cur = queue.shift()!;
        ordered.push(cur);
        const children = outgoing.get(cur.id) ?? [];
        for (let i = 0; i < children.length; ++i) {
            const cid = children[i];
            const nextDeg = (inDegree.get(cid) ?? 1) - 1;
            inDegree.set(cid, nextDeg);
            if (nextDeg === 0) {
                const cNode = nodeById.get(cid);
                if (cNode) queue.push(cNode);
            }
        }
    }

    if (ordered.length < graph.nodes.length) {
        const seen = new Set(ordered.map((n) => n.id));
        for (let i = 0; i < graph.nodes.length; ++i) {
            if (!seen.has(graph.nodes[i].id)) {
                ordered.push(graph.nodes[i]);
            }
        }
    }

    return ordered;
}

export function serializeNodeGraph(graph: IExperimentalNodeGraphState): IExperimentalNodeGraphState {
    return cloneNodeGraph(graph);
}

export function deserializeNodeGraph(raw: unknown): IExperimentalNodeGraphState {
    if (!raw || typeof raw !== 'object') {
        return createEmptyNodeGraph();
    }
    const obj = raw as Record<string, unknown>;
    const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
    const nodes: IExperimentalGraphNode[] = [];
    const seenNodeIds = new Set<string>();
    let maxSeq = 0;

    for (let i = 0; i < rawNodes.length; ++i) {
        const entry = rawNodes[i];
        if (!entry || typeof entry !== 'object') continue;
        const r = entry as Record<string, unknown>;
        if (typeof r.id !== 'string' || !r.id || seenNodeIds.has(r.id)) continue;
        if (!isValidExperimentalNodeType(r.type)) continue;

        seenNodeIds.add(r.id);
        const seqMatch = /^exp-node-(\d+)$/.exec(r.id);
        if (seqMatch) {
            maxSeq = Math.max(maxSeq, parseInt(seqMatch[1], 10));
        }

        const def = EXPERIMENTAL_NODE_DEFINITIONS[r.type];
        const x = typeof r.x === 'number' && Number.isFinite(r.x) ?
            Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(r.x))) :
            48;
        const y = typeof r.y === 'number' && Number.isFinite(r.y) ?
            Math.max(NODE_GRAPH_MIN_COORD, Math.min(NODE_GRAPH_MAX_COORD, Math.round(r.y))) :
            40;

        let exportFormat = def.defaultExportFormat;
        if (typeof r.exportFormat === 'string' && def.exportFormats?.some((f) => f.value === r.exportFormat)) {
            exportFormat = r.exportFormat;
        }
        const targetCameraPanelId = r.type === 'viewer' &&
            typeof r.targetCameraPanelId === 'string' &&
            r.targetCameraPanelId.trim().length > 0 ?
            r.targetCameraPanelId.trim() :
            undefined;
        const settings = sanitizeNodeSettings(r.type, r.settings);

        nodes.push({
            id: r.id,
            type: r.type,
            x,
            y,
            ...(exportFormat ? { exportFormat } : {}),
            ...(targetCameraPanelId ? { targetCameraPanelId } : {}),
            ...(settings ? { settings } : {}),
        });
    }

    const baseGraph: IExperimentalNodeGraphState = {
        nodes,
        edges: [],
        nextNodeSeq: typeof obj.nextNodeSeq === 'number' && Number.isFinite(obj.nextNodeSeq) ?
            Math.max(maxSeq + 1, Math.floor(obj.nextNodeSeq)) :
            maxSeq + 1,
        view: sanitizeNodeGraphView(obj.view),
    };

    const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
    let resolved = baseGraph;
    for (let i = 0; i < rawEdges.length; ++i) {
        const entry = rawEdges[i];
        if (!entry || typeof entry !== 'object') continue;
        const r = entry as Record<string, unknown>;
        if (
            typeof r.fromNodeId !== 'string' ||
            typeof r.fromSocketId !== 'string' ||
            typeof r.toNodeId !== 'string' ||
            typeof r.toSocketId !== 'string'
        ) {
            continue;
        }
        resolved = connectGraphSockets(resolved, r.fromNodeId, r.fromSocketId, r.toNodeId, r.toSocketId);
    }

    return resolved;
}

export interface INodeRuntimeMeta {
    hasData: boolean;
    version: number;
    kind?: TConcreteNodeDataType;
    cacheKey?: string;
}

export interface INodeRunReadiness {
    hasExecuteButton: boolean;
    hasConnectedInputs: boolean;
    hasReadyUpstreamData: boolean;
    canRun: boolean;
    isStale: boolean;
    expectedCacheKey: string | null;
}

export function nodeHasExecuteButton(type: TExperimentalNodeType): boolean {
    const def = EXPERIMENTAL_NODE_DEFINITIONS[type];
    return def.category === 'process' || def.category === 'analysis';
}

function isInputSocketReady(
    graph: IExperimentalNodeGraphState,
    node: IExperimentalGraphNode,
    spec: INodeSocketSpec,
    runtimeMetaByNodeId: ReadonlyMap<string, INodeRuntimeMeta>,
): { connected: boolean; ready: boolean; sourceNodeId?: string; meta?: INodeRuntimeMeta } {
    const src = getConnectedSourceForInput(graph, node.id, spec.id);
    if (!src) {
        return { connected: false, ready: false };
    }
    const meta = runtimeMetaByNodeId.get(src.sourceNode.id);
    if (!meta || !meta.hasData) {
        return { connected: true, ready: false, sourceNodeId: src.sourceNode.id, meta };
    }
    const accepted = getSocketAcceptedTypes(spec);
    if (meta.kind && !accepted.includes(meta.kind)) {
        return { connected: true, ready: false, sourceNodeId: src.sourceNode.id, meta };
    }
    return { connected: true, ready: true, sourceNodeId: src.sourceNode.id, meta };
}

export function computeNodeCacheKey(
    graph: IExperimentalNodeGraphState,
    node: IExperimentalGraphNode,
    runtimeMetaByNodeId: ReadonlyMap<string, INodeRuntimeMeta>,
): string | null {
    if (!nodeHasExecuteButton(node.type)) {
        return null;
    }

    if (node.type === 'block-diagram') {
        const def = EXPERIMENTAL_NODE_DEFINITIONS['block-diagram'];
        const blocksSpec = def.inputs[0];
        const voxelsSpec = def.inputs[1];
        const blocksIn = isInputSocketReady(graph, node, blocksSpec, runtimeMetaByNodeId);
        if (!blocksIn.connected || !blocksIn.ready || !blocksIn.sourceNodeId || !blocksIn.meta) {
            return null;
        }
        const voxelsIn = isInputSocketReady(graph, node, voxelsSpec, runtimeMetaByNodeId);
        if (voxelsIn.connected && !voxelsIn.ready) {
            return null;
        }
        const vKey = voxelsIn.connected && voxelsIn.sourceNodeId && voxelsIn.meta ?
            `${voxelsIn.sourceNodeId}:${voxelsIn.meta.version}` :
            'none';
        const settings = getNodeSettings<IBlockDiagramNodeSettings>(node);
        return `diagram|${blocksIn.sourceNodeId}:${blocksIn.meta.version}|${vKey}|${JSON.stringify(settings)}`;
    }

    const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
    const inSpec = def.inputs[0];
    if (!inSpec) {
        return null;
    }
    const inputState = isInputSocketReady(graph, node, inSpec, runtimeMetaByNodeId);
    if (!inputState.connected || !inputState.ready || !inputState.sourceNodeId || !inputState.meta) {
        return null;
    }
    const srcKey = `${inputState.sourceNodeId}:${inputState.meta.version}`;

    switch (node.type) {
        case 'voxelise': {
            const settings = getNodeSettings<IVoxeliseNodeSettings>(node);
            return `voxelise|${srcKey}|${JSON.stringify({ ...settings, advancedOpen: false })}`;
        }
        case 'voxel-rotate': {
            const settings = getNodeSettings<IVoxelRotateNodeSettings>(node);
            return `rotate|${srcKey}|${JSON.stringify(settings)}`;
        }
        case 'assign-blocks': {
            const settings = getNodeSettings<IAssignBlocksNodeSettings>(node);
            return `assign|${srcKey}|${JSON.stringify({ ...settings, advancedOpen: false })}`;
        }
        case 'monochrome': {
            const settings = getNodeSettings<IMonochromeNodeSettings>(node);
            return `mono|${srcKey}|${inputState.meta.kind ?? ''}|${JSON.stringify(settings)}`;
        }
        case 'delight': {
            const settings = getNodeSettings<IDelightNodeSettings>(node);
            return `delight|${srcKey}|${inputState.meta.kind ?? ''}|${JSON.stringify(settings)}`;
        }
        case 'scene-lights': {
            const settings = getNodeSettings<ISceneLightsNodeSettings>(node);
            return `lights|${srcKey}|${inputState.meta.kind ?? ''}|${JSON.stringify(settings.lights)}`;
        }
        default:
            return null;
    }
}

export function evaluateNodeRunReadiness(
    graph: IExperimentalNodeGraphState,
    node: IExperimentalGraphNode,
    runtimeMetaByNodeId: ReadonlyMap<string, INodeRuntimeMeta>,
): INodeRunReadiness {
    const hasBtn = nodeHasExecuteButton(node.type);
    if (!hasBtn) {
        return {
            hasExecuteButton: false,
            hasConnectedInputs: false,
            hasReadyUpstreamData: false,
            canRun: false,
            isStale: false,
            expectedCacheKey: null,
        };
    }

    const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
    let hasConnectedInputs = true;
    let hasReadyUpstreamData = true;
    for (let i = 0; i < def.inputs.length; ++i) {
        const spec = def.inputs[i];
        const st = isInputSocketReady(graph, node, spec, runtimeMetaByNodeId);
        if (!spec.optional && !st.connected) {
            hasConnectedInputs = false;
            hasReadyUpstreamData = false;
            break;
        }
        if (st.connected && !st.ready) {
            hasReadyUpstreamData = false;
        }
    }

    const expectedCacheKey = (hasConnectedInputs && hasReadyUpstreamData) ?
        computeNodeCacheKey(graph, node, runtimeMetaByNodeId) :
        null;
    const canRun = expectedCacheKey !== null;
    const curMeta = runtimeMetaByNodeId.get(node.id);
    const isStale = canRun && (!curMeta?.hasData || curMeta.cacheKey !== expectedCacheKey);

    return {
        hasExecuteButton: true,
        hasConnectedInputs,
        hasReadyUpstreamData,
        canRun,
        isStale,
        expectedCacheKey,
    };
}

export function pruneInvalidRuntimeIds(
    graph: IExperimentalNodeGraphState,
    runtimeMetaByNodeId: ReadonlyMap<string, INodeRuntimeMeta>,
): Set<string> {
    const valid = new Map<string, INodeRuntimeMeta>();
    runtimeMetaByNodeId.forEach((meta, id) => {
        valid.set(id, meta);
    });

    const ordered = getTopologicalNodeOrder(graph);
    for (let i = 0; i < ordered.length; ++i) {
        const node = ordered[i];
        if (!nodeHasExecuteButton(node.type)) {
            continue;
        }
        const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
        let keep = true;
        for (let j = 0; j < def.inputs.length; ++j) {
            const spec = def.inputs[j];
            if (spec.optional) {
                continue;
            }
            const st = isInputSocketReady(graph, node, spec, valid);
            if (!st.connected || !st.ready) {
                keep = false;
                break;
            }
        }
        if (!keep) {
            valid.delete(node.id);
        }
    }

    return new Set(valid.keys());
}

