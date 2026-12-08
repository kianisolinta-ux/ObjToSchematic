import { Localiser } from '../src/localiser';
import { MaterialType, Mesh, SolidMaterial } from '../src/mesh';
import {
    createDefaultSceneLight,
    directionToRotationDeg,
    patchSceneLight,
} from '../src/scene_lights';
import { Vector3 } from '../src/vector';
import { TVoxelisers, VoxeliserFactory } from '../src/voxelisers/voxelisers';
import { TEST_PREAMBLE } from './preamble';

TEST_PREAMBLE();

function buildShadowTestMesh(colour = { r: 0.72, g: 0.66, b: 0.60, a: 1 }): Mesh {
    const vertices: Vector3[] = [];
    const normals: Vector3[] = [];
    const tris: Array<{
        positionIndices: { x: number; y: number; z: number };
        normalIndices: { x: number; y: number; z: number };
        material: string;
    }> = [];

    const addBox = (minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number) => {
        const faces: Array<{ corners: [number, number, number][]; n: [number, number, number] }> = [
            { corners: [[minX, maxY, minZ], [minX, maxY, maxZ], [maxX, maxY, maxZ], [maxX, maxY, minZ]], n: [0, 1, 0] },
            { corners: [[minX, minY, maxZ], [minX, minY, minZ], [maxX, minY, minZ], [maxX, minY, maxZ]], n: [0, -1, 0] },
            { corners: [[maxX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, maxZ], [maxX, minY, maxZ]], n: [1, 0, 0] },
            { corners: [[minX, minY, maxZ], [minX, maxY, maxZ], [minX, maxY, minZ], [minX, minY, minZ]], n: [-1, 0, 0] },
            { corners: [[minX, minY, maxZ], [minX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ]], n: [0, 0, 1] },
            { corners: [[maxX, minY, minZ], [minX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, minZ]], n: [0, 0, -1] },
        ];
        for (const f of faces) {
            const vBase = vertices.length;
            const nIdx = normals.length;
            normals.push(new Vector3(f.n[0], f.n[1], f.n[2]));
            for (const c of f.corners) {
                vertices.push(new Vector3(c[0], c[1], c[2]));
            }
            tris.push({
                positionIndices: { x: vBase, y: vBase + 1, z: vBase + 2 },
                normalIndices: { x: nIdx, y: nIdx, z: nIdx },
                material: 'mat',
            });
            tris.push({
                positionIndices: { x: vBase, y: vBase + 2, z: vBase + 3 },
                normalIndices: { x: nIdx, y: nIdx, z: nIdx },
                material: 'mat',
            });
        }
    };

    // Lower slab & upper shadow-caster box (casts diagonal shadow onto x in [0.0, 0.25] of lower slab)
    addBox(-0.5, -0.45, -0.5, 0.5, -0.25, 0.5);
    addBox(-0.4, 0.05, -0.45, -0.15, 0.35, 0.45);

    const mat: SolidMaterial = {
        type: MaterialType.solid,
        colour,
        canBeTextured: false,
        needsAttention: false,
    };
    return new Mesh(vertices, normals, [], tris, new Map([['mat', mat]]));
}

describe('Step 3 Voxeliser Lighting Baking (all 11 algorithms)', () => {
    beforeAll(async () => {
        await Localiser.Get.init();
    });

    const allVoxelisers: TVoxelisers[] = [
        'bvh-ray',
        'ncrb',
        'ray-based',
        'bvh-ray-plus-thickness',
        'conservative-surface',
        'solid-fill',
        'sdf-shell',
        'supersample-grid',
        'flood-solid',
        'hybrid-sat-ray',
        'heightmap-relief',
    ];

    test('All 11 voxelisers bake delight brightness adjustment and mesh shadows into voxel colours', () => {
        const keyLight = patchSceneLight(createDefaultSceneLight([], { x: 0, y: 0, z: 0 }, 1.0), {
            type: 'directional',
            rotationDeg: directionToRotationDeg({ x: 0.707, y: -0.707, z: 0 }),
            intensity: 2.2,
            castShadows: true,
            shadowStrength: 1.0,
            shadowSoftness: 0.0,
        });

        for (const algo of allVoxelisers) {
            const darkVoxels = VoxeliserFactory.GetVoxeliser(algo).voxelise(buildShadowTestMesh(), {
                constraintAxis: 'y',
                voxeliser: algo,
                size: 16,
                useMultisampleColouring: false,
                enableAmbientOcclusion: false,
                voxelOverlapRule: 'average',
                sceneLighting: {
                    delightMode: true,
                    delightBrightness: -0.6,
                    lights: [],
                },
            });
            const brightVoxels = VoxeliserFactory.GetVoxeliser(algo).voxelise(buildShadowTestMesh(), {
                constraintAxis: 'y',
                voxeliser: algo,
                size: 16,
                useMultisampleColouring: false,
                enableAmbientOcclusion: false,
                voxelOverlapRule: 'average',
                sceneLighting: {
                    delightMode: true,
                    delightBrightness: 0.5,
                    lights: [],
                },
            });

            const avgLuma = (vm: typeof darkVoxels) => {
                const list = vm.getVoxels();
                let sum = 0;
                for (const v of list) {
                    sum += 0.2126 * v.colour.r + 0.7152 * v.colour.g + 0.0722 * v.colour.b;
                }
                return sum / Math.max(1, list.length);
            };
            expect(avgLuma(brightVoxels)).toBeGreaterThan(avgLuma(darkVoxels) + 0.12);

            const litVoxels = VoxeliserFactory.GetVoxeliser(algo).voxelise(buildShadowTestMesh(), {
                constraintAxis: 'y',
                voxeliser: algo,
                size: 20,
                useMultisampleColouring: false,
                enableAmbientOcclusion: false,
                voxelOverlapRule: 'average',
                sceneLighting: {
                    delightMode: false,
                    delightBrightness: 0,
                    lights: [keyLight],
                },
            });

            let minSlabR = Infinity;
            let maxSlabR = -Infinity;
            for (const v of litVoxels.getVoxels()) {
                if (v.position.y >= -7 && v.position.y <= -4 && Math.abs(v.position.z) <= 2 && v.position.x >= 0) {
                    if (v.colour.r < minSlabR) minSlabR = v.colour.r;
                    if (v.colour.r > maxSlabR) maxSlabR = v.colour.r;
                }
            }
            expect(maxSlabR).toBeGreaterThan(minSlabR + 0.15);
        }
    });
});
