import IMAGE_LOGO from '../../../res/static/icon.png';
import { AppConfig } from '../../config';
import { LOC } from '../../localiser';
import { UIUtil } from '../../util/ui_util';
import { AppIcons } from '../icons';
import { BaseComponent } from './base';

export class HeaderComponent extends BaseComponent<HTMLDivElement> {
    private static _instance: HeaderComponent;
    public static get Get() {
        return this._instance || (this._instance = new this());
    }

    private _onEnterExperimental?: () => void;

    private constructor() {
        super();
    }

    public setOnEnterExperimental(callback: () => void): void {
        this._onEnterExperimental = callback;
    }

    // Header element shouldn't be
    protected override _onEnabledChanged(): void {
        return;
    }

    public override generateHTML(): string {
        return `
            <div class="col-container header-cols">
                <div class="col-container header-brand-row">
                    <div class="col-item">
                        <img class="logo" alt="Logo" src="${IMAGE_LOGO}">
                    </div>
                    <div class="col-item header-meta-col">
                        <div class="row-container">
                            <div class="row-item header-title-row">
                                <span class="title">ObjToSchematic</span>
                                <button
                                    type="button"
                                    id="header-experimental-btn"
                                    class="header-experimental-btn"
                                    title="${LOC('experimental.enter_tooltip')}"
                                    aria-label="${LOC('experimental.enter_tooltip')}"
                                >
                                    <span class="header-experimental-icon" aria-hidden="true">${AppIcons.EXPERIMENTAL}</span>
                                    <span class="header-experimental-label" id="header-experimental-label">${LOC('experimental.enter_button')}</span>
                                </button>
                            </div>
                            <div class="row-item subtitle">
                                ${AppConfig.Get.getVersionString()} • Minecraft ${AppConfig.Get.MINECRAFT_VERSION} / 26.3
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="row-container header-cols">
                <div class="row-container" style="padding-top: 5px;" id="header-desc">
                    ${LOC('description')}
                </div>
            </div>
        `;
    }

    public refresh() {
        UIUtil.getElementById('header-desc').innerText = LOC('description');
        const expBtn = document.getElementById('header-experimental-btn');
        const expLabel = document.getElementById('header-experimental-label');
        if (expBtn) {
            expBtn.setAttribute('title', LOC('experimental.enter_tooltip'));
            expBtn.setAttribute('aria-label', LOC('experimental.enter_tooltip'));
        }
        if (expLabel) {
            expLabel.textContent = LOC('experimental.enter_button');
        }
    }

    public override registerEvents(): void {
        const expBtn = document.getElementById('header-experimental-btn');
        expBtn?.addEventListener('click', () => {
            this._onEnterExperimental?.();
        });
    }

    public override finalise(): void {
    }
}
