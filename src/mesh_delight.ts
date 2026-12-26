import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import { AppConfig } from './config';
import {
    delightTextureRgba,
    IDelightOptions,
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

/**
 * Applies the fast tone-curve Delighting algorithm to all materials of `mesh` while ALWAYS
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
    let processedAny = false;

    const strength = options.strength ?? 0.85;
    const specularRemoval = options.specularRemoval ?? 0.75;
    const shadowLift = options.shadowLift ?? 0.75;
    const brightnessOffset = options.brightnessOffset ?? 0;

    materials.forEach((mat) => {
        if (mat.type === MaterialType.solid) {
            const solid = mat as SolidMaterial;
            if (!solid.originalColour) {
                solid.originalColour = { ...solid.colour };
            }
            const src = solid.originalColour;
            const [r, g, b] = delightRgb(
                src.r,
                src.g,
                src.b,
                brightnessOffset,
                strength,
                specularRemoval,
                shadowLift,
            );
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

        const res = delightTextureRgba(
            decoded.data,
            decoded.width,
            decoded.height,
            {
                algorithm: 'fast',
                strength,
                specularRemoval,
                shadowLift,
                brightnessOffset,
            },
        );

        const delightedWrap = encodeRgbaToPngWrap(res.rgba, res.width, res.height);
        tex.delightedDiffuse = delightedWrap;
        tex.diffuse = delightedWrap;
        totalSpecFixed += res.specularPixelsFixed;
        gainSum += res.meanIlluminationGain;
        ++gainCount;
        processedAny = true;
    });

    // Reload cached Texture objects used during CPU voxelisation
    mesh.setMaterials(materials);

    const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const state: IMeshDelightState = {
        algorithm: 'fast',
        showingDelighted: processedAny,
        hasBackup: processedAny,
        specularPixelsFixed: totalSpecFixed,
        meanIlluminationGain: gainCount > 0 ? gainSum / gainCount : 1.0,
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

    const nextState: IMeshDelightState = {
        algorithm: 'fast',
        showingDelighted,
        hasBackup: true,
        specularPixelsFixed: mesh.delightState?.specularPixelsFixed ?? 0,
        meanIlluminationGain: mesh.delightState?.meanIlluminationGain ?? 1.0,
        durationMs: mesh.delightState?.durationMs ?? 0,
    };
    mesh.delightState = nextState;
    return nextState;
}
