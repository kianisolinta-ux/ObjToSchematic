import { TBlockSelectionAlgorithm } from './util/type_util';
import { TVoxelisers } from './voxelisers/voxelisers';

export type TVoxeliseSimpleMode = 'surface' | 'solid' | 'relief' | 'slab-stair';

export type TAssignSimpleMode =
    | 'standard'
    | 'color-chart'
    | 'dichrome'
    | 'monochrome'
    | 'dichrome-dither'
    | 'polychrome'
    | 'slab-stair';

export interface IVoxeliseSimpleOptions {
    mode: TVoxeliseSimpleMode;
    gapFreeThinParts: boolean;
    smoothSurfaceEdges: boolean;
}

/**
 * Resolves the simplified user-facing voxelisation mode + intuitive checkboxes
 * into the concrete low-level engine voxeliser ID.
 */
export function resolveVoxeliserFromSimpleMode(opts: IVoxeliseSimpleOptions): TVoxelisers {
    switch (opts.mode) {
        case 'slab-stair':
            return 'slab-stair';
        case 'relief':
            return 'heightmap-relief';
        case 'solid':
            return opts.gapFreeThinParts ? 'hybrid-sat-ray' : 'flood-solid';
        case 'surface':
        default:
            if (opts.smoothSurfaceEdges) {
                return 'supersample-grid';
            }
            if (opts.gapFreeThinParts) {
                return 'conservative-surface';
            }
            return 'bvh-ray';
    }
}

/**
 * Reverse-maps any low-level voxeliser engine ID back to the simplified mode
 * + checkbox states so Advanced tweaks stay in sync with the simple controls.
 */
export function inferSimpleModeFromVoxeliser(voxeliser: TVoxelisers): IVoxeliseSimpleOptions {
    switch (voxeliser) {
        case 'slab-stair':
            return { mode: 'slab-stair', gapFreeThinParts: false, smoothSurfaceEdges: false };
        case 'heightmap-relief':
            return { mode: 'relief', gapFreeThinParts: false, smoothSurfaceEdges: false };
        case 'solid-fill':
            return { mode: 'solid', gapFreeThinParts: false, smoothSurfaceEdges: false };
        case 'hybrid-sat-ray':
        case 'flood-solid':
            return { mode: 'solid', gapFreeThinParts: true, smoothSurfaceEdges: false };
        case 'supersample-grid':
            return { mode: 'surface', gapFreeThinParts: false, smoothSurfaceEdges: true };
        case 'conservative-surface':
        case 'bvh-ray-plus-thickness':
        case 'sdf-shell':
            return { mode: 'surface', gapFreeThinParts: true, smoothSurfaceEdges: false };
        case 'bvh-ray':
        case 'ncrb':
        case 'ray-based':
        default:
            return { mode: 'surface', gapFreeThinParts: false, smoothSurfaceEdges: false };
    }
}

/**
 * Maps a simplified Assign mode to its default concrete block selection algorithm.
 */
export function resolveAssignAlgoFromSimpleMode(
    mode: TAssignSimpleMode,
    currentAdvancedAlgo?: TBlockSelectionAlgorithm,
): TBlockSelectionAlgorithm {
    switch (mode) {
        case 'slab-stair':
            return 'slab-stair';
        case 'color-chart':
            return 'color-chart-match';
        case 'dichrome':
            return 'dichrome';
        case 'monochrome':
            return 'monochrome';
        case 'dichrome-dither':
            return 'dichrome-dither';
        case 'polychrome':
            return 'polychrome';
        case 'standard':
        default:
            if (
                currentAdvancedAlgo &&
                isStandardAdvancedBlockAlgo(currentAdvancedAlgo)
            ) {
                return currentAdvancedAlgo;
            }
            return 'ciede2000';
    }
}

export function isStandardAdvancedBlockAlgo(algo: TBlockSelectionAlgorithm): boolean {
    return (
        algo === 'nearest-color' ||
        algo === 'ciede2000' ||
        algo === 'hue-preserve' ||
        algo === 'texture-smooth' ||
        algo === 'edge-contour' ||
        algo === 'spatial-coherent' ||
        algo === 'palette-quantized' ||
        algo === 'character-statue'
    );
}

/**
 * Reverse-maps any concrete block selection algorithm back to its high-level Assign mode.
 */
export function inferSimpleModeFromAssignAlgo(algo: TBlockSelectionAlgorithm): TAssignSimpleMode {
    switch (algo) {
        case 'slab-stair':
            return 'slab-stair';
        case 'color-chart-match':
            return 'color-chart';
        case 'dichrome':
            return 'dichrome';
        case 'monochrome':
            return 'monochrome';
        case 'dichrome-dither':
            return 'dichrome-dither';
        case 'polychrome':
            return 'polychrome';
        default:
            return 'standard';
    }
}
