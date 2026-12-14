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
    private _isCollapsed = false;
    private _lastSyncedRevision = -1;
    private _lastStateKey = '';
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

    public sync(
        visible: boolean,
        state?: { isFlying: boolean; isCrouching: boolean; isGrounded: boolean },
    ): void {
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
