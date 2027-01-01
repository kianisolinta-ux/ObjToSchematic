import { parseUncompressed } from 'prismarine-nbt';
import zlib from 'zlib';

import { BlockMesh } from '../src/block_mesh';
import { Bounds } from '../src/bounds';
import { IndexedJSONExporter } from '../src/exporters/indexed_json_exporter';
import { Litematic } from '../src/exporters/litematic_exporter';
import { NBTExporter } from '../src/exporters/nbt_exporter';
import { SchemExporter } from '../src/exporters/schem_exporter';
import { Schematic } from '../src/exporters/schematic_exporter';
import { Vector3 } from '../src/vector';
import { TEST_PREAMBLE } from './preamble';

TEST_PREAMBLE();

test('Litematic and Schem export cleanly even with emissive or dynamically added blocks', () => {
    const blockMesh = Object.create(BlockMesh.prototype) as any;
    blockMesh._blocks = new Map();
    blockMesh._blocksUsed = new Set();
    blockMesh._voxelMesh = {
        getBounds: () => new Bounds(new Vector3(0, 0, 0), new Vector3(2, 2, 2)),
    };

    const stone = {
        name: 'minecraft:stone',
        colour: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
        faces: {} as any,
    };
    const glowstone = {
        name: 'minecraft:glowstone',
        colour: { r: 0.9, g: 0.8, b: 0.4, a: 1 },
        faces: {} as any,
    };

    // Add blocks
    blockMesh._blocks.set(new Vector3(0, 0, 0).hash(), {
        voxel: { position: new Vector3(0, 0, 0), colour: stone.colour },
        blockInfo: stone,
    });
    // Glowstone was added via lighting (simulating unmapped emissive block)
    blockMesh._blocks.set(new Vector3(1, 1, 1).hash(), {
        voxel: { position: new Vector3(1, 1, 1), colour: glowstone.colour },
        blockInfo: glowstone,
    });
    const torchPos = new Vector3(1, 3, 1);
    const torch = { name: 'minecraft:torch', colour: { r: 1, g: 0.85, b: 0.35, a: 1 }, faces: {} as any };
    blockMesh._blocks.set(torchPos.hash(), {
        voxel: { position: torchPos, colour: torch.colour },
        blockInfo: torch,
    });
    const wallTorchPos = new Vector3(3, 2, 2);
    const wallTorch = { name: 'minecraft:wall_torch[facing=east]', colour: torch.colour, faces: {} as any };
    blockMesh._blocks.set(wallTorchPos.hash(), {
        voxel: { position: wallTorchPos, colour: wallTorch.colour },
        blockInfo: wallTorch,
    });
    expect(blockMesh.getBounds().max.y).toBe(3);
    expect(blockMesh.getBounds().max.x).toBe(3);

    const litematicExporter = new Litematic();
    const litematicResult = litematicExporter.export(blockMesh);
    expect(litematicResult.type).toBe('single');
    if (litematicResult.type === 'single') {
        expect(litematicResult.content).toBeDefined();
    }

    const schemExporter = new SchemExporter();
    const schemResult = schemExporter.export(blockMesh);
    expect(schemResult.type).toBe('single');
    if (schemResult.type === 'single') {
        expect(schemResult.content).toBeDefined();
    }

    const nbtExporter = new NBTExporter();
    const nbtResult = nbtExporter.export(blockMesh);
    expect(nbtResult.type).toBe('multiple');
    if (nbtResult.type === 'multiple') {
        expect(nbtResult.regions.length).toBeGreaterThan(0);
    }

    const legacySchematic = (new Schematic() as any)._convertToNBT(blockMesh);
    const legacyTorchIndex = (3 * 4 * 3) + (4 * 1) + 1;
    expect(legacySchematic.value.Blocks.value[legacyTorchIndex]).toBe(50);
    expect(legacySchematic.value.Data.value[legacyTorchIndex]).toBe(5);
    const legacyWallTorchIndex = (3 * 4 * 2) + (4 * 2) + 3;
    expect(legacySchematic.value.Blocks.value[legacyWallTorchIndex]).toBe(50);
    expect(legacySchematic.value.Data.value[legacyWallTorchIndex]).toBe(1);

    const indexedJSONExporter = new IndexedJSONExporter();
    const jsonResult = indexedJSONExporter.export(blockMesh);
    expect(jsonResult.type).toBe('single');
    if (jsonResult.type === 'single') {
        const parsed = JSON.parse(jsonResult.content.toString());
        expect(parsed.xyzi.length).toBe(4);
        expect(parsed.blocks['0']).toBeDefined();
        expect(parsed.blocks['1']).toBeDefined();
        expect(parsed.blocks['2']).toBeDefined();
        expect(parsed.blocks['3']).toBeDefined();
    }
});

test('Litematic keeps dense BlockStatePalette with no gaps when un-namespaced blocks appear', () => {
    const blockMesh = Object.create(BlockMesh.prototype) as any;
    blockMesh._blocks = new Map();
    blockMesh._blocksUsed = new Set();
    blockMesh._voxelMesh = {
        getBounds: () => new Bounds(new Vector3(0, 0, 0), new Vector3(2, 0, 0)),
    };

    const colour = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
    // Mix un-namespaced and namespaced block IDs so aliasing occurs at rotationY = 0
    blockMesh._blocks.set(new Vector3(0, 0, 0).hash(), {
        voxel: { position: new Vector3(0, 0, 0), colour },
        blockInfo: { name: 'stone', colour, faces: {} as any },
    });
    blockMesh._blocks.set(new Vector3(1, 0, 0).hash(), {
        voxel: { position: new Vector3(1, 0, 0), colour },
        blockInfo: { name: 'minecraft:dirt', colour, faces: {} as any },
    });
    blockMesh._blocks.set(new Vector3(2, 0, 0).hash(), {
        voxel: { position: new Vector3(2, 0, 0), colour },
        blockInfo: { name: 'wall_torch[facing=north]', colour, faces: {} as any },
    });

    const exported = new Litematic().export(blockMesh, {
        name: 'AliasTest',
        rotationY: 0,
        anchor: 'center-base',
    });
    expect(exported.type).toBe('single');
    if (exported.type !== 'single') {
        return;
    }

    const parsed = parseUncompressed(zlib.gunzipSync(exported.content), 'big');
    const region = (parsed.value.Regions as any).value.AliasTest.value;
    const palette: any[] = region.BlockStatePalette.value.value;

    expect(palette.length).toBe(4);
    expect(palette.every((entry) => entry && entry.Name && typeof entry.Name.value === 'string')).toBe(true);
    expect(palette.map((entry) => entry.Name.value)).toEqual([
        'minecraft:air',
        'minecraft:stone',
        'minecraft:dirt',
        'minecraft:wall_torch',
    ]);
    expect(palette[3].Properties.value.facing.value).toBe('north');
    expect((parsed.value.Metadata as any).value.TotalBlocks.value).toBe(3);
    expect(region.Position.value.x.value).toBe(-1);
    expect(region.Position.value.y.value).toBe(0);
    expect(region.Position.value.z.value).toBe(0);
});

test('Litematic rotationY rotates bounds and facing blockstates accurately', () => {
    const blockMesh = Object.create(BlockMesh.prototype) as any;
    blockMesh._blocks = new Map();
    blockMesh._blocksUsed = new Set();
    blockMesh._voxelMesh = {
        getBounds: () => new Bounds(new Vector3(0, 0, 0), new Vector3(3, 1, 0)),
    };

    const colour = { r: 1, g: 0.85, b: 0.35, a: 1 };
    blockMesh._blocks.set(new Vector3(0, 0, 0).hash(), {
        voxel: { position: new Vector3(0, 0, 0), colour },
        blockInfo: { name: 'minecraft:wall_torch[facing=north]', colour, faces: {} as any },
    });
    blockMesh._blocks.set(new Vector3(3, 1, 0).hash(), {
        voxel: { position: new Vector3(3, 1, 0), colour },
        blockInfo: { name: 'minecraft:stone', colour, faces: {} as any },
    });

    const exported = new Litematic().export(blockMesh, {
        name: 'RotTest',
        rotationY: 90,
    });
    expect(exported.type).toBe('single');
    if (exported.type !== 'single') {
        return;
    }

    const parsed = parseUncompressed(zlib.gunzipSync(exported.content), 'big');
    const region = (parsed.value.Regions as any).value.RotTest.value;
    expect(region.Size.value.x.value).toBe(1);
    expect(region.Size.value.y.value).toBe(2);
    expect(region.Size.value.z.value).toBe(4);
    const palette: any[] = region.BlockStatePalette.value.value;
    const torchEntry = palette.find((entry) => entry.Name.value === 'minecraft:wall_torch');
    expect(torchEntry.Properties.value.facing.value).toBe('east');
});

test('NBTExporter splits regions >48 blocks and handles negative coordinates', () => {
    const blockMesh = Object.create(BlockMesh.prototype) as any;
    blockMesh._blocks = new Map();
    blockMesh._blocksUsed = new Set();
    blockMesh._voxelMesh = {
        getBounds: () => new Bounds(new Vector3(-5, 0, 0), new Vector3(45, 0, 0)),
    };

    const colour = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
    blockMesh._blocks.set(new Vector3(-5, 0, 0).hash(), {
        voxel: { position: new Vector3(-5, 0, 0), colour },
        blockInfo: { name: 'stone', colour, faces: {} as any },
    });
    blockMesh._blocks.set(new Vector3(45, 0, 0).hash(), {
        voxel: { position: new Vector3(45, 0, 0), colour },
        blockInfo: { name: 'minecraft:oak_stairs[facing=west,half=bottom]', colour, faces: {} as any },
    });

    const exported = new NBTExporter().export(blockMesh, { dataVersion: 3955 });
    expect(exported.type).toBe('multiple');
    if (exported.type !== 'multiple') {
        return;
    }

    // Span is 51 along X => 2 chunks (x0_y0_z0, x48_y0_z0) + full
    expect(exported.regions.length).toBe(3);
    const fullRegion = exported.regions.find((r) => r.name === 'full');
    expect(fullRegion).toBeDefined();

    const parsed = parseUncompressed(zlib.gunzipSync(fullRegion!.content), 'big');
    expect((parsed.value.DataVersion as any).value).toBe(3955);
    expect((parsed.value.size as any).value.value).toEqual([51, 1, 1]);
    expect((parsed.value.blocks as any).value.value.length).toBe(2);
    const palette: any[] = (parsed.value.palette as any).value.value;
    expect(palette[0].Name.value).toBe('minecraft:stone');
    expect(palette[1].Name.value).toBe('minecraft:oak_stairs');
    expect(palette[1].Properties.value.facing.value).toBe('west');
    expect(palette[1].Properties.value.half.value).toBe('bottom');
});

test('SchemExporter round-trips valid Sponge Schematic v2 NBT', () => {
    const blockMesh = Object.create(BlockMesh.prototype) as any;
    blockMesh._blocks = new Map();
    blockMesh._blocksUsed = new Set();
    blockMesh._voxelMesh = {
        getBounds: () => new Bounds(new Vector3(-1, 2, -2), new Vector3(1, 3, -1)),
    };

    const colour = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
    blockMesh._blocks.set(new Vector3(-1, 2, -2).hash(), {
        voxel: { position: new Vector3(-1, 2, -2), colour },
        blockInfo: { name: 'stone', colour, faces: {} as any },
    });
    blockMesh._blocks.set(new Vector3(1, 3, -1).hash(), {
        voxel: { position: new Vector3(1, 3, -1), colour },
        blockInfo: { name: 'minecraft:glass', colour, faces: {} as any },
    });

    const exported = new SchemExporter().export(blockMesh, { dataVersion: 3955 });
    expect(exported.type).toBe('single');
    if (exported.type !== 'single') {
        return;
    }

    const parsed = parseUncompressed(zlib.gunzipSync(exported.content), 'big');
    expect((parsed.value.Version as any).value).toBe(2);
    expect((parsed.value.DataVersion as any).value).toBe(3955);
    expect((parsed.value.Width as any).value).toBe(3);
    expect((parsed.value.Height as any).value).toBe(2);
    expect((parsed.value.Length as any).value).toBe(2);
    expect((parsed.value.PaletteMax as any).value).toBe(3);
    const blockData: number[] = (parsed.value.BlockData as any).value;
    expect(blockData.length).toBe(12);
    // Index for local (0, 0, 0) is 0 -> stone (1)
    expect(blockData[0]).toBe(1);
    // Index for local (2, 1, 1) is 2 + (1 * 3) + (1 * 3 * 2) = 11 -> glass (2)
    expect(blockData[11]).toBe(2);
});
