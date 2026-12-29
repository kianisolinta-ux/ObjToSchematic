import { ArcballCamera } from '../camera';
import { LOC } from '../localiser';
import { MeshType, Renderer } from '../renderer';
import { raycastVoxelGrid } from '../voxel_edit_engine';
import { collectSculptBrushEdits, TSculptAlgorithm, TSculptTool } from '../voxel_sculpt';
import { AppConsole } from './console';

export class SculptingPanel {
    private static _instance: SculptingPanel | null = null;
    public static get Get(): SculptingPanel {
        if (!SculptingPanel._instance) {
            SculptingPanel._instance = new SculptingPanel();
        }
        return SculptingPanel._instance;
    }

    private _tool: TSculptTool = 'inflate';
    private _algorithm: TSculptAlgorithm = 'shell-safe';
    private _radius = 2;
    private _strength = 1;
    private _active = false;
    private _isDragging = false;
    private _bound = false;
    private _lastStrokeAt = 0;

    public isToolActive(): boolean {
        return this._active;
    }

    public setToolActive(active: boolean): void {
        this._active = active;
        this._syncUI();
    }

    public generateHTML(): string {
        return `
            <div class="voxel-sculpt-root" id="voxel-sculpt-panel-root">
                <div class="sculpt-tool-row" role="group" aria-label="${LOC('voxel_post.sculpting.tool_label')}">
                    <button type="button" class="sculpt-tool-btn active" data-sculpt-tool="inflate" id="sculpt-tool-inflate">${LOC('voxel_post.sculpting.tool_inflate')}</button>
                    <button type="button" class="sculpt-tool-btn" data-sculpt-tool="deflate" id="sculpt-tool-deflate">${LOC('voxel_post.sculpting.tool_deflate')}</button>
                    <button type="button" class="sculpt-tool-btn" data-sculpt-tool="smooth" id="sculpt-tool-smooth">${LOC('voxel_post.sculpting.tool_smooth')}</button>
                </div>
                <label class="sculpt-field-row">
                    <span class="sculpt-field-label" id="sculpt-algo-label">${LOC('voxel_post.sculpting.algo_label')}</span>
                    <select class="sculpt-select" id="sculpt-algo-select">
                        <option value="shell-safe" selected>${LOC('voxel_post.sculpting.algo_shell_safe')}</option>
                        <option value="spherical">${LOC('voxel_post.sculpting.algo_spherical')}</option>
                        <option value="normal">${LOC('voxel_post.sculpting.algo_normal')}</option>
                        <option value="axial">${LOC('voxel_post.sculpting.algo_axial')}</option>
                    </select>
                </label>
                <div class="sculpt-slider-row">
                    <div class="sculpt-slider-head">
                        <label for="sculpt-radius-range" id="sculpt-radius-label">${LOC('voxel_post.sculpting.radius_label')}</label>
                        <span class="sculpt-slider-val" id="sculpt-radius-val">${this._radius}</span>
                    </div>
                    <input type="range" id="sculpt-radius-range" min="1" max="8" step="1" value="${this._radius}" />
                </div>
                <div class="sculpt-slider-row">
                    <div class="sculpt-slider-head">
                        <label for="sculpt-strength-range" id="sculpt-strength-label">${LOC('voxel_post.sculpting.strength_label')}</label>
                        <span class="sculpt-slider-val" id="sculpt-strength-val">${this._strength}</span>
                    </div>
                    <input type="range" id="sculpt-strength-range" min="1" max="3" step="1" value="${this._strength}" />
                </div>
                <div class="sculpt-actions-row">
                    <button type="button" class="sculpt-toggle-btn" id="sculpt-brush-toggle-btn" aria-pressed="false">
                        ${LOC('voxel_post.sculpting.enable_brush')}
                    </button>
                    <button type="button" class="sculpt-subtle-btn" id="sculpt-undo-btn">${LOC('voxel_post.sculpting.undo_btn')}</button>
                </div>
                <div class="sculpt-hint" id="sculpt-hint">${LOC('voxel_post.sculpting.hint')}</div>
            </div>
        `;
    }

    public refreshTranslations(): void {
        if (typeof document === 'undefined') return;
        const setText = (id: string, text: string) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setText('sculpt-tool-inflate', LOC('voxel_post.sculpting.tool_inflate'));
        setText('sculpt-tool-deflate', LOC('voxel_post.sculpting.tool_deflate'));
        setText('sculpt-tool-smooth', LOC('voxel_post.sculpting.tool_smooth'));
        setText('sculpt-algo-label', LOC('voxel_post.sculpting.algo_label'));
        setText('sculpt-radius-label', LOC('voxel_post.sculpting.radius_label'));
        setText('sculpt-strength-label', LOC('voxel_post.sculpting.strength_label'));
        setText('sculpt-undo-btn', LOC('voxel_post.sculpting.undo_btn'));
        setText('sculpt-hint', LOC('voxel_post.sculpting.hint'));
        const sel = document.getElementById('sculpt-algo-select') as HTMLSelectElement | null;
        if (sel) {
            for (const opt of Array.from(sel.options)) {
                if (opt.value === 'shell-safe') opt.textContent = LOC('voxel_post.sculpting.algo_shell_safe');
                else if (opt.value === 'spherical') opt.textContent = LOC('voxel_post.sculpting.algo_spherical');
                else if (opt.value === 'normal') opt.textContent = LOC('voxel_post.sculpting.algo_normal');
                else if (opt.value === 'axial') opt.textContent = LOC('voxel_post.sculpting.algo_axial');
            }
        }
        this._syncUI();
    }

    private _syncUI(): void {
        if (typeof document === 'undefined') return;
        document.querySelectorAll<HTMLButtonElement>('[data-sculpt-tool]').forEach((btn) => {
            const t = btn.getAttribute('data-sculpt-tool') as TSculptTool;
            btn.classList.toggle('active', t === this._tool);
            btn.setAttribute('aria-pressed', String(t === this._tool));
        });
        const toggleBtn = document.getElementById('sculpt-brush-toggle-btn');
        if (toggleBtn) {
            toggleBtn.classList.toggle('active', this._active);
            toggleBtn.setAttribute('aria-pressed', String(this._active));
            toggleBtn.textContent = this._active ?
                LOC('voxel_post.sculpting.disable_brush') :
                LOC('voxel_post.sculpting.enable_brush');
        }
        const rVal = document.getElementById('sculpt-radius-val');
        if (rVal) rVal.textContent = String(this._radius);
        const sVal = document.getElementById('sculpt-strength-val');
        if (sVal) sVal.textContent = String(this._strength);
    }

    private _applyAtScreen(clientX: number, clientY: number): void {
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas || Renderer.Get.getActiveMeshType() !== MeshType.VoxelMesh) return;
        const grid = Renderer.Get.getVoxelEditGrid();
        if (grid.size === 0) return;

        const ray = ArcballCamera.Get.getRayFromScreen(clientX, clientY, canvas);
        const hit = raycastVoxelGrid({
            grid,
            rayOrigin: ray.origin,
            rayDir: ray.dir,
            voxelSize: Renderer.Get.getVoxelSize(),
            gridOffset: Renderer.Get.getGridOffset(),
        });
        if (!hit) return;

        const edits = collectSculptBrushEdits({
            grid: grid.getRawMap(),
            centerPos: hit.gridPos,
            faceNormal: hit.faceNormal,
            tool: this._tool,
            algorithm: this._algorithm,
            radius: this._radius,
            strength: this._strength,
        });
        if (edits.length > 0) {
            Renderer.Get.applyVoxelEdits(edits, `voxel_sculpt_${this._tool}`);
        }
    }

    public registerEvents(): void {
        if (typeof document === 'undefined' || this._bound) return;
        this._bound = true;

        document.querySelectorAll<HTMLButtonElement>('[data-sculpt-tool]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const t = btn.getAttribute('data-sculpt-tool') as TSculptTool | null;
                if (!t) return;
                this._tool = t;
                this._syncUI();
            });
        });

        document.getElementById('sculpt-algo-select')?.addEventListener('change', (e) => {
            const val = (e.target as HTMLSelectElement).value as TSculptAlgorithm;
            this._algorithm = val;
        });

        document.getElementById('sculpt-radius-range')?.addEventListener('input', (e) => {
            const v = parseInt((e.target as HTMLInputElement).value, 10);
            if (Number.isFinite(v)) {
                this._radius = Math.max(1, Math.min(8, v));
                this._syncUI();
            }
        });

        document.getElementById('sculpt-strength-range')?.addEventListener('input', (e) => {
            const v = parseInt((e.target as HTMLInputElement).value, 10);
            if (Number.isFinite(v)) {
                this._strength = Math.max(1, Math.min(3, v));
                this._syncUI();
            }
        });

        document.getElementById('sculpt-brush-toggle-btn')?.addEventListener('click', () => {
            this._active = !this._active;
            this._syncUI();
            if (this._active) {
                AppConsole.info(LOC('voxel_post.sculpting.enabled_toast'));
            }
        });

        document.getElementById('sculpt-undo-btn')?.addEventListener('click', () => {
            Renderer.Get.undoVoxelEdit();
        });

        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        if (!canvas) return;

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (!this._active || e.button !== 0 || Renderer.Get.getActiveMeshType() !== MeshType.VoxelMesh) {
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
            const grid = Renderer.Get.getVoxelEditGrid();
            if (grid.size === 0) return;
            const ray = ArcballCamera.Get.getRayFromScreen(e.clientX, e.clientY, canvas);
            const hit = raycastVoxelGrid({
                grid,
                rayOrigin: ray.origin,
                rayDir: ray.dir,
                voxelSize: Renderer.Get.getVoxelSize(),
                gridOffset: Renderer.Get.getGridOffset(),
            });
            if (!hit) {
                return; // Orbit normally on empty background
            }
            e.stopPropagation();
            e.preventDefault();
            ArcballCamera.Get.isRotationLocked = true;
            ArcballCamera.Get.isUserRotating = false;
            this._isDragging = true;
            this._lastStrokeAt = performance.now();
            this._applyAtScreen(e.clientX, e.clientY);
        }, true);

        window.addEventListener('mousemove', (e: MouseEvent) => {
            if (!this._isDragging) return;
            const now = performance.now();
            if (now - this._lastStrokeAt < 65) return;
            this._lastStrokeAt = now;
            this._applyAtScreen(e.clientX, e.clientY);
        });

        window.addEventListener('mouseup', () => {
            if (!this._isDragging) return;
            this._isDragging = false;
            ArcballCamera.Get.isRotationLocked = false;
        });

        this._syncUI();
    }
}
