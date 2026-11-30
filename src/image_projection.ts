import { RGBA } from './colour';
import {
    encodeVoxelKey,
    raycastVoxelGrid,
    VoxelEditGrid,
    VoxelEditInput,
} from './voxel_edit_engine';

export interface IVec3Like {
    x: number;
    y: number;
    z: number;
}

export interface IPlacedImageLayer {
    id: string;
    canvasId: string;
    name: string;
    visible: boolean;
    opacity: number;
    position: IVec3Like; // Offset in voxel units relative to voxel model center
    size: number;        // Base width span in voxel units
    proportionX: number; // Independent width proportion multiplier
    proportionY: number; // Independent height proportion multiplier
    rotationDeg: IVec3Like; // Euler XYZ degrees
}

export interface IPlacedImageBasis {
    right: IVec3Like;
    up: IVec3Like;
    normal: IVec3Like;
}

export interface ICanvasPixelSource {
    width: number;
    height: number;
    pixels: Uint8ClampedArray;
}

function degToRad(deg: number): number {
    return (deg * Math.PI) / 180;
}

function rotatePointXYZ(p: IVec3Like, rotDeg: IVec3Like): IVec3Like {
    const rx = degToRad(rotDeg.x);
    const ry = degToRad(rotDeg.y);
    const rz = degToRad(rotDeg.z);

    // X rotation
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const y1 = p.y * cx - p.z * sx;
    const z1 = p.y * sx + p.z * cx;
    const x1 = p.x;

    // Y rotation
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const x2 = x1 * cy + z1 * sy;
    const z2 = -x1 * sy + z1 * cy;
    const y2 = y1;

    // Z rotation
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    const x3 = x2 * cz - y2 * sz;
    const y3 = x2 * sz + y2 * cz;
    const z3 = z2;

    return { x: x3, y: y3, z: z3 };
}

function normalizeVec(v: IVec3Like): IVec3Like {
    const len = Math.hypot(v.x, v.y, v.z);
    if (len <= 1e-8) {
        return { x: 0, y: 0, z: -1 };
    }
    return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function computePlacedImageBasis(rotationDeg: IVec3Like): IPlacedImageBasis {
    const right = normalizeVec(rotatePointXYZ({ x: 1, y: 0, z: 0 }, rotationDeg));
    const up = normalizeVec(rotatePointXYZ({ x: 0, y: 1, z: 0 }, rotationDeg));
    const normal = normalizeVec(rotatePointXYZ({ x: 0, y: 0, z: -1 }, rotationDeg));
    return { right, up, normal };
}

export function computePlacedImageDimensions(
    layer: Pick<IPlacedImageLayer, 'size' | 'proportionX' | 'proportionY'>,
    imgWidth: number,
    imgHeight: number,
): { widthVoxels: number; heightVoxels: number } {
    const safeImgW = Math.max(1, imgWidth);
    const safeImgH = Math.max(1, imgHeight);
    const aspect = safeImgH / safeImgW;
    const size = Math.max(1, Number.isFinite(layer.size) ? layer.size : 24);
    const propX = Math.max(0.05, Number.isFinite(layer.proportionX) ? layer.proportionX : 1);
    const propY = Math.max(0.05, Number.isFinite(layer.proportionY) ? layer.proportionY : 1);
    return {
        widthVoxels: size * propX,
        heightVoxels: size * aspect * propY,
    };
}

export function getVoxelGridCenter(grid: VoxelEditGrid): IVec3Like {
    const bounds = grid.getBounds();
    if (!bounds) {
        return { x: 0, y: 0, z: 0 };
    }
    return {
        x: (bounds.minX + bounds.maxX) * 0.5,
        y: (bounds.minY + bounds.maxY) * 0.5,
        z: (bounds.minZ + bounds.maxZ) * 0.5,
    };
}

export function reorderPlacedImageLayer(
    layers: readonly IPlacedImageLayer[],
    id: string,
    direction: 'up' | 'down',
): IPlacedImageLayer[] {
    const idx = layers.findIndex((item) => item.id === id);
    if (idx < 0) {
        return [...layers];
    }
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    return movePlacedImageLayer(layers, idx, targetIdx);
}

export function movePlacedImageLayer(
    layers: readonly IPlacedImageLayer[],
    fromIndex: number,
    toIndex: number,
): IPlacedImageLayer[] {
    if (
        fromIndex < 0 ||
        fromIndex >= layers.length ||
        toIndex < 0 ||
        toIndex >= layers.length ||
        fromIndex === toIndex
    ) {
        return [...layers];
    }
    const copy = [...layers];
    const [removed] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, removed);
    return copy;
}

export function raycastPlacedImagePlane(params: {
    rayOrigin: IVec3Like;
    rayDir: IVec3Like;
    planeCenter: IVec3Like;
    basis: IPlacedImageBasis;
    halfWidth: number;
    halfHeight: number;
}): {
    distance: number;
    u: number;
    v: number;
    point: IVec3Like;
} | null {
    const { rayOrigin, rayDir, planeCenter, basis, halfWidth, halfHeight } = params;
    const denom = rayDir.x * basis.normal.x + rayDir.y * basis.normal.y + rayDir.z * basis.normal.z;
    if (Math.abs(denom) < 1e-6) {
        return null;
    }

    const ox = planeCenter.x - rayOrigin.x;
    const oy = planeCenter.y - rayOrigin.y;
    const oz = planeCenter.z - rayOrigin.z;
    const t = (ox * basis.normal.x + oy * basis.normal.y + oz * basis.normal.z) / denom;
    if (t <= 1e-4) {
        return null;
    }

    const px = rayOrigin.x + rayDir.x * t;
    const py = rayOrigin.y + rayDir.y * t;
    const pz = rayOrigin.z + rayDir.z * t;

    const dx = px - planeCenter.x;
    const dy = py - planeCenter.y;
    const dz = pz - planeCenter.z;

    const u = dx * basis.right.x + dy * basis.right.y + dz * basis.right.z;
    const v = dx * basis.up.x + dy * basis.up.y + dz * basis.up.z;

    if (Math.abs(u) > halfWidth || Math.abs(v) > halfHeight) {
        return null;
    }

    return {
        distance: t,
        u,
        v,
        point: { x: px, y: py, z: pz },
    };
}

export function getNormalPresetRotation(
    preset: 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom',
): IVec3Like {
    switch (preset) {
        case 'front':
            return { x: 0, y: 0, z: 0 };
        case 'back':
            return { x: 0, y: 180, z: 0 };
        case 'right':
            return { x: 0, y: 90, z: 0 };
        case 'left':
            return { x: 0, y: -90, z: 0 };
        case 'top':
            return { x: -90, y: 0, z: 0 };
        case 'bottom':
            return { x: 90, y: 0, z: 0 };
    }
}

export function rotationDegFromNormal(normal: IVec3Like): IVec3Like {
    // Converts target unit normal (which starts at (0, 0, -1)) into Euler XYZ rotationDeg.
    // Apply X pitch first (rotX), then Y yaw (rotY), Z = 0:
    // After rotX: (0, sin(rx), -cos(rx)) ->Wait: rotatePointXYZ on (0,0,-1):
    // x1 = 0, y1 = sin(rx), z1 = -cos(rx)
    // x2 = -cos(rx)*sin(ry), y2 = sin(rx), z2 = -cos(rx)*cos(ry)
    const n = normalizeVec(normal);
    const clampY = Math.max(-1, Math.min(1, n.y));
    const rxRad = Math.asin(clampY);
    const ryRad = Math.atan2(-n.x, -n.z);
    return {
        x: Math.round((rxRad * 180) / Math.PI),
        y: Math.round((ryRad * 180) / Math.PI),
        z: 0,
    };
}

function coloursClose(a: RGBA, b: RGBA): boolean {
    return (
        Math.abs(a.r - b.r) < 1e-4 &&
        Math.abs(a.g - b.g) < 1e-4 &&
        Math.abs(a.b - b.b) < 1e-4 &&
        Math.abs(a.a - b.a) < 1e-4
    );
}

export function projectPlacedImagesOntoVoxelGrid(params: {
    grid: VoxelEditGrid;
    layers: readonly IPlacedImageLayer[];
    getCanvasPixels: (canvasId: string) => ICanvasPixelSource | null;
    maxRaysPerAxis?: number;
}): {
    edits: VoxelEditInput[];
    perLayerHits: Array<{ layerId: string; hitVoxelCount: number }>;
} {
    const { grid, layers, getCanvasPixels } = params;
    const maxRaysPerAxis = Math.max(32, params.maxRaysPerAxis ?? 512);

    if (grid.size === 0 || layers.length === 0) {
        return { edits: [], perLayerHits: [] };
    }

    const modelCenter = getVoxelGridCenter(grid);
    const workingColours = new Map<number, RGBA>();
    const perLayerHits: Array<{ layerId: string; hitVoxelCount: number }> = [];

    for (let li = 0; li < layers.length; ++li) {
        const layer = layers[li];
        if (!layer.visible) {
            perLayerHits.push({ layerId: layer.id, hitVoxelCount: 0 });
            continue;
        }

        const source = getCanvasPixels(layer.canvasId);
        if (!source || source.width <= 0 || source.height <= 0) {
            perLayerHits.push({ layerId: layer.id, hitVoxelCount: 0 });
            continue;
        }

        const basis = computePlacedImageBasis(layer.rotationDeg);
        const { widthVoxels, heightVoxels } = computePlacedImageDimensions(
            layer,
            source.width,
            source.height,
        );

        const planeCenter: IVec3Like = {
            x: modelCenter.x + layer.position.x,
            y: modelCenter.y + layer.position.y,
            z: modelCenter.z + layer.position.z,
        };

        const stepsU = Math.min(maxRaysPerAxis, Math.max(source.width, Math.ceil(widthVoxels * 2)));
        const stepsV = Math.min(maxRaysPerAxis, Math.max(source.height, Math.ceil(heightVoxels * 2)));

        const accum = new Map<number, {
            x: number;
            y: number;
            z: number;
            r: number;
            g: number;
            b: number;
            a: number;
            count: number;
        }>();

        for (let sv = 0; sv < stepsV; ++sv) {
            const vFrac = (sv + 0.5) / stepsV; // 0 (top) .. 1 (bottom)
            const vLocal = (0.5 - vFrac) * heightVoxels;
            const py = Math.max(0, Math.min(source.height - 1, Math.floor(vFrac * source.height)));

            for (let su = 0; su < stepsU; ++su) {
                const uFrac = (su + 0.5) / stepsU; // 0 (left) .. 1 (right)
                const uLocal = (uFrac - 0.5) * widthVoxels;
                const px = Math.max(0, Math.min(source.width - 1, Math.floor(uFrac * source.width)));

                const pIdx = (py * source.width + px) * 4;
                const alpha = source.pixels[pIdx + 3];
                if (alpha === 0) {
                    continue;
                }

                const rayOrigin = {
                    x: planeCenter.x + basis.right.x * uLocal + basis.up.x * vLocal,
                    y: planeCenter.y + basis.right.y * uLocal + basis.up.y * vLocal,
                    z: planeCenter.z + basis.right.z * uLocal + basis.up.z * vLocal,
                };

                const hit = raycastVoxelGrid({
                    grid,
                    rayOrigin,
                    rayDir: basis.normal,
                    voxelSize: 1.0,
                    gridOffset: { x: 0, y: 0, z: 0 },
                });

                if (!hit) {
                    continue;
                }

                const [hx, hy, hz] = hit.gridPos;
                const key = encodeVoxelKey(hx, hy, hz);
                let bucket = accum.get(key);
                if (!bucket) {
                    bucket = { x: hx, y: hy, z: hz, r: 0, g: 0, b: 0, a: 0, count: 0 };
                    accum.set(key, bucket);
                }
                bucket.r += source.pixels[pIdx] / 255;
                bucket.g += source.pixels[pIdx + 1] / 255;
                bucket.b += source.pixels[pIdx + 2] / 255;
                bucket.a += alpha / 255;
                bucket.count += 1;
            }
        }

        let layerHits = 0;
        accum.forEach((bucket, key) => {
            const existingCell = grid.get(bucket.x, bucket.y, bucket.z);
            if (!existingCell) {
                return;
            }
            const baseColour = workingColours.get(key) ?? existingCell.colour;
            const srcR = bucket.r / bucket.count;
            const srcG = bucket.g / bucket.count;
            const srcB = bucket.b / bucket.count;
            const srcA = bucket.a / bucket.count;

            const nextColour: RGBA = srcA >= 0.999 ?
                { r: srcR, g: srcG, b: srcB, a: 1.0 } :
                {
                    r: baseColour.r * (1 - srcA) + srcR * srcA,
                    g: baseColour.g * (1 - srcA) + srcG * srcA,
                    b: baseColour.b * (1 - srcA) + srcB * srcA,
                    a: Math.max(baseColour.a, srcA),
                };

            workingColours.set(key, nextColour);
            ++layerHits;
        });

        perLayerHits.push({ layerId: layer.id, hitVoxelCount: layerHits });
    }

    const edits: VoxelEditInput[] = [];
    workingColours.forEach((nextColour, key) => {
        // Recover coordinates from cell
        const cell = grid.getByKey(key);
        if (!cell) {
            return;
        }
        if (!coloursClose(cell.colour, nextColour)) {
            edits.push({
                x: cell.x,
                y: cell.y,
                z: cell.z,
                colour: nextColour,
            });
        }
    });

    return { edits, perLayerHits };
}
