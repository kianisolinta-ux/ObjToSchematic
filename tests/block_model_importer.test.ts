import { BlockInfo } from '../src/block_atlas';
import { BlockMesh } from '../src/block_mesh';
import { IndexedJSONExporter } from '../src/exporters/indexed_json_exporter';
import { Litematic } from '../src/exporters/litematic_exporter';
import { NBTExporter } from '../src/exporters/nbt_exporter';
import { SchemExporter } from '../src/exporters/schem_exporter';
import { Schematic } from '../src/exporters/schematic_exporter';
import { UncompressedJSONExporter } from '../src/exporters/uncompressed_json_exporter';
import { parseBlockModelBuffer } from '../src/importers/block_model_importer';
import { UV } from '../src/util';
import { Vector3 } from '../src/vector';
import { Voxel, VoxelMesh } from '../src/voxel_mesh';

function makeDummyBlockInfo(name: string, r = 0.5, g = 0.5, b = 0.5): BlockInfo {
    const face = { name: `${name}_face`, texcoord: new UV(0, 0) };
    return {
        name,
        colour: { r, g, b, a: 1 },
        faces: {
            up: face,
            down: face,
            north: face,
            south: face,
            east: face,
            west: face,
        },
    };
}

function buildTestBlockMesh(): BlockMesh {
    const voxelMesh = new VoxelMesh({ voxelOverlapRule: 'first', enableAmbientOcclusion: false });
    voxelMesh.loadSavedVoxels([
        { x: 0, y: 0, z: 0, colour: { r: 0.5, g: 0.5, b: 0.5, a: 1 } },
        { x: 1, y: 0, z: 0, colour: { r: 0.6, g: 0.4, b: 0.2, a: 1 } },
        { x: 1, y: 2, z: 1, colour: { r: 0.9, g: 0.2, b: 0.2, a: 1 } },
        { x: 0, y: 1, z: 2, colour: { r: 0.8, g: 0.8, b: 0.8, a: 1 } },
    ]);

    const blockList: Array<{ voxel: Voxel; blockInfo: BlockInfo }> = [];
    const specs: Array<{ pos: [number, number, number]; name: string }> = [
        { pos: [0, 0, 0], name: 'minecraft:stone' },
        { pos: [1, 0, 0], name: 'minecraft:oak_planks' },
        { pos: [1, 2, 1], name: 'minecraft:red_wool' },
        { pos: [0, 1, 2], name: 'minecraft:glass' },
    ];
    for (const s of specs) {
        const vPos = new Vector3(s.pos[0], s.pos[1], s.pos[2]);
        const voxel = voxelMesh.getVoxelAt(vPos)!;
        blockList.push({
            voxel,
            blockInfo: makeDummyBlockInfo(s.name),
        });
    }
    const bounds = voxelMesh.getBounds();
    return {
        getBlocks: () => blockList,
        getBounds: () => bounds,
    } as unknown as BlockMesh;
}

function sortRecords(records: Array<{ x: number; y: number; z: number; blockName: string }>) {
    return records
        .slice()
        .sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z || a.blockName.localeCompare(b.blockName));
}

test('parseBlockModelBuffer round-trips all 6 exported block formats faithfully', () => {
    const mesh = buildTestBlockMesh();
    const expected = sortRecords(
        mesh.getBlocks().map((b) => ({
            x: b.voxel.position.x,
            y: b.voxel.position.y,
            z: b.voxel.position.z,
            blockName: b.blockInfo.name,
        })),
    );

    const exporters = [
        { exporter: new Litematic(), ext: '.litematic', format: 'litematic' },
        { exporter: new SchemExporter(), ext: '.schem', format: 'schem' },
        { exporter: new Schematic(), ext: '.schematic', format: 'schematic' },
        { exporter: new IndexedJSONExporter(), ext: '.json', format: 'indexed_json' },
        { exporter: new UncompressedJSONExporter(), ext: '.json', format: 'uncompressed_json' },
    ];

    for (const entry of exporters) {
        const out = entry.exporter.export(mesh);
        expect(out.type).toBe('single');
        if (out.type === 'single') {
            const imported = parseBlockModelBuffer(out.content, `test${entry.ext}`);
            expect(imported.format).toBe(entry.format);
            expect(sortRecords(imported.records)).toEqual(expected);
        }
    }

    const nbtOut = new NBTExporter().export(mesh);
    expect(nbtOut.type).toBe('multiple');
    if (nbtOut.type === 'multiple') {
        const fullRegion = nbtOut.regions.find((r) => r.name === 'full')!;
        const importedNbt = parseBlockModelBuffer(fullRegion.content, 'full.nbt');
        expect(importedNbt.format).toBe('nbt');
        expect(sortRecords(importedNbt.records)).toEqual(expected);
    }
});
