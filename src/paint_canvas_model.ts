export type TImageFitMode = 'stretch' | 'custom';

export interface ICanvasBoundsRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface IUploadedImageOverlay {
    srcWidth: number;
    srcHeight: number;
    srcPixels: Uint8ClampedArray;
    mode: TImageFitMode;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
}

export interface IPaintCanvasDocument {
    id: string;
    name: string;
    width: number;
    height: number;
    paintPixels: Uint8ClampedArray;
    imageOverlay: IUploadedImageOverlay | null;
    cropBounds: ICanvasBoundsRect;
    revision: number;
}

export interface IRGBA255 {
    r: number;
    g: number;
    b: number;
    a: number;
}

export const MIN_CANVAS_DIM = 4;
export const MAX_CANVAS_DIM = 1024;

export function clampCanvasDimension(value: number, fallback = 64): number {
    if (!Number.isFinite(value)) {
        return fallback;
    }
    return Math.max(MIN_CANVAS_DIM, Math.min(MAX_CANVAS_DIM, Math.round(value)));
}

export function createPaintCanvasDocument(options?: {
    id?: string;
    name?: string;
    width?: number;
    height?: number;
    fill?: IRGBA255;
}): IPaintCanvasDocument {
    const width = clampCanvasDimension(options?.width ?? 64, 64);
    const height = clampCanvasDimension(options?.height ?? 64, 64);
    const paintPixels = new Uint8ClampedArray(width * height * 4);
    if (options?.fill) {
        const { r, g, b, a } = options.fill;
        for (let i = 0; i < paintPixels.length; i += 4) {
            paintPixels[i] = r;
            paintPixels[i + 1] = g;
            paintPixels[i + 2] = b;
            paintPixels[i + 3] = a;
        }
    }
    return {
        id: options?.id ?? 'canvas-1',
        name: options?.name ?? 'Canvas 1',
        width,
        height,
        paintPixels,
        imageOverlay: null,
        cropBounds: { x: 0, y: 0, width, height },
        revision: 1,
    };
}

export function clonePaintCanvasDocument(
    doc: IPaintCanvasDocument,
    newId: string,
    newName?: string,
): IPaintCanvasDocument {
    return {
        id: newId,
        name: newName ?? `${doc.name} (Copy)`,
        width: doc.width,
        height: doc.height,
        paintPixels: new Uint8ClampedArray(doc.paintPixels),
        imageOverlay: doc.imageOverlay ?
            {
                ...doc.imageOverlay,
                srcPixels: new Uint8ClampedArray(doc.imageOverlay.srcPixels),
            } :
            null,
        cropBounds: { ...doc.cropBounds },
        revision: 1,
    };
}

export function normalizeCropBounds(
    bounds: Partial<ICanvasBoundsRect>,
    canvasWidth: number,
    canvasHeight: number,
): ICanvasBoundsRect {
    const rawX = Math.round(Number.isFinite(bounds.x) ? Number(bounds.x) : 0);
    const rawY = Math.round(Number.isFinite(bounds.y) ? Number(bounds.y) : 0);
    const x = Math.max(0, Math.min(canvasWidth - 1, rawX));
    const y = Math.max(0, Math.min(canvasHeight - 1, rawY));
    const maxW = Math.max(1, canvasWidth - x);
    const maxH = Math.max(1, canvasHeight - y);
    const width = Math.max(1, Math.min(maxW, Math.round(Number.isFinite(bounds.width) ? Number(bounds.width) : maxW)));
    const height = Math.max(1, Math.min(maxH, Math.round(Number.isFinite(bounds.height) ? Number(bounds.height) : maxH)));
    return { x, y, width, height };
}

export function resizePaintCanvas(
    doc: IPaintCanvasDocument,
    rawWidth: number,
    rawHeight: number,
    anchor: 'top-left' | 'center' = 'top-left',
): IPaintCanvasDocument {
    const newWidth = clampCanvasDimension(rawWidth, doc.width);
    const newHeight = clampCanvasDimension(rawHeight, doc.height);
    const nextPixels = new Uint8ClampedArray(newWidth * newHeight * 4);

    const offsetX = anchor === 'center' ? Math.floor((newWidth - doc.width) / 2) : 0;
    const offsetY = anchor === 'center' ? Math.floor((newHeight - doc.height) / 2) : 0;

    for (let sy = 0; sy < doc.height; ++sy) {
        const dy = sy + offsetY;
        if (dy < 0 || dy >= newHeight) {
            continue;
        }
        for (let sx = 0; sx < doc.width; ++sx) {
            const dx = sx + offsetX;
            if (dx < 0 || dx >= newWidth) {
                continue;
            }
            const sIdx = (sy * doc.width + sx) * 4;
            const dIdx = (dy * newWidth + dx) * 4;
            nextPixels[dIdx] = doc.paintPixels[sIdx];
            nextPixels[dIdx + 1] = doc.paintPixels[sIdx + 1];
            nextPixels[dIdx + 2] = doc.paintPixels[sIdx + 2];
            nextPixels[dIdx + 3] = doc.paintPixels[sIdx + 3];
        }
    }

    let nextOverlay: IUploadedImageOverlay | null = null;
    if (doc.imageOverlay) {
        if (doc.imageOverlay.mode === 'stretch') {
            nextOverlay = {
                ...doc.imageOverlay,
                offsetX: 0,
                offsetY: 0,
                width: newWidth,
                height: newHeight,
            };
        } else {
            nextOverlay = {
                ...doc.imageOverlay,
                offsetX: doc.imageOverlay.offsetX + offsetX,
                offsetY: doc.imageOverlay.offsetY + offsetY,
            };
        }
    }

    return {
        ...doc,
        width: newWidth,
        height: newHeight,
        paintPixels: nextPixels,
        imageOverlay: nextOverlay,
        cropBounds: { x: 0, y: 0, width: newWidth, height: newHeight },
        revision: doc.revision + 1,
    };
}

export function cropPaintCanvasToBounds(
    doc: IPaintCanvasDocument,
    rawBounds: ICanvasBoundsRect,
): IPaintCanvasDocument {
    const safe = normalizeCropBounds(rawBounds, doc.width, doc.height);
    const outW = clampCanvasDimension(safe.width, safe.width);
    const outH = clampCanvasDimension(safe.height, safe.height);
    const nextPixels = new Uint8ClampedArray(outW * outH * 4);

    const copyW = Math.min(safe.width, outW);
    const copyH = Math.min(safe.height, outH);

    for (let y = 0; y < copyH; ++y) {
        const sy = safe.y + y;
        if (sy < 0 || sy >= doc.height) {
            continue;
        }
        for (let x = 0; x < copyW; ++x) {
            const sx = safe.x + x;
            if (sx < 0 || sx >= doc.width) {
                continue;
            }
            const sIdx = (sy * doc.width + sx) * 4;
            const dIdx = (y * outW + x) * 4;
            nextPixels[dIdx] = doc.paintPixels[sIdx];
            nextPixels[dIdx + 1] = doc.paintPixels[sIdx + 1];
            nextPixels[dIdx + 2] = doc.paintPixels[sIdx + 2];
            nextPixels[dIdx + 3] = doc.paintPixels[sIdx + 3];
        }
    }

    let nextOverlay: IUploadedImageOverlay | null = null;
    if (doc.imageOverlay) {
        if (doc.imageOverlay.mode === 'stretch') {
            nextOverlay = {
                ...doc.imageOverlay,
                offsetX: 0,
                offsetY: 0,
                width: outW,
                height: outH,
            };
        } else {
            nextOverlay = {
                ...doc.imageOverlay,
                offsetX: doc.imageOverlay.offsetX - safe.x,
                offsetY: doc.imageOverlay.offsetY - safe.y,
            };
        }
    }

    return {
        ...doc,
        width: outW,
        height: outH,
        paintPixels: nextPixels,
        imageOverlay: nextOverlay,
        cropBounds: { x: 0, y: 0, width: outW, height: outH },
        revision: doc.revision + 1,
    };
}

export function setUploadedImageOnCanvas(
    doc: IPaintCanvasDocument,
    srcPixels: Uint8ClampedArray,
    srcWidth: number,
    srcHeight: number,
    mode: TImageFitMode = 'stretch',
): IPaintCanvasDocument {
    const safeSrcW = Math.max(1, Math.round(srcWidth));
    const safeSrcH = Math.max(1, Math.round(srcHeight));
    const overlay: IUploadedImageOverlay = mode === 'stretch' ?
        {
            srcWidth: safeSrcW,
            srcHeight: safeSrcH,
            srcPixels: new Uint8ClampedArray(srcPixels),
            mode: 'stretch',
            offsetX: 0,
            offsetY: 0,
            width: doc.width,
            height: doc.height,
        } :
        {
            srcWidth: safeSrcW,
            srcHeight: safeSrcH,
            srcPixels: new Uint8ClampedArray(srcPixels),
            mode: 'custom',
            offsetX: 0,
            offsetY: 0,
            width: Math.min(doc.width, safeSrcW),
            height: Math.min(doc.height, safeSrcH),
        };

    return {
        ...doc,
        imageOverlay: overlay,
        revision: doc.revision + 1,
    };
}

export function updateUploadedImageTransform(
    doc: IPaintCanvasDocument,
    patch: Partial<Pick<IUploadedImageOverlay, 'mode' | 'offsetX' | 'offsetY' | 'width' | 'height'>>,
): IPaintCanvasDocument {
    if (!doc.imageOverlay) {
        return doc;
    }
    const prev = doc.imageOverlay;
    const mode = patch.mode ?? prev.mode;
    const overlay: IUploadedImageOverlay = mode === 'stretch' ?
        {
            ...prev,
            mode: 'stretch',
            offsetX: 0,
            offsetY: 0,
            width: doc.width,
            height: doc.height,
        } :
        {
            ...prev,
            mode: 'custom',
            offsetX: Math.round(patch.offsetX ?? prev.offsetX),
            offsetY: Math.round(patch.offsetY ?? prev.offsetY),
            width: Math.max(1, Math.round(patch.width ?? prev.width)),
            height: Math.max(1, Math.round(patch.height ?? prev.height)),
        };

    return {
        ...doc,
        imageOverlay: overlay,
        revision: doc.revision + 1,
    };
}

export function compositeCanvasPixels(doc: IPaintCanvasDocument): Uint8ClampedArray {
    const out = new Uint8ClampedArray(doc.width * doc.height * 4);

    if (doc.imageOverlay) {
        const ov = doc.imageOverlay;
        const ovW = Math.max(1, ov.width);
        const ovH = Math.max(1, ov.height);
        const startX = Math.max(0, Math.floor(ov.offsetX));
        const startY = Math.max(0, Math.floor(ov.offsetY));
        const endX = Math.min(doc.width, Math.ceil(ov.offsetX + ovW));
        const endY = Math.min(doc.height, Math.ceil(ov.offsetY + ovH));

        for (let y = startY; y < endY; ++y) {
            const v = (y + 0.5 - ov.offsetY) / ovH;
            const sy = Math.max(0, Math.min(ov.srcHeight - 1, Math.floor(v * ov.srcHeight)));
            for (let x = startX; x < endX; ++x) {
                const u = (x + 0.5 - ov.offsetX) / ovW;
                const sx = Math.max(0, Math.min(ov.srcWidth - 1, Math.floor(u * ov.srcWidth)));
                const sIdx = (sy * ov.srcWidth + sx) * 4;
                const dIdx = (y * doc.width + x) * 4;
                out[dIdx] = ov.srcPixels[sIdx];
                out[dIdx + 1] = ov.srcPixels[sIdx + 1];
                out[dIdx + 2] = ov.srcPixels[sIdx + 2];
                out[dIdx + 3] = ov.srcPixels[sIdx + 3];
            }
        }
    }

    // Alpha-composite paintPixels on top of overlay
    const totalBytes = doc.width * doc.height * 4;
    for (let i = 0; i < totalBytes; i += 4) {
        const pa = doc.paintPixels[i + 3];
        if (pa === 0) {
            continue;
        }
        if (pa === 255 || out[i + 3] === 0) {
            out[i] = doc.paintPixels[i];
            out[i + 1] = doc.paintPixels[i + 1];
            out[i + 2] = doc.paintPixels[i + 2];
            out[i + 3] = pa;
            continue;
        }
        const sa = pa / 255;
        const da = out[i + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) {
            continue;
        }
        out[i] = Math.round((doc.paintPixels[i] * sa + out[i] * da * (1 - sa)) / outA);
        out[i + 1] = Math.round((doc.paintPixels[i + 1] * sa + out[i + 1] * da * (1 - sa)) / outA);
        out[i + 2] = Math.round((doc.paintPixels[i + 2] * sa + out[i + 2] * da * (1 - sa)) / outA);
        out[i + 3] = Math.round(outA * 255);
    }

    return out;
}

export function computeNonEmptyPixelBounds(
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
): ICanvasBoundsRect | null {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; ++y) {
        for (let x = 0; x < width; ++x) {
            const a = pixels[(y * width + x) * 4 + 3];
            if (a > 0) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    if (maxX < minX || maxY < minY) {
        return null;
    }

    return {
        x: minX,
        y: minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
    };
}

export function bakeImageOverlayIntoPaintPixels(doc: IPaintCanvasDocument): IPaintCanvasDocument {
    if (!doc.imageOverlay) {
        return doc;
    }
    const merged = compositeCanvasPixels(doc);
    return {
        ...doc,
        paintPixels: merged,
        imageOverlay: null,
        revision: doc.revision + 1,
    };
}

export function clearPaintCanvasPixels(doc: IPaintCanvasDocument): void {
    doc.paintPixels.fill(0);
    doc.imageOverlay = null;
    doc.revision += 1;
}

export function drawBrushDabOnCanvas(
    doc: IPaintCanvasDocument,
    cx: number,
    cy: number,
    radius: number,
    colour: IRGBA255,
    erase = false,
): boolean {
    const rx = Math.round(cx);
    const ry = Math.round(cy);
    const r = Math.max(0, Math.round(radius));
    const rSq = r === 0 ? 0.25 : r * r + 0.25;
    let changed = false;

    const minX = Math.max(0, rx - r);
    const maxX = Math.min(doc.width - 1, rx + r);
    const minY = Math.max(0, ry - r);
    const maxY = Math.min(doc.height - 1, ry + r);

    for (let y = minY; y <= maxY; ++y) {
        const dy = y - ry;
        for (let x = minX; x <= maxX; ++x) {
            const dx = x - rx;
            if (dx * dx + dy * dy > rSq) {
                continue;
            }
            const idx = (y * doc.width + x) * 4;
            if (erase) {
                if (doc.paintPixels[idx + 3] !== 0) {
                    doc.paintPixels[idx] = 0;
                    doc.paintPixels[idx + 1] = 0;
                    doc.paintPixels[idx + 2] = 0;
                    doc.paintPixels[idx + 3] = 0;
                    changed = true;
                }
            } else {
                const targetA = colour.a ?? 255;
                if (
                    doc.paintPixels[idx] !== colour.r ||
                    doc.paintPixels[idx + 1] !== colour.g ||
                    doc.paintPixels[idx + 2] !== colour.b ||
                    doc.paintPixels[idx + 3] !== targetA
                ) {
                    doc.paintPixels[idx] = colour.r;
                    doc.paintPixels[idx + 1] = colour.g;
                    doc.paintPixels[idx + 2] = colour.b;
                    doc.paintPixels[idx + 3] = targetA;
                    changed = true;
                }
            }
        }
    }

    if (changed) {
        doc.revision += 1;
    }
    return changed;
}

export function drawLineOnCanvas(
    doc: IPaintCanvasDocument,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    colour: IRGBA255,
    erase = false,
): boolean {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const steps = Math.max(1, Math.ceil(Math.max(dx, dy)));
    let changed = false;

    for (let i = 0; i <= steps; ++i) {
        const t = i / steps;
        const px = Math.round(x0 + (x1 - x0) * t);
        const py = Math.round(y0 + (y1 - y0) * t);
        if (drawBrushDabOnCanvas(doc, px, py, radius, colour, erase)) {
            changed = true;
        }
    }

    return changed;
}

export function floodFillCanvas(
    doc: IPaintCanvasDocument,
    startX: number,
    startY: number,
    colour: IRGBA255,
): boolean {
    const sx = Math.round(startX);
    const sy = Math.round(startY);
    if (sx < 0 || sx >= doc.width || sy < 0 || sy >= doc.height) {
        return false;
    }

    const startIdx = (sy * doc.width + sx) * 4;
    const targetR = doc.paintPixels[startIdx];
    const targetG = doc.paintPixels[startIdx + 1];
    const targetB = doc.paintPixels[startIdx + 2];
    const targetA = doc.paintPixels[startIdx + 3];
    const fillA = colour.a ?? 255;

    if (
        targetR === colour.r &&
        targetG === colour.g &&
        targetB === colour.b &&
        targetA === fillA
    ) {
        return false;
    }

    const visited = new Uint8Array(doc.width * doc.height);
    const stack: number[] = [sx, sy];
    let changed = false;

    while (stack.length > 0) {
        const y = stack.pop()!;
        const x = stack.pop()!;
        const flat = y * doc.width + x;
        if (visited[flat]) {
            continue;
        }
        visited[flat] = 1;

        const idx = flat * 4;
        if (
            doc.paintPixels[idx] !== targetR ||
            doc.paintPixels[idx + 1] !== targetG ||
            doc.paintPixels[idx + 2] !== targetB ||
            doc.paintPixels[idx + 3] !== targetA
        ) {
            continue;
        }

        doc.paintPixels[idx] = colour.r;
        doc.paintPixels[idx + 1] = colour.g;
        doc.paintPixels[idx + 2] = colour.b;
        doc.paintPixels[idx + 3] = fillA;
        changed = true;

        if (x > 0) stack.push(x - 1, y);
        if (x + 1 < doc.width) stack.push(x + 1, y);
        if (y > 0) stack.push(x, y - 1);
        if (y + 1 < doc.height) stack.push(x, y + 1);
    }

    if (changed) {
        doc.revision += 1;
    }
    return changed;
}
