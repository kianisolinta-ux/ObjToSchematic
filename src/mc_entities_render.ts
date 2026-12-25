import ENTITIES_RAW from '../res/minecraft/atlases/entities.atlas';

type TEntityEntry = [
    kind: string,
    w: number,
    h: number,
    d: number,
    colorHex: number,
    faceCol: number,
    faceRow: number,
    bodyCol: number,
    bodyRow: number,
];

interface IEntityAtlasPack {
    formatVersion: number;
    minecraftVersion: string;
    grid: number;
    tile: number;
    pad: number;
    cell: number;
    entities: Record<string, TEntityEntry>;
}

export interface IEntityRenderRecord {
    id: string;
    x: number;
    y: number;
    z: number;
    yRot: number;
    xRot: number;
}

export interface IMcEntitiesMeshBuffer {
    position: { numComponents: 3; data: Float32Array };
    normal: { numComponents: 3; data: Float32Array };
    texcoord: { numComponents: 2; data: Float32Array };
    tint: { numComponents: 4; data: Float32Array };
    blockPosition: { numComponents: 3; data: Float32Array };
    indices: { numComponents: 3; data: Uint32Array };
    numElements: number;
    entityCount: number;
}

let cachedEntitiesPack: IEntityAtlasPack | null = null;

function getEntitiesPack(): IEntityAtlasPack {
    if (!cachedEntitiesPack) {
        const rawText = typeof ENTITIES_RAW === 'string' ?
            ENTITIES_RAW :
            JSON.stringify(ENTITIES_RAW);
        cachedEntitiesPack = JSON.parse(rawText) as IEntityAtlasPack;
    }
    return cachedEntitiesPack;
}

const FACE_NORMALS: ReadonlyArray<[number, number, number]> = [
    [0, -1, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0, 0, 1],
    [-1, 0, 0],
    [1, 0, 0],
];

function getBoxFaces(
    cx: number, y0: number, cz: number,
    hw: number, h: number, hd: number,
): Array<[[number, number, number], [number, number, number], [number, number, number], [number, number, number]]> {
    const x0 = cx - hw;
    const x1 = cx + hw;
    const y1 = y0 + h;
    const z0 = cz - hd;
    const z1 = cz + hd;
    return [
        [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], // down
        [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], // up
        [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], // north
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], // south (front)
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], // west
        [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], // east
    ];
}

function hexToRgba(hex: number): [number, number, number, number] {
    return [
        ((hex >> 16) & 0xff) / 255,
        ((hex >> 8) & 0xff) / 255,
        (hex & 0xff) / 255,
        1.0,
    ];
}

/**
 * Builds an indexed textured WebGL mesh for all captured Minecraft entities/mobs
 * using real Minecraft 26.4.1 entity textures from entities_atlas.png.
 */
export function buildMcEntitiesMesh(entities: ReadonlyArray<IEntityRenderRecord>): IMcEntitiesMeshBuffer | null {
    if (entities.length === 0) {
        return null;
    }

    const pack = getEntitiesPack();
    const invAtlas = 1 / (pack.grid * pack.cell);

    const positions: number[] = [];
    const normals: number[] = [];
    const texcoords: number[] = [];
    const tints: number[] = [];
    const blockPositions: number[] = [];
    const indices: number[] = [];

    const emitBox = (
        ex: number, ey: number, ez: number, yawRad: number,
        lx: number, ly: number, lz: number,
        w: number, h: number, d: number,
        faceCol: number, faceRow: number,
        bodyCol: number, bodyRow: number,
        fallbackColor: [number, number, number, number],
    ) => {
        const cosY = Math.cos(yawRad);
        const sinY = Math.sin(yawRad);
        const faceSet = getBoxFaces(lx, ly, lz, w * 0.5, h, d * 0.5);

        const bodyU0 = bodyCol >= 0 ? (bodyCol * pack.cell + pack.pad) * invAtlas : 0;
        const bodyV0 = bodyRow >= 0 ? (bodyRow * pack.cell + pack.pad) * invAtlas : 0;
        const bodyU1 = bodyCol >= 0 ? (bodyCol * pack.cell + pack.pad + pack.tile) * invAtlas : 0;
        const bodyV1 = bodyRow >= 0 ? (bodyRow * pack.cell + pack.pad + pack.tile) * invAtlas : 0;

        const faceU0 = faceCol >= 0 ? (faceCol * pack.cell + pack.pad) * invAtlas : bodyU0;
        const faceV0 = faceRow >= 0 ? (faceRow * pack.cell + pack.pad) * invAtlas : bodyV0;
        const faceU1 = faceCol >= 0 ? (faceCol * pack.cell + pack.pad + pack.tile) * invAtlas : bodyU1;
        const faceV1 = faceRow >= 0 ? (faceRow * pack.cell + pack.pad + pack.tile) * invAtlas : bodyV1;

        for (let f = 0; f < 6; ++f) {
            const corners = faceSet[f];
            const isFront = f === 3 && faceCol >= 0;
            const useTex = (isFront ? faceCol >= 0 : bodyCol >= 0);
            const u0 = isFront ? faceU0 : bodyU0;
            const v0 = isFront ? faceV0 : bodyV0;
            const u1 = isFront ? faceU1 : bodyU1;
            const v1 = isFront ? faceV1 : bodyV1;
            const tint: [number, number, number, number] = useTex ? [1, 1, 1, 1] : fallbackColor;

            const fn = FACE_NORMALS[f];
            const rnx = fn[0] * cosY + fn[2] * sinY;
            const rny = fn[1];
            const rnz = -fn[0] * sinY + fn[2] * cosY;

            const uvPairs: Array<[number, number]> = [
                [u0, v1], [u1, v1], [u1, v0], [u0, v0],
            ];
            const baseVert = positions.length / 3;
            for (let c = 0; c < 4; ++c) {
                const px = corners[c][0];
                const py = corners[c][1];
                const pz = corners[c][2];
                const wx = ex + px * cosY + pz * sinY;
                const wy = ey + py - 0.5;
                const wz = ez - px * sinY + pz * cosY;
                positions.push(wx, wy, wz);
                normals.push(rnx, rny, rnz);
                texcoords.push(useTex ? uvPairs[c][0] : -1, useTex ? uvPairs[c][1] : -1);
                tints.push(tint[0], tint[1], tint[2], tint[3]);
                blockPositions.push(ex, ey, ez);
            }
            indices.push(
                baseVert, baseVert + 1, baseVert + 2,
                baseVert, baseVert + 2, baseVert + 3,
            );
        }
    };

    for (let i = 0; i < entities.length; ++i) {
        const ent = entities[i];
        const normId = ent.id.includes(':') ? ent.id : `minecraft:${ent.id}`;
        const meta = pack.entities[normId];
        const kind = meta ? meta[0] : 'marker';
        const w = meta ? meta[1] : 0.5;
        const h = meta ? meta[2] : 0.8;
        const d = meta ? meta[3] : 0.5;
        const color = hexToRgba(meta ? meta[4] : 0xf4b942);
        const fc = meta ? meta[5] : -1;
        const fr = meta ? meta[6] : -1;
        const bc = meta ? meta[7] : -1;
        const br = meta ? meta[8] : -1;
        // Minecraft yaw=0 faces +Z (south), rotates clockwise around Y
        const yawRad = (-ent.yRot * Math.PI) / 180;

        if (kind === 'armor_stand') {
            const stoneBase: [number, number, number, number] = [0.62, 0.62, 0.62, 1.0];
            // Stone base slab
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, 0.75, 0.08, 0.75, -1, -1, -1, -1, stoneBase);
            // Legs
            emitBox(ent.x, ent.y, ent.z, yawRad, -0.14, 0.08, 0, 0.12, 0.68, 0.12, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0.14, 0.08, 0, 0.12, 0.68, 0.12, -1, -1, bc, br, color);
            // Hip bar
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0.72, 0, 0.48, 0.1, 0.14, -1, -1, bc, br, color);
            // Twin rib posts
            emitBox(ent.x, ent.y, ent.z, yawRad, -0.14, 0.82, 0, 0.1, 0.48, 0.12, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0.14, 0.82, 0, 0.1, 0.48, 0.12, -1, -1, bc, br, color);
            // Shoulder crossbar
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 1.28, 0, 0.75, 0.12, 0.16, -1, -1, bc, br, color);
            // Neck / head post
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 1.4, 0, 0.14, 0.42, 0.14, -1, -1, bc, br, color);
        } else if (kind === 'villager' || kind === 'biped' || kind === 'golem') {
            const legH = h * 0.36;
            const bodyH = h * 0.38;
            const headSize = kind === 'golem' ? 0.5 : 0.48;
            // Legs
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, w * 0.72, legH, d * 0.65, -1, -1, bc, br, color);
            // Torso
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, legH, 0, w * 0.9, bodyH, d * 0.72, -1, -1, bc, br, color);
            // Head with front face crop
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, legH + bodyH, 0, headSize, headSize, headSize, fc, fr, bc, br, color);
        } else if (kind === 'quadruped') {
            const legH = h * 0.38;
            const bodyH = h * 0.48;
            const bodyY = legH;
            emitBox(ent.x, ent.y, ent.z, yawRad, -w * 0.3, 0, d * 0.3, w * 0.24, legH, w * 0.24, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, w * 0.3, 0, d * 0.3, w * 0.24, legH, w * 0.24, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, -w * 0.3, 0, -d * 0.3, w * 0.24, legH, w * 0.24, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, w * 0.3, 0, -d * 0.3, w * 0.24, legH, w * 0.24, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, bodyY, 0, w * 0.85, bodyH, d * 0.8, -1, -1, bc, br, color);
            const headS = Math.min(w * 0.75, 0.52);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, bodyY + bodyH * 0.35, d * 0.48, headS, headS, headS, fc, fr, bc, br, color);
        } else if (kind === 'creeper') {
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, 0.5, 0.38, 0.45, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0.38, 0, 0.48, 0.75, 0.28, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 1.13, 0, 0.5, 0.5, 0.5, fc, fr, bc, br, color);
        } else if (kind === 'boat') {
            const wall = 0.12;
            const sideH = h;
            // Hull floor
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, w, wall, d, bc, br, bc, br, color);
            // Left / right walls
            emitBox(ent.x, ent.y, ent.z, yawRad, -(w * 0.5 - wall * 0.5), wall, 0, wall, sideH - wall, d, bc, br, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, w * 0.5 - wall * 0.5, wall, 0, wall, sideH - wall, d, bc, br, bc, br, color);
            // Front / back walls
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, wall, d * 0.5 - wall * 0.5, w - wall * 2, sideH - wall, wall, bc, br, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, wall, -(d * 0.5 - wall * 0.5), w - wall * 2, sideH - wall, wall, bc, br, bc, br, color);
        } else if (kind === 'minecart') {
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, w, h, d, fc, fr, bc, br, color);
        } else if (kind === 'bird') {
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, h * 0.25, 0, w, h * 0.45, d * 0.8, -1, -1, bc, br, color);
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, h * 0.55, d * 0.35, w * 0.65, h * 0.42, w * 0.65, fc, fr, bc, br, color);
        } else {
            emitBox(ent.x, ent.y, ent.z, yawRad, 0, 0, 0, w, h, d, fc, fr, bc, br, color);
        }
    }

    if (indices.length === 0) {
        return null;
    }

    return {
        position: { numComponents: 3, data: new Float32Array(positions) },
        normal: { numComponents: 3, data: new Float32Array(normals) },
        texcoord: { numComponents: 2, data: new Float32Array(texcoords) },
        tint: { numComponents: 4, data: new Float32Array(tints) },
        blockPosition: { numComponents: 3, data: new Float32Array(blockPositions) },
        indices: { numComponents: 3, data: new Uint32Array(indices) },
        numElements: indices.length,
        entityCount: entities.length,
    };
}
