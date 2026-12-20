import {
    getCharacterPhysicsRevision,
    getCharacterPhysicsSettings,
    ICharacterPhysicsSettings,
    resetCharacterPhysicsSettings,
    subscribeCharacterPhysicsSettings,
    updateCharacterPhysicsSettings,
} from '../character_camera';
import { LOC, TLocalisedKey } from '../localiser';
import { Renderer } from '../renderer';

interface IPhysicsFieldSpec {
    key: keyof ICharacterPhysicsSettings;
    labelKey: TLocalisedKey;
    min: number;
    max: number;
    step: number;
    decimals: number;
}

const PHYSICS_FIELDS: readonly IPhysicsFieldSpec[] = [
    { key: 'walkSpeed', labelKey: 'toolbar.character_walk_speed', min: 0.5, max: 50, step: 0.5, decimals: 1 },
    { key: 'sprintMultiplier', labelKey: 'toolbar.character_sprint_mult', min: 1.0, max: 10, step: 0.1, decimals: 1 },
    { key: 'jumpHeight', labelKey: 'toolbar.character_jump_height', min: 0.2, max: 20, step: 0.1, decimals: 2 },
    { key: 'gravity', labelKey: 'toolbar.character_gravity', min: 1.0, max: 120, step: 1.0, decimals: 1 },
    { key: 'cameraSensitivity', labelKey: 'toolbar.character_sensitivity', min: 0.1, max: 5.0, step: 0.1, decimals: 2 },
    { key: 'flyHorizontalSpeed', labelKey: 'toolbar.character_fly_horiz', min: 0.5, max: 80, step: 0.5, decimals: 1 },
    { key: 'flyVerticalSpeed', labelKey: 'toolbar.character_fly_vert', min: 0.5, max: 60, step: 0.5, decimals: 1 },
    { key: 'fovDegrees', labelKey: 'toolbar.character_fov', min: 25, max: 120, step: 1, decimals: 0 },
];

export class CharacterPhysicsHUD {
    private static _instance: CharacterPhysicsHUD;
    public static get Get(): CharacterPhysicsHUD {
        return this._instance || (this._instance = new this());
    }

    private _rootEl: HTMLDivElement | null = null;
    private _coordsEl: HTMLDivElement | null = null;
    private _isCollapsed = false;
    private _lastSyncedRevision = -1;
    private _lastStateKey = '';
    private _lastCoordsKey = '';
    private _lastStandardToolbarBottom = -1;
    private _isVisible = false;
    private _unsubscribe?: () => void;

    private constructor() {}

    private _ensureMounted(): HTMLDivElement | null {
        if (typeof document === 'undefined') {
            return null;
        }
        if (this._rootEl && this._rootEl.isConnected) {
            return this._rootEl;
        }

        const root = document.createElement('div');
        root.id = 'character-physics-hud';
        root.className = 'char-physics-hud hide';
        root.innerHTML = this._buildHTML();

        root.addEventListener('mousedown', (e) => e.stopPropagation());
        root.addEventListener('wheel', (e) => e.stopPropagation());
        root.addEventListener('keydown', (e) => {
            if ((e.target as HTMLElement | null)?.tagName === 'INPUT') {
                e.stopPropagation();
            }
        });

        const resetBtn = root.querySelector<HTMLButtonElement>('#char-physics-reset');
        resetBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            resetCharacterPhysicsSettings();
            this._syncInputsFromSettings(true);
            Renderer.Get.forceRedraw();
        });

        const collapseBtn = root.querySelector<HTMLButtonElement>('#char-physics-collapse');
        collapseBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._isCollapsed = !this._isCollapsed;
            root.classList.toggle('is-collapsed', this._isCollapsed);
            if (collapseBtn) {
                collapseBtn.textContent = this._isCollapsed ? '▸' : '▾';
            }
        });

        PHYSICS_FIELDS.forEach((field) => {
            const rangeEl = root.querySelector<HTMLInputElement>(`#char-phys-range-${field.key}`);
            const numEl = root.querySelector<HTMLInputElement>(`#char-phys-num-${field.key}`);

            rangeEl?.addEventListener('input', () => {
                const parsed = parseFloat(rangeEl.value);
                if (!Number.isFinite(parsed)) return;
                const updated = updateCharacterPhysicsSettings({ [field.key]: parsed });
                if (numEl) {
                    numEl.value = updated[field.key].toFixed(field.decimals);
                }
                this._lastSyncedRevision = getCharacterPhysicsRevision();
                Renderer.Get.forceRedraw();
            });

            numEl?.addEventListener('input', () => {
                const parsed = parseFloat(numEl.value);
                if (!Number.isFinite(parsed)) return;
                const updated = updateCharacterPhysicsSettings({ [field.key]: parsed });
                if (rangeEl) {
                    rangeEl.value = String(updated[field.key]);
                }
                this._lastSyncedRevision = getCharacterPhysicsRevision();
                Renderer.Get.forceRedraw();
            });

            numEl?.addEventListener('blur', () => {
                this._syncInputsFromSettings(true);
            });
        });

        if (!this._unsubscribe) {
            this._unsubscribe = subscribeCharacterPhysicsSettings(() => {
                this._syncInputsFromSettings(false);
            });
        }

        document.body.appendChild(root);
        this._rootEl = root;
        this._syncInputsFromSettings(true);
        return root;
    }

    private _buildHTML(): string {
        const settings = getCharacterPhysicsSettings();
        const rows = PHYSICS_FIELDS.map((field) => {
            const val = settings[field.key];
            return `
                <div class="char-physics-row">
                    <div class="char-physics-label">
                        <label for="char-phys-num-${field.key}" data-char-phys-label="${field.key}">${LOC(field.labelKey)}</label>
                    </div>
                    <div class="char-physics-controls">
                        <input
                            id="char-phys-range-${field.key}"
                            class="char-physics-range"
                            type="range"
                            min="${field.min}"
                            max="${field.max}"
                            step="${field.step}"
                            value="${val}"
                        />
                        <input
                            id="char-phys-num-${field.key}"
                            class="char-physics-num"
                            type="number"
                            min="${field.min}"
                            max="${field.max}"
                            step="${field.step}"
                            value="${val.toFixed(field.decimals)}"
                        />
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="char-physics-header">
                <div class="char-physics-title-wrap">
                    <span class="char-physics-title" id="char-physics-title">${LOC('toolbar.character_physics_title')}</span>
                    <span class="char-physics-state-tag" id="char-physics-state-tag">${LOC('toolbar.character_state_walk')}</span>
                </div>
                <div class="char-physics-header-actions">
                    <button type="button" class="char-physics-icon-btn" id="char-physics-reset" title="${LOC('toolbar.character_physics_reset')}">↺</button>
                    <button type="button" class="char-physics-icon-btn" id="char-physics-collapse" title="${LOC('toolbar.character_physics_toggle')}">${this._isCollapsed ? '▸' : '▾'}</button>
                </div>
            </div>
            <div class="char-physics-hint" id="char-physics-hint">${LOC('toolbar.character_hint_controls')}</div>
            <div class="char-physics-body">
                ${rows}
            </div>
        `;
    }

    private _syncInputsFromSettings(force: boolean): void {
        if (!this._rootEl) return;
        const rev = getCharacterPhysicsRevision();
        if (!force && rev === this._lastSyncedRevision) {
            return;
        }
        this._lastSyncedRevision = rev;
        const settings = getCharacterPhysicsSettings();
        const activeEl = typeof document !== 'undefined' ? document.activeElement : null;

        PHYSICS_FIELDS.forEach((field) => {
            const val = settings[field.key];
            const rangeEl = this._rootEl?.querySelector<HTMLInputElement>(`#char-phys-range-${field.key}`);
            const numEl = this._rootEl?.querySelector<HTMLInputElement>(`#char-phys-num-${field.key}`);
            if (rangeEl && activeEl !== rangeEl) {
                rangeEl.value = String(val);
            }
            if (numEl && activeEl !== numEl) {
                numEl.value = val.toFixed(field.decimals);
            }
        });
    }

    private _formatCoord(value: number): string {
        const clean = !Number.isFinite(value) || Math.abs(value) < 0.05 ? 0 : value;
        return clean.toFixed(1);
    }

    private _ensureCoordsMounted(mountParent: HTMLElement | null): HTMLDivElement | null {
        if (typeof document === 'undefined') {
            return null;
        }
        const targetParent = mountParent ?? document.getElementById('col-canvas') ?? document.body;
        if (!this._coordsEl) {
            const el = document.createElement('div');
            el.id = 'character-coords-hud';
            el.className = 'char-coords-hud hide';
            el.setAttribute('aria-live', 'off');
            el.innerHTML =
                '<span class="char-coord-item"><span class="char-coord-axis is-x">X</span><span class="char-coord-val" id="char-coord-x">0.0</span></span>' +
                '<span class="char-coord-item"><span class="char-coord-axis is-y">Y</span><span class="char-coord-val" id="char-coord-y">0.0</span></span>' +
                '<span class="char-coord-item"><span class="char-coord-axis is-z">Z</span><span class="char-coord-val" id="char-coord-z">0.0</span></span>';
            this._coordsEl = el;
        }
        if (this._coordsEl.parentElement !== targetParent) {
            targetParent.appendChild(this._coordsEl);
            this._lastStandardToolbarBottom = -1;
        }
        return this._coordsEl;
    }

    private _syncCoords(
        visible: boolean,
        coords?: { x: number; y: number; z: number } | null,
        mountParent?: HTMLElement | null,
        isExperimental = false,
    ): void {
        if (!visible || !coords) {
            this._coordsEl?.classList.add('hide');
            return;
        }
        const el = this._ensureCoordsMounted(mountParent ?? null);
        if (!el) return;

        el.classList.remove('hide');
        el.classList.toggle('is-experimental', isExperimental);

        if (isExperimental) {
            el.style.top = '';
            el.style.left = '';
            this._lastStandardToolbarBottom = -1;
        } else {
            const parent = el.parentElement;
            const leftToolbar = parent?.querySelector<HTMLElement>('.toolbar-column:first-child');
            if (parent && leftToolbar) {
                const parentRect = parent.getBoundingClientRect();
                const toolbarRect = leftToolbar.getBoundingClientRect();
                const nextTop = Math.max(20, Math.round(toolbarRect.bottom - parentRect.top + 8));
                if (nextTop !== this._lastStandardToolbarBottom) {
                    this._lastStandardToolbarBottom = nextTop;
                    el.style.top = `${nextTop}px`;
                    el.style.left = '20px';
                }
            }
        }

        const sx = this._formatCoord(coords.x);
        const sy = this._formatCoord(coords.y);
        const sz = this._formatCoord(coords.z);
        const key = `${sx}|${sy}|${sz}`;
        if (key !== this._lastCoordsKey) {
            this._lastCoordsKey = key;
            const xEl = el.querySelector('#char-coord-x');
            const yEl = el.querySelector('#char-coord-y');
            const zEl = el.querySelector('#char-coord-z');
            if (xEl) xEl.textContent = sx;
            if (yEl) yEl.textContent = sy;
            if (zEl) zEl.textContent = sz;
        }
    }

    public sync(
        visible: boolean,
        state?: { isFlying: boolean; isCrouching: boolean; isGrounded: boolean },
        coords?: { x: number; y: number; z: number } | null,
        mountParent?: HTMLElement | null,
        isExperimental = false,
    ): void {
        this._syncCoords(visible, coords, mountParent, isExperimental);

        if (!visible && !this._rootEl) {
            return;
        }
        const root = this._ensureMounted();
        if (!root) return;

        if (this._isVisible !== visible) {
            this._isVisible = visible;
            root.classList.toggle('hide', !visible);
        }

        if (!visible) {
            return;
        }

        this._syncInputsFromSettings(false);

        const isFlying = Boolean(state?.isFlying);
        const isCrouching = !isFlying && Boolean(state?.isCrouching);
        const stateKey = isFlying ? 'fly' : (isCrouching ? 'crouch' : 'walk');
        if (stateKey !== this._lastStateKey) {
            this._lastStateKey = stateKey;
            const tagEl = root.querySelector<HTMLElement>('#char-physics-state-tag');
            if (tagEl) {
                tagEl.classList.toggle('is-fly', isFlying);
                tagEl.classList.toggle('is-crouch', isCrouching);
                tagEl.textContent = isFlying ?
                    LOC('toolbar.character_state_fly') :
                    (isCrouching ? LOC('toolbar.character_state_crouch') : LOC('toolbar.character_state_walk'));
            }
        }
    }

    public refreshTranslations(): void {
        if (!this._rootEl) return;
        const titleEl = this._rootEl.querySelector('#char-physics-title');
        if (titleEl) titleEl.textContent = LOC('toolbar.character_physics_title');

        const hintEl = this._rootEl.querySelector('#char-physics-hint');
        if (hintEl) hintEl.textContent = LOC('toolbar.character_hint_controls');

        const resetBtn = this._rootEl.querySelector('#char-physics-reset');
        if (resetBtn) resetBtn.setAttribute('title', LOC('toolbar.character_physics_reset'));

        const collapseBtn = this._rootEl.querySelector('#char-physics-collapse');
        if (collapseBtn) collapseBtn.setAttribute('title', LOC('toolbar.character_physics_toggle'));

        PHYSICS_FIELDS.forEach((field) => {
            const lbl = this._rootEl?.querySelector(`[data-char-phys-label="${field.key}"]`);
            if (lbl) lbl.textContent = LOC(field.labelKey);
        });

        this._lastStateKey = '';
    }
}
