import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import { Atlas } from './atlas';
import { BlockInfo } from './block_atlas';
import { BlockMesh } from './block_mesh';
import { evaluateBlockColorChartMatch } from './color_chart_helpers';
import { RGBA, RGBAUtil } from './colour';
import { AppConfig } from './config';
import {
    IAssignBlocksNodeSettings,
    IBlockDiagramNodeSettings,
    IDelightNodeSettings,
    IMonochromeNodeSettings,
    ISceneLightsNodeSettings,
    IVoxeliseNodeSettings,
    IVoxelRotateNodeSettings,
} from './experimental_node_graph';
import { MaterialType, Mesh, SolidMaterial, TexturedMaterial } from './mesh';
import {
    applyMonochromeToneCurve,
    evaluateVoxelMonochromeWhite,
    getMonochromePatternDescriptor,
    hashVoxelCoord3D,
    IMonochromeAssignSnapshot,
    loadCustomMonochromePatterns,
    samplePatternThresholdNormalized,
} from './monochrome_patterns';
import {
    coercePresetForAlgorithm,
    getBuiltinPresetBlocks,
    getPresetFlammabilityFilter,
    normalizeBlockName,
    TBuiltinPalettePresetId,
} from './palette_presets';
import {
    clampDelightBrightness,
    computeVoxelOutwardNormalFromCardinals,
    delightRgb,
    evaluateCpuSceneLightingForVoxel,
    ISceneLight,
    IVec3Like,
} from './scene_lights';
import { AppUtil, ColourSpace } from './util';
import { VoxelMesh } from './voxel_mesh';
import { VoxeliserFactory } from './voxelisers/voxelisers';
import { AssignParams, VoxeliseParams } from './worker_types';

export interface IBlockDiagramBlockStat {
    name: string;
    count: number;
    pct: number;
    hexColour: string;
}

export interface IBlockDiagramShiftStat {
    blockName: string;
    voxelPos: [number, number, number];
    sourceHex: string;
    blockHex: string;
    deltaE00: number;
    rawScore: number;
}

export interface IBlockDiagramMetrics {
    totalBlocks: number;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    poorCount: number;
    avgDeltaE00: number;
    maxDeltaE00: number;
    comparedAgainstExternalVoxels: boolean;
    topBlocks: IBlockDiagramBlockStat[];
    worstShifts: IBlockDiagramShiftStat[];
}

export interface IBlockDiagramResult {
    heatmapBlocks: BlockMesh;
    metrics: IBlockDiagramMetrics;
}

function clamp01(v: number): number {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function resolveMonoSnapshot(settings: IMonochromeNodeSettings): IMonochromeAssignSnapshot {
    const customPatterns = loadCustomMonochromePatterns();
    const desc = getMonochromePatternDescriptor(settings.patternId, customPatterns);
    return {
        patternId: settings.patternId,
        scale: settings.scale,
        rotationDeg: settings.rotationDeg,
        contrast: settings.contrast,
        brightness: settings.brightness,
        projection: settings.projection,
        patternBytes: Array.from(desc.bytes),
        patternSize: desc.size,
        patternNearest: desc.nearest,
        patternDefaultTilePx: desc.defaultTilePx,
        use3DNoise: desc.use3DNoise,
    };
}

export function executeVoxeliseNode(
    mesh: Mesh,
    settings: IVoxeliseNodeSettings,
): VoxelMesh {
    const mods = mesh.experimentalModifiers;
    const delightEnabled = Boolean(mods?.delight?.enabled);
    const delightBrightness = clampDelightBrightness(mods?.delight?.brightness ?? 0);
    const activeLights = (mods?.sceneLights ?? []).filter((l) => l.enabled && l.intensity > 0.001);

    const params: VoxeliseParams.Input = {
        voxeliser: settings.voxeliser,
        constraintAxis: settings.constraintAxis,
        size: settings.size,
        enableAmbientOcclusion: settings.enableAmbientOcclusion,
        useMultisampleColouring: settings.useMultisampleColouring,
        voxelOverlapRule: settings.voxelOverlapRule,
        surfaceRadius: settings.surfaceRadius,
        coverageThreshold: settings.coverageThreshold,
        ...((delightEnabled || activeLights.length > 0) ? {
            sceneLighting: {
                delightMode: delightEnabled,
                delightBrightness,
                lights: activeLights,
            },
        } : {}),
    };

    const voxeliser = VoxeliserFactory.GetVoxeliser(settings.voxeliser);
    let out = voxeliser.voxelise(mesh, params);

    if (settings.hollow) {
        out.hollow(settings.wallThickness);
    }
    if (settings.removeFloatingIslands) {
        out.removeFloatingIslands(settings.minIslandSize);
    }
    if (settings.morphMode !== 'none') {
        out.applyMorphology(settings.morphMode, settings.morphPasses);
    }
    if (settings.voxelMirror !== 'none') {
        out.mirrorVoxels(settings.voxelMirror);
    }
    if (settings.addBasePlinth) {
        out.addBasePlinth({
            thickness: settings.plinthThickness,
            radius: settings.plinthRadius,
            embed: settings.plinthEmbed,
        });
    }
    if (settings.enableAmbientOcclusion) {
        out.calculateNeighbours();
    }

    if (mods?.monochrome && mods.monochrome.mode !== 'off') {
        out = executeMonochromeOnVoxels(out, {
            ...mods.monochrome,
            darkBlock: 'minecraft:black_concrete',
            lightBlock: 'minecraft:white_concrete',
        });
    }

    return out;
}

export function executeVoxelRotateNode(
    voxelMesh: VoxelMesh,
    settings: IVoxelRotateNodeSettings,
): VoxelMesh {
    const cloned = voxelMesh.clone();
    if (settings.rotX !== 0 || settings.rotY !== 0 || settings.rotZ !== 0) {
        cloned.rotate(
            { x: settings.rotX, y: settings.rotY, z: settings.rotZ },
            { algorithm: settings.algorithm, closeHoles: settings.closeHoles },
        );
    }
    if (cloned.isAmbientOcclusionEnabled()) {
        cloned.calculateNeighbours();
    }
    return cloned;
}

function resolveBlockPaletteForAssign(settings: IAssignBlocksNodeSettings): string[] {
    if (settings.blockSelectionAlgorithm === 'dichrome') {
        const dark = normalizeBlockName(settings.dichromeDarkBlock) || 'minecraft:black_concrete';
        const light = normalizeBlockName(settings.dichromeLightBlock) || 'minecraft:white_concrete';
        return dark === light ? [dark, 'minecraft:white_concrete'] : [dark, light];
    }
    const coercedPreset = coercePresetForAlgorithm(
        settings.palettePreset,
        settings.blockSelectionAlgorithm === 'slab-stair',
    ) as TBuiltinPalettePresetId;
    const presetBlocks = getBuiltinPresetBlocks(coercedPreset);
    if (settings.blockSelectionAlgorithm === 'polychrome' && presetBlocks.length < 2) {
        return ['minecraft:black_concrete', 'minecraft:stone', 'minecraft:white_concrete'];
    }
    return presetBlocks.length > 0 ? presetBlocks : getBuiltinPresetBlocks('all');
}

export function executeAssignBlocksNode(
    voxelMesh: VoxelMesh,
    settings: IAssignBlocksNodeSettings,
): BlockMesh {
    const hasSubVoxels = voxelMesh.hasSubVoxelData();
    const isSlabStair = settings.blockSelectionAlgorithm === 'slab-stair';
    if (hasSubVoxels !== isSlabStair) {
        throw new Error(
            isSlabStair ?
                'Slab/stair block selection requires the slab-stair voxeliser.' :
                'Slab/stair voxel meshes only support the slab-stair block selection algorithm.',
        );
    }

    const palette = resolveBlockPaletteForAssign(settings);
    const isMultiBlockWeighted =
        settings.blockSelectionAlgorithm === 'dichrome' ||
        settings.blockSelectionAlgorithm === 'polychrome';
    const resolution = Math.pow(2, Math.max(1, Math.min(8, Math.round(settings.colourAccuracy))));

    const params: AssignParams.Input = {
        textureAtlas: 'vanilla',
        blockPalette: palette,
        blockSelectionAlgorithm: settings.blockSelectionAlgorithm,
        dichromeToneBias: settings.dichromeToneBias,
        dithering: settings.dithering,
        ditheringMagnitude: settings.ditheringMagnitude,
        blockFilter: settings.blockFilter,
        blockFilterThreshold: settings.blockFilterThreshold,
        colourSpace: ColourSpace.RGB,
        fallable: isMultiBlockWeighted ? 'do-nothing' : settings.fallable,
        resolution,
        calculateLighting: settings.calculateLighting,
        lightThreshold: settings.lightThreshold,
        lightingPlacement: settings.lightingPlacement,
        lightingScope: settings.lightingScope,
        lightingLightBlock: settings.lightingLightBlock,
        contextualAveraging: settings.contextualAveraging,
        errorWeight: settings.errorWeight,
        brightnessOffset: settings.brightnessOffset,
        saturationOffset: settings.saturationOffset,
        contrastOffset: settings.contrastOffset,
        temperatureOffset: settings.temperatureOffset,
        colourStyle: settings.colourStyle,
        colourStyleStrength: settings.colourStyleStrength,
        materialFilter: settings.materialFilter,
        flammabilityFilter: getPresetFlammabilityFilter(
            coercePresetForAlgorithm(settings.palettePreset, isSlabStair),
        ),
        maxBlockTypes: settings.maxBlockTypes,
    };

    const blockMesh = BlockMesh.createFromVoxelMesh(voxelMesh, params);
    blockMesh.experimentalHasLighting = Boolean(settings.calculateLighting);
    return blockMesh;
}

export function executeDelightNode(
    input: Mesh | VoxelMesh,
    settings: IDelightNodeSettings,
): Mesh | VoxelMesh {
    const brightness = clampDelightBrightness(settings.brightness);
    if (input instanceof Mesh) {
        const clone = input.cloneShallow();
        clone.experimentalModifiers = {
            ...(clone.experimentalModifiers ?? {}),
            delight: {
                enabled: settings.enabled,
                brightness,
            },
        };
        return clone;
    }

    const clone = input.clone();
    if (!settings.enabled) {
        return clone;
    }
    const voxels = clone.getVoxels();
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        const [r, g, b] = delightRgb(v.colour.r, v.colour.g, v.colour.b, brightness);
        v.colour = { r, g, b, a: v.colour.a };
        v.dichromeValue = -1;
    }
    return clone;
}

/**
 * 3D DDA shadow raycaster through an opaque voxel occupancy grid.
 */
function isVoxelShadowRayBlocked(
    voxelMesh: VoxelMesh,
    gridOffset: IVec3Like,
    voxelSize: number,
    originWorld: IVec3Like,
    dirUnit: IVec3Like,
    maxDistWorld: number,
    originVoxel: IVec3Like,
): boolean {
    const safeVoxelSize = Math.max(1e-5, voxelSize);
    const invVoxelSize = 1.0 / safeVoxelSize;
    const maxDistGrid = maxDistWorld * invVoxelSize;
    const bounds = voxelMesh.getBounds();
    const minX = bounds.min.x - 1;
    const maxX = bounds.max.x + 1;
    const minY = bounds.min.y - 1;
    const maxY = bounds.max.y + 1;
    const minZ = bounds.min.z - 1;
    const maxZ = bounds.max.z + 1;

    const ox = originWorld.x * invVoxelSize - gridOffset.x;
    const oy = originWorld.y * invVoxelSize - gridOffset.y;
    const oz = originWorld.z * invVoxelSize - gridOffset.z;

    let gx = Math.round(ox);
    let gy = Math.round(oy);
    let gz = Math.round(oz);

    const dx = dirUnit.x;
    const dy = dirUnit.y;
    const dz = dirUnit.z;

    const stepX = dx > 1e-8 ? 1 : (dx < -1e-8 ? -1 : 0);
    const stepY = dy > 1e-8 ? 1 : (dy < -1e-8 ? -1 : 0);
    const stepZ = dz > 1e-8 ? 1 : (dz < -1e-8 ? -1 : 0);

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX = stepX > 0 ? ((gx + 0.5 - ox) * tDeltaX) : (stepX < 0 ? ((ox - (gx - 0.5)) * tDeltaX) : Infinity);
    let tMaxY = stepY > 0 ? ((gy + 0.5 - oy) * tDeltaY) : (stepY < 0 ? ((oy - (gy - 0.5)) * tDeltaY) : Infinity);
    let tMaxZ = stepZ > 0 ? ((gz + 0.5 - oz) * tDeltaZ) : (stepZ < 0 ? ((oz - (gz - 0.5)) * tDeltaZ) : Infinity);

    const origX = Math.round(originVoxel.x);
    const origY = Math.round(originVoxel.y);
    const origZ = Math.round(originVoxel.z);

    const maxSteps = 512;
    let t = 0;
    for (let step = 0; step < maxSteps; ++step) {
        if (t > maxDistGrid) {
            return false;
        }
        if (gx < minX || gx > maxX || gy < minY || gy > maxY || gz < minZ || gz > maxZ) {
            if (step > 4) {
                return false;
            }
        } else if (
            !(gx === origX && gy === origY && gz === origZ) &&
            voxelMesh.isOpaqueVoxelAtCoords(gx, gy, gz)
        ) {
            return true;
        }

        if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
            t = tMaxX;
            tMaxX += tDeltaX;
            gx += stepX;
        } else if (tMaxY <= tMaxZ) {
            t = tMaxY;
            tMaxY += tDeltaY;
            gy += stepY;
        } else {
            t = tMaxZ;
            tMaxZ += tDeltaZ;
            gz += stepZ;
        }
    }
    return false;
}

export function executeSceneLightsNode(
    input: Mesh | VoxelMesh,
    settings: ISceneLightsNodeSettings,
): Mesh | VoxelMesh {
    const lightsCopy: ISceneLight[] = settings.lights.map((l) => ({
        ...l,
        position: { ...l.position },
        rotationDeg: { ...l.rotationDeg },
        lockedTarget: l.lockedTarget ? { ...l.lockedTarget } : null,
    }));

    if (input instanceof Mesh) {
        const clone = input.cloneShallow();
        clone.experimentalModifiers = {
            ...(clone.experimentalModifiers ?? {}),
            sceneLights: lightsCopy,
        };
        return clone;
    }

    const clone = input.clone();
    const activeLights = lightsCopy.filter((l) => l.enabled && l.intensity > 0.001);
    if (activeLights.length === 0) {
        return clone;
    }

    const bounds = clone.getBounds();
    const dims = bounds.getDimensions();
    const desiredHeight = Math.max(1, dims.y + 1);
    const voxelSize = 1.0 / desiredHeight;
    const gridOffset: IVec3Like = {
        x: dims.x % 2 === 0 ? 0 : -0.5,
        y: dims.y % 2 === 0 ? 0 : -0.5,
        z: dims.z % 2 === 0 ? 0 : -0.5,
    };

    const voxels = clone.getVoxels();
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        const px = v.position.x;
        const py = v.position.y;
        const pz = v.position.z;
        const outwardNormal = computeVoxelOutwardNormalFromCardinals(
            !clone.isOpaqueVoxelAtCoords(px + 1, py, pz),
            !clone.isOpaqueVoxelAtCoords(px - 1, py, pz),
            !clone.isOpaqueVoxelAtCoords(px, py + 1, pz),
            !clone.isOpaqueVoxelAtCoords(px, py - 1, pz),
            !clone.isOpaqueVoxelAtCoords(px, py, pz + 1),
            !clone.isOpaqueVoxelAtCoords(px, py, pz - 1),
        );
        const lit = evaluateCpuSceneLightingForVoxel({
            voxelPos: { x: px, y: py, z: pz },
            rawColour: v.colour,
            outwardNormal,
            delightMode: false,
            lights: activeLights,
            gridOffset,
            voxelSize,
            ambientOcclusionFactor: 1.0,
            isShadowRayBlocked: (originWorld, dirUnit, maxDistWorld, originVoxel) =>
                isVoxelShadowRayBlocked(clone, gridOffset, voxelSize, originWorld, dirUnit, maxDistWorld, originVoxel),
        });
        v.colour = lit;
        v.dichromeValue = -1;
    }
    return clone;
}

export function executeMonochromeOnVoxels(
    voxelMesh: VoxelMesh,
    settings: IMonochromeNodeSettings,
): VoxelMesh {
    const clone = voxelMesh.clone();
    if (settings.mode === 'off') {
        return clone;
    }

    const voxels = clone.getVoxels();
    if (settings.mode === 'grayscale') {
        for (let i = 0; i < voxels.length; ++i) {
            const v = voxels[i];
            const rawLuma = clamp01(0.2126 * v.colour.r + 0.7152 * v.colour.g + 0.0722 * v.colour.b);
            const toned = applyMonochromeToneCurve(rawLuma, settings.contrast, settings.brightness);
            v.colour = { r: toned, g: toned, b: toned, a: v.colour.a };
            v.dichromeValue = toned;
        }
        return clone;
    }

    const bounds = clone.getBounds();
    const boundsLike = {
        minX: bounds.min.x,
        minY: bounds.min.y,
        minZ: bounds.min.z,
        maxX: bounds.max.x,
        maxY: bounds.max.y,
        maxZ: bounds.max.z,
    };
    const snapshot = resolveMonoSnapshot(settings);
    for (let i = 0; i < voxels.length; ++i) {
        const v = voxels[i];
        const isWhite = evaluateVoxelMonochromeWhite(
            v.position.x,
            v.position.y,
            v.position.z,
            v.colour.r,
            v.colour.g,
            v.colour.b,
            boundsLike,
            snapshot,
        );
        const lum = isWhite ? 1.0 : 0.0;
        v.colour = { r: lum, g: lum, b: lum, a: v.colour.a };
        v.dichromeValue = lum;
    }
    return clone;
}

function resolveAtlasBlockOrFallback(atlas: Atlas, blockName: string, fallbackName: string): BlockInfo {
    const blocks = atlas.getBlocks();
    const ns = AppUtil.Text.namespaceBlock(normalizeBlockName(blockName));
    const nsFallback = AppUtil.Text.namespaceBlock(fallbackName);
    return (
        blocks.get(ns) ??
        blocks.get(nsFallback) ??
        blocks.get('minecraft:stone') ??
        (blocks.values().next().value as BlockInfo)
    );
}

export function executeMonochromeOnBlocks(
    blockMesh: BlockMesh,
    settings: IMonochromeNodeSettings,
): BlockMesh {
    if (settings.mode === 'off') {
        return blockMesh.cloneWithOverrides({});
    }

    const atlas = blockMesh.getAtlas() ?? Atlas.load('vanilla') ?? Atlas.getVanillaAtlas()!;
    const blockOverrides = new Map<number, BlockInfo>();

    if (settings.mode === 'grayscale') {
        const greyPaletteNames = getBuiltinPresetBlocks('greyscale');
        const greyEntries: Array<{ luma: number; info: BlockInfo }> = [];
        const atlasBlocks = atlas.getBlocks();
        for (const name of greyPaletteNames) {
            const ns = AppUtil.Text.namespaceBlock(name);
            const info = atlasBlocks.get(ns);
            if (info) {
                const luma = 0.2126 * info.colour.r + 0.7152 * info.colour.g + 0.0722 * info.colour.b;
                greyEntries.push({ luma, info });
            }
        }
        if (greyEntries.length === 0) {
            greyEntries.push(
                { luma: 0.08, info: resolveAtlasBlockOrFallback(atlas, 'minecraft:black_concrete', 'minecraft:stone') },
                { luma: 0.52, info: resolveAtlasBlockOrFallback(atlas, 'minecraft:stone', 'minecraft:stone') },
                { luma: 0.94, info: resolveAtlasBlockOrFallback(atlas, 'minecraft:white_concrete', 'minecraft:stone') },
            );
        }

        const blocks = blockMesh.getBlocks();
        for (let i = 0; i < blocks.length; ++i) {
            const block = blocks[i];
            const c = block.blockInfo.colour;
            const rawLuma = clamp01(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
            const targetLuma = applyMonochromeToneCurve(rawLuma, settings.contrast, settings.brightness);
            let best = greyEntries[0];
            let bestDiff = Math.abs(targetLuma - best.luma);
            for (let j = 1; j < greyEntries.length; ++j) {
                const diff = Math.abs(targetLuma - greyEntries[j].luma);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    best = greyEntries[j];
                }
            }
            blockOverrides.set(block.voxel.position.hash(), best.info);
        }
        return blockMesh.cloneWithOverrides({ blockOverrides });
    }

    const darkInfo = resolveAtlasBlockOrFallback(atlas, settings.darkBlock, 'minecraft:black_concrete');
    const lightInfo = resolveAtlasBlockOrFallback(atlas, settings.lightBlock, 'minecraft:white_concrete');
    const bounds = blockMesh.getBounds();
    const boundsLike = {
        minX: bounds.min.x,
        minY: bounds.min.y,
        minZ: bounds.min.z,
        maxX: bounds.max.x,
        maxY: bounds.max.y,
        maxZ: bounds.max.z,
    };
    const snapshot = resolveMonoSnapshot(settings);
    const blocks = blockMesh.getBlocks();

    for (let i = 0; i < blocks.length; ++i) {
        const block = blocks[i];
        const c = block.blockInfo.colour;
        const isWhite = evaluateVoxelMonochromeWhite(
            block.voxel.position.x,
            block.voxel.position.y,
            block.voxel.position.z,
            c.r,
            c.g,
            c.b,
            boundsLike,
            snapshot,
        );
        blockOverrides.set(block.voxel.position.hash(), isWhite ? lightInfo : darkInfo);
    }

    return blockMesh.cloneWithOverrides({ blockOverrides });
}

export function executeMonochromeNode(
    input: Mesh | VoxelMesh | BlockMesh,
    settings: IMonochromeNodeSettings,
): Mesh | VoxelMesh | BlockMesh {
    if (input instanceof Mesh) {
        const clone = input.cloneShallow();
        clone.experimentalModifiers = {
            ...(clone.experimentalModifiers ?? {}),
            monochrome: {
                mode: settings.mode,
                patternId: settings.patternId,
                scale: settings.scale,
                rotationDeg: settings.rotationDeg,
                contrast: settings.contrast,
                brightness: settings.brightness,
                projection: settings.projection,
            },
        };
        return clone;
    }
    if (input instanceof VoxelMesh) {
        return executeMonochromeOnVoxels(input, settings);
    }
    return executeMonochromeOnBlocks(input, settings);
}

export function executeBlockDiagramNode(
    blockMesh: BlockMesh,
    optionalVoxelMesh: VoxelMesh | undefined,
    settings: IBlockDiagramNodeSettings,
): IBlockDiagramResult {
    const blocks = blockMesh.getBlocks();
    const targetRefMesh = optionalVoxelMesh ?? blockMesh.getVoxelMesh();

    let excellentCount = 0;
    let goodCount = 0;
    let fairCount = 0;
    let poorCount = 0;
    let sumDeltaE00 = 0;
    let maxDeltaE00 = 0;
    const blockCounts = new Map<string, { count: number; hexColour: string }>();
    const shifts: IBlockDiagramShiftStat[] = [];

    for (let i = 0; i < blocks.length; ++i) {
        const block = blocks[i];
        const pos = block.voxel.position;
        const extVoxel = optionalVoxelMesh ? optionalVoxelMesh.getVoxelAt(pos) : undefined;
        const sourceColour: RGBA = extVoxel ? extVoxel.colour : block.voxel.colour;
        const faceVisibility = settings.contextualAveraging ?
            (blockMesh.getBlockInspectMeta(pos.hash())?.faceVisibility ?? targetRefMesh.getFaceVisibility(pos)) :
            0;

        const evalRes = evaluateBlockColorChartMatch(
            sourceColour,
            block.blockInfo,
            settings.contextualAveraging,
            faceVisibility,
        );
        const comp = evalRes.comparison;

        if (comp.quality === 'excellent') excellentCount++;
        else if (comp.quality === 'good') goodCount++;
        else if (comp.quality === 'fair') fairCount++;
        else poorCount++;

        sumDeltaE00 += comp.rawScore;
        if (comp.rawScore > maxDeltaE00) {
            maxDeltaE00 = comp.rawScore;
        }

        const existing = blockCounts.get(block.blockInfo.name);
        if (existing) {
            existing.count++;
        } else {
            blockCounts.set(block.blockInfo.name, {
                count: 1,
                hexColour: RGBAUtil.toHexString(block.blockInfo.colour),
            });
        }

        shifts.push({
            blockName: block.blockInfo.name,
            voxelPos: [pos.x, pos.y, pos.z],
            sourceHex: comp.sourceHex,
            blockHex: comp.candidateHex,
            deltaE00: comp.rawScore,
            rawScore: comp.rawScore,
        });
    }

    const totalBlocks = blocks.length;
    const topBlocks: IBlockDiagramBlockStat[] = Array.from(blockCounts.entries())
        .map(([name, info]) => ({
            name,
            count: info.count,
            pct: totalBlocks > 0 ? (info.count / totalBlocks) * 100 : 0,
            hexColour: info.hexColour,
        }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, 5);

    shifts.sort((a, b) => b.rawScore - a.rawScore);
    const seenShiftNames = new Set<string>();
    const worstShifts: IBlockDiagramShiftStat[] = [];
    for (let i = 0; i < shifts.length && worstShifts.length < 5; ++i) {
        const s = shifts[i];
        if (!seenShiftNames.has(s.blockName)) {
            seenShiftNames.add(s.blockName);
            worstShifts.push(s);
        }
    }

    const heatmapBlocks = blockMesh.cloneWithOverrides({
        voxelMeshOverride: optionalVoxelMesh,
        contextualAveragingOverride: settings.contextualAveraging,
        experimentalShowHeatmap: settings.showHeatmap,
    });

    return {
        heatmapBlocks,
        metrics: {
            totalBlocks,
            excellentCount,
            goodCount,
            fairCount,
            poorCount,
            avgDeltaE00: totalBlocks > 0 ? sumDeltaE00 / totalBlocks : 0,
            maxDeltaE00,
            comparedAgainstExternalVoxels: Boolean(optionalVoxelMesh),
            topBlocks,
            worstShifts,
        },
    };
}

function transformRgbByExperimentalModifiers(
    r: number,
    g: number,
    b: number,
    mods: NonNullable<Mesh['experimentalModifiers']>,
    px: number,
    py: number,
    monoDesc?: ReturnType<typeof getMonochromePatternDescriptor>,
): [number, number, number] {
    let rr = r;
    let rg = g;
    let rb = b;
    if (mods.delight?.enabled) {
        [rr, rg, rb] = delightRgb(rr, rg, rb, mods.delight.brightness);
    }
    if (mods.monochrome && mods.monochrome.mode !== 'off') {
        const rawLuma = clamp01(0.2126 * rr + 0.7152 * rg + 0.0722 * rb);
        const luma = applyMonochromeToneCurve(
            rawLuma,
            mods.monochrome.contrast,
            mods.monochrome.brightness,
        );
        if (mods.monochrome.mode === 'grayscale') {
            return [luma, luma, luma];
        }
        if (monoDesc) {
            let thresh = 0.5;
            if (monoDesc.use3DNoise) {
                thresh = 0.02 + 0.96 * hashVoxelCoord3D(Math.floor(px), Math.floor(py), 0);
            } else {
                const rad = (mods.monochrome.rotationDeg * Math.PI) / 180.0;
                const cosA = Math.cos(rad);
                const sinA = Math.sin(rad);
                const tilePx = Math.max(4, monoDesc.defaultTilePx * mods.monochrome.scale);
                const rx = (px * cosA - py * sinA) / tilePx;
                const ry = (px * sinA + py * cosA) / tilePx;
                thresh = samplePatternThresholdNormalized(
                    monoDesc.bytes,
                    monoDesc.size,
                    monoDesc.nearest,
                    rx,
                    ry,
                );
            }
            const bit = luma <= 0.002 ? 0 : (luma >= 0.998 ? 1 : (luma > thresh ? 1 : 0));
            return [bit, bit, bit];
        }
        const bit = luma > 0.5 ? 1 : 0;
        return [bit, bit, bit];
    }
    return [rr, rg, rb];
}

export function bakeMeshModifiersForExport(mesh: Mesh): Mesh {
    const mods = mesh.experimentalModifiers;
    if (!mods || (!mods.delight?.enabled && (!mods.monochrome || mods.monochrome.mode === 'off'))) {
        return mesh;
    }

    const monoDesc = mods.monochrome && mods.monochrome.mode === 'monochrome' ?
        getMonochromePatternDescriptor(mods.monochrome.patternId, loadCustomMonochromePatterns()) :
        undefined;

    const clonedMaterials = new Map<string, SolidMaterial | TexturedMaterial>();
    mesh.getMaterials().forEach((mat, key) => {
        if (mat.type === MaterialType.solid) {
            const [r, g, b] = transformRgbByExperimentalModifiers(
                mat.colour.r,
                mat.colour.g,
                mat.colour.b,
                mods,
                0,
                0,
                monoDesc,
            );
            clonedMaterials.set(key, {
                ...mat,
                colour: { r, g, b, a: mat.colour.a },
            });
            return;
        }

        const nextMat: TexturedMaterial = {
            ...mat,
            ...(mat.tint ? {
                tint: (() => {
                    const [tr, tg, tb] = transformRgbByExperimentalModifiers(
                        mat.tint.r,
                        mat.tint.g,
                        mat.tint.b,
                        mods,
                        0,
                        0,
                        monoDesc,
                    );
                    return { r: tr, g: tg, b: tb, a: mat.tint.a };
                })(),
            } : {}),
        };

        if (mat.diffuse && mat.diffuse.raw) {
            try {
                const b64 = mat.diffuse.raw.split(',')[1];
                if (b64) {
                    const buf = Buffer.from(b64, 'base64');
                    const decoded = mat.diffuse.filetype === 'png' ?
                        PNG.sync.read(buf) :
                        jpeg.decode(buf, {
                            maxMemoryUsageInMB: AppConfig.Get.MAXIMUM_IMAGE_MEM_ALLOC,
                            formatAsRGBA: true,
                        });
                    const outPng = new PNG({ width: decoded.width, height: decoded.height });
                    for (let py = 0; py < decoded.height; ++py) {
                        for (let px = 0; px < decoded.width; ++px) {
                            const o = (py * decoded.width + px) * 4;
                            const [nr, ng, nb] = transformRgbByExperimentalModifiers(
                                decoded.data[o] / 255,
                                decoded.data[o + 1] / 255,
                                decoded.data[o + 2] / 255,
                                mods,
                                px,
                                py,
                                monoDesc,
                            );
                            outPng.data[o] = Math.round(clamp01(nr) * 255);
                            outPng.data[o + 1] = Math.round(clamp01(ng) * 255);
                            outPng.data[o + 2] = Math.round(clamp01(nb) * 255);
                            outPng.data[o + 3] = decoded.data[o + 3];
                        }
                    }
                    const outBuf = PNG.sync.write(outPng);
                    nextMat.diffuse = {
                        raw: `data:image/png;base64,${outBuf.toString('base64')}`,
                        filetype: 'png',
                    };
                }
            } catch {
                // Keep original diffuse image if decode fails in edge cases
            }
        }

        clonedMaterials.set(key, nextMat);
    });

    const nextVertexColours = mesh._vertexColours ?
        mesh._vertexColours.map((vc) => {
            const [r, g, b] = transformRgbByExperimentalModifiers(vc.r, vc.g, vc.b, mods, 0, 0, monoDesc);
            return { r, g, b, a: vc.a };
        }) :
        undefined;

    const baked = new Mesh(
        mesh._vertices,
        mesh._normals,
        mesh._uvs,
        mesh._tris,
        clonedMaterials,
        nextVertexColours,
    );
    return baked;
}
