import assert from 'node:assert/strict';
import test from 'node:test';

import {
    inferSimpleModeFromAssignAlgo,
    inferSimpleModeFromVoxeliser,
    isStandardAdvancedBlockAlgo,
    resolveAssignAlgoFromSimpleMode,
    resolveVoxeliserFromSimpleMode,
} from './algorithm_presets';

test('voxelise simple modes resolve cleanly to concrete voxelisers and infer back consistently', () => {
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'surface', gapFreeThinParts: false, smoothSurfaceEdges: false }),
        'bvh-ray',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'surface', gapFreeThinParts: true, smoothSurfaceEdges: false }),
        'conservative-surface',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'surface', gapFreeThinParts: false, smoothSurfaceEdges: true }),
        'supersample-grid',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'solid', gapFreeThinParts: false, smoothSurfaceEdges: false }),
        'flood-solid',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'solid', gapFreeThinParts: true, smoothSurfaceEdges: false }),
        'hybrid-sat-ray',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'relief', gapFreeThinParts: false, smoothSurfaceEdges: false }),
        'heightmap-relief',
    );
    assert.equal(
        resolveVoxeliserFromSimpleMode({ mode: 'slab-stair', gapFreeThinParts: false, smoothSurfaceEdges: false }),
        'slab-stair',
    );

    // Reverse inference round-trip
    assert.deepEqual(inferSimpleModeFromVoxeliser('bvh-ray'), {
        mode: 'surface',
        gapFreeThinParts: false,
        smoothSurfaceEdges: false,
    });
    assert.deepEqual(inferSimpleModeFromVoxeliser('conservative-surface'), {
        mode: 'surface',
        gapFreeThinParts: true,
        smoothSurfaceEdges: false,
    });
    assert.deepEqual(inferSimpleModeFromVoxeliser('supersample-grid'), {
        mode: 'surface',
        gapFreeThinParts: false,
        smoothSurfaceEdges: true,
    });
    assert.deepEqual(inferSimpleModeFromVoxeliser('flood-solid'), {
        mode: 'solid',
        gapFreeThinParts: true,
        smoothSurfaceEdges: false,
    });
    assert.deepEqual(inferSimpleModeFromVoxeliser('heightmap-relief'), {
        mode: 'relief',
        gapFreeThinParts: false,
        smoothSurfaceEdges: false,
    });
    assert.deepEqual(inferSimpleModeFromVoxeliser('slab-stair'), {
        mode: 'slab-stair',
        gapFreeThinParts: false,
        smoothSurfaceEdges: false,
    });
});

test('assign simple modes map all separated algorithms and preserve advanced standard metric choice', () => {
    assert.equal(resolveAssignAlgoFromSimpleMode('standard'), 'ciede2000');
    assert.equal(resolveAssignAlgoFromSimpleMode('standard', 'hue-preserve'), 'hue-preserve');
    assert.equal(resolveAssignAlgoFromSimpleMode('standard', 'dichrome'), 'ciede2000');
    assert.equal(resolveAssignAlgoFromSimpleMode('color-chart'), 'color-chart-match');
    assert.equal(resolveAssignAlgoFromSimpleMode('dichrome'), 'dichrome');
    assert.equal(resolveAssignAlgoFromSimpleMode('monochrome'), 'monochrome');
    assert.equal(resolveAssignAlgoFromSimpleMode('dichrome-dither'), 'dichrome-dither');
    assert.equal(resolveAssignAlgoFromSimpleMode('polychrome'), 'polychrome');
    assert.equal(resolveAssignAlgoFromSimpleMode('slab-stair'), 'slab-stair');

    assert.equal(isStandardAdvancedBlockAlgo('ciede2000'), true);
    assert.equal(isStandardAdvancedBlockAlgo('character-statue'), true);
    assert.equal(isStandardAdvancedBlockAlgo('dichrome'), false);
    assert.equal(isStandardAdvancedBlockAlgo('monochrome'), false);
    assert.equal(isStandardAdvancedBlockAlgo('dichrome-dither'), false);
    assert.equal(isStandardAdvancedBlockAlgo('polychrome'), false);

    assert.equal(inferSimpleModeFromAssignAlgo('monochrome'), 'monochrome');
    assert.equal(inferSimpleModeFromAssignAlgo('dichrome-dither'), 'dichrome-dither');
    assert.equal(inferSimpleModeFromAssignAlgo('dichrome'), 'dichrome');
    assert.equal(inferSimpleModeFromAssignAlgo('polychrome'), 'polychrome');
    assert.equal(inferSimpleModeFromAssignAlgo('color-chart-match'), 'color-chart');
    assert.equal(inferSimpleModeFromAssignAlgo('slab-stair'), 'slab-stair');
    assert.equal(inferSimpleModeFromAssignAlgo('spatial-coherent'), 'standard');
});
