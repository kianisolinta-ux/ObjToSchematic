import { TTranslationMap } from '../../../loc/base';
import { DeepLeafKeys, LOC } from '../../localiser';
import { computeScrubAngle } from '../../rotation_gizmo_helpers';
import { TAxis } from '../../util/type_util';
import { UIUtil } from '../../util/ui_util';
import { Vector3 } from '../../vector';
import { ConfigComponent } from './config';

export class VectorComponent extends ConfigComponent<Vector3, HTMLDivElement> {
    private _mouseover: TAxis | null;
    private _showY: boolean;
    private _onMouseEnterExit?: (state: 'enter' | 'exit', component: TAxis) => void;
    private _showFlag: boolean;
    private _flagValue: boolean;
    private _flagHovered: boolean;
    private _flagTooltipKey?: DeepLeafKeys<TTranslationMap>;
    private _flagLabelKey?: DeepLeafKeys<TTranslationMap>;
    private _onFlagChangedListeners: Array<(checked: boolean) => void>;
    private _isScrubbing: boolean;

    public constructor() {
        super(new Vector3(0, 0, 0));
        this._mouseover = null;
        this._showY = true;
        this._showFlag = false;
        this._flagValue = false;
        this._flagHovered = false;
        this._onFlagChangedListeners = [];
        this._isScrubbing = false;
    }

    /**
     * Set whether or not the Y axis has a UI element
     */
    public setShowY(showY: boolean) {
        this._showY = showY;
        return this;
    }

    public setShowFlag(
        show: boolean,
        options?: {
            defaultValue?: boolean;
            tooltipKey?: DeepLeafKeys<TTranslationMap>;
            labelKey?: DeepLeafKeys<TTranslationMap>;
        },
    ) {
        this._showFlag = show;
        if (options?.defaultValue !== undefined) {
            this._flagValue = options.defaultValue;
        }
        if (options?.tooltipKey !== undefined) {
            this._flagTooltipKey = options.tooltipKey;
        }
        if (options?.labelKey !== undefined) {
            this._flagLabelKey = options.labelKey;
        }
        return this;
    }

    public getFlagValue(): boolean {
        return this._flagValue;
    }

    public setFlagValue(checked: boolean) {
        const next = Boolean(checked);
        if (this._flagValue === next) {
            this._updateStyles();
            return this;
        }
        this._flagValue = next;
        this._syncFlagDOM();
        this._updateStyles();
        this._onFlagChangedListeners.forEach((listener) => listener(this._flagValue));
        return this;
    }

    public addFlagChangedListener(delegate: (checked: boolean) => void) {
        this._onFlagChangedListeners.push(delegate);
        return this;
    }

    private _getFlagTooltip(): string {
        return this._flagTooltipKey ? LOC(this._flagTooltipKey) : '';
    }

    private _getFlagAriaLabel(): string {
        return this._flagLabelKey ? LOC(this._flagLabelKey) : this._getFlagTooltip() || 'Toggle gizmo';
    }

    protected override _generateInnerHTML() {
        let html = '<div class="spinbox-main-container">';
        html += `
            <div class="spinbox-element-container">
                <div class="spinbox-key" id="${this._getKeyId('x')}">X</div>
                <input type="number" step="any" class="spinbox-value struct-prop" min="-360" max="360" value="${this.getValue().x}" id="${this._getValueId('x')}"></input>
            </div>
        `;
        if (this._showY) {
            html += `
                <div class="spinbox-element-container">
                    <div class="spinbox-key" id="${this._getKeyId('y')}">Y</div>
                    <input type="number" step="any" class="spinbox-value struct-prop" min="-360" max="360" value="${this.getValue().y}" id="${this._getValueId('y')}"></input>
                </div>
            `;
        }
        html += `
            <div class="spinbox-element-container">
                <div class="spinbox-key" id="${this._getKeyId('z')}">Z</div>
                <input type="number" step="any" class="spinbox-value struct-prop" min="-360" max="360" value="${this.getValue().z}" id="${this._getValueId('z')}"></input>
            </div>
        `;
        if (this._showFlag) {
            const tooltip = this._getFlagTooltip();
            const ariaLabel = this._getFlagAriaLabel();
            html += `
                <label class="spinbox-flag-container" id="${this._getFlagContainerId()}" title="${tooltip}">
                    <input type="checkbox" class="spinbox-flag-input" id="${this._getFlagInputId()}" ${this._flagValue ? 'checked' : ''} aria-label="${ariaLabel}" />
                    <span class="struct-prop container-checkbox spinbox-flag-box" id="${this._getFlagBoxId()}">
                        <svg id="${this._getFlagPipId()}" width="24" height="24" viewBox="0 0 24 24" stroke-width="2" stroke="#2c3e50" fill="none" stroke-linecap="round" stroke-linejoin="round">
                            <path stroke="none" d="M0 0h24v24H0z" fill="none"/>
                            <path d="M5 12l5 5l10 -10" />
                        </svg>
                    </span>
                </label>
            `;
        }
        html += '</div>';
        return html;
    }

    private _getKeyId(axis: TAxis) {
        return this._getId() + '-k' + axis;
    }

    private _getValueId(axis: TAxis) {
        return this._getId() + '-v' + axis;
    }

    private _getFlagContainerId() {
        return this._getId() + '-flag-wrap';
    }

    private _getFlagInputId() {
        return this._getId() + '-flag-input';
    }

    private _getFlagBoxId() {
        return this._getId() + '-flag-box';
    }

    private _getFlagPipId() {
        return this._getId() + '-flag-pip';
    }

    private _syncFlagDOM() {
        if (typeof document === 'undefined' || !this._showFlag) {
            return;
        }
        const flagInput = document.getElementById(this._getFlagInputId()) as HTMLInputElement | null;
        if (flagInput) {
            flagInput.checked = this._flagValue;
            flagInput.disabled = !this.enabled;
        }
    }

    private _startScrubDrag(axis: TAxis, elementValue: HTMLInputElement, startClientX: number) {
        const parsed = parseFloat(elementValue.value);
        const startVal = Number.isFinite(parsed) ? parsed : this.getValue()[axis];
        let hasDragged = false;

        const suppressContextMenu = (contextEvent: MouseEvent) => {
            contextEvent.preventDefault();
        };
        document.addEventListener('contextmenu', suppressContextMenu, { capture: true });

        const onMouseMove = (moveEvent: MouseEvent) => {
            const dx = moveEvent.clientX - startClientX;
            if (!hasDragged && Math.abs(dx) < 3) {
                return;
            }
            if (!hasDragged) {
                hasDragged = true;
                this._isScrubbing = true;
                document.body.style.cursor = 'ew-resize';
                document.body.style.userSelect = 'none';
            }

            const sensitivity = moveEvent.shiftKey ? 0.1 : 0.5;
            const nextAngle = computeScrubAngle(startVal, dx, sensitivity);
            elementValue.value = String(nextAngle);
            const next = this.getValue().copy();
            next[axis] = nextAngle;
            this._setValue(next);
        };

        const onMouseUp = (upEvent: MouseEvent) => {
            if (upEvent.button !== 2) {
                return;
            }
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            this._isScrubbing = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';

            // Browsers dispatch `contextmenu` immediately after right-button mouseup.
            setTimeout(() => {
                document.removeEventListener('contextmenu', suppressContextMenu, { capture: true });
            }, 0);
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    }

    private _registerAxis(axis: TAxis) {
        const elementValue = UIUtil.getElementById(this._getValueId(axis)) as HTMLInputElement;
        const elementKey = document.getElementById(this._getKeyId(axis));

        elementValue.onmouseenter = () => {
            this._mouseover = axis;
            this._updateStyles();
            this._onMouseEnterExit?.('enter', axis);
        };

        elementValue.onmouseleave = () => {
            this._mouseover = null;
            this._updateStyles();
            this._onMouseEnterExit?.('exit', axis);
        };

        elementValue.addEventListener('contextmenu', (e: MouseEvent) => {
            if (this.enabled) {
                e.preventDefault();
            }
        });

        elementValue.addEventListener('mousedown', (e: MouseEvent) => {
            if (!this.enabled || e.button !== 2) {
                return;
            }
            e.preventDefault();
            this._startScrubDrag(axis, elementValue, e.clientX);
        });

        elementKey?.addEventListener('contextmenu', (e: MouseEvent) => {
            if (this.enabled) {
                e.preventDefault();
            }
        });

        elementKey?.addEventListener('mousedown', (e: MouseEvent) => {
            if (!this.enabled || e.button !== 2) {
                return;
            }
            e.preventDefault();
            this._startScrubDrag(axis, elementValue, e.clientX);
        });

        elementValue.addEventListener('input', () => {
            const parsed = parseFloat(elementValue.value);
            if (Number.isFinite(parsed)) {
                const clamped = Math.max(-360, Math.min(360, parsed));
                const next = this.getValue().copy();
                next[axis] = clamped;
                this._setValue(next);
            }
        });

        elementValue.addEventListener('change', () => {
            const parsed = parseFloat(elementValue.value);
            if (Number.isFinite(parsed)) {
                const clamped = Math.max(-360, Math.min(360, Math.round(parsed * 1000) / 1000));
                const next = this.getValue().copy();
                next[axis] = clamped;
                elementValue.value = String(clamped);
                this._setValue(next);
            } else {
                elementValue.value = String(this.getValue()[axis]);
            }
        });
    }

    public registerEvents() {
        this._registerAxis('x');
        if (this._showY) {
            this._registerAxis('y');
        }
        this._registerAxis('z');

        if (this._showFlag && typeof document !== 'undefined') {
            const flagWrap = document.getElementById(this._getFlagContainerId());
            const flagInput = document.getElementById(this._getFlagInputId()) as HTMLInputElement | null;

            flagWrap?.addEventListener('mouseenter', () => {
                this._flagHovered = true;
                this._updateStyles();
            });
            flagWrap?.addEventListener('mouseleave', () => {
                this._flagHovered = false;
                this._updateStyles();
            });
            flagInput?.addEventListener('change', () => {
                if (!this.enabled) {
                    flagInput.checked = this._flagValue;
                    return;
                }
                this.setFlagValue(flagInput.checked);
            });
        }
    }

    public setOnMouseEnterExit(delegate: (state: 'enter' | 'exit', component: TAxis) => void) {
        this._onMouseEnterExit = delegate;
        return this;
    }

    protected override _updateStyles(): void {
        if (typeof document === 'undefined') {
            return;
        }
        const axes: TAxis[] = this._showY ? ['x', 'y', 'z'] : ['x', 'z'];
        for (const axis of axes) {
            const keyEl = document.getElementById(this._getKeyId(axis));
            if (keyEl) {
                keyEl.classList.remove('text-standard', 'text-dark');
                keyEl.classList.add(this.enabled ? 'text-standard' : 'text-dark');
                keyEl.classList.toggle('spinbox-key-scrubbable', this.enabled);
            }
            const valEl = document.getElementById(this._getValueId(axis)) as HTMLInputElement | null;
            if (valEl) {
                valEl.disabled = !this.enabled;
                UIUtil.updateStyles(valEl, {
                    isActive: false,
                    isEnabled: this.enabled,
                    isHovered: this._mouseover === axis,
                });
            }
        }

        if (this._showFlag) {
            const flagInput = document.getElementById(this._getFlagInputId()) as HTMLInputElement | null;
            const flagBox = document.getElementById(this._getFlagBoxId());
            const flagPip = document.getElementById(this._getFlagPipId());
            if (flagInput) {
                flagInput.disabled = !this.enabled;
                flagInput.checked = this._flagValue;
            }
            if (flagBox) {
                UIUtil.updateStyles(flagBox, {
                    isActive: this._flagValue,
                    isEnabled: this.enabled,
                    isHovered: this._flagHovered,
                });
            }
            if (flagPip) {
                flagPip.style.visibility = this._flagValue ? 'visible' : 'hidden';
            }
        }
    }

    public override finalise(): void {
        super.finalise();
        this._updateStyles();
    }

    public override refresh(): void {
        super.refresh();
        if (this._showFlag && typeof document !== 'undefined') {
            const flagWrap = document.getElementById(this._getFlagContainerId());
            const flagInput = document.getElementById(this._getFlagInputId()) as HTMLInputElement | null;
            if (flagWrap) {
                flagWrap.setAttribute('title', this._getFlagTooltip());
            }
            if (flagInput) {
                flagInput.setAttribute('aria-label', this._getFlagAriaLabel());
            }
        }
    }

    protected override _onEnabledChanged() {
        super._onEnabledChanged();
        this._updateStyles();
    }

    public setValue(value: Vector3) {
        this._setValue(value.copy());
        return this;
    }

    protected override _onValueChanged(): void {
        if (typeof document !== 'undefined') {
            const axes: TAxis[] = this._showY ? ['x', 'y', 'z'] : ['x', 'z'];
            for (const axis of axes) {
                const input = document.getElementById(this._getValueId(axis)) as HTMLInputElement | null;
                if (input && (this._isScrubbing || document.activeElement !== input)) {
                    input.value = String(this.getValue()[axis]);
                }
            }
        }
        this._updateStyles();
    }
}
