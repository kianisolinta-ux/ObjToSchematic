import { formatCameraScale, parseCameraScaleInput } from '../camera_scale';
import { LOC } from '../localiser';

export interface ICameraScaleHudAdapter {
    getScale: () => number;
    setScale: (scale: number) => void;
    isCharacterMode: () => boolean;
}

export interface ICameraScaleHudBinding {
    sync: () => void;
    refreshTranslations: () => void;
}

export function buildCameraScaleHudHTML(panelId?: string, isExperimental = false): string {
    const classes = isExperimental ? 'camera-scale-hud is-experimental' : 'camera-scale-hud';
    const panelAttr = panelId ? ` data-panel-id="${panelId}"` : '';
    const inputIdAttr = panelId ? ` data-exp-scale-input="${panelId}"` : ' id="camera-scale-input"';
    const rootTestId = panelId ? ` data-testid="exp-camera-scale-hud-${panelId}"` : ' data-testid="camera-scale-hud"';

    return `
        <div class="${classes}"${panelAttr}${rootTestId} title="${LOC('toolbar.camera_scale_tooltip')}">
            <span class="camera-scale-label">${LOC('toolbar.camera_scale_label')}</span>
            <input
                type="text"
                class="camera-scale-input"
                ${inputIdAttr}
                inputmode="decimal"
                spellcheck="false"
                autocomplete="off"
                aria-label="${LOC('toolbar.camera_scale_label')}"
                value="1"
            />
            <span class="camera-scale-suffix" aria-hidden="true">×</span>
        </div>
    `;
}

export function bindCameraScaleHud(
    hudEl: HTMLElement,
    adapter: ICameraScaleHudAdapter,
): ICameraScaleHudBinding {
    const labelEl = hudEl.querySelector<HTMLElement>('.camera-scale-label');
    const inputEl = hudEl.querySelector<HTMLInputElement>('.camera-scale-input');

    let lastDisplayed = '';
    let lastFullTooltip = '';
    let lastCharMode: boolean | null = null;
    let isEditing = false;

    const updateTooltipAndLabel = (isChar: boolean, fullScaleText?: string) => {
        if (labelEl) {
            labelEl.textContent = LOC('toolbar.camera_scale_label');
        }
        if (inputEl) {
            inputEl.setAttribute('aria-label', LOC('toolbar.camera_scale_label'));
        }
        const baseTip = isChar ?
            LOC('toolbar.camera_scale_char_tooltip') :
            LOC('toolbar.camera_scale_tooltip');
        const combinedTip = fullScaleText ? `${fullScaleText} — ${baseTip}` : baseTip;
        if (combinedTip !== lastFullTooltip) {
            hudEl.title = combinedTip;
            if (inputEl) {
                inputEl.title = fullScaleText || baseTip;
            }
            lastFullTooltip = combinedTip;
        }
    };

    const sync = () => {
        const isChar = adapter.isCharacterMode();
        const formatted = formatCameraScale(adapter.getScale());

        if (isChar !== lastCharMode) {
            lastCharMode = isChar;
            hudEl.classList.toggle('is-readonly', isChar);
            if (inputEl) {
                inputEl.readOnly = isChar;
            }
            if (isChar && isEditing && inputEl) {
                isEditing = false;
                inputEl.blur();
            }
        }

        updateTooltipAndLabel(isChar, formatted.full);

        if (inputEl && !isEditing && formatted.display !== lastDisplayed) {
            inputEl.value = formatted.display;
            lastDisplayed = formatted.display;
            hudEl.classList.remove('is-invalid');
        }
    };

    if (inputEl) {
        const stopCanvasEvent = (e: Event) => {
            e.stopPropagation();
        };

        ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'click', 'dblclick', 'wheel'].forEach((evt) => {
            hudEl.addEventListener(evt, stopCanvasEvent);
        });

        inputEl.addEventListener('focus', () => {
            if (adapter.isCharacterMode()) {
                return;
            }
            isEditing = true;
            hudEl.classList.remove('is-invalid');
            // Select text for instant numeric entry
            inputEl.select();
        });

        const commitEdit = () => {
            const parsed = parseCameraScaleInput(inputEl.value);
            if (parsed === null) {
                hudEl.classList.add('is-invalid');
                return false;
            }
            hudEl.classList.remove('is-invalid');
            adapter.setScale(parsed);
            const formatted = formatCameraScale(adapter.getScale());
            inputEl.value = formatted.display;
            lastDisplayed = formatted.display;
            updateTooltipAndLabel(adapter.isCharacterMode(), formatted.full);
            return true;
        };

        inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
            e.stopPropagation();
            if (adapter.isCharacterMode()) {
                if (e.key === 'Escape') {
                    inputEl.blur();
                }
                return;
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                if (commitEdit()) {
                    isEditing = false;
                    inputEl.blur();
                }
            } else if (e.key === 'Escape') {
                e.preventDefault();
                isEditing = false;
                hudEl.classList.remove('is-invalid');
                const formatted = formatCameraScale(adapter.getScale());
                inputEl.value = formatted.display;
                lastDisplayed = formatted.display;
                inputEl.blur();
            }
        });

        inputEl.addEventListener('keyup', (e: KeyboardEvent) => {
            e.stopPropagation();
        });

        inputEl.addEventListener('input', () => {
            hudEl.classList.remove('is-invalid');
        });

        inputEl.addEventListener('blur', () => {
            const wasEditing = isEditing;
            isEditing = false;
            if (wasEditing && !adapter.isCharacterMode()) {
                if (!commitEdit()) {
                    hudEl.classList.remove('is-invalid');
                    const formatted = formatCameraScale(adapter.getScale());
                    inputEl.value = formatted.display;
                    lastDisplayed = formatted.display;
                }
            }
        });
    }

    const refreshTranslations = () => {
        lastFullTooltip = '';
        sync();
    };

    sync();

    return {
        sync,
        refreshTranslations,
    };
}
