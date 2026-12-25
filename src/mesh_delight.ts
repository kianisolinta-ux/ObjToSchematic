import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import { AppConfig } from './config';
import {
    delightTextureRgba,
    IDelightGeometryInput,
    IDelightOptions,
    TDelightAlgorithm,
} from './intrinsic_delight';
import { IMeshDelightState, MaterialType, Mesh, SolidMaterial, TexturedMaterial } from './mesh';
import { delightRgb } from './scene_lights';
import { TImageRawWrap } from './texture';

function decodeRawWrap(wrap: TImageRawWrap): { data: Uint8ClampedArray; width: number; height: number } | null {
    const commaIdx = wrap.raw.indexOf(',');
    const b64 = commaIdx >= 0 ? wrap.raw.slice(commaIdx + 1) : wrap.raw;
    if (!b64) return null;
    try {
        const buf = Buffer.from(b64, 'base64');
        const decoded = wrap.filetype === 'png' ?
            PNG.sync.read(buf) :
            jpeg.decode(buf, {
                maxMemoryUsageInMB: AppConfig.Get.MAXIMUM_IMAGE_MEM_ALLOC,
                formatAsRGBA: true,
            });
        return {
            data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
            width: decoded.width,
            height: decoded.height,
        };
    } catch {
        return null;
    }
}

function encodeRgbaToPngWrap(rgba: Uint8ClampedArray, width: number, height: number): TImageRawWrap {
    const png = new PNG({ width, height });
    png.data.set(rgba);
    const buf = PNG.sync.write(png);
    return {
        raw: `data:image/png;base64,${buf.toString('base64')}`,
        filetype: 'png',
    };
}

function buildGeometryForMesh(mesh: Mesh, materialName: string): IDelightGeometryInput | undefined {
    const totalTris = mesh.getTriangleCount();
    if (totalTris === 0) return undefined;

    const positions = new Float32Array(totalTris * 9);
    const normals = new Float32Array(totalTris * 9);
    const uvs = new Float32Array(totalTris * 6);
    const matIndices: number[] = [];

    for (let i = 0; i < totalTris; ++i) {
        const tri = mesh._tris[i];
        const verts = mesh.getWorldVertices(i);
        const norms = mesh.getWorldNormals(i);
        const tex = mesh.getUVs(i);
        const pb = i * 9;
        positions[pb] = verts.v0.x;
        positions[pb + 1] = verts.v0.y;
        positions[pb + 2] = verts.v0.z;
        positions[pb + 3] = verts.v1.x;
        positions[pb + 4] = verts.v1.y;
        positions[pb + 5] = verts.v1.z;
        positions[pb + 6] = verts.v2.x;
        positions[pb + 7] = verts.v2.y;
        positions[pb + 8] = verts.v2.z;

        normals[pb] = norms.v0.x;
        normals[pb + 1] = norms.v0.y;
        normals[pb + 2] = norms.v0.z;
        normals[pb + 3] = norms.v1.x;
        normals[pb + 4] = norms.v1.y;
        normals[pb + 5] = norms.v1.z;
        normals[pb + 6] = norms.v2.x;
        normals[pb + 7] = norms.v2.y;
        normals[pb + 8] = norms.v2.z;

        const ub = i * 6;
        uvs[ub] = tex.uv0.u;
        uvs[ub + 1] = tex.uv0.v;
        uvs[ub + 2] = tex.uv1.u;
        uvs[ub + 3] = tex.uv1.v;
        uvs[ub + 4] = tex.uv2.u;
        uvs[ub + 5] = tex.uv2.v;

        if (tri.material === materialName) {
            matIndices.push(i);
        }
    }

    if (matIndices.length === 0) {
        return undefined;
    }

    return {
        positions,
        normals,
        uvs,
        materialTriIndices: Int32Array.from(matIndices),
    };
}

/**
 * Applies a real Delighting algorithm to all materials of `mesh` while ALWAYS
 * preserving the original unmodified texture in `material.originalDiffuse`
 * (and `material.originalColour` for solid materials).
 * Re-running Delight always reads from `originalDiffuse` so repeated runs never degrade.
 */
export function applyDelightToMesh(
    mesh: Mesh,
    options: IDelightOptions,
): IMeshDelightState {
    const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const materials = mesh.getMaterials();
    let totalSpecFixed = 0;
    let gainSum = 0;
    let gainCount = 0;
    let fittedLightDir: [number, number, number] | undefined;
    let fittedAoStrength: number | undefined;
    let processedAny = false;

    materials.forEach((mat, matName) => {
        if (mat.type === MaterialType.solid) {
            const solid = mat as SolidMaterial;
            if (!solid.originalColour) {
                solid.originalColour = { ...solid.colour };
            }
            const src = solid.originalColour;
            const [r, g, b] = delightRgb(src.r, src.g, src.b, options.brightnessOffset ?? 0);
            solid.delightedColour = { r, g, b, a: src.a };
            solid.colour = { ...solid.delightedColour };
            processedAny = true;
            return;
        }

        const tex = mat as TexturedMaterial;
        const sourceWrap = tex.originalDiffuse ?? tex.diffuse;
        if (!sourceWrap) return;

        // Save immutable original backup on first delight run
        if (!tex.originalDiffuse) {
            tex.originalDiffuse = {
                raw: sourceWrap.raw,
                filetype: sourceWrap.filetype,
            };
        }

        const decoded = decodeRawWrap(tex.originalDiffuse);
        if (!decoded) return;

        const geo = options.algorithm === 'intrinsic' ?
            buildGeometryForMesh(mesh, matName) :
            undefined;

        const res = delightTextureRgba(
            decoded.data,
            decoded.width,
            decoded.height,
            options,
            geo,
        );

        const delightedWrap = encodeRgbaToPngWrap(res.rgba, res.width, res.height);
        tex.delightedDiffuse = delightedWrap;
        tex.diffuse = delightedWrap;
        totalSpecFixed += res.specularPixelsFixed;
        gainSum += res.meanIlluminationGain;
        ++gainCount;
        if (res.fittedLightDir && !fittedLightDir) {
            fittedLightDir = res.fittedLightDir;
        }
        if (res.fittedAoStrength !== undefined && fittedAoStrength === undefined) {
            fittedAoStrength = res.fittedAoStrength;
        }
        processedAny = true;
    });

    // Reload cached Texture objects used during CPU voxelisation
    mesh.setMaterials(materials);

    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const state: IMeshDelightState = {
        algorithm: options.algorithm,
        showingDelighted: processedAny,
        hasBackup: processedAny,
        specularPixelsFixed: totalSpecFixed,
        meanIlluminationGain: gainCount > 0 ? gainSum / gainCount : 1.0,
        fittedLightDir,
        fittedAoStrength,
        durationMs: Math.max(0, endMs - startMs),
    };
    mesh.delightState = state;
    return state;
}

/**
 * Switches between the preserved Original texture and the baked Delighted texture
 * without recomputing or discarding either version.
 */
export function setMeshDelightActive(mesh: Mesh, useDelighted: boolean): IMeshDelightState | undefined {
    const materials = mesh.getMaterials();
    let hasBackup = false;
    let showingDelighted = false;

    materials.forEach((mat) => {
        if (mat.type === MaterialType.solid) {
            const solid = mat as SolidMaterial;
            if (solid.originalColour) {
                hasBackup = true;
                if (useDelighted && solid.delightedColour) {
                    solid.colour = { ...solid.delightedColour };
                    showingDelighted = true;
                } else {
                    solid.colour = { ...solid.originalColour };
                }
            }
            return;
        }
        const tex = mat as TexturedMaterial;
        if (tex.originalDiffuse) {
            hasBackup = true;
            if (useDelighted && tex.delightedDiffuse) {
                tex.diffuse = tex.delightedDiffuse;
                showingDelighted = true;
            } else {
                tex.diffuse = tex.originalDiffuse;
            }
        }
    });

    mesh.setMaterials(materials);
    if (!hasBackup) {
        mesh.delightState = undefined;
        return undefined;
    }

    const prevAlgo: TDelightAlgorithm = mesh.delightState?.algorithm ?? 'retinex';
    const nextState: IMeshDelightState = {
        algorithm: prevAlgo,
        showingDelighted,
        hasBackup: true,
        specularPixelsFixed: mesh.delightState?.specularPixelsFixed ?? 0,
        meanIlluminationGain: mesh.delightState?.meanIlluminationGain ?? 1.0,
        fittedLightDir: mesh.delightState?.fittedLightDir,
        fittedAoStrength: mesh.delightState?.fittedAoStrength,
        durationMs: mesh.delightState?.durationMs ?? 0,
    };
    mesh.delightState = nextState;
    return nextState;
}
