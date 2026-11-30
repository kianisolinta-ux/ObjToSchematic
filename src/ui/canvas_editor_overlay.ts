import { LOC } from '../localiser';
import {
    clearPaintCanvasPixels,
    compositeCanvasPixels,
    cropPaintCanvasToBounds,
    drawBrushDabOnCanvas,
    drawLineOnCanvas,
    floodFillCanvas,
    IPaintCanvasDocument,
    normalizeCropBounds,
    updateUploadedImageTransform,
} from '../paint_canvas_model';
import { hexToRgba, rgbaToBytes, rgbaToHex } from '../voxel_painting';

export type TCanvasEditorTool = 'brush' | 'eraser' | 'eyedropper' | 'fill' | 'move-image' | 'crop';

export interface ICanvasEditorCallbacks {
    getActiveDocument: () => IPaintCanvasDocument;
    replaceActiveDocument: (doc: IPaintCanvasDocument) => void;
    getActiveColourHex: () => string;
    onColourPicked: (hex: string) => void;
    onDocumentChanged: () => void;
    onCloseRequested: () => void;
}

export class PaintCanvasEditorOverlay {
    private _callbacks: ICanvasEditorCallbacks;
    private _rootEl: HTMLDivElement | null = null;
    private _stageEl: HTMLDivElement | null = null;
    private _displayCanvas: HTMLCanvasElement | null = null;
    private _isOpen = false;
    private _tool: TCanvasEditorTool = 'brush';
    private _brushRadius = 0; // 0 => 1px, 1 => 3px diameter etc.
    private _zoom = 1;
    private _autoFit = true;
    private _undoStack: Array<{ width: number; height: number; pixels: Uint8ClampedArray }> = [];

    private _isDrawing = false;
    private _lastPx: { x: number; y: number } | null = null;
    private _dragMode:
        | 'none'
        | 'draw'
        | 'img-move'
        | 'img-se'
        | 'img-e'
        | 'img-s'
        | 'crop-move'
        | 'crop-nw'
        | 'crop-se' = 'none';
    private _dragStartCanvasPt = { x: 0, y: 0 };
    private _dragStartOverlay = { x: 0, y: 0, w: 1, h: 1 };
    private _dragStartCrop = { x: 0, y: 0, width: 1, height: 1 };
    private _offscreenCanvas: HTMLCanvasElement | null = null;

    public constructor(callbacks: ICanvasEditorCallbacks) {
        this._callbacks = callbacks;
    }

    public isOpen(): boolean {
        return this._isOpen;
    }

    public open(): void {
        this._ensureDOM();
        this._isOpen = true;
        this._autoFit = true;
        if (this._rootEl) {
            this._rootEl.classList.remove('hide');
        }
        this._syncToolbarUI();
        this.render();
    }

    public close(): void {
        this._isOpen = false;
        this._isDrawing = false;
        this._dragMode = 'none';
        if (this._rootEl) {
            this._rootEl.classList.add('hide');
        }
    }

    public resetHistory(): void {
        this._undoStack = [];
    }

    public refreshTranslations(): void {
        if (!this._rootEl) {
            return;
        }
        this._rebuildToolbarHTML();
        this._syncToolbarUI();
        this.render();
    }

    public render(): void {
        if (!this._isOpen || !this._displayCanvas || !this._stageEl) {
            return;
        }
        const doc = this._callbacks.getActiveDocument();
        const stageRect = this._stageEl.getBoundingClientRect();
        const availW = Math.max(120, stageRect.width - 48);
        const availH = Math.max(120, stageRect.height - 48);

        if (this._autoFit) {
            const fitZoom = Math.min(availW / doc.width, availH / doc.height);
            this._zoom = Math.max(1, Math.min(32, fitZoom));
        }

        const displayW = Math.max(40, Math.round(doc.width * this._zoom));
        const displayH = Math.max(40, Math.round(doc.height * this._zoom));

        if (this._displayCanvas.width !== displayW || this._displayCanvas.height !== displayH) {
            this._displayCanvas.width = displayW;
            this._displayCanvas.height = displayH;
            this._displayCanvas.style.width = `${displayW}px`;
            this._displayCanvas.style.height = `${displayH}px`;
        }

        const ctx = this._displayCanvas.getContext('2d');
        if (!ctx) {
            return;
        }

        ctx.clearRect(0, 0, displayW, displayH);

        // Draw crisp checkerboard background
        const cellPx = Math.max(8, Math.min(20, Math.round(this._zoom)));
        for (let y = 0; y < displayH; y += cellPx) {
            const row = Math.floor(y / cellPx);
            for (let x = 0; x < displayW; x += cellPx) {
                const col = Math.floor(x / cellPx);
                ctx.fillStyle = (row + col) % 2 === 0 ? '#262b33' : '#1b1f26';
                ctx.fillRect(x, y, cellPx, cellPx);
            }
        }

        // Composite document onto offscreen canvas at 1:1
        if (!this._offscreenCanvas) {
            this._offscreenCanvas = document.createElement('canvas');
        }
        if (this._offscreenCanvas.width !== doc.width || this._offscreenCanvas.height !== doc.height) {
            this._offscreenCanvas.width = doc.width;
            this._offscreenCanvas.height = doc.height;
        }
        const offCtx = this._offscreenCanvas.getContext('2d');
        if (offCtx) {
            const comp = compositeCanvasPixels(doc);
            const imgData = offCtx.createImageData(doc.width, doc.height);
            imgData.data.set(comp);
            offCtx.putImageData(imgData, 0, 0);

            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(this._offscreenCanvas, 0, 0, displayW, displayH);
        }

        // Pixel grid at high zoom
        if (this._zoom >= 8) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = 1; x < doc.width; ++x) {
                const gx = Math.round(x * this._zoom) + 0.5;
                ctx.moveTo(gx, 0);
                ctx.lineTo(gx, displayH);
            }
            for (let y = 1; y < doc.height; ++y) {
                const gy = Math.round(y * this._zoom) + 0.5;
                ctx.moveTo(0, gy);
                ctx.lineTo(displayW, gy);
            }
            ctx.stroke();
        }

        // Uploaded image overlay transform frame
        if (doc.imageOverlay && (this._tool === 'move-image' || doc.imageOverlay.mode === 'custom')) {
            const ov = doc.imageOverlay;
            const ox = ov.offsetX * this._zoom;
            const oy = ov.offsetY * this._zoom;
            const ow = ov.width * this._zoom;
            const oh = ov.height * this._zoom;

            ctx.save();
            ctx.strokeStyle = this._tool === 'move-image' ? '#22d3ee' : 'rgba(34, 211, 238, 0.45)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 4]);
            ctx.strokeRect(ox, oy, ow, oh);
            ctx.setLineDash([]);

            if (this._tool === 'move-image' && ov.mode === 'custom') {
                const drawHandle = (hx: number, hy: number) => {
                    ctx.fillStyle = '#22d3ee';
                    ctx.strokeStyle = '#0f172a';
                    ctx.lineWidth = 1.5;
                    ctx.fillRect(hx - 5, hy - 5, 10, 10);
                    ctx.strokeRect(hx - 5, hy - 5, 10, 10);
                };
                drawHandle(ox + ow, oy + oh);
                drawHandle(ox + ow, oy + oh * 0.5);
                drawHandle(ox + ow * 0.5, oy + oh);
            }
            ctx.restore();
        }

        // Crop bounds frame
        if (this._tool === 'crop') {
            const cb = normalizeCropBounds(doc.cropBounds, doc.width, doc.height);
            const cx = cb.x * this._zoom;
            const cy = cb.y * this._zoom;
            const cw = cb.width * this._zoom;
            const ch = cb.height * this._zoom;

            ctx.save();
            ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
            ctx.fillRect(0, 0, displayW, cy);
            ctx.fillRect(0, cy + ch, displayW, displayH - (cy + ch));
            ctx.fillRect(0, cy, cx, ch);
            ctx.fillRect(cx + cw, cy, displayW - (cx + cw), ch);

            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 4]);
            ctx.strokeRect(cx, cy, cw, ch);
            ctx.setLineDash([]);

            const drawCorner = (hx: number, hy: number) => {
                ctx.fillStyle = '#facc15';
                ctx.strokeStyle = '#111827';
                ctx.lineWidth = 1.5;
                ctx.fillRect(hx - 5, hy - 5, 10, 10);
                ctx.strokeRect(hx - 5, hy - 5, 10, 10);
            };
            drawCorner(cx, cy);
            drawCorner(cx + cw, cy + ch);
            ctx.restore();
        }

        this._syncMetaReadout();
    }

    private _ensureDOM(): void {
        if (this._rootEl) {
            return;
        }
        const colCanvas = document.getElementById('col-canvas');
        if (!colCanvas) {
            return;
        }

        const root = document.createElement('div');
        root.id = 'paint-canvas-editor-overlay';
        root.className = 'paint-canvas-editor-overlay hide';

        const toolbar = document.createElement('div');
        toolbar.id = 'paint-editor-toolbar';
        toolbar.className = 'paint-editor-toolbar';

        const stage = document.createElement('div');
        stage.id = 'paint-editor-stage';
        stage.className = 'paint-editor-stage';

        const canvas = document.createElement('canvas');
        canvas.id = 'paint-editor-canvas';
        canvas.className = 'paint-editor-canvas';

        stage.appendChild(canvas);
        root.appendChild(toolbar);
        root.appendChild(stage);
        colCanvas.appendChild(root);

        this._rootEl = root;
        this._stageEl = stage;
        this._displayCanvas = canvas;

        this._rebuildToolbarHTML();
        this._bindCanvasPointerEvents();
        window.addEventListener('resize', () => {
            if (this._isOpen) {
                this.render();
            }
        });
    }

    private _rebuildToolbarHTML(): void {
        const toolbar = document.getElementById('paint-editor-toolbar');
        if (!toolbar) {
            return;
        }

        toolbar.innerHTML = `
            <div class="paint-editor-bar-row">
                <span class="paint-editor-doc-info" id="paint-editor-doc-info"></span>
                <input
                    type="color"
                    id="paint-editor-color-picker"
                    class="paint-editor-color-input"
                    value="${this._callbacks.getActiveColourHex()}"
                    title="${LOC('voxel_post.painting.palette_colour')}"
                />
                <div class="paint-editor-tool-group">
                    <button type="button" class="paint-editor-btn" data-ed-tool="brush">${LOC('voxel_post.painting.editor_tool_brush')}</button>
                    <button type="button" class="paint-editor-btn" data-ed-tool="eraser">${LOC('voxel_post.painting.editor_tool_eraser')}</button>
                    <button type="button" class="paint-editor-btn" data-ed-tool="eyedropper">${LOC('voxel_post.painting.editor_tool_eyedropper')}</button>
                    <button type="button" class="paint-editor-btn" data-ed-tool="fill">${LOC('voxel_post.painting.editor_tool_fill')}</button>
                    <button type="button" class="paint-editor-btn" data-ed-tool="move-image">${LOC('voxel_post.painting.editor_tool_move_image')}</button>
                    <button type="button" class="paint-editor-btn" data-ed-tool="crop">${LOC('voxel_post.painting.editor_tool_crop')}</button>
                </div>
                <label class="paint-editor-size-label">
                    <span>${LOC('voxel_post.painting.editor_brush_size')}</span>
                    <input type="range" id="paint-editor-brush-size" min="0" max="10" step="1" value="${this._brushRadius}" />
                    <span id="paint-editor-brush-size-val">${this._brushRadius * 2 + 1}px</span>
                </label>
                <div class="paint-editor-tool-group">
                    <button type="button" class="paint-editor-btn" id="paint-editor-apply-crop-btn">${LOC('voxel_post.painting.canvas_clip_btn')}</button>
                    <button type="button" class="paint-editor-btn" id="paint-editor-undo-btn">${LOC('voxel_post.painting.editor_undo')}</button>
                    <button type="button" class="paint-editor-btn" id="paint-editor-clear-btn">${LOC('voxel_post.painting.editor_clear')}</button>
                </div>
                <div class="paint-editor-tool-group">
                    <button type="button" class="paint-editor-btn" id="paint-editor-zoom-out">-</button>
                    <button type="button" class="paint-editor-btn" id="paint-editor-zoom-fit">${LOC('voxel_post.painting.editor_zoom_fit')}</button>
                    <button type="button" class="paint-editor-btn" id="paint-editor-zoom-in">+</button>
                </div>
                <button type="button" class="paint-editor-close-btn" id="paint-editor-close-btn">${LOC('voxel_post.painting.canvas_close_editor')}</button>
            </div>
        `;

        toolbar.querySelectorAll<HTMLButtonElement>('[data-ed-tool]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const t = btn.dataset.edTool as TCanvasEditorTool | undefined;
                if (!t) return;
                this._tool = t;
                if (t === 'move-image') {
                    const doc = this._callbacks.getActiveDocument();
                    if (doc.imageOverlay && doc.imageOverlay.mode === 'stretch') {
                        const updated = updateUploadedImageTransform(doc, { mode: 'custom' });
                        this._callbacks.replaceActiveDocument(updated);
                        this._callbacks.onDocumentChanged();
                    }
                }
                this._syncToolbarUI();
                this.render();
            });
        });

        const editorColor = document.getElementById('paint-editor-color-picker') as HTMLInputElement | null;
        editorColor?.addEventListener('input', () => {
            this._callbacks.onColourPicked(editorColor.value);
        });

        const brushInput = document.getElementById('paint-editor-brush-size') as HTMLInputElement | null;
        const brushVal = document.getElementById('paint-editor-brush-size-val');
        brushInput?.addEventListener('input', () => {
            this._brushRadius = Math.max(0, Math.min(10, parseInt(brushInput.value, 10) || 0));
            if (brushVal) {
                brushVal.textContent = `${this._brushRadius * 2 + 1}px`;
            }
        });

        document.getElementById('paint-editor-apply-crop-btn')?.addEventListener('click', () => {
            const doc = this._callbacks.getActiveDocument();
            this._pushUndoSnapshot(doc);
            const cropped = cropPaintCanvasToBounds(doc, doc.cropBounds);
            this._callbacks.replaceActiveDocument(cropped);
            this._autoFit = true;
            this._callbacks.onDocumentChanged();
            this.render();
        });

        document.getElementById('paint-editor-undo-btn')?.addEventListener('click', () => {
            this._undo();
        });

        document.getElementById('paint-editor-clear-btn')?.addEventListener('click', () => {
            const doc = this._callbacks.getActiveDocument();
            this._pushUndoSnapshot(doc);
            clearPaintCanvasPixels(doc);
            this._callbacks.onDocumentChanged();
            this.render();
        });

        document.getElementById('paint-editor-zoom-out')?.addEventListener('click', () => {
            this._autoFit = false;
            this._zoom = Math.max(1, this._zoom * 0.8);
            this.render();
        });

        document.getElementById('paint-editor-zoom-in')?.addEventListener('click', () => {
            this._autoFit = false;
            this._zoom = Math.min(32, this._zoom * 1.25);
            this.render();
        });

        document.getElementById('paint-editor-zoom-fit')?.addEventListener('click', () => {
            this._autoFit = true;
            this.render();
        });

        document.getElementById('paint-editor-close-btn')?.addEventListener('click', () => {
            this._callbacks.onCloseRequested();
        });
    }

    private _syncToolbarUI(): void {
        if (!this._rootEl) {
            return;
        }
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-ed-tool]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.edTool === this._tool);
        });
        const cropBtn = document.getElementById('paint-editor-apply-crop-btn') as HTMLButtonElement | null;
        if (cropBtn) {
            cropBtn.classList.toggle('hide', this._tool !== 'crop');
        }
        const doc = this._callbacks.getActiveDocument();
        const moveBtn = this._rootEl.querySelector<HTMLButtonElement>('[data-ed-tool="move-image"]');
        if (moveBtn) {
            moveBtn.disabled = !doc.imageOverlay;
        }
        this._syncMetaReadout();
        this.syncColourUI();
    }

    public syncColourUI(): void {
        const editorColor = document.getElementById('paint-editor-color-picker') as HTMLInputElement | null;
        if (editorColor) {
            editorColor.value = this._callbacks.getActiveColourHex();
        }
    }

    private _syncMetaReadout(): void {
        const info = document.getElementById('paint-editor-doc-info');
        if (!info) return;
        const doc = this._callbacks.getActiveDocument();
        info.textContent = `${doc.name} (${doc.width}×${doc.height})`;
    }

    private _pushUndoSnapshot(doc: IPaintCanvasDocument): void {
        this._undoStack.push({
            width: doc.width,
            height: doc.height,
            pixels: new Uint8ClampedArray(doc.paintPixels),
        });
        if (this._undoStack.length > 30) {
            this._undoStack.shift();
        }
    }

    private _undo(): void {
        const snap = this._undoStack.pop();
        if (!snap) return;
        const doc = this._callbacks.getActiveDocument();
        this._callbacks.replaceActiveDocument({
            ...doc,
            width: snap.width,
            height: snap.height,
            paintPixels: new Uint8ClampedArray(snap.pixels),
            cropBounds: { x: 0, y: 0, width: snap.width, height: snap.height },
            revision: doc.revision + 1,
        });
        this._callbacks.onDocumentChanged();
        this.render();
    }

    private _clientToCanvasPoint(clientX: number, clientY: number): { x: number; y: number; rawX: number; rawY: number } | null {
        if (!this._displayCanvas) return null;
        const rect = this._displayCanvas.getBoundingClientRect();
        const doc = this._callbacks.getActiveDocument();
        const rawX = ((clientX - rect.left) / rect.width) * doc.width;
        const rawY = ((clientY - rect.top) / rect.height) * doc.height;
        const x = Math.max(0, Math.min(doc.width - 1, Math.floor(rawX)));
        const y = Math.max(0, Math.min(doc.height - 1, Math.floor(rawY)));
        return { x, y, rawX, rawY };
    }

    private _bindCanvasPointerEvents(): void {
        const canvas = this._displayCanvas;
        if (!canvas) return;

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (e.button !== 0 || !this._isOpen) return;
            const pt = this._clientToCanvasPoint(e.clientX, e.clientY);
            if (!pt) return;

            const doc = this._callbacks.getActiveDocument();

            if (this._tool === 'eyedropper') {
                const comp = compositeCanvasPixels(doc);
                const idx = (pt.y * doc.width + pt.x) * 4;
                if (comp[idx + 3] > 0) {
                    const hex = rgbaToHex({
                        r: comp[idx] / 255,
                        g: comp[idx + 1] / 255,
                        b: comp[idx + 2] / 255,
                        a: 1,
                    });
                    this._callbacks.onColourPicked(hex);
                }
                return;
            }

            if (this._tool === 'fill') {
                this._pushUndoSnapshot(doc);
                const rgba = hexToRgba(this._callbacks.getActiveColourHex(), 1.0);
                const [r, g, b, a] = rgbaToBytes(rgba);
                if (floodFillCanvas(doc, pt.x, pt.y, { r, g, b, a })) {
                    this._callbacks.onDocumentChanged();
                    this.render();
                }
                return;
            }

            if (this._tool === 'move-image' && doc.imageOverlay) {
                const ov = doc.imageOverlay;
                if (ov.mode !== 'custom') {
                    const updated = updateUploadedImageTransform(doc, { mode: 'custom' });
                    this._callbacks.replaceActiveDocument(updated);
                }
                const currentOv = this._callbacks.getActiveDocument().imageOverlay!;
                const tol = Math.max(1.5, 10 / this._zoom);
                const seDist = Math.hypot(pt.rawX - (currentOv.offsetX + currentOv.width), pt.rawY - (currentOv.offsetY + currentOv.height));
                const eDist = Math.hypot(pt.rawX - (currentOv.offsetX + currentOv.width), pt.rawY - (currentOv.offsetY + currentOv.height * 0.5));
                const sDist = Math.hypot(pt.rawX - (currentOv.offsetX + currentOv.width * 0.5), pt.rawY - (currentOv.offsetY + currentOv.height));

                if (seDist <= tol) {
                    this._dragMode = 'img-se';
                } else if (eDist <= tol) {
                    this._dragMode = 'img-e';
                } else if (sDist <= tol) {
                    this._dragMode = 'img-s';
                } else {
                    this._dragMode = 'img-move';
                }
                this._dragStartCanvasPt = { x: pt.rawX, y: pt.rawY };
                this._dragStartOverlay = {
                    x: currentOv.offsetX,
                    y: currentOv.offsetY,
                    w: currentOv.width,
                    h: currentOv.height,
                };
                return;
            }

            if (this._tool === 'crop') {
                const cb = normalizeCropBounds(doc.cropBounds, doc.width, doc.height);
                const tol = Math.max(1.5, 10 / this._zoom);
                const nwDist = Math.hypot(pt.rawX - cb.x, pt.rawY - cb.y);
                const seDist = Math.hypot(pt.rawX - (cb.x + cb.width), pt.rawY - (cb.y + cb.height));
                if (nwDist <= tol) {
                    this._dragMode = 'crop-nw';
                } else if (seDist <= tol) {
                    this._dragMode = 'crop-se';
                } else {
                    this._dragMode = 'crop-move';
                }
                this._dragStartCanvasPt = { x: pt.rawX, y: pt.rawY };
                this._dragStartCrop = { ...cb };
                return;
            }

            // Brush / Eraser
            this._pushUndoSnapshot(doc);
            this._isDrawing = true;
            this._dragMode = 'draw';
            this._lastPx = { x: pt.x, y: pt.y };
            const rgba = hexToRgba(this._callbacks.getActiveColourHex(), 1.0);
            const [r, g, b, a] = rgbaToBytes(rgba);
            drawBrushDabOnCanvas(doc, pt.x, pt.y, this._brushRadius, { r, g, b, a }, this._tool === 'eraser');
            this._callbacks.onDocumentChanged();
            this.render();
        });

        document.addEventListener('mousemove', (e: MouseEvent) => {
            if (!this._isOpen || this._dragMode === 'none') return;
            const pt = this._clientToCanvasPoint(e.clientX, e.clientY);
            if (!pt) return;

            const doc = this._callbacks.getActiveDocument();
            if (this._dragMode === 'draw' && this._isDrawing) {
                const rgba = hexToRgba(this._callbacks.getActiveColourHex(), 1.0);
                const [r, g, b, a] = rgbaToBytes(rgba);
                const prev = this._lastPx ?? { x: pt.x, y: pt.y };
                drawLineOnCanvas(doc, prev.x, prev.y, pt.x, pt.y, this._brushRadius, { r, g, b, a }, this._tool === 'eraser');
                this._lastPx = { x: pt.x, y: pt.y };
                this._callbacks.onDocumentChanged();
                this.render();
                return;
            }

            const dx = Math.round(pt.rawX - this._dragStartCanvasPt.x);
            const dy = Math.round(pt.rawY - this._dragStartCanvasPt.y);

            if (this._dragMode === 'img-move') {
                const updated = updateUploadedImageTransform(doc, {
                    mode: 'custom',
                    offsetX: this._dragStartOverlay.x + dx,
                    offsetY: this._dragStartOverlay.y + dy,
                });
                this._callbacks.replaceActiveDocument(updated);
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'img-se') {
                const updated = updateUploadedImageTransform(doc, {
                    mode: 'custom',
                    width: Math.max(2, this._dragStartOverlay.w + dx),
                    height: Math.max(2, this._dragStartOverlay.h + dy),
                });
                this._callbacks.replaceActiveDocument(updated);
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'img-e') {
                const updated = updateUploadedImageTransform(doc, {
                    mode: 'custom',
                    width: Math.max(2, this._dragStartOverlay.w + dx),
                });
                this._callbacks.replaceActiveDocument(updated);
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'img-s') {
                const updated = updateUploadedImageTransform(doc, {
                    mode: 'custom',
                    height: Math.max(2, this._dragStartOverlay.h + dy),
                });
                this._callbacks.replaceActiveDocument(updated);
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'crop-move') {
                const nx = Math.max(0, Math.min(doc.width - this._dragStartCrop.width, this._dragStartCrop.x + dx));
                const ny = Math.max(0, Math.min(doc.height - this._dragStartCrop.height, this._dragStartCrop.y + dy));
                this._callbacks.replaceActiveDocument({
                    ...doc,
                    cropBounds: { ...this._dragStartCrop, x: nx, y: ny },
                });
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'crop-nw') {
                const right = this._dragStartCrop.x + this._dragStartCrop.width;
                const bottom = this._dragStartCrop.y + this._dragStartCrop.height;
                const nx = Math.max(0, Math.min(right - 4, this._dragStartCrop.x + dx));
                const ny = Math.max(0, Math.min(bottom - 4, this._dragStartCrop.y + dy));
                this._callbacks.replaceActiveDocument({
                    ...doc,
                    cropBounds: { x: nx, y: ny, width: right - nx, height: bottom - ny },
                });
                this._callbacks.onDocumentChanged();
                this.render();
            } else if (this._dragMode === 'crop-se') {
                const nw = Math.max(4, Math.min(doc.width - this._dragStartCrop.x, this._dragStartCrop.width + dx));
                const nh = Math.max(4, Math.min(doc.height - this._dragStartCrop.y, this._dragStartCrop.height + dy));
                this._callbacks.replaceActiveDocument({
                    ...doc,
                    cropBounds: { ...this._dragStartCrop, width: nw, height: nh },
                });
                this._callbacks.onDocumentChanged();
                this.render();
            }
        });

        document.addEventListener('mouseup', () => {
            this._isDrawing = false;
            this._dragMode = 'none';
            this._lastPx = null;
        });
    }
}
