import ATLAS_BLOCKS from '../../res/minecraft/atlases/blocks.atlas';
import BLOCKS_TEXTURE from '../../res/minecraft/atlases/blocks.png';

interface IAtlasTextureEntry {
    atlasColumn: number;
    atlasRow: number;
}

interface IAtlasBlockFaces {
    up: string;
    down: string;
    north: string;
    east: string;
    south: string;
    west: string;
}

interface IParsedAtlasLookup {
    cellSize: number;
    textures: Record<string, IAtlasTextureEntry>;
    blocks: Map<string, IAtlasBlockFaces>;
}

const TILE_SIZE = 16;
const TILE_PAD = 16;
const ICON_SIZE = 32;

let _atlasLookup: IParsedAtlasLookup | null = null;
let _atlasImage: HTMLImageElement | null = null;
let _atlasLoadStarted = false;
let _atlasReady = false;

const _iconCache = new Map<string, string | null>();
const _listeners = new Set<() => void>();

function getAtlasLookup(): IParsedAtlasLookup | null {
    if (_atlasLookup) {
        return _atlasLookup;
    }
    try {
        const parsed = JSON.parse(ATLAS_BLOCKS) as {
            textures?: Record<string, IAtlasTextureEntry>;
            blocks?: Array<{ name: string; faces: IAtlasBlockFaces }>;
        };
        const blocks = new Map<string, IAtlasBlockFaces>();
        if (Array.isArray(parsed.blocks)) {
            for (const b of parsed.blocks) {
                blocks.set(b.name, b.faces);
            }
        }
        _atlasLookup = {
            cellSize: TILE_SIZE + TILE_PAD * 2, // 48px cell in 3x3 padded blocks.png
            textures: parsed.textures ?? {},
            blocks,
        };
        return _atlasLookup;
    } catch {
        return null;
    }
}

function resolveTextureSrc(): string {
    if (typeof BLOCKS_TEXTURE === 'object' && BLOCKS_TEXTURE !== null && 'default' in BLOCKS_TEXTURE) {
        return String((BLOCKS_TEXTURE as { default: unknown }).default);
    }
    return String(BLOCKS_TEXTURE);
}

function ensureAtlasImageLoaded(): void {
    if (_atlasLoadStarted || typeof Image === 'undefined') {
        return;
    }
    _atlasLoadStarted = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
        _atlasImage = img;
        _atlasReady = true;
        _iconCache.clear();
        _listeners.forEach((cb) => {
            cb();
        });
    };
    img.onerror = () => {
        _atlasReady = false;
    };
    img.src = resolveTextureSrc();
}

function drawShadedFace(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    srcX: number,
    srcY: number,
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    shadeAlpha: number,
    isTranslucent: boolean,
): void {
    ctx.save();
    ctx.setTransform(a, b, c, d, e, f);
    ctx.imageSmoothingEnabled = false;
    // Slight bleed prevents sub-pixel hairlines between opaque isometric faces.
    const pad = isTranslucent ? 0 : 0.08;
    ctx.drawImage(
        img,
        srcX,
        srcY,
        TILE_SIZE,
        TILE_SIZE,
        -pad,
        -pad,
        TILE_SIZE + pad * 2,
        TILE_SIZE + pad * 2,
    );
    if (shadeAlpha > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${shadeAlpha})`;
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
    }
    ctx.restore();
}

function renderIsoBlockIcon(blockName: string): string | null {
    if (typeof document === 'undefined' || !_atlasReady || !_atlasImage) {
        return null;
    }
    const lookup = getAtlasLookup();
    if (!lookup) {
        return null;
    }
    const faces = lookup.blocks.get(blockName);
    if (!faces) {
        return null;
    }

    const upTex = lookup.textures[faces.up];
    const leftTex = lookup.textures[faces.west];
    const rightTex = lookup.textures[faces.south];
    if (!upTex || !leftTex || !rightTex) {
        return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        return null;
    }

    const cell = lookup.cellSize;
    const isTranslucent =
        blockName.includes('glass') ||
        blockName.endsWith(':ice') ||
        blockName.includes('frosted_ice');

    // Render faces into isolated offscreen canvases so source-atop shading only affects that face.
    const shadeFaceToData = (tex: IAtlasTextureEntry, shadeAlpha: number): HTMLCanvasElement => {
        const faceCanvas = document.createElement('canvas');
        faceCanvas.width = TILE_SIZE;
        faceCanvas.height = TILE_SIZE;
        const fctx = faceCanvas.getContext('2d')!;
        fctx.imageSmoothingEnabled = false;
        fctx.drawImage(
            _atlasImage!,
            tex.atlasColumn * cell + TILE_PAD,
            tex.atlasRow * cell + TILE_PAD,
            TILE_SIZE,
            TILE_SIZE,
            0,
            0,
            TILE_SIZE,
            TILE_SIZE,
        );
        if (shadeAlpha > 0) {
            fctx.globalCompositeOperation = 'source-atop';
            fctx.fillStyle = `rgba(0, 0, 0, ${shadeAlpha})`;
            fctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
        }
        return faceCanvas;
    };

    const upCanvas = shadeFaceToData(upTex, 0);
    const leftCanvas = shadeFaceToData(leftTex, 0.14);
    const rightCanvas = shadeFaceToData(rightTex, 0.3);

    const drawTransformed = (
        faceCanvas: HTMLCanvasElement,
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number,
    ) => {
        drawShadedFace(ctx, faceCanvas as unknown as HTMLImageElement, 0, 0, a, b, c, d, e, f, 0, isTranslucent);
    };

    // Isometric vertices on 32x32 canvas:
    // T(16, 1.5), L(3, 8.5), R(29, 8.5), C(16, 15.5), BL(3, 23.5), BR(29, 23.5), B(16, 30.5)
    drawTransformed(upCanvas, 13 / 16, 7 / 16, -13 / 16, 7 / 16, 16, 1.5);
    drawTransformed(leftCanvas, 13 / 16, 7 / 16, 0, 15 / 16, 3, 8.5);
    drawTransformed(rightCanvas, 13 / 16, -7 / 16, 0, 15 / 16, 16, 15.5);

    return canvas.toDataURL('image/png');
}

export function onBlockIconsReady(callback: () => void): () => void {
    _listeners.add(callback);
    ensureAtlasImageLoaded();
    return () => {
        _listeners.delete(callback);
    };
}

export function getBlockIconUrl(blockName: string): string | null {
    ensureAtlasImageLoaded();
    if (!_atlasReady) {
        return null;
    }
    const normalized = blockName.includes(':') ? blockName : `minecraft:${blockName}`;
    if (_iconCache.has(normalized)) {
        return _iconCache.get(normalized) ?? null;
    }
    const url = renderIsoBlockIcon(normalized);
    _iconCache.set(normalized, url);
    return url;
}
