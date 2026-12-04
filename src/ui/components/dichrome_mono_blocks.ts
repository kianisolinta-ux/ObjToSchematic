import { PALETTE_ALL_RELEASE } from '../../../res/palettes/all';
import { Atlas } from '../../atlas';
import { RGBAUtil } from '../../colour';
import { LOC } from '../../localiser';
import { getDefaultStorage, normalizeBlockName } from '../../palette_presets';
import { AppUtil } from '../../util';
import { UIUtil } from '../../util/ui_util';
import { ConfigComponent } from './config';

const DICHROME_MONO_BLOCKS_STORAGE_KEY = 'ots_dichrome_mono_blocks_v1';

function loadSavedMonoPair(supportedBlocks: readonly string[]): [string, string] {
    const supported = new Set(supportedBlocks);
    const defaultPair: [string, string] = [
        supported.has('minecraft:black_concrete') ? 'minecraft:black_concrete' : supportedBlocks[0] ?? 'minecraft:black_concrete',
        supported.has('minecraft:white_concrete') ? 'minecraft:white_concrete' : supportedBlocks[1] ?? 'minecraft:white_concrete',
    ];
    const storage = getDefaultStorage();
    if (!storage) return defaultPair;
    try {
        const raw = storage.getItem(DICHROME_MONO_BLOCKS_STORAGE_KEY);
        if (!raw) return defaultPair;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
            const b0 = normalizeBlockName(parsed[0]);
            const b1 = normalizeBlockName(parsed[1]);
            if (supported.has(b0) && supported.has(b1) && b0 !== b1) {
                return [b0, b1];
            }
        }
    } catch {
        // fallback to default pair
    }
    return defaultPair;
}

function persistMonoPair(pair: [string, string]): void {
    const storage = getDefaultStorage();
    if (!storage) return;
    try {
        storage.setItem(DICHROME_MONO_BLOCKS_STORAGE_KEY, JSON.stringify(pair));
    } catch {
        // ignore storage quota errors
    }
}

/**
 * Strict 2-slot block selector (Black = 0, White = 1) for Dichrome Monochrome Mode.
 * Deliberately excludes adding extra tones or halftones.
 */
export class DichromeMonochromeBlocksComponent extends ConfigComponent<[string, string], HTMLDivElement> {
    private _blockNames: string[];
    private _blockColours: Map<string, string>;
    private _blockLightness: Map<string, number>;
    private _activeSlotIndex: 0 | 1 = 0;

    public constructor() {
        const atlas = Atlas.load('vanilla');
        const supportedBlocks = PALETTE_ALL_RELEASE.filter((name) =>
            atlas === undefined || atlas.getBlocks().has(AppUtil.Text.namespaceBlock(name)),
        );
        const initialPair = loadSavedMonoPair(supportedBlocks);

        super(initialPair);

        this._blockNames = supportedBlocks;
        this._blockColours = new Map();
        this._blockLightness = new Map();
        atlas?.getBlocks().forEach((block) => {
            this._blockColours.set(block.name, RGBAUtil.toHexString(block.colour));
            this._blockLightness.set(
                block.name,
                0.2126 * block.colour.r + 0.7152 * block.colour.g + 0.0722 * block.colour.b,
            );
        });
    }

    protected override _generateInnerHTML(): string {
        return `
            <div class="dichrome-mono-blocks" id="${this._getId()}">
                <div class="dichrome-mono-slots" id="${this._getId()}-slots" role="group"></div>
                <input
                    class="struct-prop dichrome-palette-search"
                    type="search"
                    id="${this._getId()}-search"
                    placeholder="${this._escapeHTML(LOC('assign.components.search'))}"
                    autocomplete="off"
                >
                <div class="dichrome-palette-grid dichrome-mono-grid" id="${this._getId()}-grid" role="group"></div>
            </div>
        `;
    }

    private _escapeHTML(value: string): string {
        return value
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    private _getDisplayName(blockName: string): string {
        return blockName
            .replace(/^minecraft:/, '')
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (letter) => letter.toUpperCase());
    }

    private _renderSlots(): void {
        const container = document.getElementById(this._getId() + '-slots') as HTMLDivElement | null;
        if (!container) return;

        const pair = this.getValue();
        const labels = [
            LOC('assign.components.dichrome_mono_black_slot'),
            LOC('assign.components.dichrome_mono_white_slot'),
        ];

        container.innerHTML = ([0, 1] as const).map((index) => {
            const blockName = pair[index];
            const isActive = index === this._activeSlotIndex;
            const colour = this._blockColours.get(blockName) ?? (index === 0 ? '#111' : '#eee');
            const displayName = this._getDisplayName(blockName);
            return `
                <div
                    class="dichrome-palette-slot dichrome-mono-slot${isActive ? ' is-active' : ''}"
                    data-mono-slot="${index}"
                    role="button"
                    tabindex="0"
                    aria-pressed="${isActive}"
                    title="${this._escapeHTML(blockName)}"
                >
                    <div class="dichrome-palette-slot-header">
                        <span class="dichrome-palette-slot-label">${this._escapeHTML(labels[index])}</span>
                    </div>
                    <div class="dichrome-palette-slot-body">
                        <span class="dichrome-palette-slot-swatch" style="background-color: ${colour}"></span>
                        <span class="dichrome-palette-slot-name">${this._escapeHTML(displayName)}</span>
                    </div>
                </div>
            `;
        }).join('');
    }

    private _renderGrid(searchValue = ''): void {
        const grid = document.getElementById(this._getId() + '-grid') as HTMLDivElement | null;
        if (!grid) return;

        const normalizedSearch = searchValue.trim().toLowerCase();
        const pair = this.getValue();
        const activeBlock = pair[this._activeSlotIndex];

        const matchingBlocks = this._blockNames
            .filter((name) =>
                !normalizedSearch ||
                name.toLowerCase().includes(normalizedSearch) ||
                name.toLowerCase().replace(/_/g, ' ').includes(normalizedSearch),
            )
            .sort((a, b) => {
                const lA = this._blockLightness.get(a) ?? 0;
                const lB = this._blockLightness.get(b) ?? 0;
                return this._activeSlotIndex === 0 ? (lA - lB || a.localeCompare(b)) : (lB - lA || a.localeCompare(b));
            });

        if (matchingBlocks.length === 0) {
            grid.innerHTML = `<div class="dichrome-palette-empty">${this._escapeHTML(LOC('assign.components.empty_search'))}</div>`;
            return;
        }

        grid.innerHTML = matchingBlocks.map((name) => {
            const isSelected = name === activeBlock;
            const isOtherSlot = pair[1 - this._activeSlotIndex] === name;
            const colour = this._blockColours.get(name) ?? 'var(--gray-600)';
            return `
                <button
                    type="button"
                    class="dichrome-palette-option${isSelected ? ' is-selected' : ''}${isOtherSlot ? ' is-assigned' : ''}"
                    data-block="${this._escapeHTML(name)}"
                    title="${this._escapeHTML(name)}"
                    aria-pressed="${isSelected}"
                    ${this.disabled ? 'disabled' : ''}
                >
                    <span class="dichrome-palette-option-swatch" style="background-color: ${colour}"></span>
                    <span class="dichrome-palette-option-name">${this._escapeHTML(this._getDisplayName(name))}</span>
                </button>
            `;
        }).join('');
    }

    private _refreshOptions(): void {
        const search = document.getElementById(this._getId() + '-search') as HTMLInputElement | null;
        if (search) search.disabled = this.disabled;
        this._renderSlots();
        this._renderGrid(search?.value ?? '');
    }

    public override registerEvents(): void {
        const search = UIUtil.getElementById(this._getId() + '-search') as HTMLInputElement;
        const slotsEl = UIUtil.getElementById(this._getId() + '-slots') as HTMLDivElement;
        const grid = UIUtil.getElementById(this._getId() + '-grid') as HTMLDivElement;

        search.addEventListener('input', () => this._renderGrid(search.value));
        search.addEventListener('mouseenter', () => {
            this._setHovered(true);
            this._updateStyles();
        });
        search.addEventListener('mouseleave', () => {
            this._setHovered(false);
            this._updateStyles();
        });

        slotsEl.addEventListener('click', (event: MouseEvent) => {
            if (this.disabled) return;
            const slot = (event.target as HTMLElement | null)?.closest<HTMLDivElement>('[data-mono-slot]');
            if (!slot) return;
            const idx = slot.dataset.monoSlot === '1' ? 1 : 0;
            if (idx !== this._activeSlotIndex) {
                this._activeSlotIndex = idx;
                this._refreshOptions();
            }
        });

        grid.addEventListener('click', (event: MouseEvent) => {
            if (this.disabled) return;
            const option = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.dichrome-palette-option');
            const blockName = option?.dataset.block;
            if (!option || option.disabled || !blockName) return;

            const current = this.getValue();
            const next: [string, string] = [current[0], current[1]];
            const otherIdx: 0 | 1 = this._activeSlotIndex === 0 ? 1 : 0;
            if (next[otherIdx] === blockName) {
                next[otherIdx] = next[this._activeSlotIndex];
                next[this._activeSlotIndex] = blockName;
            } else {
                next[this._activeSlotIndex] = blockName;
            }
            this._setValue(next);
            persistMonoPair(next);
        });

        this._refreshOptions();
    }

    public override finalise(): void {
        super.finalise();
        this._updateStyles();
    }

    protected override _onValueChanged(): void {
        this._refreshOptions();
    }

    protected override _onEnabledChanged(): void {
        super._onEnabledChanged();
        this._refreshOptions();
        this._updateStyles();
    }

    protected override _updateStyles(): void {
        const search = document.getElementById(this._getId() + '-search');
        if (search) {
            UIUtil.updateStyles(search, {
                isHovered: this.hovered,
                isEnabled: this.enabled,
                isActive: false,
            });
        }
    }

    public override refresh(): void {
        super.refresh();
        const search = document.getElementById(this._getId() + '-search') as HTMLInputElement | null;
        if (search) search.placeholder = LOC('assign.components.search');
        this._refreshOptions();
    }
}
