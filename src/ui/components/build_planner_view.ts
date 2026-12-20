import { getLocalizedBlockName } from '../../../res/block_names';
import { Atlas } from '../../atlas';
import {
    computeBuildPlan,
    DEFAULT_BLOCK_STACK_SIZE,
    formatBuildPlanText,
    formatStackBreakdown,
    IBuildBlockRecord,
    IBuildPlannerConfig,
    IBuildPlanSummary,
    IBuildTripPlan,
    loadBuildPlannerConfig,
    normalizeOccupiedSlots,
    normalizeStackSize,
    saveBuildPlannerConfig,
    TOTAL_PLAYER_INVENTORY_SLOTS,
} from '../../build_planner';
import { LOC, Localiser } from '../../localiser';
import { download } from '../../util/file_util';
import { getBlockIconUrl, onBlockIconsReady } from '../block_icons';

export interface IBuildPlannerViewSource {
    records: readonly IBuildBlockRecord[];
    colourLookup?: ReadonlyMap<string, string>;
    structureName?: string;
    enabled?: boolean;
    onSelectStage?: (trip: IBuildTripPlan | null, plan: IBuildPlanSummary | null) => void;
    onSelectStageBlocks?: (
        iteration: number | null,
        blockNames: string[],
        trip: IBuildTripPlan | null,
        plan: IBuildPlanSummary | null,
    ) => void;
}

export class BuildPlannerView {
    private _idPrefix: string;
    private _container: HTMLElement | null = null;
    private _config: IBuildPlannerConfig;
    private _records: readonly IBuildBlockRecord[] = [];
    private _colourLookup: ReadonlyMap<string, string> = new Map();
    private _structureName?: string;
    private _enabled = true;
    private _onSelectStage?: (trip: IBuildTripPlan | null, plan: IBuildPlanSummary | null) => void;
    private _onSelectStageBlocks?: (
        iteration: number | null,
        blockNames: string[],
        trip: IBuildTripPlan | null,
        plan: IBuildPlanSummary | null,
    ) => void;

    private _plan: IBuildPlanSummary | null = null;
    private _expandedTrips: Set<number> = new Set([1]);
    private _activeIteration: number | null = null;
    private _selectedStageIteration: number | null = null;
    private _selectedStageBlocks: Set<string> = new Set();
    private _stackEditorOpen = false;
    private _copyTimeout?: ReturnType<typeof setTimeout>;
    private _copyJustSucceeded = false;
    private _unsubscribeIcons?: () => void;

    public constructor(idPrefix: string) {
        this._idPrefix = idPrefix;
        this._config = loadBuildPlannerConfig();
    }

    public setSource(source: IBuildPlannerViewSource): void {
        this._records = source.records;
        this._colourLookup = source.colourLookup ?? new Map();
        this._structureName = source.structureName?.trim() || undefined;
        this._enabled = source.enabled ?? true;
        this._onSelectStage = source.onSelectStage;
        this._onSelectStageBlocks = source.onSelectStageBlocks;
        this._activeIteration = null;
        this._selectedStageIteration = null;
        this._selectedStageBlocks.clear();
        this._recomputePlan(true);
        this._onSelectStage?.(null, this._plan);
        this._onSelectStageBlocks?.(null, [], null, this._plan);
        this.render();
    }

    public setEnabled(enabled: boolean): void {
        if (this._enabled === enabled) {
            return;
        }
        this._enabled = enabled;
        this.render();
    }

    public setStructureName(name?: string): void {
        this._structureName = name?.trim() || undefined;
    }

    public mount(container: HTMLElement | null): void {
        this._container = container;
        if (this._unsubscribeIcons) {
            this._unsubscribeIcons();
            this._unsubscribeIcons = undefined;
        }
        if (container) {
            this._unsubscribeIcons = onBlockIconsReady(() => {
                if (this._container && this._plan) {
                    this.render();
                }
            });
        }
        this.render();
    }

    public getPlan(): IBuildPlanSummary | null {
        return this._plan;
    }

    public getActiveIteration(): number | null {
        return this._activeIteration;
    }

    public selectIteration(iteration: number | null, notify = true, scrollToStage = true): void {
        if (!this._plan || iteration === null) {
            this._activeIteration = null;
            this._selectedStageIteration = null;
            this._selectedStageBlocks.clear();
            this.render();
            if (notify) {
                this._onSelectStage?.(null, this._plan);
                this._onSelectStageBlocks?.(null, [], null, this._plan);
            }
            return;
        }
        const trip = this._plan.trips.find((t) => t.iteration === iteration) ?? null;
        const nextIter = trip ? trip.iteration : null;
        if (this._selectedStageIteration !== nextIter) {
            this._selectedStageIteration = null;
            this._selectedStageBlocks.clear();
        }
        this._activeIteration = nextIter;
        if (trip) {
            this._expandedTrips.add(trip.iteration);
        }
        this.render();
        if (scrollToStage && nextIter !== null) {
            this._scrollTripIntoView(nextIter);
        }
        if (notify) {
            this._onSelectStage?.(trip, this._plan);
            this._onSelectStageBlocks?.(
                this._selectedStageIteration,
                Array.from(this._selectedStageBlocks),
                trip,
                this._plan,
            );
        }
    }

    private _scrollTripIntoView(iteration: number): void {
        if (!this._container) return;
        const listEl = this._container.querySelector<HTMLElement>(`#${this._idPrefix}-trips-list`);
        const tripEl = this._container.querySelector<HTMLElement>(`.bp-trip[data-bp-trip="${iteration}"]`);
        if (!listEl || !tripEl) return;
        const targetTop = Math.max(0, tripEl.offsetTop - listEl.offsetTop - 4);
        if (typeof listEl.scrollTo === 'function') {
            listEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        } else {
            listEl.scrollTop = targetTop;
        }
    }

    public clearStageBlockSelection(notify = true): void {
        if (this._selectedStageIteration === null && this._selectedStageBlocks.size === 0) {
            return;
        }
        this._selectedStageIteration = null;
        this._selectedStageBlocks.clear();
        this.render();
        if (notify) {
            const activeTrip = (this._activeIteration !== null && this._plan) ?
                (this._plan.trips.find((t) => t.iteration === this._activeIteration) ?? null) :
                null;
            this._onSelectStageBlocks?.(null, [], activeTrip, this._plan);
        }
    }

    public refreshTranslations(): void {
        this.render();
    }

    public clear(): void {
        this._records = [];
        this._colourLookup = new Map();
        this._plan = null;
        this._expandedTrips = new Set([1]);
        this._activeIteration = null;
        this._selectedStageIteration = null;
        this._selectedStageBlocks.clear();
        this._onSelectStage?.(null, null);
        this._onSelectStageBlocks?.(null, [], null, null);
        this.render();
    }

    private _recomputePlan(resetExpanded = false): void {
        if (this._records.length === 0) {
            this._plan = null;
            this._activeIteration = null;
            return;
        }
        this._plan = computeBuildPlan(this._records, this._config);
        if (this._activeIteration !== null) {
            if (this._plan.trips.length === 0) {
                this._activeIteration = null;
            } else if (this._activeIteration > this._plan.trips.length) {
                this._activeIteration = this._plan.trips.length;
            }
        }
        if (resetExpanded) {
            this._expandedTrips.clear();
            const count = this._plan.trips.length;
            const autoExpandLimit = Math.min(count, 4);
            for (let i = 1; i <= autoExpandLimit; ++i) {
                this._expandedTrips.add(i);
            }
            if (this._activeIteration !== null) {
                this._expandedTrips.add(this._activeIteration);
            }
        }
    }

    private _escapeHtml(text: string): string {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    private _getBlockDisplayName(name: string): string {
        return getLocalizedBlockName(name, Localiser.Get.getCurrentLanguage() || 'en-GB');
    }

    private _renderBlockIconHTML(blockName: string): string {
        const iconUrl = getBlockIconUrl(blockName);
        if (iconUrl) {
            return `<img class="bp-block-icon" src="${iconUrl}" alt="" width="20" height="20" draggable="false" />`;
        }
        const swatch = this._getColourHex(blockName);
        return `<span class="preview-block-swatch" style="background-color: ${swatch};"></span>`;
    }

    private _getColourHex(blockName: string): string {
        const direct = this._colourLookup.get(blockName);
        if (direct) {
            return direct;
        }
        const vanilla = Atlas.getVanillaColourHexMap().get(blockName);
        if (vanilla) {
            return vanilla;
        }
        return '#7c8594';
    }

    public renderHTML(): string {
        if (!this._plan || this._records.length === 0) {
            return `
                <div class="bp-empty-state" id="${this._idPrefix}-empty">
                    ${this._escapeHtml(LOC('build_planner.placeholder'))}
                </div>
            `;
        }

        const plan = this._plan;
        const disabledAttr = this._enabled ? '' : 'disabled';
        const customStackCount = Object.keys(this._config.stackSizeOverrides).length;

        const stackRowsHTML = plan.blockTotals.map((entry) => {
            const displayName = this._getBlockDisplayName(entry.blockName);
            const titleText = `${displayName} (${entry.blockName})`;
            const isModified = entry.stackSize !== DEFAULT_BLOCK_STACK_SIZE;
            return `
                <div class="bp-stack-row ${isModified ? 'is-modified' : ''}">
                    <div class="bp-stack-block">
                        ${this._renderBlockIconHTML(entry.blockName)}
                        <span class="bp-block-name" title="${this._escapeHtml(titleText)}">${this._escapeHtml(displayName)}</span>
                    </div>
                    <div class="bp-stack-meta">
                        <span class="bp-num-muted">${entry.totalCount.toLocaleString()}</span>
                        <input
                            type="number"
                            min="1"
                            max="9999"
                            step="1"
                            class="bp-stack-input"
                            data-bp-stack-block="${this._escapeHtml(entry.blockName)}"
                            value="${entry.stackSize}"
                            aria-label="${this._escapeHtml(entry.blockName)}"
                            ${disabledAttr}
                        />
                    </div>
                </div>
            `;
        }).join('');

        const orderedTrips = plan.trips.slice().sort((a, b) => a.startStepIndex - b.startStepIndex);
        const allExpanded = orderedTrips.length > 0 && orderedTrips.every((t) => this._expandedTrips.has(t.iteration));
        const activeTrip = this._activeIteration !== null ?
            (orderedTrips.find((t) => t.iteration === this._activeIteration) ?? null) :
            null;
        const activeTripIdx = activeTrip ? orderedTrips.findIndex((t) => t.iteration === activeTrip.iteration) : -1;

        const tripsHTML = orderedTrips.map((trip) => {
            const isOpen = this._expandedTrips.has(trip.iteration);
            const isActive = activeTrip?.iteration === trip.iteration;
            const selectTitle = LOC('build_planner.select_stage_tooltip', {
                iter: trip.iteration,
                minY: trip.minY,
                maxY: trip.maxY,
            });
            const reqRowsHTML = trip.requirements.map((req) => {
                const displayName = this._getBlockDisplayName(req.blockName);
                const titleText = `${displayName} (${req.blockName})`;
                const breakdown = formatStackBreakdown(req.count, req.stackSize);
                const isSelectedInThisStage =
                    this._selectedStageIteration === trip.iteration &&
                    this._selectedStageBlocks.has(req.blockName);
                const clickableClass = this._onSelectStageBlocks ? 'is-clickable' : '';
                const selectedClass = isSelectedInThisStage ? 'is-selected' : '';
                return `
                    <div class="bp-req-row ${clickableClass} ${selectedClass}" data-bp-select-block="${this._escapeHtml(req.blockName)}" data-bp-select-iter="${trip.iteration}" title="${this._escapeHtml(titleText)}">
                        <div class="bp-req-left">
                            ${this._renderBlockIconHTML(req.blockName)}
                            <span class="bp-block-name">${this._escapeHtml(displayName)}</span>
                        </div>
                        <div class="bp-req-right">
                            <span class="bp-req-stacks">${this._escapeHtml(breakdown)}</span>
                            <span class="bp-req-count">${req.count.toLocaleString()}</span>
                            <span class="bp-req-slots">${this._escapeHtml(LOC('build_planner.slots_short', { slots: req.slotsUsed }))}</span>
                        </div>
                    </div>
                `;
            }).join('');

            return `
                <div class="bp-trip ${isOpen ? 'is-open' : ''} ${isActive ? 'is-active' : ''}" data-bp-trip="${trip.iteration}">
                    <div class="bp-trip-header">
                        <button
                            type="button"
                            class="bp-trip-select-btn"
                            data-bp-trip-select="${trip.iteration}"
                            title="${this._escapeHtml(selectTitle)}"
                            aria-pressed="${isActive}"
                            ${disabledAttr}
                        >
                            <div class="bp-trip-title-group">
                                <span class="bp-trip-num">#${trip.iteration}</span>
                                <span class="bp-trip-blocks">${this._escapeHtml(LOC('build_planner.trip_blocks', { count: trip.totalBlocks }))}</span>
                            </div>
                            <div class="bp-trip-meta-group">
                                <span class="bp-trip-layers">Y ${trip.minY}–${trip.maxY}</span>
                                <span class="bp-trip-slots">${trip.slotsUsed}/${trip.slotsAvailable}</span>
                            </div>
                        </button>
                        <button
                            type="button"
                            class="bp-trip-chevron-btn"
                            data-bp-trip-toggle="${trip.iteration}"
                            aria-expanded="${isOpen}"
                            aria-label="#${trip.iteration}"
                        >
                            <span class="bp-trip-chevron" aria-hidden="true">${isOpen ? '▾' : '▸'}</span>
                        </button>
                    </div>
                    <div class="bp-trip-body ${isOpen ? '' : 'hide'}">
                        ${reqRowsHTML}
                    </div>
                </div>
            `;
        }).join('');

        const freeSlotsHintText = LOC('build_planner.free_slots_hint', {
            free: plan.availableSlots,
            total: plan.totalSlots,
        });

        const stageStatusText = activeTrip ?
            LOC('build_planner.stage_active', {
                iter: activeTrip.iteration,
                minY: activeTrip.minY,
                maxY: activeTrip.maxY,
            }) :
            LOC('build_planner.stage_hint');

        return `
            <div class="bp-root" id="${this._idPrefix}-root">
                <div class="bp-summary-strip">
                    <div class="bp-metric">
                        <span class="bp-metric-label">${this._escapeHtml(LOC('build_planner.summary_trips'))}</span>
                        <span class="bp-metric-value">${plan.trips.length.toLocaleString()}</span>
                    </div>
                    <div class="bp-metric">
                        <span class="bp-metric-label">${this._escapeHtml(LOC('build_planner.summary_blocks'))}</span>
                        <span class="bp-metric-value">${plan.totalBlocks.toLocaleString()}</span>
                    </div>
                    <div class="bp-metric">
                        <span class="bp-metric-label">${this._escapeHtml(LOC('build_planner.summary_free_slots'))}</span>
                        <span class="bp-metric-value">${plan.availableSlots}/${plan.totalSlots}</span>
                    </div>
                    <div class="bp-summary-actions">
                        <button type="button" class="preview-copy-btn" id="${this._idPrefix}-copy" ${disabledAttr}>
                            <span>${this._escapeHtml(this._copyJustSucceeded ? LOC('preview.components.copied') : LOC('build_planner.copy_plan'))}</span>
                        </button>
                        <button type="button" class="preview-copy-btn" id="${this._idPrefix}-save-txt" ${disabledAttr}>
                            <span>${this._escapeHtml(LOC('preview.components.save_txt'))}</span>
                        </button>
                    </div>
                </div>

                <div class="bp-config-grid">
                    <div class="bp-field">
                        <label class="bp-field-label" for="${this._idPrefix}-occupied-slots">
                            ${this._escapeHtml(LOC('build_planner.occupied_slots_label'))}
                        </label>
                        <div class="bp-field-control">
                            <input
                                id="${this._idPrefix}-occupied-slots"
                                type="number"
                                min="0"
                                max="${TOTAL_PLAYER_INVENTORY_SLOTS - 1}"
                                step="1"
                                class="bp-number-input"
                                value="${this._config.occupiedSlots}"
                                ${disabledAttr}
                            />
                            <span class="bp-field-hint">${this._escapeHtml(freeSlotsHintText)}</span>
                        </div>
                    </div>
                </div>

                <div class="bp-stack-section">
                    <div class="bp-stack-header-row">
                        <button
                            type="button"
                            class="bp-stack-toggle-btn"
                            id="${this._idPrefix}-stack-toggle"
                            aria-expanded="${this._stackEditorOpen}"
                        >
                            <span>${this._escapeHtml(LOC('build_planner.stack_sizes_title', { custom: customStackCount }))}</span>
                            <span aria-hidden="true">${this._stackEditorOpen ? '▾' : '▸'}</span>
                        </button>
                        ${customStackCount > 0 ? `
                            <button
                                type="button"
                                class="bp-link-btn"
                                id="${this._idPrefix}-stack-reset"
                                ${disabledAttr}
                            >${this._escapeHtml(LOC('build_planner.reset_stacks'))}</button>
                        ` : ''}
                    </div>
                    <div class="bp-stack-list ${this._stackEditorOpen ? '' : 'hide'}" id="${this._idPrefix}-stack-list">
                        ${stackRowsHTML}
                    </div>
                </div>

                <div class="bp-stage-toolbar ${activeTrip ? 'is-active' : ''}" id="${this._idPrefix}-stage-bar">
                    <span class="bp-stage-status">${this._escapeHtml(stageStatusText)}</span>
                    <div class="bp-stage-actions">
                        <button
                            type="button"
                            class="bp-stage-nav-btn"
                            id="${this._idPrefix}-stage-prev"
                            title="${this._escapeHtml(LOC('build_planner.prev_stage'))}"
                            aria-label="${this._escapeHtml(LOC('build_planner.prev_stage'))}"
                            ${this._enabled && orderedTrips.length > 0 && (!activeTrip || activeTripIdx > 0) ? '' : 'disabled'}
                        >◀</button>
                        <button
                            type="button"
                            class="bp-stage-nav-btn"
                            id="${this._idPrefix}-stage-next"
                            title="${this._escapeHtml(LOC('build_planner.next_stage'))}"
                            aria-label="${this._escapeHtml(LOC('build_planner.next_stage'))}"
                            ${this._enabled && orderedTrips.length > 0 && (!activeTrip || activeTripIdx < orderedTrips.length - 1) ? '' : 'disabled'}
                        >▶</button>
                        ${activeTrip ? `
                            <button
                                type="button"
                                class="bp-stage-clear-btn"
                                id="${this._idPrefix}-stage-clear"
                                ${disabledAttr}
                            >${this._escapeHtml(LOC('build_planner.show_all_levels'))}</button>
                        ` : ''}
                    </div>
                </div>

                <div class="bp-trips-header-row">
                    <span class="bp-section-label">${this._escapeHtml(LOC('build_planner.iterations_heading'))}</span>
                    ${plan.trips.length > 1 ? `
                        <button type="button" class="bp-link-btn" id="${this._idPrefix}-toggle-all-trips">
                            ${this._escapeHtml(allExpanded ? LOC('build_planner.collapse_all') : LOC('build_planner.expand_all'))}
                        </button>
                    ` : ''}
                </div>

                <div class="bp-trips-list" id="${this._idPrefix}-trips-list">
                    ${tripsHTML}
                </div>
            </div>
        `;
    }

    public render(): void {
        if (!this._container) {
            return;
        }
        const prevList = this._container.querySelector<HTMLElement>(`#${this._idPrefix}-trips-list`);
        const prevScrollTop = prevList ? prevList.scrollTop : 0;
        this._container.innerHTML = this.renderHTML();
        const nextList = this._container.querySelector<HTMLElement>(`#${this._idPrefix}-trips-list`);
        if (nextList && prevScrollTop > 0) {
            nextList.scrollTop = prevScrollTop;
        }
        this._attachEvents();
    }

    private _persistAndRecompute(resetExpanded = false): void {
        saveBuildPlannerConfig(this._config);
        this._recomputePlan(resetExpanded);
        this.render();
        if (this._activeIteration !== null && this._plan) {
            const activeTrip = this._plan.trips.find((t) => t.iteration === this._activeIteration) ?? null;
            this._onSelectStage?.(activeTrip, this._plan);
            this._onSelectStageBlocks?.(
                this._selectedStageIteration,
                Array.from(this._selectedStageBlocks),
                activeTrip,
                this._plan,
            );
        }
    }

    private _attachEvents(): void {
        const occInput = document.getElementById(`${this._idPrefix}-occupied-slots`) as HTMLInputElement | null;
        if (occInput) {
            occInput.addEventListener('change', () => {
                const parsed = parseInt(occInput.value, 10);
                this._config.occupiedSlots = normalizeOccupiedSlots(isNaN(parsed) ? this._config.occupiedSlots : parsed);
                this._persistAndRecompute(true);
            });
        }

        const stackToggle = document.getElementById(`${this._idPrefix}-stack-toggle`);
        if (stackToggle) {
            stackToggle.addEventListener('click', () => {
                this._stackEditorOpen = !this._stackEditorOpen;
                this.render();
            });
        }

        const stackReset = document.getElementById(`${this._idPrefix}-stack-reset`);
        if (stackReset) {
            stackReset.addEventListener('click', () => {
                this._config.stackSizeOverrides = {};
                this._persistAndRecompute(false);
            });
        }

        const stackList = document.getElementById(`${this._idPrefix}-stack-list`);
        if (stackList) {
            stackList.addEventListener('change', (e: Event) => {
                const input = (e.target as HTMLElement).closest<HTMLInputElement>('.bp-stack-input');
                if (!input) return;
                const blockName = input.dataset.bpStackBlock;
                if (!blockName) return;
                const parsed = parseInt(input.value, 10);
                const norm = normalizeStackSize(isNaN(parsed) ? DEFAULT_BLOCK_STACK_SIZE : parsed);
                if (norm === DEFAULT_BLOCK_STACK_SIZE) {
                    delete this._config.stackSizeOverrides[blockName];
                } else {
                    this._config.stackSizeOverrides[blockName] = norm;
                }
                this._persistAndRecompute(false);
            });
        }

        const toggleAllBtn = document.getElementById(`${this._idPrefix}-toggle-all-trips`);
        if (toggleAllBtn && this._plan) {
            toggleAllBtn.addEventListener('click', () => {
                const allOpen = this._plan!.trips.every((t) => this._expandedTrips.has(t.iteration));
                this._expandedTrips.clear();
                if (!allOpen) {
                    for (const t of this._plan!.trips) {
                        this._expandedTrips.add(t.iteration);
                    }
                }
                this.render();
            });
        }

        const prevStageBtn = document.getElementById(`${this._idPrefix}-stage-prev`);
        if (prevStageBtn && this._plan) {
            prevStageBtn.addEventListener('click', () => {
                const ordered = this._plan!.trips.slice().sort((a, b) => a.startStepIndex - b.startStepIndex);
                if (ordered.length === 0) return;
                if (this._activeIteration === null) {
                    this.selectIteration(ordered[ordered.length - 1].iteration, true);
                    return;
                }
                const idx = ordered.findIndex((t) => t.iteration === this._activeIteration);
                if (idx > 0) {
                    this.selectIteration(ordered[idx - 1].iteration, true);
                }
            });
        }

        const nextStageBtn = document.getElementById(`${this._idPrefix}-stage-next`);
        if (nextStageBtn && this._plan) {
            nextStageBtn.addEventListener('click', () => {
                const ordered = this._plan!.trips.slice().sort((a, b) => a.startStepIndex - b.startStepIndex);
                if (ordered.length === 0) return;
                if (this._activeIteration === null) {
                    this.selectIteration(ordered[0].iteration, true);
                    return;
                }
                const idx = ordered.findIndex((t) => t.iteration === this._activeIteration);
                if (idx >= 0 && idx < ordered.length - 1) {
                    this.selectIteration(ordered[idx + 1].iteration, true);
                }
            });
        }

        const clearStageBtn = document.getElementById(`${this._idPrefix}-stage-clear`);
        if (clearStageBtn) {
            clearStageBtn.addEventListener('click', () => {
                this.selectIteration(null, true);
            });
        }

        const tripsList = document.getElementById(`${this._idPrefix}-trips-list`);
        if (tripsList) {
            tripsList.addEventListener('click', (e: MouseEvent) => {
                const target = e.target as HTMLElement;
                const toggleBtn = target.closest<HTMLElement>('[data-bp-trip-toggle]');
                if (toggleBtn) {
                    const iter = parseInt(toggleBtn.dataset.bpTripToggle ?? '', 10);
                    if (!isNaN(iter)) {
                        if (this._expandedTrips.has(iter)) {
                            this._expandedTrips.delete(iter);
                        } else {
                            this._expandedTrips.add(iter);
                        }
                        const tripEl = tripsList.querySelector<HTMLElement>(`.bp-trip[data-bp-trip="${iter}"]`);
                        const bodyEl = tripEl?.querySelector<HTMLElement>('.bp-trip-body');
                        const chevEl = tripEl?.querySelector<HTMLElement>('.bp-trip-chevron');
                        const isOpen = this._expandedTrips.has(iter);
                        tripEl?.classList.toggle('is-open', isOpen);
                        bodyEl?.classList.toggle('hide', !isOpen);
                        toggleBtn.setAttribute('aria-expanded', String(isOpen));
                        if (chevEl) {
                            chevEl.textContent = isOpen ? '▾' : '▸';
                        }
                    }
                    return;
                }

                const selectBtn = target.closest<HTMLElement>('[data-bp-trip-select]');
                if (selectBtn) {
                    const iter = parseInt(selectBtn.dataset.bpTripSelect ?? '', 10);
                    if (!isNaN(iter)) {
                        this.selectIteration(iter, true);
                    }
                    return;
                }

                const reqRow = target.closest<HTMLElement>('[data-bp-select-block]');
                if (reqRow && this._onSelectStageBlocks && this._plan) {
                    const blockName = reqRow.dataset.bpSelectBlock;
                    const iterRaw = parseInt(reqRow.dataset.bpSelectIter ?? '', 10);
                    if (!blockName || isNaN(iterRaw)) return;
                    const trip = this._plan.trips.find((t) => t.iteration === iterRaw) ?? null;
                    if (!trip) return;

                    const switchingStage = this._activeIteration !== trip.iteration;
                    if (switchingStage || this._selectedStageIteration !== trip.iteration) {
                        this._selectedStageIteration = trip.iteration;
                        this._selectedStageBlocks.clear();
                        this._selectedStageBlocks.add(blockName);
                        this._activeIteration = trip.iteration;
                        this._expandedTrips.add(trip.iteration);
                        this.render();
                        if (switchingStage) {
                            this._scrollTripIntoView(trip.iteration);
                            this._onSelectStage?.(trip, this._plan);
                        }
                    } else {
                        if (this._selectedStageBlocks.has(blockName)) {
                            this._selectedStageBlocks.delete(blockName);
                        } else {
                            this._selectedStageBlocks.add(blockName);
                        }
                        if (this._selectedStageBlocks.size === 0) {
                            this._selectedStageIteration = null;
                        }
                        this.render();
                    }

                    this._onSelectStageBlocks(
                        this._selectedStageIteration,
                        Array.from(this._selectedStageBlocks),
                        trip,
                        this._plan,
                    );
                }
            });
        }

        const copyBtn = document.getElementById(`${this._idPrefix}-copy`);
        if (copyBtn) {
            copyBtn.addEventListener('click', () => {
                this._handleCopyPlan();
            });
        }

        const saveBtn = document.getElementById(`${this._idPrefix}-save-txt`);
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this._handleSavePlanTxt();
            });
        }
    }

    private _handleCopyPlan(): void {
        if (!this._plan) return;
        const text = formatBuildPlanText(this._plan, this._structureName, (name) => this._getBlockDisplayName(name));
        const markCopied = () => {
            this._copyJustSucceeded = true;
            const span = document.querySelector(`#${this._idPrefix}-copy span`);
            if (span) {
                span.textContent = LOC('preview.components.copied');
            }
            if (this._copyTimeout) {
                clearTimeout(this._copyTimeout);
            }
            this._copyTimeout = setTimeout(() => {
                this._copyJustSucceeded = false;
                const resetSpan = document.querySelector(`#${this._idPrefix}-copy span`);
                if (resetSpan) {
                    resetSpan.textContent = LOC('build_planner.copy_plan');
                }
            }, 2000);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(markCopied).catch(() => {
                this._fallbackCopy(text, markCopied);
            });
        } else {
            this._fallbackCopy(text, markCopied);
        }
    }

    private _fallbackCopy(text: string, onSuccess: () => void): void {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        document.body.appendChild(textArea);
        textArea.select();
        try {
            document.execCommand('copy');
            onSuccess();
        } finally {
            document.body.removeChild(textArea);
        }
    }

    private _handleSavePlanTxt(): void {
        if (!this._plan) return;
        const text = formatBuildPlanText(this._plan, this._structureName, (name) => this._getBlockDisplayName(name));
        const base = (this._structureName || 'build_plan').replace(/[^a-zA-Z0-9_\-.]/g, '_');
        download(text, `${base}_trips.txt`);
    }
}
