import * as twgl from 'twgl.js';

import { ArcballCamera } from '../camera';
import { RGBA } from '../colour';
import { EAppEvent, EventManager } from '../event';
import {
    computePlacedImageBasis,
    computePlacedImageDimensions,
    getNormalPresetRotation,
    getVoxelGridCenter,
    IPlacedImageLayer,
    projectPlacedImagesOntoVoxelGrid,
    raycastPlacedImagePlane,
    reorderPlacedImageLayer,
    rotationDegFromNormal,
} from '../image_projection';
import { LOC } from '../localiser';
import {
    bakeImageOverlayIntoPaintPixels,
    clampCanvasDimension,
    clonePaintCanvasDocument,
    compositeCanvasPixels,
    computeNonEmptyPixelBounds,
    createPaintCanvasDocument,
    cropPaintCanvasToBounds,
    IPaintCanvasDocument,
    normalizeCropBounds,
    resizePaintCanvas,
    setUploadedImageOnCanvas,
    updateUploadedImageTransform,
} from '../paint_canvas_model';
import { MeshType, Renderer } from '../renderer';
import { Vector3 } from '../vector';
import { encodeVoxelKey, raycastVoxelGrid } from '../voxel_edit_engine';
import {
    collectBrushVoxelEdits,
    collectBrushVoxelPositions,
    DEFAULT_PAINT_PALETTE,
    hexToRgba,
    normalizeHexColour,
    pickVoxelColour,
    rgbaToHex,
    TVoxelPaintTool,
} from '../voxel_painting';
import { PaintCanvasEditorOverlay } from './canvas_editor_overlay';
import { AppConsole } from './console';

type T3DHandleDragKind =
    | 'none'
    | 'move-screen'
    | 'move-normal'
    | 'scale-uniform'
    | 'scale-prop-x'
    | 'scale-prop-y'
    | 'tilt-normal';

export class PaintingPanel {
    private static _instance: PaintingPanel;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private _containerId = 'voxel-painting-panel-root';

    // Palette & Voxel Painting state
    private _activeColourHex = '#3a86ff';
    private _recentColours: string[] = [];
    private _voxelTool: TVoxelPaintTool = 'none';
    private _brushRadius = 2;
    private _isVoxelBrushing = false;
    private _strokePaintedKeys = new Set<number>();
    private _lastStrokePaintedCount = 0;

    // Multi-canvas state
    private _canvases: IPaintCanvasDocument[] = [];
    private _activeCanvasId = '';
    private _nextCanvasNum = 2;
    private _canvasEditor: PaintCanvasEditorOverlay;

    // Placed 3D images state
    private _placedImages: IPlacedImageLayer[] = [];
    private _selectedPlacedId: string | null = null;
    private _nextPlacedNum = 1;
    private _handles3DEnabled = true;

    // Direct 3D handle dragging state
    private _drag3DKind: T3DHandleDragKind = 'none';
    private _drag3DLayerId: string | null = null;
    private _drag3DStartClient = { x: 0, y: 0 };
    private _drag3DStartPos = { x: 0, y: 0, z: 0 };
    private _drag3DStartSize = 24;
    private _drag3DStartPropX = 1;
    private _drag3DStartPropY = 1;
    private _drag3DPlanePoint = { x: 0, y: 0, z: 0 };
    private _drag3DPlaneNormal = { x: 0, y: 0, z: 1 };

    private _eventsInitialized = false;

    private constructor() {
        const initial = createPaintCanvasDocument({
            id: 'canvas-1',
            name: 'Canvas 1',
            width: 64,
            height: 64,
        });
        this._canvases.push(initial);
        this._activeCanvasId = initial.id;

        this._canvasEditor = new PaintCanvasEditorOverlay({
            getActiveDocument: () => this.getActiveCanvas(),
            replaceActiveDocument: (doc) => this._replaceActiveCanvas(doc),
            getActiveColourHex: () => this._activeColourHex,
            onColourPicked: (hex) => {
                this.setActiveColour(hex);
            },
            onDocumentChanged: () => {
                this._renderCanvasThumbnails();
                this._syncCanvasInputsUI();
                this._syncPlacedImagesToRenderer();
            },
            onCloseRequested: () => {
                this.closeCanvasEditor();
            },
        });
    }

    public getActiveCanvas(): IPaintCanvasDocument {
        const found = this._canvases.find((c) => c.id === this._activeCanvasId);
        if (found) {
            return found;
        }
        return this._canvases[0];
    }

    private _replaceActiveCanvas(updated: IPaintCanvasDocument): void {
        const idx = this._canvases.findIndex((c) => c.id === updated.id);
        if (idx >= 0) {
            this._canvases[idx] = updated;
        }
    }

    public getVoxelTool(): TVoxelPaintTool {
        return this._voxelTool;
    }

    public isCanvasEditorOpen(): boolean {
        return this._canvasEditor.isOpen();
    }

    public closeCanvasEditor(): void {
        if (!this._canvasEditor.isOpen()) {
            return;
        }
        this._canvasEditor.close();
        this._syncCanvasEditorToggleButton();
        this._syncPlacedImagesToRenderer();
    }

    public setActiveColour(hex: string): void {
        this._activeColourHex = normalizeHexColour(hex, this._activeColourHex);
        if (!this._recentColours.includes(this._activeColourHex)) {
            this._recentColours.unshift(this._activeColourHex);
            if (this._recentColours.length > 6) {
                this._recentColours.pop();
            }
        }
        this._syncPaletteUI();
    }

    public generateHTML(): string {
        return `<div class="voxel-painting-root" id="${this._containerId}"></div>`;
    }

    public registerEvents(): void {
        this._renderPanelHTML();
        if (!this._eventsInitialized) {
            this._eventsInitialized = true;
            this._bindViewportInteraction();
            EventManager.Get.add(EAppEvent.onTaskEnd, () => {
                this._syncPlacedImagesToRenderer();
                this._syncProjectButtonState();
            });
        }
        this._syncPlacedImagesToRenderer();
    }

    public refreshTranslations(): void {
        this._renderPanelHTML();
        this._canvasEditor.refreshTranslations();
    }

    public syncActionStates(): void {
        this._syncProjectButtonState();
    }

    private _renderPanelHTML(): void {
        const root = document.getElementById(this._containerId);
        if (!root) {
            return;
        }

        const doc = this.getActiveCanvas();
        const selectedLayer = this._placedImages.find((l) => l.id === this._selectedPlacedId) ?? null;

        const allSwatches = Array.from(new Set([...DEFAULT_PAINT_PALETTE, ...this._recentColours]));
        const swatchHTML = allSwatches.map((hex) => `
            <button
                type="button"
                class="paint-swatch-btn ${hex === this._activeColourHex ? 'active' : ''}"
                data-swatch-hex="${hex}"
                style="background-color: ${hex};"
                title="${hex}"
            ></button>
        `).join('');

        const canvasOptionsHTML = this._canvases.map((c) => `
            <option value="${c.id}" ${c.id === doc.id ? 'selected' : ''}>
                ${this._escapeHTML(c.name)} (${c.width}×${c.height})
            </option>
        `).join('');

        const placedListHTML = this._placedImages.length === 0 ?
            `<div class="paint-empty-note">${LOC('voxel_post.painting.no_placed_images')}</div>` :
            this._placedImages.map((layer, index) => `
                <div class="paint-placed-row ${layer.id === this._selectedPlacedId ? 'selected' : ''}" data-layer-id="${layer.id}">
                    <span class="paint-layer-order">#${index + 1}</span>
                    <canvas class="paint-layer-thumb" data-thumb-canvas-id="${layer.canvasId}" width="24" height="24"></canvas>
                    <button type="button" class="paint-layer-select-btn" data-select-layer="${layer.id}">
                        ${this._escapeHTML(layer.name)}
                    </button>
                    <div class="paint-layer-actions">
                        <button type="button" class="paint-mini-btn" data-move-layer="${layer.id}" data-dir="up" title="${LOC('voxel_post.painting.move_up')}" ${index === 0 ? 'disabled' : ''}>↑</button>
                        <button type="button" class="paint-mini-btn" data-move-layer="${layer.id}" data-dir="down" title="${LOC('voxel_post.painting.move_down')}" ${index === this._placedImages.length - 1 ? 'disabled' : ''}>↓</button>
                        <button type="button" class="paint-mini-btn ${layer.visible ? 'active' : ''}" data-vis-layer="${layer.id}" title="${LOC('voxel_post.painting.toggle_visibility')}">${layer.visible ? '◉' : '○'}</button>
                        <button type="button" class="paint-mini-btn danger" data-del-layer="${layer.id}" title="${LOC('voxel_post.painting.remove_layer')}">×</button>
                    </div>
                </div>
            `).join('');

        const overlay = doc.imageOverlay;
        const overlayMode = overlay?.mode ?? 'stretch';

        root.innerHTML = `
            <div class="paint-zone paint-zone-first">
                <div class="paint-zone-header">
                    <span class="paint-zone-title">${LOC('voxel_post.painting.section_palette_tools')}</span>
                    <div class="paint-inline-actions">
                        <button type="button" class="paint-subtle-btn" id="paint-voxel-undo-btn">${LOC('voxel_post.painting.undo_paint')}</button>
                        <button type="button" class="paint-subtle-btn" id="paint-voxel-redo-btn">${LOC('voxel_post.painting.redo_paint')}</button>
                    </div>
                </div>

                <div class="paint-color-row">
                    <label class="paint-color-swatch-well" title="${LOC('voxel_post.painting.palette_colour')}">
                        <input type="color" id="paint-color-picker" class="paint-color-input" value="${this._activeColourHex}" />
                    </label>
                    <input type="text" id="paint-color-hex" class="struct-prop paint-hex-input" value="${this._activeColourHex}" maxlength="7" aria-label="${LOC('voxel_post.painting.palette_hex_aria')}" />
                </div>

                <div class="paint-swatch-grid" id="paint-swatch-grid">
                    ${swatchHTML}
                </div>

                <div class="paint-segmented" role="group" aria-label="${LOC('voxel_post.painting.mode_group_aria')}">
                    <button type="button" class="paint-seg-btn ${this._voxelTool === 'none' ? 'active' : ''}" data-voxel-tool="none">${LOC('voxel_post.painting.tool_orbit')}</button>
                    <button type="button" class="paint-seg-btn ${this._voxelTool === 'eyedropper' ? 'active' : ''}" data-voxel-tool="eyedropper">${LOC('voxel_post.painting.tool_eyedropper')}</button>
                    <button type="button" class="paint-seg-btn ${this._voxelTool === 'brush' ? 'active' : ''}" data-voxel-tool="brush">${LOC('voxel_post.painting.tool_brush')}</button>
                </div>

                <div class="paint-prop-row">
                    <span class="paint-prop-label">${LOC('voxel_post.painting.brush_radius')}</span>
                    <div class="paint-prop-slider-wrap">
                        <input type="range" id="paint-brush-radius-range" min="0" max="10" step="1" value="${this._brushRadius}" />
                        <span class="paint-prop-val" id="paint-brush-radius-val">${this._brushRadius}</span>
                    </div>
                </div>
            </div>

            <div class="paint-zone">
                <div class="paint-zone-header">
                    <span class="paint-zone-title">${LOC('voxel_post.painting.section_canvas_studio')}</span>
                </div>

                <div class="paint-canvas-select-row">
                    <canvas id="paint-active-canvas-thumb" class="paint-active-thumb" width="36" height="36"></canvas>
                    <select id="paint-canvas-selector" class="struct-prop paint-select">
                        ${canvasOptionsHTML}
                    </select>
                </div>

                <div class="paint-btn-row-3">
                    <button type="button" class="paint-action-btn" id="paint-canvas-new-btn">${LOC('voxel_post.painting.canvas_new')}</button>
                    <button type="button" class="paint-action-btn" id="paint-canvas-dup-btn">${LOC('voxel_post.painting.canvas_duplicate')}</button>
                    <button type="button" class="paint-action-btn danger" id="paint-canvas-del-btn" ${this._canvases.length <= 1 ? 'disabled' : ''}>${LOC('voxel_post.painting.canvas_delete')}</button>
                </div>

                <div class="paint-prop-row">
                    <span class="paint-prop-label">${LOC('voxel_post.painting.canvas_name')}</span>
                    <input type="text" id="paint-canvas-name-input" class="struct-prop paint-text-input" value="${this._escapeHTML(doc.name)}" maxlength="40" />
                </div>

                <div class="paint-dims-row">
                    <label class="paint-axis-field">
                        <span class="paint-axis-tag">W</span>
                        <input type="number" id="paint-canvas-w-input" class="paint-axis-input" min="4" max="1024" value="${doc.width}" aria-label="${LOC('voxel_post.painting.canvas_width')}" />
                    </label>
                    <label class="paint-axis-field">
                        <span class="paint-axis-tag">H</span>
                        <input type="number" id="paint-canvas-h-input" class="paint-axis-input" min="4" max="1024" value="${doc.height}" aria-label="${LOC('voxel_post.painting.canvas_height')}" />
                    </label>
                    <button type="button" class="paint-action-btn paint-resize-btn" id="paint-canvas-resize-btn">${LOC('voxel_post.painting.canvas_apply_size')}</button>
                </div>

                <div class="paint-sub-group">
                    <div class="paint-grid-2">
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_crop_x')}</span>
                            <input type="number" id="paint-crop-x" class="paint-axis-input" min="0" max="${doc.width - 1}" value="${doc.cropBounds.x}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_crop_y')}</span>
                            <input type="number" id="paint-crop-y" class="paint-axis-input" min="0" max="${doc.height - 1}" value="${doc.cropBounds.y}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_crop_w')}</span>
                            <input type="number" id="paint-crop-w" class="paint-axis-input" min="1" max="${doc.width}" value="${doc.cropBounds.width}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_crop_h')}</span>
                            <input type="number" id="paint-crop-h" class="paint-axis-input" min="1" max="${doc.height}" value="${doc.cropBounds.height}" />
                        </label>
                    </div>
                    <div class="paint-btn-row-3">
                        <button type="button" class="paint-action-btn" id="paint-crop-apply-btn">${LOC('voxel_post.painting.canvas_clip_btn')}</button>
                        <button type="button" class="paint-action-btn" id="paint-crop-trim-btn">${LOC('voxel_post.painting.canvas_trim_btn')}</button>
                        <button type="button" class="paint-action-btn" id="paint-fit-image-btn" ${!overlay ? 'disabled' : ''}>${LOC('voxel_post.painting.canvas_fit_image_btn')}</button>
                    </div>
                </div>

                <div class="paint-sub-group">
                    <div class="paint-upload-row">
                        <button type="button" class="paint-action-btn" id="paint-upload-image-btn">${LOC('voxel_post.painting.canvas_upload_image')}</button>
                        <input type="file" id="paint-upload-image-input" accept="image/*" class="hide" />
                        <div class="paint-segmented paint-segmented-compact">
                            <button type="button" class="paint-seg-btn ${overlayMode === 'stretch' ? 'active' : ''}" id="paint-img-mode-stretch" ${!overlay ? 'disabled' : ''}>${LOC('voxel_post.painting.canvas_mode_stretch')}</button>
                            <button type="button" class="paint-seg-btn ${overlayMode === 'custom' ? 'active' : ''}" id="paint-img-mode-custom" ${!overlay ? 'disabled' : ''}>${LOC('voxel_post.painting.canvas_mode_custom')}</button>
                        </div>
                    </div>

                    <div id="paint-custom-image-controls" class="paint-custom-image-controls ${!overlay || overlayMode !== 'custom' ? 'hide' : ''}">
                        <div class="paint-grid-2">
                            <label class="paint-axis-field">
                                <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_img_x')}</span>
                                <input type="number" id="paint-img-x" class="paint-axis-input" value="${overlay?.offsetX ?? 0}" />
                            </label>
                            <label class="paint-axis-field">
                                <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_img_y')}</span>
                                <input type="number" id="paint-img-y" class="paint-axis-input" value="${overlay?.offsetY ?? 0}" />
                            </label>
                            <label class="paint-axis-field">
                                <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_img_w')}</span>
                                <input type="number" id="paint-img-w" class="paint-axis-input" min="1" value="${overlay?.width ?? doc.width}" />
                            </label>
                            <label class="paint-axis-field">
                                <span class="paint-axis-tag">${LOC('voxel_post.painting.canvas_img_h')}</span>
                                <input type="number" id="paint-img-h" class="paint-axis-input" min="1" value="${overlay?.height ?? doc.height}" />
                            </label>
                        </div>
                    </div>

                    <div class="paint-btn-row-2 ${!overlay ? 'hide' : ''}">
                        <button type="button" class="paint-action-btn" id="paint-img-bake-btn">${LOC('voxel_post.painting.canvas_bake_image')}</button>
                        <button type="button" class="paint-action-btn danger" id="paint-img-clear-btn">${LOC('voxel_post.painting.canvas_clear_image')}</button>
                    </div>
                </div>

                <button type="button" id="paint-open-editor-btn" class="paint-primary-btn ${this._canvasEditor.isOpen() ? 'active' : ''}">
                    ${this._canvasEditor.isOpen() ? LOC('voxel_post.painting.canvas_close_editor') : LOC('voxel_post.painting.canvas_open_editor')}
                </button>
            </div>

            <div class="paint-zone">
                <div class="paint-zone-header">
                    <span class="paint-zone-title">${LOC('voxel_post.painting.section_projection')}</span>
                </div>

                <div class="paint-btn-row-2">
                    <button type="button" class="paint-action-btn paint-accent-btn" id="paint-add-to-3d-btn">${LOC('voxel_post.painting.add_to_3d')}</button>
                    <button type="button" class="paint-action-btn ${this._handles3DEnabled ? 'active' : ''}" id="paint-toggle-handles-btn">${LOC('voxel_post.painting.handles_3d')}</button>
                </div>

                <div class="paint-placed-list" id="paint-placed-list">
                    ${placedListHTML}
                </div>

                ${selectedLayer ? this._getSelectedLayerInspectorHTML(selectedLayer) : ''}

                <button type="button" id="paint-project-voxels-btn" class="paint-primary-btn paint-project-btn">
                    ${LOC('voxel_post.painting.project_button')}
                </button>
            </div>
        `;

        this._bindPanelDOMEvents();
        this._renderCanvasThumbnails();
        this._syncProjectButtonState();
    }

    private _getSelectedLayerInspectorHTML(layer: IPlacedImageLayer): string {
        const canvasOpts = this._canvases.map((c) => `
            <option value="${c.id}" ${c.id === layer.canvasId ? 'selected' : ''}>
                ${this._escapeHTML(c.name)} (${c.width}×${c.height})
            </option>
        `).join('');

        return `
            <div class="paint-layer-inspector" id="paint-layer-inspector">
                <div class="paint-prop-row">
                    <span class="paint-prop-label">${LOC('voxel_post.painting.layer_canvas')}</span>
                    <select id="paint-layer-canvas-sel" class="struct-prop paint-select">
                        ${canvasOpts}
                    </select>
                </div>

                <div class="paint-grid-3">
                    <label class="paint-stacked-field">
                        <span>${LOC('voxel_post.painting.layer_size')}</span>
                        <input type="number" id="paint-layer-size" class="paint-axis-input" min="1" max="512" step="1" value="${layer.size.toFixed(1)}" />
                    </label>
                    <label class="paint-stacked-field">
                        <span>${LOC('voxel_post.painting.layer_prop_x')}</span>
                        <input type="number" id="paint-layer-propx" class="paint-axis-input" min="0.1" max="10" step="0.05" value="${layer.proportionX.toFixed(2)}" />
                    </label>
                    <label class="paint-stacked-field">
                        <span>${LOC('voxel_post.painting.layer_prop_y')}</span>
                        <input type="number" id="paint-layer-propy" class="paint-axis-input" min="0.1" max="10" step="0.05" value="${layer.proportionY.toFixed(2)}" />
                    </label>
                </div>

                <div class="paint-prop-block">
                    <span class="paint-prop-caption">${LOC('voxel_post.painting.layer_pos_x')} / Y / Z</span>
                    <div class="paint-grid-3">
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-x">X</span>
                            <input type="number" id="paint-layer-posx" class="paint-axis-input" step="0.5" value="${layer.position.x.toFixed(1)}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-y">Y</span>
                            <input type="number" id="paint-layer-posy" class="paint-axis-input" step="0.5" value="${layer.position.y.toFixed(1)}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-z">Z</span>
                            <input type="number" id="paint-layer-posz" class="paint-axis-input" step="0.5" value="${layer.position.z.toFixed(1)}" />
                        </label>
                    </div>
                </div>

                <div class="paint-prop-block">
                    <span class="paint-prop-caption">${LOC('voxel_post.painting.layer_rot_x')} / Y / Z</span>
                    <div class="paint-grid-3">
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-x">X</span>
                            <input type="number" id="paint-layer-rotx" class="paint-axis-input" step="5" value="${Math.round(layer.rotationDeg.x)}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-y">Y</span>
                            <input type="number" id="paint-layer-roty" class="paint-axis-input" step="5" value="${Math.round(layer.rotationDeg.y)}" />
                        </label>
                        <label class="paint-axis-field">
                            <span class="paint-axis-tag axis-z">Z</span>
                            <input type="number" id="paint-layer-rotz" class="paint-axis-input" step="5" value="${Math.round(layer.rotationDeg.z)}" />
                        </label>
                    </div>
                </div>

                <div class="paint-prop-row">
                    <span class="paint-prop-label">${LOC('voxel_post.painting.layer_opacity')}</span>
                    <div class="paint-prop-slider-wrap">
                        <input type="range" id="paint-layer-opacity" min="0.15" max="1" step="0.05" value="${layer.opacity}" />
                        <span class="paint-prop-val">${Math.round(layer.opacity * 100)}%</span>
                    </div>
                </div>

                <div class="paint-preset-grid">
                    <button type="button" class="paint-action-btn" data-normal-preset="front">${LOC('voxel_post.painting.preset_front')}</button>
                    <button type="button" class="paint-action-btn" data-normal-preset="back">${LOC('voxel_post.painting.preset_back')}</button>
                    <button type="button" class="paint-action-btn" data-normal-preset="left">${LOC('voxel_post.painting.preset_left')}</button>
                    <button type="button" class="paint-action-btn" data-normal-preset="right">${LOC('voxel_post.painting.preset_right')}</button>
                    <button type="button" class="paint-action-btn" data-normal-preset="top">${LOC('voxel_post.painting.preset_top')}</button>
                    <button type="button" class="paint-action-btn" data-normal-preset="bottom">${LOC('voxel_post.painting.preset_bottom')}</button>
                </div>

                <button type="button" class="paint-action-btn" id="paint-layer-flip-normal-btn">${LOC('voxel_post.painting.flip_normal')}</button>
                <div class="paint-hint-note">${LOC('voxel_post.painting.handles_3d_hint')}</div>
            </div>
        `;
    }

    private _bindPanelDOMEvents(): void {
        const root = document.getElementById(this._containerId);
        if (!root) return;

        // Palette colour picker & hex
        const colorInput = document.getElementById('paint-color-picker') as HTMLInputElement | null;
        const hexInput = document.getElementById('paint-color-hex') as HTMLInputElement | null;
        colorInput?.addEventListener('input', () => {
            this.setActiveColour(colorInput.value);
        });
        hexInput?.addEventListener('change', () => {
            this.setActiveColour(hexInput.value);
        });

        root.querySelectorAll<HTMLButtonElement>('[data-swatch-hex]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const hex = btn.dataset.swatchHex;
                if (hex) {
                    this.setActiveColour(hex);
                }
            });
        });

        // Undo / Redo voxel edits
        document.getElementById('paint-voxel-undo-btn')?.addEventListener('click', () => {
            Renderer.Get.undoVoxelEdit();
        });
        document.getElementById('paint-voxel-redo-btn')?.addEventListener('click', () => {
            Renderer.Get.redoVoxelEdit();
        });

        // Voxel Tool selector
        root.querySelectorAll<HTMLButtonElement>('[data-voxel-tool]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const tool = btn.dataset.voxelTool as TVoxelPaintTool | undefined;
                if (!tool) return;
                this._voxelTool = tool;
                if (tool !== 'none' && Renderer.Get.getModelsAvailable() >= MeshType.VoxelMesh) {
                    if (Renderer.Get.getActiveMeshType() !== MeshType.VoxelMesh) {
                        Renderer.Get.setModelToUse(MeshType.VoxelMesh);
                    }
                }
                if (tool === 'none') {
                    Renderer.Get.setVoxelEditPreview([]);
                }
                root.querySelectorAll<HTMLButtonElement>('[data-voxel-tool]').forEach((other) => {
                    other.classList.toggle('active', other.dataset.voxelTool === this._voxelTool);
                });
            });
        });

        // Brush radius
        const radiusRange = document.getElementById('paint-brush-radius-range') as HTMLInputElement | null;
        const radiusVal = document.getElementById('paint-brush-radius-val');
        radiusRange?.addEventListener('input', () => {
            this._brushRadius = Math.max(0, Math.min(10, parseInt(radiusRange.value, 10) || 0));
            if (radiusVal) {
                radiusVal.textContent = String(this._brushRadius);
            }
        });

        // Multi-canvas selector & CRUD
        const selector = document.getElementById('paint-canvas-selector') as HTMLSelectElement | null;
        selector?.addEventListener('change', () => {
            this._activeCanvasId = selector.value;
            this._canvasEditor.resetHistory();
            this._renderPanelHTML();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-canvas-new-btn')?.addEventListener('click', () => {
            const num = this._nextCanvasNum++;
            const next = createPaintCanvasDocument({
                id: `canvas-${num}`,
                name: `Canvas ${num}`,
                width: 64,
                height: 64,
            });
            this._canvases.push(next);
            this._activeCanvasId = next.id;
            this._canvasEditor.resetHistory();
            this._renderPanelHTML();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-canvas-dup-btn')?.addEventListener('click', () => {
            const num = this._nextCanvasNum++;
            const cur = this.getActiveCanvas();
            const copy = clonePaintCanvasDocument(cur, `canvas-${num}`, `${cur.name} ${num}`);
            this._canvases.push(copy);
            this._activeCanvasId = copy.id;
            this._canvasEditor.resetHistory();
            this._renderPanelHTML();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-canvas-del-btn')?.addEventListener('click', () => {
            if (this._canvases.length <= 1) return;
            const delId = this._activeCanvasId;
            this._canvases = this._canvases.filter((c) => c.id !== delId);
            this._placedImages = this._placedImages.filter((l) => l.canvasId !== delId);
            if (this._selectedPlacedId && !this._placedImages.some((l) => l.id === this._selectedPlacedId)) {
                this._selectedPlacedId = this._placedImages[0]?.id ?? null;
            }
            this._activeCanvasId = this._canvases[0].id;
            this._canvasEditor.resetHistory();
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        const nameInput = document.getElementById('paint-canvas-name-input') as HTMLInputElement | null;
        nameInput?.addEventListener('change', () => {
            const doc = this.getActiveCanvas();
            const trimmed = nameInput.value.trim();
            if (trimmed.length > 0) {
                doc.name = trimmed;
                this._renderPanelHTML();
                if (this._canvasEditor.isOpen()) {
                    this._canvasEditor.render();
                }
            }
        });

        // Resize canvas
        document.getElementById('paint-canvas-resize-btn')?.addEventListener('click', () => {
            const wEl = document.getElementById('paint-canvas-w-input') as HTMLInputElement | null;
            const hEl = document.getElementById('paint-canvas-h-input') as HTMLInputElement | null;
            const doc = this.getActiveCanvas();
            const nw = clampCanvasDimension(parseInt(wEl?.value ?? '', 10), doc.width);
            const nh = clampCanvasDimension(parseInt(hEl?.value ?? '', 10), doc.height);
            this._replaceActiveCanvas(resizePaintCanvas(doc, nw, nh, 'top-left'));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        // Crop / Clip bounds
        const readCropInputs = (): { x: number; y: number; width: number; height: number } => {
            const doc = this.getActiveCanvas();
            const cx = parseInt((document.getElementById('paint-crop-x') as HTMLInputElement)?.value ?? '0', 10);
            const cy = parseInt((document.getElementById('paint-crop-y') as HTMLInputElement)?.value ?? '0', 10);
            const cw = parseInt((document.getElementById('paint-crop-w') as HTMLInputElement)?.value ?? String(doc.width), 10);
            const ch = parseInt((document.getElementById('paint-crop-h') as HTMLInputElement)?.value ?? String(doc.height), 10);
            return normalizeCropBounds({ x: cx, y: cy, width: cw, height: ch }, doc.width, doc.height);
        };

        document.getElementById('paint-crop-apply-btn')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            const bounds = readCropInputs();
            this._replaceActiveCanvas(cropPaintCanvasToBounds(doc, bounds));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-crop-trim-btn')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            const comp = compositeCanvasPixels(doc);
            const tight = computeNonEmptyPixelBounds(comp, doc.width, doc.height);
            if (!tight) return;
            this._replaceActiveCanvas(cropPaintCanvasToBounds(doc, tight));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-fit-image-btn')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            if (!doc.imageOverlay) return;
            const targetW = clampCanvasDimension(doc.imageOverlay.srcWidth, doc.width);
            const targetH = clampCanvasDimension(doc.imageOverlay.srcHeight, doc.height);
            let next = resizePaintCanvas(doc, targetW, targetH, 'top-left');
            next = updateUploadedImageTransform(next, { mode: 'stretch' });
            this._replaceActiveCanvas(next);
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        // Image upload & stretch/custom transform
        const fileInput = document.getElementById('paint-upload-image-input') as HTMLInputElement | null;
        document.getElementById('paint-upload-image-btn')?.addEventListener('click', () => {
            if (fileInput) {
                fileInput.value = '';
                fileInput.click();
            }
        });
        fileInput?.addEventListener('change', async () => {
            const file = fileInput.files?.[0];
            fileInput.value = '';
            if (!file) return;
            await this._loadUploadedImageFile(file);
        });

        document.getElementById('paint-img-mode-stretch')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            if (!doc.imageOverlay) return;
            this._replaceActiveCanvas(updateUploadedImageTransform(doc, { mode: 'stretch' }));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-img-mode-custom')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            if (!doc.imageOverlay) return;
            this._replaceActiveCanvas(updateUploadedImageTransform(doc, { mode: 'custom' }));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        const bindImgTransformInput = (id: string, key: 'offsetX' | 'offsetY' | 'width' | 'height') => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            el?.addEventListener('change', () => {
                const val = parseInt(el.value, 10);
                if (Number.isNaN(val)) return;
                const doc = this.getActiveCanvas();
                this._replaceActiveCanvas(updateUploadedImageTransform(doc, { mode: 'custom', [key]: val }));
                this._renderCanvasThumbnails();
                this._syncPlacedImagesToRenderer();
                if (this._canvasEditor.isOpen()) {
                    this._canvasEditor.render();
                }
            });
        };
        bindImgTransformInput('paint-img-x', 'offsetX');
        bindImgTransformInput('paint-img-y', 'offsetY');
        bindImgTransformInput('paint-img-w', 'width');
        bindImgTransformInput('paint-img-h', 'height');

        document.getElementById('paint-img-bake-btn')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            this._replaceActiveCanvas(bakeImageOverlayIntoPaintPixels(doc));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        document.getElementById('paint-img-clear-btn')?.addEventListener('click', () => {
            const doc = this.getActiveCanvas();
            if (!doc.imageOverlay) return;
            this._replaceActiveCanvas({
                ...doc,
                imageOverlay: null,
                revision: doc.revision + 1,
            });
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        });

        // Open / Close Center 2D Editor
        document.getElementById('paint-open-editor-btn')?.addEventListener('click', () => {
            if (this._canvasEditor.isOpen()) {
                this.closeCanvasEditor();
            } else {
                this._canvasEditor.open();
                this._syncCanvasEditorToggleButton();
            }
        });

        // 3D Image Placement & Projection
        document.getElementById('paint-add-to-3d-btn')?.addEventListener('click', () => {
            this._addActiveCanvasTo3D();
        });

        document.getElementById('paint-toggle-handles-btn')?.addEventListener('click', () => {
            this._handles3DEnabled = !this._handles3DEnabled;
            document.getElementById('paint-toggle-handles-btn')?.classList.toggle('active', this._handles3DEnabled);
            this._syncPlacedImagesToRenderer();
        });

        root.querySelectorAll<HTMLButtonElement>('[data-select-layer]').forEach((btn) => {
            btn.addEventListener('click', () => {
                this._selectedPlacedId = btn.dataset.selectLayer ?? null;
                this._renderPanelHTML();
                this._syncPlacedImagesToRenderer();
            });
        });

        root.querySelectorAll<HTMLButtonElement>('[data-move-layer]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.moveLayer;
                const dir = btn.dataset.dir as 'up' | 'down' | undefined;
                if (!id || !dir) return;
                this._placedImages = reorderPlacedImageLayer(this._placedImages, id, dir);
                this._renderPanelHTML();
                this._syncPlacedImagesToRenderer();
            });
        });

        root.querySelectorAll<HTMLButtonElement>('[data-vis-layer]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.visLayer;
                const layer = this._placedImages.find((l) => l.id === id);
                if (!layer) return;
                layer.visible = !layer.visible;
                this._renderPanelHTML();
                this._syncPlacedImagesToRenderer();
            });
        });

        root.querySelectorAll<HTMLButtonElement>('[data-del-layer]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.delLayer;
                this._placedImages = this._placedImages.filter((l) => l.id !== id);
                if (this._selectedPlacedId === id) {
                    this._selectedPlacedId = this._placedImages[0]?.id ?? null;
                }
                this._renderPanelHTML();
                this._syncPlacedImagesToRenderer();
            });
        });

        this._bindSelectedLayerInspectorEvents();

        document.getElementById('paint-project-voxels-btn')?.addEventListener('click', () => {
            this.projectPlacedImagesOntoVoxels();
        });
    }

    private _bindSelectedLayerInspectorEvents(): void {
        const layer = this._placedImages.find((l) => l.id === this._selectedPlacedId);
        if (!layer) return;

        const canvasSel = document.getElementById('paint-layer-canvas-sel') as HTMLSelectElement | null;
        canvasSel?.addEventListener('change', () => {
            layer.canvasId = canvasSel.value;
            const doc = this._canvases.find((c) => c.id === layer.canvasId);
            if (doc) {
                layer.name = doc.name;
            }
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
        });

        const bindNum = (id: string, setter: (v: number) => void) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (!el) return;
            const handler = () => {
                const val = parseFloat(el.value);
                if (!Number.isFinite(val)) return;
                setter(val);
                this._syncPlacedImagesToRenderer();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        };

        bindNum('paint-layer-size', (v) => { layer.size = Math.max(1, v); });
        bindNum('paint-layer-propx', (v) => { layer.proportionX = Math.max(0.05, v); });
        bindNum('paint-layer-propy', (v) => { layer.proportionY = Math.max(0.05, v); });
        bindNum('paint-layer-posx', (v) => { layer.position.x = v; });
        bindNum('paint-layer-posy', (v) => { layer.position.y = v; });
        bindNum('paint-layer-posz', (v) => { layer.position.z = v; });
        bindNum('paint-layer-rotx', (v) => { layer.rotationDeg.x = v; });
        bindNum('paint-layer-roty', (v) => { layer.rotationDeg.y = v; });
        bindNum('paint-layer-rotz', (v) => { layer.rotationDeg.z = v; });

        const opacityEl = document.getElementById('paint-layer-opacity') as HTMLInputElement | null;
        opacityEl?.addEventListener('input', () => {
            const val = parseFloat(opacityEl.value);
            if (Number.isFinite(val)) {
                layer.opacity = Math.max(0.1, Math.min(1, val));
                const readout = opacityEl.nextElementSibling;
                if (readout) {
                    readout.textContent = `${Math.round(layer.opacity * 100)}%`;
                }
                this._syncPlacedImagesToRenderer();
            }
        });

        document.querySelectorAll<HTMLButtonElement>('[data-normal-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.normalPreset as 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | undefined;
                if (!preset) return;
                layer.rotationDeg = getNormalPresetRotation(preset);
                this._syncInspectorNumberFields(layer);
                this._syncPlacedImagesToRenderer();
            });
        });

        document.getElementById('paint-layer-flip-normal-btn')?.addEventListener('click', () => {
            const basis = computePlacedImageBasis(layer.rotationDeg);
            layer.rotationDeg = rotationDegFromNormal({
                x: -basis.normal.x,
                y: -basis.normal.y,
                z: -basis.normal.z,
            });
            this._syncInspectorNumberFields(layer);
            this._syncPlacedImagesToRenderer();
        });
    }

    private _syncInspectorNumberFields(layer: IPlacedImageLayer): void {
        const setVal = (id: string, val: string) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (el) {
                el.value = val;
            }
        };
        setVal('paint-layer-size', layer.size.toFixed(1));
        setVal('paint-layer-propx', layer.proportionX.toFixed(2));
        setVal('paint-layer-propy', layer.proportionY.toFixed(2));
        setVal('paint-layer-posx', layer.position.x.toFixed(1));
        setVal('paint-layer-posy', layer.position.y.toFixed(1));
        setVal('paint-layer-posz', layer.position.z.toFixed(1));
        setVal('paint-layer-rotx', String(Math.round(layer.rotationDeg.x)));
        setVal('paint-layer-roty', String(Math.round(layer.rotationDeg.y)));
        setVal('paint-layer-rotz', String(Math.round(layer.rotationDeg.z)));
    }

    private async _loadUploadedImageFile(file: File): Promise<void> {
        const img = new Image();
        const url = URL.createObjectURL(file);
        try {
            await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error('Image load failed'));
                img.src = url;
            });
            const srcW = Math.max(1, img.naturalWidth || img.width);
            const srcH = Math.max(1, img.naturalHeight || img.height);
            const off = document.createElement('canvas');
            off.width = srcW;
            off.height = srcH;
            const ctx = off.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(img, 0, 0, srcW, srcH);
            const imageData = ctx.getImageData(0, 0, srcW, srcH);

            const doc = this.getActiveCanvas();
            const mode = doc.imageOverlay?.mode ?? 'stretch';
            this._replaceActiveCanvas(setUploadedImageOnCanvas(doc, imageData.data, srcW, srcH, mode));
            this._renderPanelHTML();
            this._syncPlacedImagesToRenderer();
            if (this._canvasEditor.isOpen()) {
                this._canvasEditor.render();
            }
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    private _addActiveCanvasTo3D(): void {
        const doc = this.getActiveCanvas();
        const grid = Renderer.Get.getVoxelEditGrid();
        const bounds = grid.getBounds();

        let defaultSize = 24;
        let offsetDist = 18;
        if (bounds) {
            const spanX = bounds.maxX - bounds.minX + 1;
            const spanY = bounds.maxY - bounds.minY + 1;
            const spanZ = bounds.maxZ - bounds.minZ + 1;
            const maxSpan = Math.max(spanX, spanY, spanZ);
            defaultSize = Math.max(8, Math.round(maxSpan * 0.85));
            offsetDist = Math.round(maxSpan * 0.65) + 4;
        }

        // Place facing into the model, staggered along plane right/normal so multiple images stay clearly separated
        const camDir = ArcballCamera.Get.getCameraDirection();
        const normIntoModel = { x: -camDir.x, y: -camDir.y, z: -camDir.z };
        const rot = rotationDegFromNormal(normIntoModel);
        const basis = computePlacedImageBasis(rot);

        const idx = this._placedImages.length;
        const sideSign = idx % 2 === 0 ? 1 : -1;
        const sideStep = idx === 0 ? 0 : sideSign * Math.ceil(idx / 2) * Math.max(6, Math.round(defaultSize * 0.45));
        const depthStep = idx * 3;
        const dist = offsetDist + depthStep;

        const layer: IPlacedImageLayer = {
            id: `placed-${this._nextPlacedNum++}`,
            canvasId: doc.id,
            name: doc.name,
            visible: true,
            opacity: 0.72,
            position: {
                x: Math.round(camDir.x * dist + basis.right.x * sideStep),
                y: Math.round(camDir.y * dist + basis.right.y * sideStep),
                z: Math.round(camDir.z * dist + basis.right.z * sideStep),
            },
            size: defaultSize,
            proportionX: 1.0,
            proportionY: 1.0,
            rotationDeg: rot,
        };

        this._placedImages.push(layer);
        this._selectedPlacedId = layer.id;

        if (this._canvasEditor.isOpen()) {
            this.closeCanvasEditor();
        }
        this._renderPanelHTML();
        this._syncPlacedImagesToRenderer();
    }

    public projectPlacedImagesOntoVoxels(): boolean {
        const grid = Renderer.Get.getVoxelEditGrid();
        if (grid.size === 0 || this._placedImages.length === 0) {
            AppConsole.warning(LOC('voxel_post.painting.no_voxels_hint'));
            return false;
        }

        const { edits, perLayerHits } = projectPlacedImagesOntoVoxelGrid({
            grid,
            layers: this._placedImages,
            getCanvasPixels: (canvasId) => {
                const doc = this._canvases.find((c) => c.id === canvasId);
                if (!doc) return null;
                return {
                    width: doc.width,
                    height: doc.height,
                    pixels: compositeCanvasPixels(doc),
                };
            },
        });

        if (edits.length === 0) {
            AppConsole.warning(LOC('voxel_post.painting.projected_none'));
            return false;
        }

        const res = Renderer.Get.applyVoxelEdits(edits, 'image_project');
        if (res.applied) {
            if (Renderer.Get.getActiveMeshType() !== MeshType.VoxelMesh) {
                Renderer.Get.setModelToUse(MeshType.VoxelMesh);
            }
            const activeLayers = perLayerHits.filter((l) => l.hitVoxelCount > 0).length;
            AppConsole.success(LOC('voxel_post.painting.projected_result', {
                layers: activeLayers,
                voxels: edits.length,
            }));
            return true;
        }
        return false;
    }

    private _syncPaletteUI(): void {
        const colorInput = document.getElementById('paint-color-picker') as HTMLInputElement | null;
        if (colorInput) {
            colorInput.value = this._activeColourHex;
        }
        const hexInput = document.getElementById('paint-color-hex') as HTMLInputElement | null;
        if (hexInput) {
            hexInput.value = this._activeColourHex;
        }
        const grid = document.getElementById('paint-swatch-grid');
        if (grid) {
            const allSwatches = Array.from(new Set([...DEFAULT_PAINT_PALETTE, ...this._recentColours]));
            grid.innerHTML = allSwatches.map((hex) => `
                <button
                    type="button"
                    class="paint-swatch-btn ${hex === this._activeColourHex ? 'active' : ''}"
                    data-swatch-hex="${hex}"
                    style="background-color: ${hex};"
                    title="${hex}"
                ></button>
            `).join('');
            grid.querySelectorAll<HTMLButtonElement>('[data-swatch-hex]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const hex = btn.dataset.swatchHex;
                    if (hex) {
                        this.setActiveColour(hex);
                    }
                });
            });
        }
        this._canvasEditor.syncColourUI();
    }

    private _syncCanvasInputsUI(): void {
        const doc = this.getActiveCanvas();
        const setVal = (id: string, val: string) => {
            const el = document.getElementById(id) as HTMLInputElement | null;
            if (el) el.value = val;
        };
        setVal('paint-crop-x', String(doc.cropBounds.x));
        setVal('paint-crop-y', String(doc.cropBounds.y));
        setVal('paint-crop-w', String(doc.cropBounds.width));
        setVal('paint-crop-h', String(doc.cropBounds.height));
        if (doc.imageOverlay) {
            setVal('paint-img-x', String(doc.imageOverlay.offsetX));
            setVal('paint-img-y', String(doc.imageOverlay.offsetY));
            setVal('paint-img-w', String(doc.imageOverlay.width));
            setVal('paint-img-h', String(doc.imageOverlay.height));
        }
    }

    private _syncCanvasEditorToggleButton(): void {
        const btn = document.getElementById('paint-open-editor-btn');
        if (!btn) return;
        const open = this._canvasEditor.isOpen();
        btn.classList.toggle('active', open);
        btn.textContent = open ?
            LOC('voxel_post.painting.canvas_close_editor') :
            LOC('voxel_post.painting.canvas_open_editor');
    }

    private _syncProjectButtonState(): void {
        const btn = document.getElementById('paint-project-voxels-btn') as HTMLButtonElement | null;
        if (!btn) return;
        const hasVoxels = Renderer.Get.getVoxelEditGrid().size > 0;
        const hasVisibleLayers = this._placedImages.some((l) => l.visible);
        btn.disabled = !hasVoxels || !hasVisibleLayers;
    }

    private _renderCanvasThumbnails(): void {
        const drawDocIntoCanvas = (el: HTMLCanvasElement, doc: IPaintCanvasDocument) => {
            const ctx = el.getContext('2d');
            if (!ctx) return;
            const w = el.width;
            const h = el.height;
            ctx.clearRect(0, 0, w, h);
            ctx.fillStyle = '#1b1f26';
            ctx.fillRect(0, 0, w, h);

            const off = document.createElement('canvas');
            off.width = doc.width;
            off.height = doc.height;
            const offCtx = off.getContext('2d');
            if (!offCtx) return;
            const imgData = offCtx.createImageData(doc.width, doc.height);
            imgData.data.set(compositeCanvasPixels(doc));
            offCtx.putImageData(imgData, 0, 0);

            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(off, 0, 0, w, h);
        };

        const activeThumb = document.getElementById('paint-active-canvas-thumb') as HTMLCanvasElement | null;
        if (activeThumb) {
            drawDocIntoCanvas(activeThumb, this.getActiveCanvas());
        }

        document.querySelectorAll<HTMLCanvasElement>('[data-thumb-canvas-id]').forEach((el) => {
            const cId = el.dataset.thumbCanvasId;
            const doc = this._canvases.find((c) => c.id === cId);
            if (doc) {
                drawDocIntoCanvas(el, doc);
            }
        });
    }

    private _getPlacedPlaneWorldParams(layer: IPlacedImageLayer) {
        const doc = this._canvases.find((c) => c.id === layer.canvasId);
        if (!doc) return null;

        const grid = Renderer.Get.getVoxelEditGrid();
        const voxelSize = grid.size > 0 ? Renderer.Get.getVoxelSize() : 0.025;
        const gridOffset = Renderer.Get.getGridOffset();
        const centerGrid = grid.size > 0 ? getVoxelGridCenter(grid) : { x: 0, y: 0, z: 0 };

        const centerWorld = grid.size > 0 ?
            new Vector3(
                (centerGrid.x + layer.position.x + gridOffset.x) * voxelSize,
                (centerGrid.y + layer.position.y + gridOffset.y) * voxelSize,
                (centerGrid.z + layer.position.z + gridOffset.z) * voxelSize,
            ) :
            new Vector3(
                layer.position.x * voxelSize,
                layer.position.y * voxelSize,
                layer.position.z * voxelSize,
            );

        const basis = computePlacedImageBasis(layer.rotationDeg);
        const { widthVoxels, heightVoxels } = computePlacedImageDimensions(layer, doc.width, doc.height);
        return {
            doc,
            voxelSize,
            centerWorld,
            basis,
            widthWorld: widthVoxels * voxelSize,
            heightWorld: heightVoxels * voxelSize,
        };
    }

    private _syncPlacedImagesToRenderer(): void {
        const items = this._placedImages.map((layer) => {
            const params = this._getPlacedPlaneWorldParams(layer);
            if (!params) return null;
            return {
                id: layer.id,
                canvasId: layer.canvasId,
                revision: params.doc.revision,
                selected: layer.id === this._selectedPlacedId,
                visible: layer.visible,
                opacity: layer.opacity,
                centerWorld: params.centerWorld,
                right: new Vector3(params.basis.right.x, params.basis.right.y, params.basis.right.z),
                up: new Vector3(params.basis.up.x, params.basis.up.y, params.basis.up.z),
                normal: new Vector3(params.basis.normal.x, params.basis.normal.y, params.basis.normal.z),
                widthWorld: params.widthWorld,
                heightWorld: params.heightWorld,
                pixels: compositeCanvasPixels(params.doc),
                imgWidth: params.doc.width,
                imgHeight: params.doc.height,
            };
        }).filter((item): item is NonNullable<typeof item> => item !== null);

        Renderer.Get.setPlacedImageRenderItems(items, this._handles3DEnabled);
        this._syncProjectButtonState();
    }

    private _projectWorldToScreenPx(worldPt: Vector3, canvas: HTMLCanvasElement): { x: number; y: number } | null {
        const wvp = ArcballCamera.Get.getWorldViewProjection();
        const clip = twgl.m4.transformPoint(wvp, [worldPt.x, worldPt.y, worldPt.z]);
        const rect = canvas.getBoundingClientRect();
        // twgl.m4.transformPoint performs perspective divide (/ w)
        return {
            x: (clip[0] * 0.5 + 0.5) * rect.width,
            y: (-clip[1] * 0.5 + 0.5) * rect.height,
        };
    }

    private _pickPlacedImageHandleAt(
        clientX: number,
        clientY: number,
        canvas: HTMLCanvasElement,
    ): { kind: T3DHandleDragKind; layer: IPlacedImageLayer } | null {
        if (!this._handles3DEnabled || this._placedImages.length === 0) {
            return null;
        }
        const rect = canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;

        // Check selected layer handles first (corner, edge, normal tip)
        const selected = this._placedImages.find((l) => l.id === this._selectedPlacedId && l.visible);
        if (selected) {
            const params = this._getPlacedPlaneWorldParams(selected);
            if (params) {
                const { centerWorld, basis, widthWorld, heightWorld } = params;
                const hw = widthWorld * 0.5;
                const hh = heightWorld * 0.5;
                const rVec = new Vector3(basis.right.x * hw, basis.right.y * hw, basis.right.z * hw);
                const uVec = new Vector3(basis.up.x * hh, basis.up.y * hh, basis.up.z * hh);
                const arrowLen = Math.max(0.16, Math.min(0.65, Math.max(widthWorld, heightWorld) * 0.45));
                const normalTip = Vector3.add(centerWorld, new Vector3(basis.normal.x * arrowLen, basis.normal.y * arrowLen, basis.normal.z * arrowLen));

                const checkPts: Array<{ kind: T3DHandleDragKind; pt: Vector3 }> = [
                    { kind: 'tilt-normal', pt: normalTip },
                    { kind: 'scale-uniform', pt: Vector3.sub(centerWorld, rVec).add(uVec) },
                    { kind: 'scale-uniform', pt: Vector3.add(centerWorld, rVec).add(uVec) },
                    { kind: 'scale-uniform', pt: Vector3.add(centerWorld, rVec).sub(uVec) },
                    { kind: 'scale-uniform', pt: Vector3.sub(centerWorld, rVec).sub(uVec) },
                    { kind: 'scale-prop-x', pt: Vector3.add(centerWorld, rVec) },
                    { kind: 'scale-prop-x', pt: Vector3.sub(centerWorld, rVec) },
                    { kind: 'scale-prop-y', pt: Vector3.add(centerWorld, uVec) },
                    { kind: 'scale-prop-y', pt: Vector3.sub(centerWorld, uVec) },
                ];

                for (const h of checkPts) {
                    const sp = this._projectWorldToScreenPx(h.pt, canvas);
                    if (sp && Math.hypot(sp.x - mx, sp.y - my) <= 13) {
                        return { kind: h.kind, layer: selected };
                    }
                }
            }
        }

        // Otherwise check raycast against placed image quads
        const ray = ArcballCamera.Get.getRayFromScreen(clientX, clientY, canvas);
        let bestDist = Infinity;
        let bestLayer: IPlacedImageLayer | null = null;
        for (const layer of this._placedImages) {
            if (!layer.visible) continue;
            const params = this._getPlacedPlaneWorldParams(layer);
            if (!params) continue;
            const hit = raycastPlacedImagePlane({
                rayOrigin: ray.origin,
                rayDir: ray.dir,
                planeCenter: params.centerWorld,
                basis: params.basis,
                halfWidth: params.widthWorld * 0.5,
                halfHeight: params.heightWorld * 0.5,
            });
            if (hit && hit.distance < bestDist) {
                bestDist = hit.distance;
                bestLayer = layer;
            }
        }

        if (bestLayer) {
            return { kind: 'move-screen', layer: bestLayer };
        }
        return null;
    }

    private _bindViewportInteraction(): void {
        if (typeof document === 'undefined') return;
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) return;

        const raycastVoxelsFromScreen = (clientX: number, clientY: number) => {
            const grid = Renderer.Get.getVoxelEditGrid();
            if (grid.size === 0) return null;
            const ray = ArcballCamera.Get.getRayFromScreen(clientX, clientY, canvas);
            return raycastVoxelGrid({
                grid,
                rayOrigin: ray.origin,
                rayDir: ray.dir,
                voxelSize: Renderer.Get.getVoxelSize(),
                gridOffset: Renderer.Get.getGridOffset(),
            });
        };

        const paintAtScreen = (clientX: number, clientY: number) => {
            const hit = raycastVoxelsFromScreen(clientX, clientY);
            if (!hit) return;

            const grid = Renderer.Get.getVoxelEditGrid();
            const rgba: RGBA = hexToRgba(this._activeColourHex, 1.0);
            const { edits } = collectBrushVoxelEdits({
                grid,
                centerPos: hit.gridPos,
                radius: this._brushRadius,
                colour: rgba,
            });

            const freshEdits = edits.filter((e) => {
                const key = encodeVoxelKey(e.x, e.y, e.z);
                if (this._strokePaintedKeys.has(key)) {
                    return false;
                }
                this._strokePaintedKeys.add(key);
                return true;
            });

            if (freshEdits.length > 0) {
                const res = Renderer.Get.applyVoxelEdits(freshEdits, 'voxel_paint');
                if (res.applied) {
                    this._lastStrokePaintedCount += freshEdits.length;
                }
            }
        };

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (e.button !== 0 || this._canvasEditor.isOpen()) {
                return;
            }
            if (
                Renderer.Get.isGizmoDragging() ||
                Renderer.Get.getHoveredGizmoAxis() !== null ||
                Renderer.Get.isSceneLightInteracting() ||
                Renderer.Get.getHoveredSceneLightHit() !== null
            ) {
                return;
            }

            // 1. Voxel Eyedropper / Brush priority
            if (this._voxelTool === 'eyedropper' || this._voxelTool === 'brush') {
                const hit = raycastVoxelsFromScreen(e.clientX, e.clientY);
                if (!hit) {
                    return; // Allow orbiting on empty space
                }
                e.stopPropagation();
                e.preventDefault();
                ArcballCamera.Get.isRotationLocked = true;
                ArcballCamera.Get.isUserRotating = false;

                if (this._voxelTool === 'eyedropper') {
                    const picked = pickVoxelColour(Renderer.Get.getVoxelEditGrid(), hit.gridPos);
                    if (picked) {
                        const hex = rgbaToHex(picked);
                        this.setActiveColour(hex);
                        AppConsole.info(LOC('voxel_post.painting.picked_colour', { hex }));
                    }
                    return;
                }

                // Brush stroke start
                this._isVoxelBrushing = true;
                this._strokePaintedKeys.clear();
                this._lastStrokePaintedCount = 0;
                paintAtScreen(e.clientX, e.clientY);
                return;
            }

            // 2. Direct 3D Placed Image Handles / Dragging
            if (this._voxelTool === 'none' && this._handles3DEnabled && this._placedImages.length > 0) {
                const picked = this._pickPlacedImageHandleAt(e.clientX, e.clientY, canvas);
                if (!picked) {
                    return;
                }
                e.stopPropagation();
                e.preventDefault();
                ArcballCamera.Get.isRotationLocked = true;
                ArcballCamera.Get.isUserRotating = false;

                this._selectedPlacedId = picked.layer.id;
                this._drag3DKind = e.shiftKey && picked.kind === 'move-screen' ? 'move-normal' : picked.kind;
                this._drag3DLayerId = picked.layer.id;
                this._drag3DStartClient = { x: e.clientX, y: e.clientY };
                this._drag3DStartPos = { ...picked.layer.position };
                this._drag3DStartSize = picked.layer.size;
                this._drag3DStartPropX = picked.layer.proportionX;
                this._drag3DStartPropY = picked.layer.proportionY;

                const params = this._getPlacedPlaneWorldParams(picked.layer);
                if (params) {
                    this._drag3DPlanePoint = {
                        x: params.centerWorld.x,
                        y: params.centerWorld.y,
                        z: params.centerWorld.z,
                    };
                    const camDir = ArcballCamera.Get.getCameraDirection();
                    this._drag3DPlaneNormal = { x: camDir.x, y: camDir.y, z: camDir.z };
                }

                this._renderPanelHTML();
                this._syncPlacedImagesToRenderer();
            }
        }, { capture: true });

        document.addEventListener('mousemove', (e: MouseEvent) => {
            if (this._canvasEditor.isOpen()) {
                return;
            }

            // Active voxel brush stroke
            if (this._isVoxelBrushing) {
                paintAtScreen(e.clientX, e.clientY);
                return;
            }

            // Active 3D Placed Image drag
            if (this._drag3DKind !== 'none' && this._drag3DLayerId) {
                const layer = this._placedImages.find((l) => l.id === this._drag3DLayerId);
                if (!layer) return;
                const params = this._getPlacedPlaneWorldParams(layer);
                if (!params) return;

                const dx = e.clientX - this._drag3DStartClient.x;
                const dy = e.clientY - this._drag3DStartClient.y;

                if (this._drag3DKind === 'move-screen') {
                    // Intersect pointer rays with camera-facing plane at layer center
                    const r0 = ArcballCamera.Get.getRayFromScreen(this._drag3DStartClient.x, this._drag3DStartClient.y, canvas);
                    const r1 = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
                    const hitAt = (ray: { origin: Vector3; dir: Vector3 }) => {
                        const denom = ray.dir.x * this._drag3DPlaneNormal.x + ray.dir.y * this._drag3DPlaneNormal.y + ray.dir.z * this._drag3DPlaneNormal.z;
                        if (Math.abs(denom) < 1e-6) return null;
                        const t = ((this._drag3DPlanePoint.x - ray.origin.x) * this._drag3DPlaneNormal.x +
                            (this._drag3DPlanePoint.y - ray.origin.y) * this._drag3DPlaneNormal.y +
                            (this._drag3DPlanePoint.z - ray.origin.z) * this._drag3DPlaneNormal.z) / denom;
                        return new Vector3(ray.origin.x + ray.dir.x * t, ray.origin.y + ray.dir.y * t, ray.origin.z + ray.dir.z * t);
                    };
                    const p0 = hitAt(r0);
                    const p1 = hitAt(r1);
                    if (p0 && p1 && params.voxelSize > 0) {
                        layer.position.x = Number((this._drag3DStartPos.x + (p1.x - p0.x) / params.voxelSize).toFixed(2));
                        layer.position.y = Number((this._drag3DStartPos.y + (p1.y - p0.y) / params.voxelSize).toFixed(2));
                        layer.position.z = Number((this._drag3DStartPos.z + (p1.z - p0.z) / params.voxelSize).toFixed(2));
                    }
                } else if (this._drag3DKind === 'move-normal') {
                    const step = -dy * 0.25;
                    layer.position.x = Number((this._drag3DStartPos.x + params.basis.normal.x * step).toFixed(2));
                    layer.position.y = Number((this._drag3DStartPos.y + params.basis.normal.y * step).toFixed(2));
                    layer.position.z = Number((this._drag3DStartPos.z + params.basis.normal.z * step).toFixed(2));
                } else if (this._drag3DKind === 'scale-uniform') {
                    const factor = Math.max(0.2, 1 + (dx - dy) * 0.008);
                    layer.size = Number(Math.max(2, Math.min(512, this._drag3DStartSize * factor)).toFixed(1));
                } else if (this._drag3DKind === 'scale-prop-x') {
                    const factor = Math.max(0.15, 1 + dx * 0.01);
                    layer.proportionX = Number(Math.max(0.1, Math.min(10, this._drag3DStartPropX * factor)).toFixed(2));
                } else if (this._drag3DKind === 'scale-prop-y') {
                    const factor = Math.max(0.15, 1 - dy * 0.01);
                    layer.proportionY = Number(Math.max(0.1, Math.min(10, this._drag3DStartPropY * factor)).toFixed(2));
                } else if (this._drag3DKind === 'tilt-normal') {
                    const ray = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
                    const dist = Vector3.sub(params.centerWorld, ray.origin).magnitude();
                    const aimPt = Vector3.add(ray.origin, Vector3.mulScalar(ray.dir, dist));
                    const dir = Vector3.sub(aimPt, params.centerWorld);
                    if (dir.magnitude() > 1e-4) {
                        layer.rotationDeg = rotationDegFromNormal({ x: dir.x, y: dir.y, z: dir.z });
                    }
                }

                this._syncInspectorNumberFields(layer);
                this._syncPlacedImagesToRenderer();
                return;
            }

            // Hover preview for Voxel Brush / Eyedropper
            if ((this._voxelTool === 'brush' || this._voxelTool === 'eyedropper') && !ArcballCamera.Get.isUserRotating) {
                const rect = canvas.getBoundingClientRect();
                if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
                    Renderer.Get.setVoxelEditPreview([]);
                    return;
                }
                const hit = raycastVoxelsFromScreen(e.clientX, e.clientY);
                if (!hit) {
                    Renderer.Get.setVoxelEditPreview([]);
                    return;
                }
                const radius = this._voxelTool === 'eyedropper' ? 0 : this._brushRadius;
                const positions = collectBrushVoxelPositions({
                    grid: Renderer.Get.getVoxelEditGrid(),
                    centerPos: hit.gridPos,
                    radius,
                });
                const previewCol = this._voxelTool === 'eyedropper' ?
                    { r: 0.25, g: 0.9, b: 1.0, a: 1.0 } :
                    hexToRgba(this._activeColourHex, 1.0);
                Renderer.Get.setVoxelEditPreview(
                    positions.slice(0, 600).map(([x, y, z]) => ({
                        x,
                        y,
                        z,
                        colour: previewCol,
                    })),
                );
            }
        });

        document.addEventListener('mouseup', () => {
            if (this._isVoxelBrushing) {
                this._isVoxelBrushing = false;
                ArcballCamera.Get.isRotationLocked = false;
                ArcballCamera.Get.isUserRotating = false;
                if (this._lastStrokePaintedCount > 0) {
                    AppConsole.info(LOC('voxel_post.painting.painted_voxels', {
                        count: this._lastStrokePaintedCount,
                    }));
                }
                this._strokePaintedKeys.clear();
                this._lastStrokePaintedCount = 0;
            }
            if (this._drag3DKind !== 'none') {
                this._drag3DKind = 'none';
                this._drag3DLayerId = null;
                ArcballCamera.Get.isRotationLocked = false;
                ArcballCamera.Get.isUserRotating = false;
            }
        });
    }

    private _escapeHTML(str: string): string {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
}
