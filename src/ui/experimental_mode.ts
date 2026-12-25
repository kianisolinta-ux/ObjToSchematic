import { BlockMesh } from '../block_mesh';
import { computeBuildStageFocus, getModelBlockStageMap, IBuildBlockRecord, IBuildPlanSummary, IBuildTripPlan } from '../build_planner';
import { getCharacterPhysicsRevision, ICharacterMoveInput } from '../character_camera';
import { RGBAUtil } from '../colour';
import {
    ACTION_BAR_DWELL_MS,
    addFloatingPanel,
    areDockDropTargetsEqual,
    bringFloatingPanelToFront,
    clampActionBarFloatingPos,
    closePanel,
    computeActionBarEdgeOffset,
    computeDockLayout,
    createInitialActionBarState,
    createInitialDockState,
    dockPanel,
    FLOATING_MIN_HEIGHT,
    FLOATING_MIN_WIDTH,
    getAllPanelIds,
    getCenterDropGuideRect,
    getEdgeDropGuideRect,
    IComputedDockLayout,
    IDockSlot,
    IExperimentalActionBarState,
    IExperimentalDockState,
    IExperimentalPanelItem,
    IFloatingPanel,
    IWorkspaceRect,
    moveFloatingPanel,
    PANEL_DOCK_DWELL_MS,
    resizeCenterSlotSplit,
    resizeDockedSide,
    resizeDockedSlotSplit,
    resizeFloatingPanel,
    resolveActionBarEdgeContact,
    resolveDockDropTarget,
    setActiveTab,
    TCornerKey,
    TDockDropTarget,
    TDockSide,
    TExperimentalPanelKind,
    toggleCornerPriority,
    undockPanel,
} from '../experimental_dock_state';
import {
    addGraphNode,
    ALL_BLOCK_SELECTION_ALGORITHMS,
    ALL_COLOUR_STYLES,
    ALL_DITHERING_MODES,
    ALL_MATERIAL_FILTERS,
    ALL_MIRROR_AXES,
    ALL_MORPH_MODES,
    ALL_PALETTE_PRESETS,
    ALL_VOXELISER_ALGORITHMS,
    canConnectGraphSockets,
    computeNodeCacheKey,
    connectGraphSockets,
    createDefaultNodeGraphView,
    createEmptyNodeGraph,
    disconnectGraphEdge,
    disconnectInputSocket,
    evaluateNodeRunReadiness,
    EXPERIMENTAL_CATALOG_GROUPS,
    EXPERIMENTAL_NODE_DEFINITIONS,
    getConnectedSourceForInput,
    getNodeGraphView,
    getNodeSettings,
    IAssignBlocksNodeSettings,
    IBlockDiagramNodeSettings,
    IDelightNodeSettings,
    IExperimentalGraphNode,
    IExperimentalNodeGraphState,
    IMonochromeNodeSettings,
    INodeRunReadiness,
    INodeRuntimeMeta,
    ISceneLightsNodeSettings,
    isSocketDataTypeCompatible,
    IVoxeliseNodeSettings,
    IVoxelRotateNodeSettings,
    moveGraphNode,
    NODE_CARD_WIDTH,
    NODE_GRAPH_MAX_ZOOM,
    NODE_GRAPH_MIN_ZOOM,
    NODE_STAGE_MIN_HEIGHT,
    NODE_STAGE_MIN_WIDTH,
    nodeHasExecuteButton,
    panNodeGraphViewBy,
    pruneInvalidRuntimeIds,
    removeGraphNode,
    resolveNodeInputDataType,
    resolveNodeOutputAcceptedTypes,
    resolveNodeOutputDataType,
    setGraphNodeExportFormat,
    setGraphNodeTargetCamera,
    setNodeGraphView,
    TConcreteNodeDataType,
    TExperimentalNodeType,
    TNodeSocketDataType,
    updateGraphNodeSettings,
    zoomNodeGraphViewAtPoint,
} from '../experimental_node_graph';
import {
    bakeMeshModifiersForExport,
    executeAssignBlocksNode,
    executeBlockDiagramNode,
    executeDelightNode,
    executeMonochromeNode,
    executeSceneLightsNode,
    executeVoxeliseNode,
    executeVoxelRotateNode,
    IBlockDiagramMetrics,
} from '../experimental_pipeline';
import {
    IViewerBindingInput,
    resolveCameraPanelBindings,
    ViewportCamera,
} from '../experimental_viewport';
import { ExporterFactory, TExporters } from '../exporters/exporters';
import { exportMeshToGlb } from '../exporters/glb_exporter';
import { parseBlockModelBuffer } from '../importers/block_model_importer';
import { GltfLoader } from '../importers/gltf_loader';
import { ObjImporter } from '../importers/obj_importer';
import { parseOtsChunksToBlockRecords } from '../importers/otschunks_importer';
import { LOC, TLocalisedKey } from '../localiser';
import { Mesh } from '../mesh';
import { BUILTIN_MONOCHROME_PATTERN_IDS, loadCustomMonochromePatterns } from '../monochrome_patterns';
import { IBuildStagePreviewState, IExperimentalGpuScene, Renderer } from '../renderer';
import {
    createDefaultSceneLight,
    ISceneLight,
    MAX_SCENE_LIGHTS,
    patchSceneLight,
    TSceneLightType,
} from '../scene_lights';
import { download, downloadAsZip } from '../util/file_util';
import { VoxelMesh } from '../voxel_mesh';
import { deriveModelNameFromVoxelFilename, parseVoxelModelJson, serializeVoxelModel } from '../voxel_model_io';
import { ALL_VOXEL_ROTATION_ALGORITHMS } from '../voxel_rotate_types';
import { bindCameraScaleHud, buildCameraScaleHudHTML, ICameraScaleHudBinding } from './camera_scale_hud';
import { CharacterPhysicsHUD } from './character_physics_hud';
import { BuildPlannerView } from './components/build_planner_view';
import { loadExperimentalWorkspaceState, saveExperimentalWorkspaceState } from './experimental_storage';
import { AppIcons } from './icons';

export interface IExperimentalModeHooks {
    onExitRequested: () => void;
    onToggleCameraSettings: () => void;
    onCloseCameraSettings?: () => void;
    isCameraSettingsOpen: () => boolean;
    onLayoutChanged: () => void;
}

interface IActiveDragSession {
    panelId: string;
    grabOffsetX: number;
    grabOffsetY: number;
    candidateTarget: TDockDropTarget | null;
    candidatePreviewRect: IWorkspaceRect | null;
    armedTarget: TDockDropTarget | null;
    armedPreviewRect: IWorkspaceRect | null;
    dwellTimer: number | null;
}

interface IActionBarDragSession {
    startedOnEdgeSide: TDockSide | null;
    pulledAwayFromStartEdge: boolean;
    previewX: number;
    previewY: number;
    contactSide: TDockSide | null;
    armedSide: TDockSide | null;
    dwellTimer: number | null;
}

interface INodeRuntimeState {
    kind: TConcreteNodeDataType;
    filename: string;
    summary: string;
    version: number;
    cacheKey?: string;
    loading?: boolean;
    error?: string;
    data?: Mesh | VoxelMesh | BlockMesh;
    diagramMetrics?: IBlockDiagramMetrics;
}

interface IPendingSocketSelection {
    panelId: string;
    nodeId: string;
    socketId: string;
    dir: 'in' | 'out';
    dataType: TNodeSocketDataType;
}

interface IExperimentalCameraEntry {
    panelId: string;
    camera: ViewportCamera;
    canvas: HTMLCanvasElement;
    pendingDx: number;
    pendingDy: number;
    lastClientX: number;
    lastClientY: number;
    virtualPointerLook: boolean;
    boundSourceId: string | null;
    boundSceneKey: string | null;
    dirty: boolean;
    renderedWidth: number;
    renderedHeight: number;
}

interface ICachedExperimentalScene {
    sourceNodeId: string;
    version: number;
    gpuScene: IExperimentalGpuScene | null;
}

export class ExperimentalModeManager {
    private static _instance: ExperimentalModeManager;
    public static get Get(): ExperimentalModeManager {
        return this._instance || (this._instance = new this());
    }

    private _isActive = false;
    private _state: IExperimentalDockState = createInitialDockState();
    private _actionBar: IExperimentalActionBarState = createInitialActionBarState();
    private _graphsByPanelId: Record<string, IExperimentalNodeGraphState> = {};
    private _runtimeByNodeId: Map<string, INodeRuntimeState> = new Map();
    private _exportFeedbackByNodeId: Map<string, string> = new Map();
    private _nextRuntimeVersion = 1;
    private _didModifyRenderer = false;
    private _activeCameraPanelId: string | null = null;
    private _cameraEntries: Map<string, IExperimentalCameraEntry> = new Map();
    private _scaleHudBindings: Map<string, ICameraScaleHudBinding> = new Map();
    private _gpuScenesByKey: Map<string, ICachedExperimentalScene> = new Map();
    private _activeCameraDragPanelId: string | null = null;
    private _lastTextureRevision = -1;
    private _lastPhysicsRevision = getCharacterPhysicsRevision();
    private _lastFrameTimeMs = 0;
    private _lastRenderedGridEnabled: boolean | null = null;

    private _isAddMenuOpen = false;
    private _openAddNodeMenuPanelId: string | null = null;
    private _openCatalogPanelId: string | null = null;
    private _pendingSocket: IPendingSocketSelection | null = null;
    private _isExpPlannerOpen = false;
    private _expPlannerView = new BuildPlannerView('exp-build-planner');
    private _expPlannerPos: { x: number; y: number } | null = null;
    private _lastExpPlannerKey = '';
    private _activeExpStagePreview: {
        sourceKey: string;
        sourceNodeId: string;
        preview: IBuildStagePreviewState;
    } | null = null;

    private _hooks?: IExperimentalModeHooks;
    private _rootEl: HTMLDivElement | null = null;
    private _prevAxesEnabled: boolean | null = null;
    private _activeDrag: IActiveDragSession | null = null;
    private _actionBarDrag: IActionBarDragSession | null = null;
    private _viewPersistTimer: number | null = null;
    private _runningNodeIds: Set<string> = new Set();
    private _outsideClickBound = false;

    private constructor() {}

    public isActive(): boolean {
        return this._isActive;
    }

    public didModifyRenderer(): boolean {
        return this._didModifyRenderer;
    }

    public setHooks(hooks: IExperimentalModeHooks): void {
        this._hooks = hooks;
    }

    public restoreFromStorage(): void {
        const restored = loadExperimentalWorkspaceState({
            nodes: LOC('experimental.panel_nodes'),
            camera: LOC('experimental.panel_camera'),
        });
        this._state = restored.dockState;
        this._actionBar = restored.actionBar;
        this._graphsByPanelId = restored.graphsByPanelId;

        const panelItems = this._getAllPanelItems();
        for (let i = 0; i < panelItems.length; ++i) {
            const item = panelItems[i];
            if (item.kind === 'nodes' && !this._graphsByPanelId[item.id]) {
                this._graphsByPanelId[item.id] = createEmptyNodeGraph();
            }
        }

        if (restored.isActive) {
            this.enter({ skipPersist: true });
        }
    }

    public enter(options?: { skipPersist?: boolean }): void {
        if (typeof document === 'undefined' || this._isActive) {
            return;
        }
        this._isActive = true;
        this._isAddMenuOpen = false;
        this._openAddNodeMenuPanelId = null;
        this._openCatalogPanelId = null;
        this._pendingSocket = null;
        this._actionBarDrag = null;
        this._activeCameraDragPanelId = null;
        this._runningNodeIds.clear();
        this._didModifyRenderer = false;
        this._lastTextureRevision = Renderer.Get.getExperimentalTextureRevision();

        this._prevAxesEnabled = Renderer.Get.isAxesEnabled();
        if (!this._prevAxesEnabled) {
            Renderer.Get.toggleIsAxesEnabled();
        }

        document.body.classList.add('experimental-mode');
        this._restoreCanvasToColCanvas(true);
        this._ensureMounted();
        this._render();
        this._bindGlobalDismiss();
        this._syncViewportWithViewerNodes();
        this._hooks?.onLayoutChanged();

        if (!options?.skipPersist) {
            this._persistWorkspace();
        }
    }

    public exit(): void {
        if (typeof document === 'undefined' || !this._isActive) {
            return;
        }
        this._isActive = false;
        this._isAddMenuOpen = false;
        this._openAddNodeMenuPanelId = null;
        this._openCatalogPanelId = null;
        this._pendingSocket = null;
        this._isExpPlannerOpen = false;
        this._lastExpPlannerKey = '';
        this._activeExpStagePreview = null;
        this._expPlannerView.mount(null);
        this._expPlannerView.clear();
        if (this._activeDrag?.dwellTimer !== null && this._activeDrag?.dwellTimer !== undefined) {
            window.clearTimeout(this._activeDrag.dwellTimer);
        }
        this._activeDrag = null;
        if (this._actionBarDrag?.dwellTimer !== null && this._actionBarDrag?.dwellTimer !== undefined) {
            window.clearTimeout(this._actionBarDrag.dwellTimer);
        }
        this._actionBarDrag = null;
        if (this._viewPersistTimer !== null) {
            window.clearTimeout(this._viewPersistTimer);
            this._viewPersistTimer = null;
        }
        this._runningNodeIds.clear();
        this._activeCameraDragPanelId = null;
        this._activeCameraPanelId = null;

        this._exitCameraPointerLock();
        this._disposeAllGpuScenes();
        this._cameraEntries.forEach((entry) => {
            entry.canvas.remove();
        });
        this._cameraEntries.clear();

        this._persistWorkspace();
        this._didModifyRenderer = false;

        document.body.classList.remove('experimental-mode');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        this._restoreCanvasToColCanvas(false);
        if (this._rootEl) {
            this._rootEl.remove();
            this._rootEl = null;
        }

        if (this._prevAxesEnabled !== null && Renderer.Get.isAxesEnabled() !== this._prevAxesEnabled) {
            Renderer.Get.toggleIsAxesEnabled();
        }
        this._prevAxesEnabled = null;

        CharacterPhysicsHUD.Get.sync(false);
        Renderer.Get.forceRedraw();
        this._hooks?.onLayoutChanged();
        requestAnimationFrame(() => {
            if (!this._isActive) {
                Renderer.Get.forceRedraw();
            }
        });
    }

    public isActiveCameraInCharacterMode(): boolean {
        const activeCamId = this._resolveActiveCameraPanelId();
        if (!activeCamId) {
            return false;
        }
        return this._cameraEntries.get(activeCamId)?.camera.isCharacterMode() ?? false;
    }

    public drawFrame(moveInput?: ICharacterMoveInput): void {
        if (!this._isActive || !this._rootEl) {
            return;
        }

        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dtSeconds = this._lastFrameTimeMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameTimeMs) / 1000)) : (1 / 60);
        this._lastFrameTimeMs = nowMs;

        const texRev = Renderer.Get.getExperimentalTextureRevision();
        const texturesChanged = texRev !== this._lastTextureRevision;
        if (texturesChanged) {
            this._lastTextureRevision = texRev;
        }

        const gridEnabled = Renderer.Get.isGridEnabled();
        const gridChanged = this._lastRenderedGridEnabled !== null && this._lastRenderedGridEnabled !== gridEnabled;
        this._lastRenderedGridEnabled = gridEnabled;

        const physicsRev = getCharacterPhysicsRevision();
        const physicsChanged = physicsRev !== this._lastPhysicsRevision;
        this._lastPhysicsRevision = physicsRev;

        const activeCamId = this._resolveActiveCameraPanelId();
        const visibleCameraIds = this._getVisibleCameraPanelIds();
        for (let i = 0; i < visibleCameraIds.length; ++i) {
            const camId = visibleCameraIds[i];
            const entry = this._ensureCameraEntry(camId);
            const stage = this._rootEl.querySelector<HTMLElement>(`[data-exp-camera-stage="${camId}"]`);
            if (!stage) continue;

            if (entry.canvas.parentElement !== stage) {
                stage.appendChild(entry.canvas);
                entry.dirty = true;
            }

            const dx = entry.pendingDx;
            const dy = entry.pendingDy;
            entry.pendingDx = 0;
            entry.pendingDy = 0;

            const gpuScene = this._getOrBuildGpuScene(entry.boundSceneKey);
            const blockUnit = Renderer.Get.getSceneBlockUnit(gpuScene);
            const collider = Renderer.Get.getSceneCollider(gpuScene);
            if (physicsChanged && entry.camera.isCharacterMode()) {
                entry.dirty = true;
            }
            const isNativeLocked = typeof document !== 'undefined' && document.pointerLockElement === entry.canvas;
            const isPointerLocked = entry.camera.isCharacterMode() && (isNativeLocked || entry.virtualPointerLook);
            entry.camera.isPointerLookActive = isPointerLocked;

            const moved = entry.camera.update(
                { dx, dy },
                {
                    moveInput: camId === activeCamId ? moveInput : undefined,
                    dtSeconds,
                    blockUnit,
                    collider,
                    isPointerLocked,
                },
            );
            const camDirty = entry.camera.consumeDirty();

            const rect = stage.getBoundingClientRect();
            const width = Math.max(1, Math.round(stage.clientWidth || rect.width));
            const height = Math.max(1, Math.round(stage.clientHeight || rect.height));
            if (width <= 1 || height <= 1) {
                continue;
            }

            if (
                entry.dirty ||
                camDirty ||
                moved ||
                texturesChanged ||
                gridChanged ||
                width !== entry.renderedWidth ||
                height !== entry.renderedHeight
            ) {
                const stagePreview = (
                    this._activeExpStagePreview &&
                    gpuScene?.kind === 'blocks' &&
                    entry.boundSourceId === this._activeExpStagePreview.sourceNodeId
                ) ?
                    this._activeExpStagePreview.preview :
                    null;
                Renderer.Get.renderExperimentalView(gpuScene, entry.camera, entry.canvas, width, height, stagePreview);
                entry.dirty = false;
                entry.renderedWidth = width;
                entry.renderedHeight = height;
            }
        }

        const activeEntry = activeCamId ? this._cameraEntries.get(activeCamId) : undefined;
        this._scaleHudBindings.forEach((binding) => binding.sync());
        this._syncActiveCharacterHUD(activeEntry);
    }

    private _syncActiveCharacterHUD(activeEntry?: IExperimentalCameraEntry): void {
        const isCharMode = Boolean(activeEntry && activeEntry.camera.isCharacterMode());
        let coords: { x: number; y: number; z: number } | null = null;
        if (isCharMode && activeEntry) {
            const gpuScene = this._getOrBuildGpuScene(activeEntry.boundSceneKey);
            const gridOffset = (gpuScene?.kind === 'blocks' || gpuScene?.kind === 'voxels') ?
                { x: gpuScene.gridOffset[0], y: gpuScene.gridOffset[1], z: gpuScene.gridOffset[2] } :
                null;
            coords = activeEntry.camera.getCharacterBlockCoords(gridOffset);
        }
        CharacterPhysicsHUD.Get.sync(
            isCharMode,
            activeEntry?.camera.getCharacterState(),
            coords,
            activeEntry?.canvas.parentElement ?? null,
            true,
        );
    }

    public syncCameraUI(): void {
        if (!this._isActive || !this._rootEl) {
            return;
        }
        const activeCamId = this._resolveActiveCameraPanelId();
        const settingsOpen = this._hooks?.isCameraSettingsOpen() ?? false;
        const gridEnabled = Renderer.Get.isGridEnabled();

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="persp"]').forEach((btn) => {
            const pid = btn.dataset.panelId;
            const entry = pid ? this._cameraEntries.get(pid) : undefined;
            const isPersp = entry ? entry.camera.isPerspective() : true;
            btn.classList.toggle('active', isPersp);
            btn.setAttribute('aria-pressed', String(isPersp));
        });
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="orth"]').forEach((btn) => {
            const pid = btn.dataset.panelId;
            const entry = pid ? this._cameraEntries.get(pid) : undefined;
            const isChar = entry ? entry.camera.isCharacterMode() : false;
            const isOrth = !isChar && (entry ? entry.camera.isOrthographic() : false);
            btn.classList.toggle('active', isOrth);
            btn.setAttribute('aria-pressed', String(isOrth));
            btn.disabled = isChar;
            btn.style.display = isChar ? 'none' : '';
        });
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="charmode"]').forEach((btn) => {
            const pid = btn.dataset.panelId;
            const entry = pid ? this._cameraEntries.get(pid) : undefined;
            const isChar = entry ? entry.camera.isCharacterMode() : false;
            btn.classList.toggle('active', isChar);
            btn.setAttribute('aria-pressed', String(isChar));
        });
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="grid"]').forEach((btn) => {
            const pid = btn.dataset.panelId;
            const entry = pid ? this._cameraEntries.get(pid) : undefined;
            const isChar = entry ? entry.camera.isCharacterMode() : false;
            const active = isChar || gridEnabled;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
            btn.disabled = isChar;
        });
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="settings"]').forEach((btn) => {
            const isActiveCam = btn.dataset.panelId === activeCamId;
            const active = isActiveCam && settingsOpen;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-expanded', String(active));
        });
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action="buildplan"]').forEach((btn) => {
            const pid = btn.dataset.panelId;
            const hasBlocks = this._resolveExpBlockMeshSource(pid) !== null;
            btn.disabled = !hasBlocks;
            btn.classList.toggle('active', this._isExpPlannerOpen && hasBlocks);
            btn.setAttribute('aria-expanded', String(this._isExpPlannerOpen && hasBlocks));
        });

        this._cameraEntries.forEach((entry) => {
            if (entry.camera.isCharacterMode()) {
                entry.canvas.style.cursor = entry.camera.isPointerLookActive ? 'none' : 'pointer';
            } else {
                entry.canvas.style.cursor = '';
            }
        });

        const activeEntry = activeCamId ? this._cameraEntries.get(activeCamId) : undefined;
        this._scaleHudBindings.forEach((binding) => binding.sync());
        this._syncActiveCharacterHUD(activeEntry);
    }

    public onWorkspaceResize(): void {
        if (!this._isActive) {
            return;
        }
        this._render();
    }

    public refreshTranslations(): void {
        if (!this._isActive) {
            return;
        }
        const nextNodesLabel = LOC('experimental.panel_nodes');
        const nextCameraLabel = LOC('experimental.panel_camera');
        const renameItems = (items: IExperimentalPanelItem[]) => {
            items.forEach((item) => {
                item.title = item.kind === 'viewport-camera' ? nextCameraLabel : nextNodesLabel;
            });
        };
        (['left', 'right', 'top', 'bottom'] as TDockSide[]).forEach((side) => {
            this._state.sides[side].slots.forEach((slot) => renameItems(slot.tabs));
        });
        this._state.center.forEach((slot) => renameItems(slot.tabs));
        this._state.floating.forEach((panel) => {
            panel.item.title = panel.item.kind === 'viewport-camera' ? nextCameraLabel : nextNodesLabel;
        });
        this._render();
    }

    public getCameraSettingsAnchorRect(): DOMRect | null {
        const activeId = this._resolveActiveCameraPanelId();
        const btn = (activeId ?
            this._rootEl?.querySelector<HTMLElement>(`[data-exp-cam-action="settings"][data-panel-id="${activeId}"]`) :
            null) ??
            this._rootEl?.querySelector<HTMLElement>('#exp-camera-settings-btn');
        return btn ? btn.getBoundingClientRect() : null;
    }

    private _persistWorkspace(): void {
        if (this._viewPersistTimer !== null) {
            window.clearTimeout(this._viewPersistTimer);
            this._viewPersistTimer = null;
        }
        saveExperimentalWorkspaceState({
            isActive: this._isActive,
            dockState: this._state,
            graphsByPanelId: this._graphsByPanelId,
            actionBar: this._actionBar,
        });
    }

    private _scheduleViewPersist(): void {
        if (this._viewPersistTimer !== null) {
            window.clearTimeout(this._viewPersistTimer);
        }
        this._viewPersistTimer = window.setTimeout(() => {
            this._viewPersistTimer = null;
            if (this._isActive) {
                this._persistWorkspace();
            }
        }, 180);
    }

    private _applyNodeStageTransformDOM(panelId: string): void {
        if (!this._rootEl) return;
        const graph = this._getOrCreateGraph(panelId);
        const view = getNodeGraphView(graph);

        const stageEl = this._rootEl.querySelector<HTMLElement>(`[data-exp-nodes-stage="${panelId}"]`);
        if (stageEl) {
            const gridStep = Math.max(4, Math.round(20 * view.zoom * 100) / 100);
            stageEl.style.backgroundSize = `${gridStep}px ${gridStep}px`;
            stageEl.style.backgroundPosition = `${view.panX}px ${view.panY}px`;
        }

        const surfaceEl = this._rootEl.querySelector<HTMLElement>(`[data-exp-nodes-surface="${panelId}"]`);
        if (surfaceEl) {
            surfaceEl.style.transform = `translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})`;
            surfaceEl.dataset.zoom = String(view.zoom);
        }

        const resetBtn = this._rootEl.querySelector<HTMLButtonElement>(`[data-exp-nodes-zoom-reset="${panelId}"]`);
        if (resetBtn) {
            resetBtn.textContent = `${Math.round(view.zoom * 100)}%`;
        }

        const outBtn = this._rootEl.querySelector<HTMLButtonElement>(`[data-exp-nodes-zoom-out="${panelId}"]`);
        if (outBtn) {
            outBtn.disabled = view.zoom <= NODE_GRAPH_MIN_ZOOM + 1e-4;
        }

        const inBtn = this._rootEl.querySelector<HTMLButtonElement>(`[data-exp-nodes-zoom-in="${panelId}"]`);
        if (inBtn) {
            inBtn.disabled = view.zoom >= NODE_GRAPH_MAX_ZOOM - 1e-4;
        }
    }

    private _getAllPanelItems(): IExperimentalPanelItem[] {
        const items: IExperimentalPanelItem[] = [];
        (['left', 'right', 'top', 'bottom'] as TDockSide[]).forEach((side) => {
            this._state.sides[side].slots.forEach((slot) => items.push(...slot.tabs));
        });
        this._state.center.forEach((slot) => items.push(...slot.tabs));
        this._state.floating.forEach((panel) => items.push(panel.item));
        return items;
    }

    private _getVisibleCameraPanelIds(): string[] {
        const ids: string[] = [];
        (['left', 'right', 'top', 'bottom'] as TDockSide[]).forEach((side) => {
            this._state.sides[side].slots.forEach((slot) => {
                const activeTab = slot.tabs.find((t) => t.id === slot.activeTabId) ?? slot.tabs[0];
                if (activeTab?.kind === 'viewport-camera') {
                    ids.push(activeTab.id);
                }
            });
        });
        this._state.center.forEach((slot) => {
            const activeTab = slot.tabs.find((t) => t.id === slot.activeTabId) ?? slot.tabs[0];
            if (activeTab?.kind === 'viewport-camera') {
                ids.push(activeTab.id);
            }
        });
        this._state.floating.forEach((panel) => {
            if (panel.item.kind === 'viewport-camera') {
                ids.push(panel.item.id);
            }
        });
        return ids;
    }

    private _resolveActiveCameraPanelId(): string | null {
        const visibleIds = this._getVisibleCameraPanelIds();
        if (visibleIds.length === 0) {
            this._activeCameraPanelId = null;
            return null;
        }
        if (this._activeCameraPanelId && visibleIds.includes(this._activeCameraPanelId)) {
            return this._activeCameraPanelId;
        }
        this._activeCameraPanelId = visibleIds[visibleIds.length - 1];
        return this._activeCameraPanelId;
    }

    private _getOpenCameraPanels(): Array<{ id: string; label: string }> {
        const items = this._getAllPanelItems().filter((item) => item.kind === 'viewport-camera');
        return items.map((item, idx) => ({
            id: item.id,
            label: items.length > 1 ? `${item.title} #${idx + 1}` : item.title,
        }));
    }

    private _getOrCreateGraph(panelId: string): IExperimentalNodeGraphState {
        if (!this._graphsByPanelId[panelId]) {
            this._graphsByPanelId[panelId] = createEmptyNodeGraph();
        }
        return this._graphsByPanelId[panelId];
    }

    private _cleanupClosedPanelData(panelId: string): void {
        const graph = this._graphsByPanelId[panelId];
        if (graph) {
            for (let i = 0; i < graph.nodes.length; ++i) {
                const nodeId = graph.nodes[i].id;
                this._runtimeByNodeId.delete(nodeId);
                this._exportFeedbackByNodeId.delete(nodeId);
            }
            delete this._graphsByPanelId[panelId];
        }
        // Clear any viewer node camera bindings referencing the closed camera panel
        Object.keys(this._graphsByPanelId).forEach((otherPanelId) => {
            let cur = this._graphsByPanelId[otherPanelId];
            if (!cur) return;
            for (let i = 0; i < cur.nodes.length; ++i) {
                const n = cur.nodes[i];
                if (n.type === 'viewer' && n.targetCameraPanelId === panelId) {
                    cur = setGraphNodeTargetCamera(cur, n.id, undefined);
                }
            }
            this._graphsByPanelId[otherPanelId] = cur;
        });
        if (this._openAddNodeMenuPanelId === panelId) {
            this._openAddNodeMenuPanelId = null;
        }
        if (this._openCatalogPanelId === panelId) {
            this._openCatalogPanelId = null;
        }
        if (this._pendingSocket?.panelId === panelId) {
            this._pendingSocket = null;
        }
        if (this._activeCameraPanelId === panelId) {
            this._activeCameraPanelId = null;
        }
        if (this._activeCameraDragPanelId === panelId) {
            this._activeCameraDragPanelId = null;
        }
        const camEntry = this._cameraEntries.get(panelId);
        if (camEntry) {
            if (typeof document !== 'undefined' && document.pointerLockElement === camEntry.canvas) {
                this._exitCameraPointerLock();
            }
            camEntry.canvas.remove();
            this._cameraEntries.delete(panelId);
        }
        this._pruneUnusedGpuScenes();
    }

    private _ensureCameraEntry(panelId: string): IExperimentalCameraEntry {
        let entry = this._cameraEntries.get(panelId);
        if (entry) {
            return entry;
        }
        const canvas = document.createElement('canvas');
        canvas.className = 'exp-camera-canvas';
        canvas.dataset.panelId = panelId;
        canvas.dataset.testid = 'exp-camera-canvas';

        const camera = new ViewportCamera();
        entry = {
            panelId,
            camera,
            canvas,
            pendingDx: 0,
            pendingDy: 0,
            lastClientX: 0,
            lastClientY: 0,
            virtualPointerLook: false,
            boundSourceId: null,
            boundSceneKey: null,
            dirty: true,
            renderedWidth: 0,
            renderedHeight: 0,
        };

        canvas.addEventListener('contextmenu', (e) => {
            e.preventDefault();
        });

        canvas.addEventListener('mousedown', (e: MouseEvent) => {
            if (!this._isActive) return;
            const curEntry = this._cameraEntries.get(panelId);
            if (!curEntry) return;
            if (curEntry.camera.isCharacterMode()) {
                e.preventDefault();
                this._activeCameraPanelId = panelId;
                curEntry.lastClientX = e.clientX;
                curEntry.lastClientY = e.clientY;
                this._requestCameraPointerLock(panelId);
                curEntry.dirty = true;
                this.syncCameraUI();
                return;
            }
            if (e.button !== 0 && e.button !== 2) return;
            if (e.button === 2) {
                e.preventDefault();
            }
            this._activeCameraPanelId = panelId;
            this._activeCameraDragPanelId = panelId;
            curEntry.lastClientX = e.clientX;
            curEntry.lastClientY = e.clientY;
            curEntry.camera.onMouseDown(e.button);
            curEntry.dirty = true;
            this.syncCameraUI();
        });

        canvas.addEventListener('wheel', (e: WheelEvent) => {
            if (!this._isActive) return;
            e.preventDefault();
            e.stopPropagation();
            const curEntry = this._cameraEntries.get(panelId);
            if (!curEntry) return;
            this._activeCameraPanelId = panelId;
            curEntry.camera.onWheelScroll(e.deltaY);
            curEntry.dirty = true;
            this.syncCameraUI();
        }, { passive: false });

        this._cameraEntries.set(panelId, entry);
        return entry;
    }

    private _requestCameraPointerLock(panelId: string): void {
        if (typeof document === 'undefined' || !this._isActive) {
            return;
        }
        const entry = this._cameraEntries.get(panelId);
        if (!entry || !entry.camera.isCharacterMode()) {
            return;
        }
        if (document.pointerLockElement === entry.canvas) {
            entry.camera.isPointerLookActive = true;
            entry.virtualPointerLook = false;
            return;
        }
        try {
            const res = entry.canvas.requestPointerLock?.() as unknown;
            if (res && typeof (res as Promise<void>).catch === 'function') {
                (res as Promise<void>).catch(() => {
                    if (this._isActive && entry.camera.isCharacterMode()) {
                        entry.virtualPointerLook = true;
                        entry.camera.isPointerLookActive = true;
                        entry.dirty = true;
                        this.syncCameraUI();
                    }
                });
            }
        } catch {
            if (this._isActive && entry.camera.isCharacterMode()) {
                entry.virtualPointerLook = true;
                entry.camera.isPointerLookActive = true;
                entry.dirty = true;
                this.syncCameraUI();
            }
        }
    }

    private _exitCameraPointerLock(): void {
        this._cameraEntries.forEach((entry) => {
            entry.virtualPointerLook = false;
            entry.camera.isPointerLookActive = false;
            entry.pendingDx = 0;
            entry.pendingDy = 0;
        });
        if (typeof document !== 'undefined' && document.pointerLockElement) {
            try {
                document.exitPointerLock?.();
            } catch {
                // Ignore exitPointerLock failures
            }
        }
    }

    private _getWorkspaceMetrics(): { el: HTMLElement; width: number; height: number } {
        const colCanvas = document.getElementById('col-canvas');
        const rect = colCanvas?.getBoundingClientRect();
        const width = Math.max(200, Math.round(rect?.width || window.innerWidth));
        const height = Math.max(150, Math.round(rect?.height || window.innerHeight));
        return {
            el: colCanvas || document.body,
            width,
            height,
        };
    }

    private _ensureMounted(): void {
        if (this._rootEl && this._rootEl.isConnected) {
            return;
        }
        const { el } = this._getWorkspaceMetrics();
        const root = document.createElement('div');
        root.id = 'experimental-workspace';
        root.className = 'exp-workspace';
        el.appendChild(root);
        this._rootEl = root;
    }

    private _restoreCanvasToColCanvas(hidden: boolean): void {
        const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
        const colCanvas = document.getElementById('col-canvas');
        if (!canvas) {
            return;
        }
        if (colCanvas) {
            // Keep #canvas before #toolbar so .toolbar's relative offset (-100vh) does not reserve blank space at the top
            const toolbar = document.getElementById('toolbar');
            if (toolbar && toolbar.parentElement === colCanvas) {
                if (canvas.parentElement !== colCanvas || canvas.nextElementSibling !== toolbar) {
                    colCanvas.insertBefore(canvas, toolbar);
                }
            } else if (canvas.parentElement !== colCanvas) {
                colCanvas.prepend(canvas);
            }
        }
        canvas.classList.toggle('exp-canvas-hidden', hidden);
        canvas.style.position = '';
        canvas.style.left = '';
        canvas.style.top = '';
        canvas.style.width = '';
        canvas.style.height = '';
        canvas.style.display = '';
    }

    private _mountAllCameraCanvases(): void {
        this._restoreCanvasToColCanvas(true);
        const visibleCamIds = this._getVisibleCameraPanelIds();
        if (visibleCamIds.length === 0 || !this._rootEl) {
            this._hooks?.onCloseCameraSettings?.();
            return;
        }
        this._resolveActiveCameraPanelId();

        for (let i = 0; i < visibleCamIds.length; ++i) {
            const camId = visibleCamIds[i];
            const stage = this._rootEl.querySelector<HTMLElement>(`[data-exp-camera-stage="${camId}"]`);
            if (!stage) continue;
            const entry = this._ensureCameraEntry(camId);
            if (entry.canvas.parentElement !== stage) {
                stage.appendChild(entry.canvas);
            }
            entry.dirty = true;
        }
    }

    private _bindGlobalDismiss(): void {
        if (this._outsideClickBound || typeof document === 'undefined') {
            return;
        }
        this._outsideClickBound = true;

        document.addEventListener('mousedown', (e: MouseEvent) => {
            if (!this._isActive) {
                return;
            }
            const target = e.target as HTMLElement | null;
            if (!target) {
                return;
            }

            if (this._isAddMenuOpen && !target.closest('#exp-panel-menu') && !target.closest('#exp-add-panel-btn')) {
                this._isAddMenuOpen = false;
                this._renderActionBarOnly();
            }

            if (
                (this._openAddNodeMenuPanelId !== null || this._openCatalogPanelId !== null) &&
                !target.closest('.exp-nodes-add-anchor')
            ) {
                this._openAddNodeMenuPanelId = null;
                this._openCatalogPanelId = null;
                this._render();
            }
        });

        document.addEventListener('pointerlockchange', () => {
            if (!this._isActive) {
                return;
            }
            const lockedEl = document.pointerLockElement;
            this._cameraEntries.forEach((entry) => {
                const locked = lockedEl === entry.canvas && entry.camera.isCharacterMode();
                if (locked) {
                    entry.camera.isPointerLookActive = true;
                    entry.virtualPointerLook = false;
                    this._activeCameraPanelId = entry.panelId;
                } else if (!entry.virtualPointerLook) {
                    entry.camera.isPointerLookActive = false;
                }
                entry.pendingDx = 0;
                entry.pendingDy = 0;
                entry.dirty = true;
            });
            this.syncCameraUI();
        });

        document.addEventListener('pointerlockerror', () => {
            if (!this._isActive) {
                return;
            }
            const activeId = this._resolveActiveCameraPanelId();
            const entry = activeId ? this._cameraEntries.get(activeId) : undefined;
            if (entry && entry.camera.isCharacterMode()) {
                entry.virtualPointerLook = true;
                entry.camera.isPointerLookActive = true;
                entry.dirty = true;
                this.syncCameraUI();
            }
        });

        window.addEventListener('mousemove', (e: MouseEvent) => {
            if (!this._isActive) {
                return;
            }
            const lockedEl = document.pointerLockElement;
            if (lockedEl) {
                let matched = false;
                this._cameraEntries.forEach((entry) => {
                    if (entry.canvas === lockedEl && entry.camera.isCharacterMode()) {
                        entry.pendingDx += e.movementX || 0;
                        entry.pendingDy += -(e.movementY || 0);
                        entry.dirty = true;
                        matched = true;
                    }
                });
                if (matched) {
                    return;
                }
            }

            const activeId = this._resolveActiveCameraPanelId();
            const activeEntry = activeId ? this._cameraEntries.get(activeId) : undefined;
            if (activeEntry && activeEntry.virtualPointerLook && activeEntry.camera.isCharacterMode()) {
                const dx = Number.isFinite(e.movementX) && e.movementX !== 0 ?
                    e.movementX :
                    (activeEntry.lastClientX ? e.clientX - activeEntry.lastClientX : 0);
                const dy = Number.isFinite(e.movementY) && e.movementY !== 0 ?
                    -e.movementY :
                    (activeEntry.lastClientY ? -(e.clientY - activeEntry.lastClientY) : 0);
                activeEntry.lastClientX = e.clientX;
                activeEntry.lastClientY = e.clientY;
                activeEntry.pendingDx += dx;
                activeEntry.pendingDy += dy;
                activeEntry.dirty = true;
                return;
            }

            if (!this._activeCameraDragPanelId) {
                return;
            }
            const entry = this._cameraEntries.get(this._activeCameraDragPanelId);
            if (!entry) {
                this._activeCameraDragPanelId = null;
                return;
            }
            entry.pendingDx += e.clientX - entry.lastClientX;
            entry.pendingDy += -(e.clientY - entry.lastClientY);
            entry.lastClientX = e.clientX;
            entry.lastClientY = e.clientY;
            entry.dirty = true;
        });

        const releaseCameraDrag = () => {
            if (!this._activeCameraDragPanelId) {
                return;
            }
            const entry = this._cameraEntries.get(this._activeCameraDragPanelId);
            if (entry) {
                entry.camera.onMouseUp();
                entry.dirty = true;
            }
            this._activeCameraDragPanelId = null;
        };

        window.addEventListener('mouseup', releaseCameraDrag);
        window.addEventListener('blur', () => {
            releaseCameraDrag();
            this._exitCameraPointerLock();
            this.syncCameraUI();
        });

        window.addEventListener('keydown', (e: KeyboardEvent) => {
            if (!this._isActive) {
                return;
            }
            if (e.key !== 'Escape') {
                return;
            }
            this._exitCameraPointerLock();
            this.syncCameraUI();
            let changed = false;
            if (this._isAddMenuOpen) {
                this._isAddMenuOpen = false;
                this._renderActionBarOnly();
            }
            if (this._openAddNodeMenuPanelId !== null || this._openCatalogPanelId !== null) {
                this._openAddNodeMenuPanelId = null;
                this._openCatalogPanelId = null;
                changed = true;
            }
            if (this._pendingSocket !== null) {
                this._pendingSocket = null;
                changed = true;
            }
            if (changed) {
                this._render();
            }
        });
    }

    private _getDataTypeFromCategory(type: TExperimentalNodeType): TConcreteNodeDataType | null {
        switch (type) {
            case 'load-mesh':
            case 'export-mesh':
                return 'mesh';
            case 'load-voxels':
            case 'export-voxels':
                return 'voxels';
            case 'load-blocks':
            case 'load-chunks':
            case 'export-blocks':
                return 'blocks';
            default:
                return null;
        }
    }

    private _getVoxeliserLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'ray-based': 'voxelise.components.ray_based',
            'bvh-ray': 'voxelise.components.bvh_ray',
            'bvh-ray-plus-thickness': 'voxelise.components.bvh_ray_plus_thickness',
            'conservative-surface': 'voxelise.components.conservative_surface',
            'solid-fill': 'voxelise.components.solid_fill',
            'hybrid-sat-ray': 'voxelise.components.hybrid_sat_ray',
            'sdf-shell': 'voxelise.components.sdf_shell',
            'supersample-grid': 'voxelise.components.supersample_grid',
            'flood-solid': 'voxelise.components.flood_solid',
            'heightmap-relief': 'voxelise.components.heightmap_relief',
            'ncrb': 'voxelise.components.ncrb',
            'slab-stair': 'voxelise.components.slab_stair',
        };
        return map[id] ?? ('voxelise.components.bvh_ray' as TLocalisedKey);
    }

    private _getVoxelRotateAlgoLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'forward': 'voxel_post.components.algo_forward',
            'nearest': 'voxel_post.components.algo_nearest',
            'trilinear': 'voxel_post.components.algo_trilinear',
            'shear': 'voxel_post.components.algo_shear',
            'sdf': 'voxel_post.components.algo_sdf',
            'rotsprite': 'voxel_post.components.algo_rotsprite',
            'surface-nets': 'voxel_post.components.algo_surface_nets',
        };
        return map[id] ?? ('voxel_post.components.algo_rotsprite' as TLocalisedKey);
    }

    private _getBlockAlgoLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'nearest-color': 'assign.components.nearest_color',
            'color-chart-match': 'assign.components.color_chart_match',
            'ciede2000': 'assign.components.ciede2000',
            'hue-preserve': 'assign.components.hue_preserve',
            'texture-smooth': 'assign.components.texture_smooth',
            'edge-contour': 'assign.components.edge_contour',
            'spatial-coherent': 'assign.components.spatial_coherent',
            'palette-quantized': 'assign.components.palette_quantized',
            'character-statue': 'assign.components.character_statue',
            'dichrome': 'assign.components.dichrome',
            'monochrome': 'assign.components.monochrome_algo',
            'dichrome-dither': 'assign.components.dichrome_dither',
            'polychrome': 'assign.components.polychrome',
            'slab-stair': 'assign.components.slab_stair',
        };
        return map[id] ?? ('assign.components.ciede2000' as TLocalisedKey);
    }

    private _getPalettePresetLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'all': 'assign.components.preset_all',
            'survival-33': 'assign.components.preset_survival_33',
            'colourful': 'assign.components.preset_colourful',
            'greyscale': 'assign.components.preset_greyscale',
            'schematic-friendly': 'assign.components.preset_schematic_friendly',
            'flammable': 'assign.components.preset_flammable',
            'non-flammable': 'assign.components.preset_non_flammable',
            'slab-stair-flammable': 'assign.components.preset_slab_stair_flammable',
            'slab-stair-non-flammable': 'assign.components.preset_slab_stair_non_flammable',
        };
        return map[id] ?? ('assign.components.preset_all' as TLocalisedKey);
    }

    private _getMaterialFilterLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'all': 'assign.components.material_all',
            'smooth-only': 'assign.components.material_smooth_only',
            'architectural': 'assign.components.material_architectural',
            'no-translucent': 'assign.components.material_no_translucent',
            'organic-nature': 'assign.components.material_organic_nature',
        };
        return map[id] ?? ('assign.components.material_all' as TLocalisedKey);
    }

    private _getDitheringLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'off': 'assign.components.off',
            'ordered': 'assign.components.ordered',
            'error-diffusion': 'assign.components.error_diffusion',
            'atkinson': 'assign.components.atkinson',
            'random': 'assign.components.random',
        };
        return map[id] ?? ('assign.components.off' as TLocalisedKey);
    }

    private _getColourStyleLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'none': 'assign.components.style_none',
            'vibrant': 'assign.components.style_vibrant',
            'pastel': 'assign.components.style_pastel',
            'cel-shaded': 'assign.components.style_cel_shaded',
            'warm-vintage': 'assign.components.style_warm_vintage',
            'cool-noir': 'assign.components.style_cool_noir',
            'sepia': 'assign.components.style_sepia',
            'cyberpunk': 'assign.components.style_cyberpunk',
        };
        return map[id] ?? ('assign.components.style_none' as TLocalisedKey);
    }

    private _getMorphModeLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'none': 'voxelise.components.morph_none',
            'close': 'voxelise.components.morph_close',
            'smooth': 'voxelise.components.morph_smooth',
            'bevel': 'voxelise.components.morph_bevel',
            'fill-cavities': 'voxelise.components.morph_fill_cavities',
            'dilate': 'voxelise.components.morph_dilate',
            'erode': 'voxelise.components.morph_erode',
        };
        return map[id] ?? ('voxelise.components.morph_none' as TLocalisedKey);
    }

    private _getMirrorLabelKey(id: string): TLocalisedKey {
        const map: Record<string, TLocalisedKey> = {
            'none': 'voxelise.components.mirror_none',
            'x': 'voxelise.components.mirror_x',
            'z': 'voxelise.components.mirror_z',
            'xz': 'voxelise.components.mirror_xz',
        };
        return map[id] ?? ('voxelise.components.mirror_none' as TLocalisedKey);
    }

    private _getSocketConcreteLabel(type: TConcreteNodeDataType): string {
        switch (type) {
            case 'mesh': return LOC('experimental.socket_mesh');
            case 'voxels': return LOC('experimental.socket_voxels');
            case 'blocks': return LOC('experimental.socket_blocks');
        }
    }

    private _renderBlockDiagramMetricsHTML(node: IExperimentalGraphNode, runtime?: INodeRuntimeState): string {
        const m = runtime?.diagramMetrics;
        if (!m) {
            return `<div class="exp-diagram-empty">${this._escapeHTML(LOC('experimental.diagram_empty'))}</div>`;
        }
        const total = Math.max(1, m.totalBlocks);
        const wExc = (m.excellentCount / total) * 100;
        const wGood = (m.goodCount / total) * 100;
        const wFair = (m.fairCount / total) * 100;
        const wPoor = Math.max(0, 100 - wExc - wGood - wFair);

        const xExc = 0;
        const xGood = wExc * 2.6;
        const xFair = (wExc + wGood) * 2.6;
        const xPoor = (wExc + wGood + wFair) * 2.6;

        const topHTML = m.topBlocks.slice(0, 4).map((b) => `
            <div class="exp-diagram-item">
                <span class="exp-diagram-swatch" style="background: ${b.hexColour};"></span>
                <span class="exp-diagram-name" title="${this._escapeHTML(b.name)}">${this._escapeHTML(b.name.replace(/^minecraft:/, ''))}</span>
                <span class="exp-diagram-val">${b.count} (${b.pct.toFixed(0)}%)</span>
            </div>
        `).join('');

        const worstHTML = m.worstShifts.slice(0, 3).map((s) => `
            <div class="exp-diagram-item">
                <span class="exp-diagram-pair">
                    <span class="exp-diagram-swatch" style="background: ${s.sourceHex};" title="${s.sourceHex}"></span>
                    <span class="exp-diagram-arrow">→</span>
                    <span class="exp-diagram-swatch" style="background: ${s.blockHex};" title="${s.blockHex}"></span>
                </span>
                <span class="exp-diagram-name" title="${this._escapeHTML(s.blockName)}">${this._escapeHTML(s.blockName.replace(/^minecraft:/, ''))}</span>
                <span class="exp-diagram-val is-warn">Δ${s.deltaE00.toFixed(1)}</span>
            </div>
        `).join('');

        return `
            <div class="exp-diagram-card">
                <div class="exp-diagram-kpis">
                    <div class="exp-diagram-kpi">
                        <span class="exp-diagram-kpi-lbl">${this._escapeHTML(LOC('experimental.diagram_matched'))}</span>
                        <span class="exp-diagram-kpi-num">${m.totalBlocks}</span>
                    </div>
                    <div class="exp-diagram-kpi">
                        <span class="exp-diagram-kpi-lbl">${this._escapeHTML(LOC('experimental.diagram_avg_delta'))}</span>
                        <span class="exp-diagram-kpi-num">${m.avgDeltaE00.toFixed(2)}</span>
                    </div>
                    <div class="exp-diagram-kpi">
                        <span class="exp-diagram-kpi-lbl">${this._escapeHTML(LOC('experimental.diagram_max_delta'))}</span>
                        <span class="exp-diagram-kpi-num">${m.maxDeltaE00.toFixed(1)}</span>
                    </div>
                </div>
                <svg class="exp-diagram-bar" viewBox="0 0 260 12" preserveAspectRatio="none" role="img" aria-label="${this._escapeHTML(LOC('experimental.diagram_distribution_aria'))}">
                    <rect x="${xExc}" y="0" width="${(wExc * 2.6).toFixed(2)}" height="12" fill="#10b981"></rect>
                    <rect x="${xGood.toFixed(2)}" y="0" width="${(wGood * 2.6).toFixed(2)}" height="12" fill="#84cc16"></rect>
                    <rect x="${xFair.toFixed(2)}" y="0" width="${(wFair * 2.6).toFixed(2)}" height="12" fill="#f59e0b"></rect>
                    <rect x="${xPoor.toFixed(2)}" y="0" width="${(wPoor * 2.6).toFixed(2)}" height="12" fill="#ef4444"></rect>
                </svg>
                <div class="exp-diagram-legend">
                    <span><i style="background:#10b981"></i>${this._escapeHTML(LOC('experimental.diagram_excellent'))}: ${m.excellentCount}</span>
                    <span><i style="background:#84cc16"></i>${this._escapeHTML(LOC('experimental.diagram_good'))}: ${m.goodCount}</span>
                    <span><i style="background:#f59e0b"></i>${this._escapeHTML(LOC('experimental.diagram_fair'))}: ${m.fairCount}</span>
                    <span><i style="background:#ef4444"></i>${this._escapeHTML(LOC('experimental.diagram_poor'))}: ${m.poorCount}</span>
                </div>
                ${topHTML ? `<div class="exp-diagram-subhead">${this._escapeHTML(LOC('experimental.diagram_top_blocks'))}</div><div class="exp-diagram-list">${topHTML}</div>` : ''}
                ${worstHTML ? `<div class="exp-diagram-subhead">${this._escapeHTML(LOC('experimental.diagram_worst_blocks'))}</div><div class="exp-diagram-list">${worstHTML}</div>` : ''}
            </div>
        `;
    }

    private _buildRuntimeMetaMap(): Map<string, INodeRuntimeMeta> {
        const map = new Map<string, INodeRuntimeMeta>();
        this._runtimeByNodeId.forEach((rt, id) => {
            map.set(id, {
                hasData: Boolean(rt.data),
                version: rt.version,
                kind: rt.kind,
                cacheKey: rt.cacheKey,
            });
        });
        return map;
    }

    private _getProcessNodeStatusInfo(
        graph: IExperimentalNodeGraphState,
        node: IExperimentalGraphNode,
        runtime: INodeRuntimeState | undefined,
    ): { statusClass: string; statusText: string; readiness: INodeRunReadiness; isRunning: boolean } {
        const isRunning = this._runningNodeIds.has(node.id) || Boolean(runtime?.loading);
        const readiness = evaluateNodeRunReadiness(graph, node, this._buildRuntimeMetaMap());

        let statusClass = 'is-empty';
        let statusText: string = LOC('experimental.status_connect_input');
        if (isRunning) {
            statusClass = 'is-loading';
            statusText = LOC('experimental.status_processing');
        } else if (runtime?.error) {
            statusClass = 'is-error';
            statusText = runtime.error;
        } else if (runtime?.data) {
            if (readiness.isStale) {
                statusClass = 'is-stale';
                const prefix = runtime.summary ? `${runtime.summary} · ` : '';
                statusText = `${prefix}${LOC('experimental.status_pending_changes')}`;
            } else {
                statusClass = 'is-ready';
                statusText = runtime.summary || runtime.filename;
            }
        } else if (!readiness.hasConnectedInputs) {
            statusClass = 'is-empty';
            statusText = LOC('experimental.status_connect_input');
        } else if (!readiness.hasReadyUpstreamData) {
            statusClass = 'is-waiting';
            statusText = LOC('experimental.status_waiting_upstream');
        } else {
            statusClass = 'is-waiting';
            statusText = LOC('experimental.status_ready_to_run');
        }

        return { statusClass, statusText, readiness, isRunning };
    }

    private _renderProcessNodeFooterHTML(
        panelId: string,
        node: IExperimentalGraphNode,
        graph: IExperimentalNodeGraphState,
    ): string {
        const runtime = this._runtimeByNodeId.get(node.id);
        const info = this._getProcessNodeStatusInfo(graph, node, runtime);
        const isPending = info.readiness.isStale && !info.isRunning;
        const btnLabel = info.isRunning ? LOC('experimental.status_processing') : LOC('experimental.btn_run');

        return `
            <div class="exp-node-run-row">
                <button
                    type="button"
                    class="exp-node-btn exp-node-run-btn ${isPending ? 'is-pending' : ''}"
                    data-exp-node-run="${node.id}"
                    data-panel-id="${panelId}"
                    ${info.readiness.canRun && !info.isRunning ? '' : 'disabled'}
                >${this._escapeHTML(btnLabel)}</button>
            </div>
            <div class="exp-node-status ${info.statusClass}" title="${this._escapeHTML(info.statusText)}">${this._escapeHTML(info.statusText)}</div>
        `;
    }

    private _renderNodeBodyHTML(
        panelId: string,
        node: IExperimentalGraphNode,
        graph: IExperimentalNodeGraphState,
    ): string {
        const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
        const runtime = this._runtimeByNodeId.get(node.id);

        if (def.category === 'input') {
            let statusClass = 'is-empty';
            let statusText: string = LOC('experimental.status_not_loaded');
            if (runtime?.loading) {
                statusClass = 'is-loading';
                statusText = LOC('experimental.status_loading');
            } else if (runtime?.error) {
                statusClass = 'is-error';
                statusText = runtime.error;
            } else if (runtime?.data) {
                statusClass = 'is-ready';
                statusText = `${runtime.filename} · ${runtime.summary}`;
            }
            return `
                <div class="exp-node-formats">${this._escapeHTML(def.formatsHint ?? '')}</div>
                <div class="exp-node-controls">
                    <button type="button" class="exp-node-btn exp-node-import-btn" data-exp-node-import="${node.id}" data-panel-id="${panelId}">
                        ${this._escapeHTML(LOC('experimental.btn_import'))}
                    </button>
                    <input type="file" class="hide" data-exp-node-file="${node.id}" data-panel-id="${panelId}" accept="${this._escapeHTML(def.importAccept ?? '')}" />
                </div>
                <div class="exp-node-status ${statusClass}" title="${this._escapeHTML(statusText)}">${this._escapeHTML(statusText)}</div>
            `;
        }

        if (node.type === 'voxelise') {
            const s = getNodeSettings<IVoxeliseNodeSettings>(node);
            const algoOpts = ALL_VOXELISER_ALGORITHMS.map((id) =>
                `<option value="${id}" ${s.voxeliser === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getVoxeliserLabelKey(id)))}</option>`,
            ).join('');
            const morphOpts = ALL_MORPH_MODES.map((id) =>
                `<option value="${id}" ${s.morphMode === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getMorphModeLabelKey(id)))}</option>`,
            ).join('');
            const mirrorOpts = ALL_MIRROR_AXES.map((id) =>
                `<option value="${id}" ${s.voxelMirror === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getMirrorLabelKey(id)))}</option>`,
            ).join('');

            return `
                <div class="exp-node-controls exp-node-params">
                    <label class="exp-param-row">
                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_algorithm'))}</span>
                        <select class="exp-node-select" data-exp-param="voxeliser" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                            ${algoOpts}
                        </select>
                    </label>
                    <div class="exp-param-split">
                        <label class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_axis'))}</span>
                            <select class="exp-node-select" data-exp-param="constraintAxis" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                <option value="x" ${s.constraintAxis === 'x' ? 'selected' : ''}>X</option>
                                <option value="y" ${s.constraintAxis === 'y' ? 'selected' : ''}>Y</option>
                                <option value="z" ${s.constraintAxis === 'z' ? 'selected' : ''}>Z</option>
                            </select>
                        </label>
                        <div class="exp-param-row is-grow">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_size'))}</span>
                                <span class="exp-param-val" data-exp-val-for="${node.id}:size">${s.size}</span>
                            </div>
                            <input type="range" class="exp-node-range" min="3" max="512" step="1" value="${s.size}" data-exp-param="size" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    </div>
                    ${s.voxeliser === 'sdf-shell' ? `
                        <div class="exp-param-row">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_surface_radius'))}</span>
                                <span class="exp-param-val" data-exp-val-for="${node.id}:surfaceRadius">${s.surfaceRadius.toFixed(2)}</span>
                            </div>
                            <input type="range" class="exp-node-range" min="0.5" max="2.0" step="0.05" value="${s.surfaceRadius}" data-exp-param="surfaceRadius" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    ` : ''}
                    ${s.voxeliser === 'supersample-grid' ? `
                        <div class="exp-param-row">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_coverage_threshold'))}</span>
                                <span class="exp-param-val" data-exp-val-for="${node.id}:coverageThreshold">${s.coverageThreshold.toFixed(2)}</span>
                            </div>
                            <input type="range" class="exp-node-range" min="0.125" max="0.875" step="0.0625" value="${s.coverageThreshold}" data-exp-param="coverageThreshold" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    ` : ''}
                    <div class="exp-param-checks">
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.enableAmbientOcclusion ? 'checked' : ''} data-exp-param="enableAmbientOcclusion" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_ao'))}</span>
                        </label>
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.useMultisampleColouring ? 'checked' : ''} data-exp-param="useMultisampleColouring" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_multisample'))}</span>
                        </label>
                    </div>
                    <button type="button" class="exp-node-adv-toggle ${s.advancedOpen ? 'is-open' : ''}" data-exp-adv-toggle="${node.id}" data-panel-id="${panelId}">
                        <span>${s.advancedOpen ? '▾' : '▸'} ${this._escapeHTML(LOC('experimental.node_advanced'))}</span>
                    </button>
                    ${s.advancedOpen ? `
                        <div class="exp-node-adv-body">
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_overlap'))}</span>
                                <select class="exp-node-select" data-exp-param="voxelOverlapRule" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    <option value="average" ${s.voxelOverlapRule === 'average' ? 'selected' : ''}>${this._escapeHTML(LOC('voxelise.components.average_recommended'))}</option>
                                    <option value="dominant" ${s.voxelOverlapRule === 'dominant' ? 'selected' : ''}>${this._escapeHTML(LOC('voxelise.components.dominant'))}</option>
                                    <option value="first" ${s.voxelOverlapRule === 'first' ? 'selected' : ''}>${this._escapeHTML(LOC('voxelise.components.first'))}</option>
                                </select>
                            </label>
                            <div class="exp-param-split">
                                <label class="exp-param-check">
                                    <input type="checkbox" ${s.hollow ? 'checked' : ''} data-exp-param="hollow" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    <span>${this._escapeHTML(LOC('experimental.param_hollow'))}</span>
                                </label>
                                ${s.hollow ? `
                                    <label class="exp-param-mini">
                                        <span>${this._escapeHTML(LOC('experimental.param_wall_thickness'))}</span>
                                        <input type="number" class="exp-node-num" min="1" max="4" step="1" value="${s.wallThickness}" data-exp-param="wallThickness" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    </label>
                                ` : ''}
                            </div>
                            <div class="exp-param-split">
                                <label class="exp-param-check">
                                    <input type="checkbox" ${s.removeFloatingIslands ? 'checked' : ''} data-exp-param="removeFloatingIslands" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    <span>${this._escapeHTML(LOC('experimental.param_clean_islands'))}</span>
                                </label>
                                ${s.removeFloatingIslands ? `
                                    <label class="exp-param-mini">
                                        <span>${this._escapeHTML(LOC('experimental.param_min_island_size'))}</span>
                                        <input type="number" class="exp-node-num" min="2" max="64" step="1" value="${s.minIslandSize}" data-exp-param="minIslandSize" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    </label>
                                ` : ''}
                            </div>
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_morph_mode'))}</span>
                                <select class="exp-node-select" data-exp-param="morphMode" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    ${morphOpts}
                                </select>
                            </label>
                            ${s.morphMode !== 'none' ? `
                                <label class="exp-param-split">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_morph_passes'))}</span>
                                    <input type="number" class="exp-node-num" min="1" max="3" step="1" value="${s.morphPasses}" data-exp-param="morphPasses" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                            ` : ''}
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mirror'))}</span>
                                <select class="exp-node-select" data-exp-param="voxelMirror" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    ${mirrorOpts}
                                </select>
                            </label>
                            <div class="exp-param-split">
                                <label class="exp-param-check">
                                    <input type="checkbox" ${s.addBasePlinth ? 'checked' : ''} data-exp-param="addBasePlinth" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    <span>${this._escapeHTML(LOC('experimental.param_plinth'))}</span>
                                </label>
                                ${s.addBasePlinth ? `
                                    <label class="exp-param-mini">
                                        <span>${this._escapeHTML(LOC('experimental.param_plinth_thickness'))}</span>
                                        <input type="number" class="exp-node-num" min="1" max="4" step="1" value="${s.plinthThickness}" data-exp-param="plinthThickness" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    </label>
                                ` : ''}
                            </div>
                        </div>
                    ` : ''}
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'voxel-rotate') {
            const s = getNodeSettings<IVoxelRotateNodeSettings>(node);
            const algoOpts = ALL_VOXEL_ROTATION_ALGORITHMS.map((id) =>
                `<option value="${id}" ${s.algorithm === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getVoxelRotateAlgoLabelKey(id)))}</option>`,
            ).join('');
            return `
                <div class="exp-node-controls exp-node-params">
                    <label class="exp-param-row">
                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_algorithm'))}</span>
                        <select class="exp-node-select" data-exp-param="algorithm" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                            ${algoOpts}
                        </select>
                    </label>
                    ${(['rotX', 'rotY', 'rotZ'] as const).map((axisKey, idx) => {
        const labelKey = idx === 0 ? 'experimental.param_rot_x' : (idx === 1 ? 'experimental.param_rot_y' : 'experimental.param_rot_z');
        const val = s[axisKey];
        return `
                            <div class="exp-param-row">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC(labelKey))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:${axisKey}">${val}°</span>
                                </div>
                                <input type="range" class="exp-node-range" min="-180" max="180" step="1" value="${val}" data-exp-param="${axisKey}" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                        `;
    }).join('')}
                    <div class="exp-param-split">
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.closeHoles ? 'checked' : ''} data-exp-param="closeHoles" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_close_holes'))}</span>
                        </label>
                        <button type="button" class="exp-node-mini-btn" data-exp-rotate-reset="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('voxel_post.reset_button'))}</button>
                    </div>
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'assign-blocks') {
            const s = getNodeSettings<IAssignBlocksNodeSettings>(node);
            const algoOpts = ALL_BLOCK_SELECTION_ALGORITHMS.map((id) =>
                `<option value="${id}" ${s.blockSelectionAlgorithm === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getBlockAlgoLabelKey(id)))}</option>`,
            ).join('');
            const isSlabStairAlgo = s.blockSelectionAlgorithm === 'slab-stair';
            const presetOpts = ALL_PALETTE_PRESETS.map((id) => {
                const disabledAttr = (
                    (isSlabStairAlgo && (id === 'flammable' || id === 'non-flammable')) ||
                    (!isSlabStairAlgo && (id === 'slab-stair-flammable' || id === 'slab-stair-non-flammable'))
                ) ? ' disabled' : '';
                return `<option value="${id}" ${s.palettePreset === id ? 'selected' : ''}${disabledAttr}>${this._escapeHTML(LOC(this._getPalettePresetLabelKey(id)))}</option>`;
            }).join('');
            const dithOpts = ALL_DITHERING_MODES.map((id) =>
                `<option value="${id}" ${s.dithering === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getDitheringLabelKey(id)))}</option>`,
            ).join('');
            const matOpts = ALL_MATERIAL_FILTERS.map((id) =>
                `<option value="${id}" ${s.materialFilter === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getMaterialFilterLabelKey(id)))}</option>`,
            ).join('');
            const styleOpts = ALL_COLOUR_STYLES.map((id) =>
                `<option value="${id}" ${s.colourStyle === id ? 'selected' : ''}>${this._escapeHTML(LOC(this._getColourStyleLabelKey(id)))}</option>`,
            ).join('');
            const isDichrome = s.blockSelectionAlgorithm === 'dichrome';

            return `
                <div class="exp-node-controls exp-node-params">
                    <label class="exp-param-row">
                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_algorithm'))}</span>
                        <select class="exp-node-select" data-exp-param="blockSelectionAlgorithm" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                            ${algoOpts}
                        </select>
                    </label>
                    ${isDichrome ? `
                        <label class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_dark_block'))}</span>
                            <input type="text" class="exp-node-input" value="${this._escapeHTML(s.dichromeDarkBlock)}" data-exp-param="dichromeDarkBlock" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </label>
                        <label class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_light_block'))}</span>
                            <input type="text" class="exp-node-input" value="${this._escapeHTML(s.dichromeLightBlock)}" data-exp-param="dichromeLightBlock" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </label>
                        <div class="exp-param-row">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('assign.components.dichrome_tone_bias'))}</span>
                                <span class="exp-param-val" data-exp-val-for="${node.id}:dichromeToneBias">${s.dichromeToneBias}</span>
                            </div>
                            <input type="range" class="exp-node-range" min="-100" max="100" step="2" value="${s.dichromeToneBias}" data-exp-param="dichromeToneBias" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    ` : `
                        <label class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_palette'))}</span>
                            <select class="exp-node-select" data-exp-param="palettePreset" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                ${presetOpts}
                            </select>
                        </label>
                    `}
                    <div class="exp-param-split">
                        <label class="exp-param-row is-grow">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_dithering'))}</span>
                            <select class="exp-node-select" data-exp-param="dithering" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                ${dithOpts}
                            </select>
                        </label>
                        ${s.dithering !== 'off' ? `
                            <label class="exp-param-mini">
                                <span>${this._escapeHTML(LOC('experimental.param_dithering_mag'))}</span>
                                <input type="number" class="exp-node-num" min="1" max="64" step="1" value="${s.ditheringMagnitude}" data-exp-param="ditheringMagnitude" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </label>
                        ` : ''}
                    </div>
                    <div class="exp-param-row">
                        <div class="exp-param-head">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_colour_accuracy'))}</span>
                            <span class="exp-param-val" data-exp-val-for="${node.id}:colourAccuracy">${s.colourAccuracy}</span>
                        </div>
                        <input type="range" class="exp-node-range" min="1" max="8" step="0.5" value="${s.colourAccuracy}" data-exp-param="colourAccuracy" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                    </div>
                    <div class="exp-param-checks">
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.contextualAveraging ? 'checked' : ''} data-exp-param="contextualAveraging" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_contextual_avg'))}</span>
                        </label>
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.calculateLighting ? 'checked' : ''} data-exp-param="calculateLighting" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_block_lighting'))}</span>
                        </label>
                    </div>
                    ${s.calculateLighting ? `
                        <div class="exp-node-subbox">
                            <div class="exp-param-row">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_threshold'))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:lightThreshold">${s.lightThreshold}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="0" max="14" step="1" value="${s.lightThreshold}" data-exp-param="lightThreshold" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                            <div class="exp-param-split">
                                <label class="exp-param-row is-grow">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_lighting_placement'))}</span>
                                    <select class="exp-node-select" data-exp-param="lightingPlacement" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                        <option value="ordered" ${s.lightingPlacement === 'ordered' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_placement_ordered'))}</option>
                                        <option value="random" ${s.lightingPlacement === 'random' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_placement_random'))}</option>
                                    </select>
                                </label>
                                <label class="exp-param-row is-grow">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_lighting_scope'))}</span>
                                    <select class="exp-node-select" data-exp-param="lightingScope" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                        <option value="darkness" ${s.lightingScope === 'darkness' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_scope_darkness'))}</option>
                                        <option value="all_surface" ${s.lightingScope === 'all_surface' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_scope_all_surface'))}</option>
                                    </select>
                                </label>
                            </div>
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_lighting_block'))}</span>
                                <select class="exp-node-select" data-exp-param="lightingLightBlock" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    <option value="auto" ${s.lightingLightBlock === 'auto' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_light_block_auto'))}</option>
                                    <option value="minecraft:torch" ${s.lightingLightBlock === 'minecraft:torch' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.lighting_light_block_torch'))}</option>
                                    <option value="minecraft:glowstone" ${s.lightingLightBlock === 'minecraft:glowstone' ? 'selected' : ''}>minecraft:glowstone</option>
                                    <option value="minecraft:sea_lantern" ${s.lightingLightBlock === 'minecraft:sea_lantern' ? 'selected' : ''}>minecraft:sea_lantern</option>
                                    <option value="minecraft:shroomlight" ${s.lightingLightBlock === 'minecraft:shroomlight' ? 'selected' : ''}>minecraft:shroomlight</option>
                                </select>
                            </label>
                        </div>
                    ` : ''}
                    <button type="button" class="exp-node-adv-toggle ${s.advancedOpen ? 'is-open' : ''}" data-exp-adv-toggle="${node.id}" data-panel-id="${panelId}">
                        <span>${s.advancedOpen ? '▾' : '▸'} ${this._escapeHTML(LOC('experimental.node_advanced'))}</span>
                    </button>
                    ${s.advancedOpen ? `
                        <div class="exp-node-adv-body">
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_material_filter'))}</span>
                                <select class="exp-node-select" data-exp-param="materialFilter" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    ${matOpts}
                                </select>
                            </label>
                            <div class="exp-param-row">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_smoothness'))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:errorWeight">${s.errorWeight.toFixed(1)}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="0" max="2" step="0.1" value="${s.errorWeight}" data-exp-param="errorWeight" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_colour_style'))}</span>
                                <select class="exp-node-select" data-exp-param="colourStyle" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    ${styleOpts}
                                </select>
                            </label>
                            ${s.colourStyle !== 'none' ? `
                                <div class="exp-param-row">
                                    <div class="exp-param-head">
                                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_colour_style_strength'))}</span>
                                        <span class="exp-param-val" data-exp-val-for="${node.id}:colourStyleStrength">${s.colourStyleStrength.toFixed(2)}</span>
                                    </div>
                                    <input type="range" class="exp-node-range" min="0.25" max="1" step="0.05" value="${s.colourStyleStrength}" data-exp-param="colourStyleStrength" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </div>
                            ` : ''}
                            <div class="exp-param-grid2">
                                <label class="exp-param-mini">
                                    <span>${this._escapeHTML(LOC('experimental.param_brightness'))}</span>
                                    <input type="number" class="exp-node-num" min="-50" max="50" step="2" value="${s.brightnessOffset}" data-exp-param="brightnessOffset" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                                <label class="exp-param-mini">
                                    <span>${this._escapeHTML(LOC('experimental.param_saturation'))}</span>
                                    <input type="number" class="exp-node-num" min="-50" max="50" step="2" value="${s.saturationOffset}" data-exp-param="saturationOffset" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                                <label class="exp-param-mini">
                                    <span>${this._escapeHTML(LOC('experimental.param_contrast'))}</span>
                                    <input type="number" class="exp-node-num" min="-40" max="40" step="2" value="${s.contrastOffset}" data-exp-param="contrastOffset" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                                <label class="exp-param-mini">
                                    <span>${this._escapeHTML(LOC('experimental.param_temperature'))}</span>
                                    <input type="number" class="exp-node-num" min="-40" max="40" step="2" value="${s.temperatureOffset}" data-exp-param="temperatureOffset" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                            </div>
                            <div class="exp-param-split">
                                <label class="exp-param-check">
                                    <input type="checkbox" ${s.blockFilter ? 'checked' : ''} data-exp-param="blockFilter" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    <span>${this._escapeHTML(LOC('experimental.param_block_filter'))}</span>
                                </label>
                                ${s.blockFilter ? `
                                    <label class="exp-param-mini">
                                        <span>${this._escapeHTML(LOC('experimental.param_block_filter_threshold'))}</span>
                                        <input type="number" class="exp-node-num" min="1" max="120" step="1" value="${s.blockFilterThreshold}" data-exp-param="blockFilterThreshold" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                    </label>
                                ` : ''}
                            </div>
                            <div class="exp-param-split">
                                <label class="exp-param-mini">
                                    <span>${this._escapeHTML(LOC('experimental.param_max_blocks'))}</span>
                                    <input type="number" class="exp-node-num" min="0" max="32" step="1" value="${s.maxBlockTypes}" data-exp-param="maxBlockTypes" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                </label>
                                <label class="exp-param-row is-grow">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_fallable'))}</span>
                                    <select class="exp-node-select" data-exp-param="fallable" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                        <option value="replace-falling" ${s.fallable === 'replace-falling' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.replace_falling'))}</option>
                                        <option value="replace-fallable" ${s.fallable === 'replace-fallable' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.replace_fallable'))}</option>
                                        <option value="do-nothing" ${s.fallable === 'do-nothing' ? 'selected' : ''}>${this._escapeHTML(LOC('assign.components.do_nothing'))}</option>
                                    </select>
                                </label>
                            </div>
                        </div>
                    ` : ''}
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'monochrome') {
            const s = getNodeSettings<IMonochromeNodeSettings>(node);
            const resolvedInType = resolveNodeInputDataType(graph, node.id, 'in');
            const customPatterns = loadCustomMonochromePatterns();
            const patternOpts = [
                ...BUILTIN_MONOCHROME_PATTERN_IDS.map((pid) => {
                    const key = `toolbar.monochrome_pattern_${pid}` as TLocalisedKey;
                    return `<option value="${pid}" ${s.patternId === pid ? 'selected' : ''}>${this._escapeHTML(LOC(key))}</option>`;
                }),
                ...customPatterns.map((cp) =>
                    `<option value="${this._escapeHTML(cp.id)}" ${s.patternId === cp.id ? 'selected' : ''}>${this._escapeHTML(cp.name)}</option>`,
                ),
            ].join('');

            return `
                <div class="exp-node-controls exp-node-params">
                    <label class="exp-param-row">
                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_mode'))}</span>
                        <select class="exp-node-select" data-exp-param="mode" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                            <option value="monochrome" ${s.mode === 'monochrome' ? 'selected' : ''}>${this._escapeHTML(LOC('experimental.param_mono_mode_mono'))}</option>
                            <option value="grayscale" ${s.mode === 'grayscale' ? 'selected' : ''}>${this._escapeHTML(LOC('experimental.param_mono_mode_gray'))}</option>
                            <option value="off" ${s.mode === 'off' ? 'selected' : ''}>${this._escapeHTML(LOC('experimental.param_mono_mode_off'))}</option>
                        </select>
                    </label>
                    ${s.mode === 'monochrome' ? `
                        <label class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_pattern'))}</span>
                            <select class="exp-node-select" data-exp-param="patternId" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                ${patternOpts}
                            </select>
                        </label>
                        <div class="exp-param-split">
                            <div class="exp-param-row is-grow">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_scale'))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:scale">${s.scale.toFixed(2)}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="0.25" max="4" step="0.05" value="${s.scale}" data-exp-param="scale" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                            <label class="exp-param-mini">
                                <span>${this._escapeHTML(LOC('experimental.param_mono_projection'))}</span>
                                <select class="exp-node-select" data-exp-param="projection" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                    <option value="auto" ${s.projection === 'auto' ? 'selected' : ''}>${this._escapeHTML(LOC('toolbar.monochrome_proj_auto'))}</option>
                                    <option value="xy" ${s.projection === 'xy' ? 'selected' : ''}>XY</option>
                                    <option value="xz" ${s.projection === 'xz' ? 'selected' : ''}>XZ</option>
                                    <option value="zy" ${s.projection === 'zy' ? 'selected' : ''}>ZY</option>
                                </select>
                            </label>
                        </div>
                        <div class="exp-param-row">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_angle'))}</span>
                                <span class="exp-param-val" data-exp-val-for="${node.id}:rotationDeg">${Math.round(s.rotationDeg)}°</span>
                            </div>
                            <input type="range" class="exp-node-range" min="0" max="360" step="1" value="${s.rotationDeg}" data-exp-param="rotationDeg" data-exp-ptype="int" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    ` : ''}
                    ${s.mode !== 'off' ? `
                        <div class="exp-param-split">
                            <div class="exp-param-row is-grow">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_contrast'))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:contrast">${s.contrast.toFixed(2)}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="0.4" max="2.5" step="0.05" value="${s.contrast}" data-exp-param="contrast" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                            <div class="exp-param-row is-grow">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_brightness'))}</span>
                                    <span class="exp-param-val" data-exp-val-for="${node.id}:brightness">${s.brightness.toFixed(2)}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="-0.5" max="0.5" step="0.02" value="${s.brightness}" data-exp-param="brightness" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                        </div>
                    ` : ''}
                    ${s.mode === 'monochrome' && resolvedInType === 'blocks' ? `
                        <div class="exp-param-grid2">
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_dark_block'))}</span>
                                <input type="text" class="exp-node-input" value="${this._escapeHTML(s.darkBlock)}" data-exp-param="darkBlock" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </label>
                            <label class="exp-param-row">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_mono_light_block'))}</span>
                                <input type="text" class="exp-node-input" value="${this._escapeHTML(s.lightBlock)}" data-exp-param="lightBlock" data-exp-ptype="string" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </label>
                        </div>
                    ` : ''}
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'delight') {
            const s = getNodeSettings<IDelightNodeSettings>(node);
            return `
                <div class="exp-node-controls exp-node-params">
                    <label class="exp-param-check">
                        <input type="checkbox" ${s.enabled ? 'checked' : ''} data-exp-param="enabled" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        <span>${this._escapeHTML(LOC('experimental.param_delight_enable'))}</span>
                    </label>
                    <div class="exp-param-row">
                        <div class="exp-param-head">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_delight_brightness'))}</span>
                            <span class="exp-param-val" data-exp-val-for="${node.id}:brightness">${s.brightness.toFixed(2)}</span>
                        </div>
                        <input type="range" class="exp-node-range" min="-0.75" max="0.75" step="0.05" value="${s.brightness}" data-exp-param="brightness" data-exp-ptype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                    </div>
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'scene-lights') {
            const s = getNodeSettings<ISceneLightsNodeSettings>(node);
            const selected = s.lights.find((l) => l.id === s.selectedLightId) ?? s.lights[0] ?? null;
            const atLimit = s.lights.length >= MAX_SCENE_LIGHTS;

            const lightsListHTML = s.lights.length === 0 ?
                `<div class="exp-lights-empty">${this._escapeHTML(LOC('experimental.param_light_none'))}</div>` :
                `<div class="exp-lights-list">
                    ${s.lights.map((light) => {
        const isSel = selected?.id === light.id;
        return `
                            <div class="exp-light-item ${isSel ? 'is-selected' : ''} ${light.enabled ? '' : 'is-disabled'}" data-exp-light-select="${light.id}" data-node-id="${node.id}" data-panel-id="${panelId}">
                                <input type="checkbox" ${light.enabled ? 'checked' : ''} data-exp-light-toggle="${light.id}" data-node-id="${node.id}" data-panel-id="${panelId}" title="${this._escapeHTML(LOC('experimental.param_light_enabled'))}" />
                                <span class="exp-light-swatch" style="background: ${this._escapeHTML(light.colorHex)};"></span>
                                <span class="exp-light-name">${this._escapeHTML(light.name)}</span>
                                <button type="button" class="exp-light-del" data-exp-light-delete="${light.id}" data-node-id="${node.id}" data-panel-id="${panelId}" aria-label="${this._escapeHTML(LOC('experimental.param_light_remove'))}">×</button>
                            </div>
                        `;
    }).join('')}
                </div>`;

            const inspectorHTML = selected ? `
                <div class="exp-node-subbox">
                    <div class="exp-param-split">
                        <label class="exp-param-row is-grow">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_type'))}</span>
                            <select class="exp-node-select" data-exp-light-prop="type" data-light-id="${selected.id}" data-exp-ltype="string" data-node-id="${node.id}" data-panel-id="${panelId}">
                                <option value="spot" ${selected.type === 'spot' ? 'selected' : ''}>${this._escapeHTML(LOC('lighting.type_spot'))}</option>
                                <option value="point" ${selected.type === 'point' ? 'selected' : ''}>${this._escapeHTML(LOC('lighting.type_point'))}</option>
                                <option value="directional" ${selected.type === 'directional' ? 'selected' : ''}>${this._escapeHTML(LOC('lighting.type_directional'))}</option>
                            </select>
                        </label>
                        <label class="exp-param-mini">
                            <span>${this._escapeHTML(LOC('experimental.param_light_color'))}</span>
                            <input type="color" class="exp-node-color" value="${this._escapeHTML(selected.colorHex)}" data-exp-light-prop="colorHex" data-light-id="${selected.id}" data-exp-ltype="string" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </label>
                    </div>
                    <div class="exp-param-split">
                        <div class="exp-param-row is-grow">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_intensity'))}</span>
                                <span class="exp-param-val" data-exp-lval-for="${node.id}:${selected.id}:intensity">${selected.intensity.toFixed(2)}</span>
                            </div>
                            <input type="range" class="exp-node-range" min="0" max="4" step="0.05" value="${selected.intensity}" data-exp-light-prop="intensity" data-light-id="${selected.id}" data-exp-ltype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                        ${selected.type !== 'directional' ? `
                            <div class="exp-param-row is-grow">
                                <div class="exp-param-head">
                                    <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_range'))}</span>
                                    <span class="exp-param-val" data-exp-lval-for="${node.id}:${selected.id}:range">${selected.range.toFixed(1)}</span>
                                </div>
                                <input type="range" class="exp-node-range" min="0.5" max="12" step="0.2" value="${selected.range}" data-exp-light-prop="range" data-light-id="${selected.id}" data-exp-ltype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                        ` : ''}
                    </div>
                    ${selected.type === 'spot' ? `
                        <div class="exp-param-row">
                            <div class="exp-param-head">
                                <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_cone'))}</span>
                                <span class="exp-param-val" data-exp-lval-for="${node.id}:${selected.id}:spotAngleDeg">${Math.round(selected.spotAngleDeg)}°</span>
                            </div>
                            <input type="range" class="exp-node-range" min="10" max="85" step="1" value="${selected.spotAngleDeg}" data-exp-light-prop="spotAngleDeg" data-light-id="${selected.id}" data-exp-ltype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    ` : ''}
                    <div class="exp-param-row">
                        <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_pos'))}</span>
                        <div class="exp-param-xyz">
                            <input type="number" class="exp-node-num" step="0.1" min="-10" max="10" value="${selected.position.x.toFixed(2)}" data-exp-light-vec="position.x" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <input type="number" class="exp-node-num" step="0.1" min="-10" max="10" value="${selected.position.y.toFixed(2)}" data-exp-light-vec="position.y" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <input type="number" class="exp-node-num" step="0.1" min="-10" max="10" value="${selected.position.z.toFixed(2)}" data-exp-light-vec="position.z" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                        </div>
                    </div>
                    ${selected.type !== 'point' ? `
                        <div class="exp-param-row">
                            <span class="exp-param-label">${this._escapeHTML(LOC('experimental.param_light_rot'))}</span>
                            <div class="exp-param-xyz">
                                <input type="number" class="exp-node-num" step="5" min="-180" max="180" value="${Math.round(selected.rotationDeg.x)}" data-exp-light-vec="rotationDeg.x" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                <input type="number" class="exp-node-num" step="5" min="-180" max="180" value="${Math.round(selected.rotationDeg.y)}" data-exp-light-vec="rotationDeg.y" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                                <input type="number" class="exp-node-num" step="5" min="-180" max="180" value="${Math.round(selected.rotationDeg.z)}" data-exp-light-vec="rotationDeg.z" data-light-id="${selected.id}" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </div>
                        </div>
                    ` : ''}
                    <div class="exp-param-split">
                        <label class="exp-param-check">
                            <input type="checkbox" ${selected.castShadows ? 'checked' : ''} data-exp-light-prop="castShadows" data-light-id="${selected.id}" data-exp-ltype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_light_shadows'))}</span>
                        </label>
                        ${selected.castShadows ? `
                            <label class="exp-param-mini">
                                <span>${this._escapeHTML(LOC('experimental.param_light_shadow_str'))}</span>
                                <input type="number" class="exp-node-num" min="0" max="1" step="0.05" value="${selected.shadowStrength.toFixed(2)}" data-exp-light-prop="shadowStrength" data-light-id="${selected.id}" data-exp-ltype="float" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            </label>
                        ` : ''}
                    </div>
                </div>
            ` : '';

            return `
                <div class="exp-node-controls exp-node-params">
                    <div class="exp-light-toolbar">
                        <button type="button" class="exp-node-mini-btn" ${atLimit ? 'disabled' : ''} data-exp-light-add="spot" data-node-id="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('experimental.param_light_add_spot'))}</button>
                        <button type="button" class="exp-node-mini-btn" ${atLimit ? 'disabled' : ''} data-exp-light-add="point" data-node-id="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('experimental.param_light_add_point'))}</button>
                        <button type="button" class="exp-node-mini-btn" ${atLimit ? 'disabled' : ''} data-exp-light-add="directional" data-node-id="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('experimental.param_light_add_dir'))}</button>
                        <button type="button" class="exp-node-mini-btn" data-exp-light-reset="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('experimental.param_light_reset'))}</button>
                        <button type="button" class="exp-node-mini-btn" ${s.lights.length === 0 ? 'disabled' : ''} data-exp-light-clear="${node.id}" data-panel-id="${panelId}">${this._escapeHTML(LOC('experimental.param_light_clear'))}</button>
                    </div>
                    ${lightsListHTML}
                    ${inspectorHTML}
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'block-diagram') {
            const s = getNodeSettings<IBlockDiagramNodeSettings>(node);
            return `
                <div class="exp-node-controls exp-node-params">
                    <div class="exp-param-checks">
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.contextualAveraging ? 'checked' : ''} data-exp-param="contextualAveraging" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_contextual_avg'))}</span>
                        </label>
                        <label class="exp-param-check">
                            <input type="checkbox" ${s.showHeatmap ? 'checked' : ''} data-exp-param="showHeatmap" data-exp-ptype="bool" data-node-id="${node.id}" data-panel-id="${panelId}" />
                            <span>${this._escapeHTML(LOC('experimental.param_diagram_heatmap'))}</span>
                        </label>
                    </div>
                    <div class="exp-diagram-host" data-exp-diagram-host="${node.id}">
                        ${this._renderBlockDiagramMetricsHTML(node, runtime)}
                    </div>
                </div>
                ${this._renderProcessNodeFooterHTML(panelId, node, graph)}
            `;
        }

        if (node.type === 'viewer') {
            const connected = getConnectedSourceForInput(graph, node.id, 'in');
            let statusClass = 'is-empty';
            let statusText: string = LOC('experimental.status_viewer_empty');
            if (connected) {
                const upstreamRuntime = this._runtimeByNodeId.get(connected.sourceNode.id);
                if (upstreamRuntime?.data) {
                    statusClass = 'is-ready';
                    statusText = `${upstreamRuntime.filename} · ${upstreamRuntime.summary}`;
                } else if (upstreamRuntime?.loading) {
                    statusClass = 'is-loading';
                    statusText = LOC('experimental.status_loading');
                } else if (upstreamRuntime?.error) {
                    statusClass = 'is-error';
                    statusText = upstreamRuntime.error;
                } else {
                    statusClass = 'is-waiting';
                    statusText = LOC('experimental.status_viewer_waiting');
                }
            }
            const openCameras = this._getOpenCameraPanels();
            const hasMatchingCamera = Boolean(
                node.targetCameraPanelId &&
                openCameras.some((cam) => cam.id === node.targetCameraPanelId),
            );
            const selectedCamId = hasMatchingCamera ? (node.targetCameraPanelId ?? '') : '';
            const cameraOptionsHTML = openCameras.length === 0 ?
                `<option value="">${this._escapeHTML(LOC('experimental.viewer_camera_none'))}</option>` :
                [
                    `<option value="" ${!selectedCamId ? 'selected' : ''}>${this._escapeHTML(LOC('experimental.viewer_camera_auto'))}</option>`,
                    ...openCameras.map((cam) => {
                        const isSelected = cam.id === selectedCamId ? 'selected' : '';
                        return `<option value="${this._escapeHTML(cam.id)}" ${isSelected}>${this._escapeHTML(cam.label)}</option>`;
                    }),
                ].join('');

            return `
                <div class="exp-node-camera-row">
                    <label class="exp-node-camera-label" for="exp-viewer-cam-${panelId}-${node.id}">${this._escapeHTML(LOC('experimental.viewer_camera_target'))}</label>
                    <select
                        id="exp-viewer-cam-${panelId}-${node.id}"
                        class="exp-node-select"
                        data-exp-node-camera="${node.id}"
                        data-panel-id="${panelId}"
                        ${openCameras.length === 0 ? 'disabled' : ''}
                    >
                        ${cameraOptionsHTML}
                    </select>
                </div>
                <div class="exp-node-viewer-badge">
                    <span class="exp-node-viewer-icon" aria-hidden="true">${AppIcons.VIEWER_EYE}</span>
                    <span class="exp-node-status ${statusClass}" title="${this._escapeHTML(statusText)}">${this._escapeHTML(statusText)}</span>
                </div>
            `;
        }

        // Output / Export node
        const connected = getConnectedSourceForInput(graph, node.id, 'in');
        const sourceRuntime = connected ? this._runtimeByNodeId.get(connected.sourceNode.id) : undefined;
        const canExport = Boolean(sourceRuntime?.data);
        const activeFormat = node.exportFormat ?? def.defaultExportFormat ?? '';
        const optionsHTML = (def.exportFormats ?? []).map((opt) => {
            const label = LOC(opt.labelKey as TLocalisedKey);
            const selected = opt.value === activeFormat ? 'selected' : '';
            return `<option value="${this._escapeHTML(opt.value)}" ${selected}>${this._escapeHTML(label)}</option>`;
        }).join('');

        const exportMsg = this._exportFeedbackByNodeId.get(node.id);
        let statusClass = 'is-empty';
        let statusText: string = LOC('experimental.status_export_empty');
        if (exportMsg) {
            statusClass = 'is-ready';
            statusText = exportMsg;
        } else if (sourceRuntime?.data) {
            statusClass = 'is-ready';
            statusText = `${sourceRuntime.filename} · ${sourceRuntime.summary}`;
        } else if (connected) {
            statusClass = 'is-waiting';
            statusText = LOC('experimental.status_export_waiting');
        }

        return `
            <div class="exp-node-controls is-export">
                <select class="exp-node-select" data-exp-node-format="${node.id}" data-panel-id="${panelId}" aria-label="${this._escapeHTML(LOC('export.components.exporter'))}">
                    ${optionsHTML}
                </select>
                <button type="button" class="exp-node-btn exp-node-export-btn" data-exp-node-export="${node.id}" data-panel-id="${panelId}" ${canExport ? '' : 'disabled'}>
                    ${this._escapeHTML(LOC('experimental.btn_export'))}
                </button>
            </div>
            <div class="exp-node-status ${statusClass}" title="${this._escapeHTML(statusText)}">${this._escapeHTML(statusText)}</div>
        `;
    }

    private _renderNodeSocketsHTML(
        panelId: string,
        node: IExperimentalGraphNode,
        graph: IExperimentalNodeGraphState,
    ): string {
        const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
        const pending = this._pendingSocket && this._pendingSocket.panelId === panelId ? this._pendingSocket : null;
        const pendingOutAccepted = pending && pending.dir === 'out' ?
            resolveNodeOutputAcceptedTypes(graph, pending.nodeId, pending.socketId) :
            undefined;
        const pendingOutResolved = pending && pending.dir === 'out' ?
            resolveNodeOutputDataType(graph, pending.nodeId, pending.socketId) :
            'any';
        const pendingInSpec = pending && pending.dir === 'in' ?
            EXPERIMENTAL_NODE_DEFINITIONS[graph.nodes.find((n) => n.id === pending.nodeId)?.type ?? 'viewer']?.inputs.find((s) => s.id === pending.socketId) :
            undefined;

        const inputRows = def.inputs.map((spec) => {
            const baseLabel = LOC(spec.labelKey as TLocalisedKey);
            const resolvedType = spec.dataType === 'any' ?
                resolveNodeInputDataType(graph, node.id, spec.id) :
                spec.dataType;
            const isConnected = graph.edges.some((e) => e.toNodeId === node.id && e.toSocketId === spec.id);
            const isPending = Boolean(pending && pending.dir === 'in' && pending.nodeId === node.id && pending.socketId === spec.id);
            const isCompatible = Boolean(
                pending &&
                pending.dir === 'out' &&
                pending.nodeId !== node.id &&
                (pendingOutResolved !== 'any' || spec.dataType === 'any') &&
                isSocketDataTypeCompatible(pendingOutResolved, spec.dataType, pendingOutAccepted, spec.acceptedTypes),
            );
            const displayLabel = spec.dataType === 'any' && resolvedType !== 'any' && isConnected ?
                (node.type === 'viewer' ?
                    `${baseLabel} · ${this._getSocketConcreteLabel(resolvedType)}` :
                    this._getSocketConcreteLabel(resolvedType)) :
                baseLabel;
            return `
                <div class="exp-socket-row is-input">
                    <button
                        type="button"
                        class="exp-socket-dot is-input type-${resolvedType} ${isConnected ? 'is-connected' : ''} ${isPending ? 'is-pending' : ''} ${isCompatible ? 'is-compatible' : ''}"
                        data-exp-socket-dir="in"
                        data-exp-socket-type="${resolvedType}"
                        data-exp-node-id="${node.id}"
                        data-exp-socket-id="${spec.id}"
                        data-exp-panel-id="${panelId}"
                        title="${this._escapeHTML(displayLabel)}"
                        aria-label="${this._escapeHTML(displayLabel)}"
                    ></button>
                    <span class="exp-socket-label" title="${this._escapeHTML(displayLabel)}">${this._escapeHTML(displayLabel)}</span>
                </div>
            `;
        });

        const outputRows = def.outputs.map((spec) => {
            const baseLabel = LOC(spec.labelKey as TLocalisedKey);
            const resolvedType = spec.dataType === 'any' ?
                resolveNodeOutputDataType(graph, node.id, spec.id) :
                spec.dataType;
            const resolvedOutAccepted = resolveNodeOutputAcceptedTypes(graph, node.id, spec.id);
            const isConnected = graph.edges.some((e) => e.fromNodeId === node.id && e.fromSocketId === spec.id);
            const isPending = Boolean(pending && pending.dir === 'out' && pending.nodeId === node.id && pending.socketId === spec.id);
            const isCompatible = Boolean(
                pending &&
                pending.dir === 'in' &&
                pending.nodeId !== node.id &&
                (resolvedType !== 'any' || pendingInSpec?.dataType === 'any') &&
                isSocketDataTypeCompatible(resolvedType, pending.dataType, resolvedOutAccepted, pendingInSpec?.acceptedTypes),
            );
            const displayLabel = spec.dataType === 'any' && resolvedType !== 'any' ?
                `${baseLabel} · ${this._getSocketConcreteLabel(resolvedType)}` :
                baseLabel;
            return `
                <div class="exp-socket-row is-output">
                    <span class="exp-socket-label" title="${this._escapeHTML(displayLabel)}">${this._escapeHTML(displayLabel)}</span>
                    <button
                        type="button"
                        class="exp-socket-dot is-output type-${resolvedType} ${isConnected ? 'is-connected' : ''} ${isPending ? 'is-pending' : ''} ${isCompatible ? 'is-compatible' : ''}"
                        data-exp-socket-dir="out"
                        data-exp-socket-type="${resolvedType}"
                        data-exp-node-id="${node.id}"
                        data-exp-socket-id="${spec.id}"
                        data-exp-panel-id="${panelId}"
                        title="${this._escapeHTML(displayLabel)}"
                        aria-label="${this._escapeHTML(displayLabel)}"
                    ></button>
                </div>
            `;
        });

        const maxRows = Math.max(inputRows.length, outputRows.length);
        if (maxRows === 0) {
            return '';
        }

        const rowsHTML: string[] = [];
        for (let i = 0; i < maxRows; ++i) {
            rowsHTML.push(`
                <div class="exp-socket-pair">
                    <div class="exp-socket-slot is-left">${inputRows[i] ?? ''}</div>
                    <div class="exp-socket-slot is-right">${outputRows[i] ?? ''}</div>
                </div>
            `);
        }

        return `<div class="exp-node-sockets">${rowsHTML.join('')}</div>`;
    }

    private _getPanelBodyHTML(item: IExperimentalPanelItem): string {
        if (item.kind === 'viewport-camera') {
            const panelId = item.id;
            const entry = this._ensureCameraEntry(panelId);
            const isActiveCam = panelId === this._resolveActiveCameraPanelId();
            const isPersp = entry.camera.isPerspective();
            const isOrth = entry.camera.isOrthographic();
            const isChar = entry.camera.isCharacterMode();
            const gridEnabled = Renderer.Get.isGridEnabled();
            const camSettingsOpen = isActiveCam && (this._hooks?.isCameraSettingsOpen() ?? false);

            return `
                <div class="exp-camera-panel" data-exp-camera-panel="${panelId}" data-camera-active="true">
                    <div class="exp-camera-stage" data-exp-camera-stage="${panelId}" data-testid="exp-camera-stage"></div>
                    <div class="exp-camera-controls" role="toolbar" aria-label="${this._escapeHTML(LOC('experimental.camera_controls_label'))}">
                        <div class="exp-topbar-group">
                            <button type="button" ${isActiveCam ? 'id="exp-cam-persp"' : ''} data-exp-cam-action="persp" data-panel-id="${panelId}" class="exp-tool-btn ${isPersp ? 'active' : ''}" aria-pressed="${isPersp}" title="${this._escapeHTML(LOC('toolbar.perspective_camera'))}" aria-label="${this._escapeHTML(LOC('toolbar.perspective_camera'))}">
                                ${AppIcons.PERSPECTIVE}
                            </button>
                            <button type="button" ${isActiveCam ? 'id="exp-cam-orth"' : ''} data-exp-cam-action="orth" data-panel-id="${panelId}" class="exp-tool-btn ${isOrth && !isChar ? 'active' : ''}" aria-pressed="${isOrth && !isChar}" ${isChar ? 'disabled style="display:none;"' : ''} title="${this._escapeHTML(LOC('toolbar.orthographic_camera'))}" aria-label="${this._escapeHTML(LOC('toolbar.orthographic_camera'))}">
                                ${AppIcons.ORTHOGRAPHIC}
                            </button>
                            <button type="button" ${isActiveCam ? 'id="exp-cam-char"' : ''} data-exp-cam-action="charmode" data-panel-id="${panelId}" class="exp-tool-btn ${isChar ? 'active' : ''}" aria-pressed="${isChar}" title="${this._escapeHTML(LOC('toolbar.character_camera'))}" aria-label="${this._escapeHTML(LOC('toolbar.character_camera'))}">
                                ${AppIcons.CHARACTER_CAMERA}
                            </button>
                        </div>
                        <div class="exp-topbar-group">
                            <button type="button" data-exp-cam-action="grid" data-panel-id="${panelId}" class="exp-tool-btn ${isChar || gridEnabled ? 'active' : ''}" aria-pressed="${isChar || gridEnabled}" ${isChar ? 'disabled' : ''} title="${this._escapeHTML(LOC('toolbar.toggle_grid'))}" aria-label="${this._escapeHTML(LOC('toolbar.toggle_grid'))}">
                                ${AppIcons.GRID}
                            </button>
                            <button type="button" data-exp-cam-action="zout" data-panel-id="${panelId}" class="exp-tool-btn" title="${this._escapeHTML(LOC('toolbar.zoom_out'))}" aria-label="${this._escapeHTML(LOC('toolbar.zoom_out'))}">
                                ${AppIcons.MINUS}
                            </button>
                            <button type="button" data-exp-cam-action="zin" data-panel-id="${panelId}" class="exp-tool-btn" title="${this._escapeHTML(LOC('toolbar.zoom_in'))}" aria-label="${this._escapeHTML(LOC('toolbar.zoom_in'))}">
                                ${AppIcons.PLUS}
                            </button>
                            <button type="button" data-exp-cam-action="reset" data-panel-id="${panelId}" class="exp-tool-btn" title="${this._escapeHTML(LOC('toolbar.reset_camera'))}" aria-label="${this._escapeHTML(LOC('toolbar.reset_camera'))}">
                                ${AppIcons.CENTRE}
                            </button>
                            <button type="button" ${isActiveCam ? 'id="exp-camera-settings-btn"' : ''} data-exp-cam-action="settings" data-panel-id="${panelId}" class="exp-tool-btn ${camSettingsOpen ? 'active' : ''}" aria-expanded="${camSettingsOpen}" title="${this._escapeHTML(LOC('toolbar.camera_settings'))}" aria-label="${this._escapeHTML(LOC('toolbar.camera_settings'))}">
                                ${AppIcons.CAMERA_SETTINGS}
                            </button>
                            <button type="button" data-exp-cam-action="buildplan" data-panel-id="${panelId}" class="exp-tool-btn ${this._isExpPlannerOpen ? 'active' : ''}" aria-expanded="${this._isExpPlannerOpen}" title="${this._escapeHTML(LOC('toolbar.toggle_build_planner'))}" aria-label="${this._escapeHTML(LOC('toolbar.toggle_build_planner'))}">
                                ${AppIcons.BUILD_PLAN}
                            </button>
                        </div>
                    </div>
                    ${buildCameraScaleHudHTML(panelId, true)}
                </div>
            `;
        }

        const panelId = item.id;
        const graph = this._getOrCreateGraph(panelId);
        const view = getNodeGraphView(graph);
        const zoomPercent = Math.round(view.zoom * 100);
        const gridStep = Math.max(4, Math.round(20 * view.zoom * 100) / 100);
        const isAddOpen = this._openAddNodeMenuPanelId === panelId;
        const isCatalogOpen = this._openCatalogPanelId === panelId;

        const catalogGroupsHTML = EXPERIMENTAL_CATALOG_GROUPS.map((group) => {
            const itemsHTML = group.types.map((nodeType) => {
                const def = EXPERIMENTAL_NODE_DEFINITIONS[nodeType];
                const outType = def.outputs[0]?.dataType ?? def.inputs[0]?.dataType ?? 'any';
                const dataKind = this._getDataTypeFromCategory(nodeType) ?? (outType === 'any' ? 'any' : outType);
                return `
                    <button
                        type="button"
                        class="exp-nodes-catalog-item"
                        role="menuitem"
                        data-exp-nodes-create="${nodeType}"
                        data-panel-id="${panelId}"
                    >
                        <span class="exp-nodes-catalog-dot type-${dataKind}" aria-hidden="true"></span>
                        <span class="exp-nodes-catalog-label">${this._escapeHTML(LOC(def.titleKey as TLocalisedKey))}</span>
                    </button>
                `;
            }).join('');
            return `
                <div class="exp-nodes-catalog-group">
                    <div class="exp-nodes-catalog-group-title">${this._escapeHTML(LOC(group.labelKey as TLocalisedKey))}</div>
                    ${itemsHTML}
                </div>
            `;
        }).join('');

        const nodesHTML = graph.nodes.map((node) => {
            const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
            const outResolved = def.outputs[0] ?
                resolveNodeOutputDataType(graph, node.id, def.outputs[0].id) :
                'any';
            const dataKind = this._getDataTypeFromCategory(node.type) ?? (outResolved !== 'any' ? outResolved : 'any');
            const cardWidth = def.cardWidth ?? NODE_CARD_WIDTH;
            return `
                <div
                    class="exp-node-card is-${def.category} is-dtype-${dataKind}"
                    data-node-id="${node.id}"
                    data-node-type="${node.type}"
                    data-panel-id="${panelId}"
                    style="left: ${node.x}px; top: ${node.y}px; width: ${cardWidth}px;"
                >
                    <div class="exp-node-header" data-exp-node-drag="${node.id}" data-panel-id="${panelId}">
                        <span class="exp-node-title">${this._escapeHTML(LOC(def.titleKey as TLocalisedKey))}</span>
                        <button
                            type="button"
                            class="exp-node-delete-btn"
                            data-exp-node-delete="${node.id}"
                            data-panel-id="${panelId}"
                            title="${this._escapeHTML(LOC('experimental.node_delete'))}"
                            aria-label="${this._escapeHTML(LOC('experimental.node_delete'))}"
                        >×</button>
                    </div>
                    <div class="exp-node-body">
                        ${this._renderNodeBodyHTML(panelId, node, graph)}
                    </div>
                    ${this._renderNodeSocketsHTML(panelId, node, graph)}
                </div>
            `;
        }).join('');

        const emptyHintHTML = graph.nodes.length === 0 ? `
            <div class="exp-nodes-canvas-hint">
                <div class="exp-nodes-empty-icon" aria-hidden="true">${AppIcons.NODES}</div>
                <div class="exp-nodes-empty-hint">${this._escapeHTML(LOC('experimental.nodes_canvas_hint'))}</div>
            </div>
        ` : '';

        return `
            <div class="exp-nodes-shell" data-panel-kind="nodes" data-panel-id="${panelId}">
                <div class="exp-nodes-topbar">
                    <div class="exp-nodes-add-anchor">
                        <button
                            type="button"
                            class="exp-nodes-add-btn ${isAddOpen ? 'active' : ''}"
                            data-exp-nodes-add="${panelId}"
                            aria-haspopup="menu"
                            aria-expanded="${isAddOpen}"
                        >
                            <span class="exp-nodes-add-plus" aria-hidden="true">+</span>
                            <span>${this._escapeHTML(LOC('experimental.nodes_add_btn'))}</span>
                        </button>
                        <div class="exp-nodes-add-menu ${isAddOpen ? '' : 'hide'}" role="menu">
                            <button
                                type="button"
                                class="exp-nodes-add-option ${isCatalogOpen ? 'active' : ''}"
                                role="menuitem"
                                data-exp-nodes-menu-node="${panelId}"
                            >
                                <span>${this._escapeHTML(LOC('experimental.nodes_menu_node'))}</span>
                                <span class="exp-nodes-add-arrow" aria-hidden="true">▸</span>
                            </button>
                            <div class="exp-nodes-catalog ${isCatalogOpen ? '' : 'hide'}" role="menu" aria-label="${this._escapeHTML(LOC('experimental.nodes_catalog_title'))}">
                                <div class="exp-nodes-catalog-header">${this._escapeHTML(LOC('experimental.nodes_catalog_title'))}</div>
                                ${catalogGroupsHTML}
                            </div>
                        </div>
                    </div>
                    <div class="exp-nodes-zoom-controls" role="group" aria-label="${this._escapeHTML(LOC('experimental.nodes_zoom_reset'))}">
                        <button
                            type="button"
                            class="exp-nodes-zoom-btn"
                            data-exp-nodes-zoom-out="${panelId}"
                            title="${this._escapeHTML(LOC('experimental.nodes_zoom_out'))}"
                            aria-label="${this._escapeHTML(LOC('experimental.nodes_zoom_out'))}"
                            ${view.zoom <= NODE_GRAPH_MIN_ZOOM + 1e-4 ? 'disabled' : ''}
                        >−</button>
                        <button
                            type="button"
                            class="exp-nodes-zoom-reset"
                            data-exp-nodes-zoom-reset="${panelId}"
                            title="${this._escapeHTML(LOC('experimental.nodes_zoom_reset'))}"
                            aria-label="${this._escapeHTML(LOC('experimental.nodes_zoom_reset'))}"
                        >${zoomPercent}%</button>
                        <button
                            type="button"
                            class="exp-nodes-zoom-btn"
                            data-exp-nodes-zoom-in="${panelId}"
                            title="${this._escapeHTML(LOC('experimental.nodes_zoom_in'))}"
                            aria-label="${this._escapeHTML(LOC('experimental.nodes_zoom_in'))}"
                            ${view.zoom >= NODE_GRAPH_MAX_ZOOM - 1e-4 ? 'disabled' : ''}
                        >+</button>
                    </div>
                </div>
                <div
                    class="exp-nodes-stage"
                    data-exp-nodes-stage="${panelId}"
                    style="background-size: ${gridStep}px ${gridStep}px; background-position: ${view.panX}px ${view.panY}px;"
                >
                    ${emptyHintHTML}
                    <div
                        class="exp-nodes-surface"
                        data-exp-nodes-surface="${panelId}"
                        data-zoom="${view.zoom}"
                        style="width: ${NODE_STAGE_MIN_WIDTH}px; height: ${NODE_STAGE_MIN_HEIGHT}px; transform: translate(${view.panX}px, ${view.panY}px) scale(${view.zoom});"
                    >
                        <svg class="exp-nodes-wires" data-exp-nodes-wires="${panelId}" width="${NODE_STAGE_MIN_WIDTH}" height="${NODE_STAGE_MIN_HEIGHT}" viewBox="0 0 ${NODE_STAGE_MIN_WIDTH} ${NODE_STAGE_MIN_HEIGHT}">
                            <g data-exp-wires-layer="${panelId}"></g>
                            <path id="exp-wire-preview-${panelId}" class="exp-wire-preview hide" d=""></path>
                        </svg>
                        ${nodesHTML}
                    </div>
                </div>
            </div>
        `;
    }

    private _getDropLabel(target: TDockDropTarget): string {
        switch (target.mode) {
            case 'center':
                return LOC('experimental.drop_center');
            case 'center-tab':
                return LOC('experimental.drop_center_tab');
            case 'center-split-before':
                return LOC('experimental.drop_center_split_before');
            case 'center-split-after':
                return LOC('experimental.drop_center_split_after');
            case 'tab':
                return LOC('experimental.drop_tab');
            case 'split-before':
                return LOC('experimental.drop_split_before');
            case 'split-after':
                return LOC('experimental.drop_split_after');
            case 'side':
                switch (target.side) {
                    case 'left':
                        return LOC('experimental.drop_side_left');
                    case 'right':
                        return LOC('experimental.drop_side_right');
                    case 'top':
                        return LOC('experimental.drop_side_top');
                    case 'bottom':
                        return LOC('experimental.drop_side_bottom');
                }
        }
    }

    private _getPanelKindIcon(kind: TExperimentalPanelKind): string {
        return kind === 'viewport-camera' ? AppIcons.CAMERA : AppIcons.NODES;
    }

    private _renderActionBarHTML(): string {
        const bar = this._actionBar;
        const isDragging = this._actionBarDrag !== null;
        const isFloating = bar.mode === 'floating' || isDragging;
        const isPinned = bar.pinned && bar.mode === 'edge';
        const effectiveSide = isDragging && this._actionBarDrag?.armedSide ?
            this._actionBarDrag.armedSide :
            bar.side;
        const armedAttr = isDragging && this._actionBarDrag?.armedSide ?
            this._actionBarDrag.armedSide :
            '';

        const posStyle = isDragging && this._actionBarDrag ?
            `left: ${this._actionBarDrag.previewX}px; top: ${this._actionBarDrag.previewY}px;` :
            bar.mode === 'floating' ?
                `left: ${bar.x}px; top: ${bar.y}px;` :
                `--exp-bar-offset: ${bar.edgeOffset};`;

        const modeClass = isFloating ? 'is-floating' : `is-edge is-side-${bar.side}`;
        let menuPosClass = '';
        if (!isDragging) {
            if (bar.mode === 'floating') {
                const { width: wsW, height: wsH } = this._getWorkspaceMetrics();
                if (bar.x < 170) {
                    menuPosClass += ' is-menu-align-left';
                }
                if (bar.y > wsH - 250 || (wsH < 320 && bar.y > wsH * 0.5)) {
                    menuPosClass += ' is-menu-open-up';
                }
                if (bar.x > wsW - 220) {
                    menuPosClass += ' is-menu-align-right';
                }
            } else {
                if ((bar.side === 'top' || bar.side === 'bottom') && bar.edgeOffset < 0.35) {
                    menuPosClass += ' is-menu-align-left';
                }
                if ((bar.side === 'left' || bar.side === 'right') && bar.edgeOffset > 0.65) {
                    menuPosClass += ' is-menu-open-up';
                }
            }
        }
        const pinTitle = LOC(isPinned ? 'experimental.action_bar_unpin' : 'experimental.action_bar_pin');
        const undockTitle = LOC(bar.mode === 'floating' ? 'experimental.action_bar_dock_back' : 'experimental.action_bar_undock');
        const dragTitle = LOC('experimental.action_bar_drag');

        return `
            <aside
                id="exp-actions-bar"
                class="exp-actions-bar ${modeClass}${menuPosClass} ${isPinned ? 'is-pinned' : ''} ${this._isAddMenuOpen ? 'is-menu-open' : ''} ${isDragging ? 'is-dragging' : ''}"
                style="${posStyle}"
                aria-label="${this._escapeHTML(LOC('experimental.action_bar_label'))}"
                data-bar-mode="${bar.mode}"
                data-bar-side="${effectiveSide}"
                data-bar-offset="${bar.edgeOffset}"
                data-bar-armed-side="${armedAttr}"
                data-bar-pinned="${bar.pinned}"
            >
                <div class="exp-actions-bar-tab" aria-hidden="true">
                    <span class="exp-actions-bar-tab-pip"></span>
                </div>
                <div class="exp-actions-bar-body" role="toolbar" aria-label="${this._escapeHTML(LOC('experimental.action_bar_label'))}">
                    <button
                        type="button"
                        id="exp-actionbar-drag-btn"
                        class="exp-bar-icon-btn exp-bar-drag-btn"
                        data-exp-actionbar-drag
                        title="${this._escapeHTML(dragTitle)}"
                        aria-label="${this._escapeHTML(dragTitle)}"
                    >${AppIcons.GRIP}</button>
                    <button
                        type="button"
                        id="exp-actionbar-pin-btn"
                        class="exp-bar-icon-btn ${isPinned ? 'active' : ''}"
                        data-exp-actionbar-pin
                        aria-pressed="${isPinned}"
                        title="${this._escapeHTML(pinTitle)}"
                        aria-label="${this._escapeHTML(pinTitle)}"
                    >${AppIcons.PIN}</button>
                    <button
                        type="button"
                        id="exp-actionbar-undock-btn"
                        class="exp-bar-icon-btn ${bar.mode === 'floating' ? 'active' : ''}"
                        data-exp-actionbar-undock
                        aria-pressed="${bar.mode === 'floating'}"
                        title="${this._escapeHTML(undockTitle)}"
                        aria-label="${this._escapeHTML(undockTitle)}"
                    >${AppIcons.DETACH}</button>
                    <div class="exp-bar-divider" aria-hidden="true"></div>
                    <div class="exp-menu-anchor">
                        <button type="button" id="exp-add-panel-btn" class="exp-action-btn ${this._isAddMenuOpen ? 'active' : ''}" aria-haspopup="menu" aria-expanded="${this._isAddMenuOpen}" title="${this._escapeHTML(LOC('experimental.add_panel_tooltip'))}">
                            <span class="exp-action-icon" aria-hidden="true">${AppIcons.PANELS_ADD}</span>
                            <span class="exp-action-label">${this._escapeHTML(LOC('experimental.add_panel_button'))}</span>
                        </button>
                        <div class="exp-panel-menu ${this._isAddMenuOpen ? '' : 'hide'}" id="exp-panel-menu" role="menu" aria-label="${this._escapeHTML(LOC('experimental.menu_title'))}">
                            <div class="exp-panel-menu-header">${this._escapeHTML(LOC('experimental.menu_title'))}</div>
                            <button type="button" class="exp-panel-menu-item" role="menuitem" data-exp-add-panel="nodes">
                                <span class="exp-panel-menu-icon" aria-hidden="true">${AppIcons.NODES}</span>
                                <span class="exp-panel-menu-copy">
                                    <span class="exp-panel-menu-name">${this._escapeHTML(LOC('experimental.panel_nodes'))}</span>
                                    <span class="exp-panel-menu-desc">${this._escapeHTML(LOC('experimental.panel_nodes_desc'))}</span>
                                </span>
                            </button>
                            <button type="button" class="exp-panel-menu-item" role="menuitem" data-exp-add-panel="viewport-camera">
                                <span class="exp-panel-menu-icon" aria-hidden="true">${AppIcons.CAMERA}</span>
                                <span class="exp-panel-menu-copy">
                                    <span class="exp-panel-menu-name">${this._escapeHTML(LOC('experimental.panel_camera'))}</span>
                                    <span class="exp-panel-menu-desc">${this._escapeHTML(LOC('experimental.panel_camera_desc'))}</span>
                                </span>
                            </button>
                        </div>
                    </div>
                    <button type="button" id="exp-exit-btn" class="exp-action-btn exp-exit-btn" title="${this._escapeHTML(LOC('experimental.leave_tooltip'))}">
                        <span class="exp-action-icon" aria-hidden="true">${AppIcons.EXIT}</span>
                        <span class="exp-action-label">${this._escapeHTML(LOC('experimental.leave_button'))}</span>
                    </button>
                </div>
            </aside>
        `;
    }

    private _renderActionBarDropGuidesHTML(): string {
        if (!this._actionBarDrag) {
            return '';
        }
        const drag = this._actionBarDrag;
        const sides: TDockSide[] = ['top', 'bottom', 'left', 'right'];
        const zonesHTML = sides.map((side) => {
            const isContact = drag.contactSide === side;
            const isArmed = drag.armedSide === side;
            const isDwelling = isContact && !isArmed;
            const classes = [
                'exp-bar-edge-zone',
                `exp-bar-edge-${side}`,
                isDwelling ? 'is-dwelling' : '',
                isArmed ? 'is-hovered is-armed' : '',
            ].filter(Boolean).join(' ');
            const hintText = isArmed ?
                this._getDropLabel({ side, mode: 'side' }) :
                isDwelling ?
                    LOC('experimental.action_bar_hold_to_dock') :
                    '';
            return `<div class="${classes}" data-bar-edge="${side}"><span class="exp-bar-edge-hint">${this._escapeHTML(hintText)}</span></div>`;
        }).join('');

        return `
            <div class="exp-actionbar-drop-overlay" id="exp-actionbar-drop-overlay">
                ${zonesHTML}
            </div>
        `;
    }

    private _renderActionBarOnly(): void {
        if (!this._rootEl) return;
        const existing = this._rootEl.querySelector('#exp-actions-bar');
        if (existing) {
            existing.outerHTML = this._renderActionBarHTML();
            this._wireActionBarEvents();
        }
    }

    private _renderSlotHTML(
        slot: IDockSlot,
        slotRect: IWorkspaceRect,
        locationClass: string,
        extraAttrs: string,
    ): string {
        const activeTab = slot.tabs.find((t) => t.id === slot.activeTabId) ?? slot.tabs[0];
        const tabsHTML = slot.tabs.map((tab) => {
            const isActiveTab = tab.id === activeTab.id;
            return `
                <div class="exp-tab ${isActiveTab ? 'active' : ''}" data-slot-id="${slot.id}" data-tab-id="${tab.id}" role="tab" aria-selected="${isActiveTab}">
                    <button type="button" class="exp-tab-label-btn" data-exp-select-tab="${tab.id}" data-slot-id="${slot.id}" title="${this._escapeHTML(LOC('experimental.undock_drag_hint'))}">
                        <span class="exp-tab-icon" aria-hidden="true">${this._getPanelKindIcon(tab.kind)}</span>
                        <span class="exp-tab-title">${this._escapeHTML(tab.title)}</span>
                    </button>
                    <button type="button" class="exp-close-btn exp-tab-close-btn" data-exp-close-panel="${tab.id}" title="${this._escapeHTML(LOC('experimental.close_panel'))}" aria-label="${this._escapeHTML(LOC('experimental.close_panel'))}">×</button>
                </div>
            `;
        }).join('');

        const bodyClass = activeTab.kind === 'nodes' ?
            'exp-slot-body-nodes' :
            activeTab.kind === 'viewport-camera' ?
                'exp-slot-body-camera' :
                '';

        return `
            <section class="exp-slot ${locationClass}" data-slot-id="${slot.id}" ${extraAttrs} style="left: ${slotRect.x}px; top: ${slotRect.y}px; width: ${slotRect.width}px; height: ${slotRect.height}px;">
                <div class="exp-slot-header">
                    <div class="exp-slot-tabs" role="tablist">${tabsHTML}</div>
                    <div class="exp-header-tools">
                        <button type="button" class="exp-drag-handle" data-exp-undock-drag="${activeTab.id}" title="${this._escapeHTML(LOC('experimental.undock_drag_hint'))}" aria-label="${this._escapeHTML(LOC('experimental.undock_drag_hint'))}">
                            ${AppIcons.GRIP}
                        </button>
                    </div>
                </div>
                <div class="exp-slot-body ${bodyClass}">
                    ${this._getPanelBodyHTML(activeTab)}
                </div>
            </section>
        `;
    }

    private _renderDockedSidesHTML(layout: IComputedDockLayout): string {
        const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
        const chunks: string[] = [];

        for (const side of sides) {
            const sideRect = layout.sideRects[side];
            const slots = this._state.sides[side].slots;
            if (!sideRect || slots.length === 0) {
                continue;
            }
            const horizontal = side === 'top' || side === 'bottom';

            for (let i = 0; i < slots.length; ++i) {
                const slot = slots[i];
                const slotRect = layout.slotRects[slot.id];
                if (!slotRect) continue;

                chunks.push(this._renderSlotHTML(slot, slotRect, `exp-docked-slot exp-side-${side}`, `data-side="${side}"`));

                if (i < slots.length - 1) {
                    const resizerStyle = horizontal ?
                        `left: ${slotRect.x + slotRect.width - 3}px; top: ${slotRect.y}px; width: 6px; height: ${slotRect.height}px;` :
                        `left: ${slotRect.x}px; top: ${slotRect.y + slotRect.height - 3}px; width: ${slotRect.width}px; height: 6px;`;
                    chunks.push(`
                        <div class="exp-split-resizer ${horizontal ? 'is-col' : 'is-row'}" data-exp-split-side="${side}" data-exp-split-index="${i}" style="${resizerStyle}"></div>
                    `);
                }
            }

            let resizerStyle = '';
            if (side === 'left') {
                resizerStyle = `left: ${sideRect.x + sideRect.width - 3}px; top: ${sideRect.y}px; width: 6px; height: ${sideRect.height}px;`;
            } else if (side === 'right') {
                resizerStyle = `left: ${sideRect.x - 3}px; top: ${sideRect.y}px; width: 6px; height: ${sideRect.height}px;`;
            } else if (side === 'top') {
                resizerStyle = `left: ${sideRect.x}px; top: ${sideRect.y + sideRect.height - 3}px; width: ${sideRect.width}px; height: 6px;`;
            } else {
                resizerStyle = `left: ${sideRect.x}px; top: ${sideRect.y - 3}px; width: ${sideRect.width}px; height: 6px;`;
            }
            chunks.push(`
                <div class="exp-side-resizer exp-resizer-${side}" data-exp-resize-side="${side}" style="${resizerStyle}"></div>
            `);
        }

        return chunks.join('');
    }

    private _renderDockedCenterHTML(layout: IComputedDockLayout): string {
        const slots = this._state.center;
        if (slots.length === 0) {
            return '';
        }
        const chunks: string[] = [];
        for (let i = 0; i < slots.length; ++i) {
            const slot = slots[i];
            const slotRect = layout.slotRects[slot.id];
            if (!slotRect) continue;

            chunks.push(this._renderSlotHTML(slot, slotRect, 'exp-docked-slot exp-center-slot', 'data-center-slot="1"'));

            if (i < slots.length - 1) {
                const resizerStyle = `left: ${slotRect.x + slotRect.width - 3}px; top: ${slotRect.y}px; width: 6px; height: ${slotRect.height}px;`;
                chunks.push(`
                    <div class="exp-split-resizer is-col" data-exp-center-split-index="${i}" style="${resizerStyle}"></div>
                `);
            }
        }
        return chunks.join('');
    }

    private _renderCornerHandlesHTML(layout: IComputedDockLayout): string {
        return layout.cornerHandles.map((h) => {
            const label = LOC('experimental.corner_swap_tooltip');
            return `
                <button
                    type="button"
                    class="exp-corner-btn"
                    data-exp-corner="${h.corner}"
                    data-active-side="${h.activeSide}"
                    style="left: ${h.x}px; top: ${h.y}px;"
                    title="${this._escapeHTML(label)}"
                    aria-label="${this._escapeHTML(label)}"
                >
                    ${AppIcons.CORNER_SWAP}
                </button>
            `;
        }).join('');
    }

    private _renderFloatingPanelsHTML(): string {
        return this._state.floating.map((panel, index) => {
            const zIndex = 40 + index;
            const isDraggingThis = this._activeDrag?.panelId === panel.item.id;
            const bodyClass = panel.item.kind === 'nodes' ?
                'exp-slot-body-nodes' :
                panel.item.kind === 'viewport-camera' ?
                    'exp-slot-body-camera' :
                    '';
            return `
                <section
                    class="exp-floating-panel ${isDraggingThis ? 'is-dragging' : ''}"
                    data-floating-id="${panel.item.id}"
                    style="left: ${panel.x}px; top: ${panel.y}px; width: ${panel.width}px; height: ${panel.height}px; z-index: ${zIndex};"
                >
                    <div class="exp-slot-header exp-floating-header" data-exp-float-drag="${panel.item.id}">
                        <div class="exp-floating-title-wrap">
                            <span class="exp-drag-handle is-inline" aria-hidden="true">${AppIcons.GRIP}</span>
                            <span class="exp-tab-icon" aria-hidden="true">${this._getPanelKindIcon(panel.item.kind)}</span>
                            <span class="exp-floating-title">${this._escapeHTML(panel.item.title)}</span>
                        </div>
                        <button type="button" class="exp-close-btn" data-exp-close-panel="${panel.item.id}" title="${this._escapeHTML(LOC('experimental.close_panel'))}" aria-label="${this._escapeHTML(LOC('experimental.close_panel'))}">×</button>
                    </div>
                    <div class="exp-slot-body ${bodyClass}">
                        ${this._getPanelBodyHTML(panel.item)}
                    </div>
                    <div class="exp-resize-handle exp-resize-n" data-exp-float-resize="n" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-s" data-exp-float-resize="s" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-e" data-exp-float-resize="e" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-w" data-exp-float-resize="w" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-nw" data-exp-float-resize="nw" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-ne" data-exp-float-resize="ne" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-sw" data-exp-float-resize="sw" data-panel-id="${panel.item.id}"></div>
                    <div class="exp-resize-handle exp-resize-se" data-exp-float-resize="se" data-panel-id="${panel.item.id}"></div>
                </section>
            `;
        }).join('');
    }

    private _renderDropGuidesHTML(layout: IComputedDockLayout, width: number, height: number): string {
        if (!this._activeDrag) {
            return '';
        }
        const emptyEdgeGuides = (['left', 'right', 'top', 'bottom'] as TDockSide[])
            .map((side) => {
                const guide = getEdgeDropGuideRect(this._state, layout, side, width, height);
                if (!guide) return '';
                return `<div class="exp-edge-guide exp-edge-guide-${side}" style="left: ${guide.x}px; top: ${guide.y}px; width: ${guide.width}px; height: ${guide.height}px;"></div>`;
            })
            .join('');

        let centerGuideHTML = '';
        if (this._state.center.length === 0) {
            const centerGuide = getCenterDropGuideRect(layout.viewport);
            if (centerGuide) {
                centerGuideHTML = `
                    <div class="exp-center-guide" style="left: ${centerGuide.x}px; top: ${centerGuide.y}px; width: ${centerGuide.width}px; height: ${centerGuide.height}px;">
                        <span class="exp-center-guide-label">${this._escapeHTML(LOC('experimental.guide_center'))}</span>
                    </div>
                `;
            }
        }

        let previewHTML = '';
        const armedTarget = this._activeDrag.armedTarget;
        const armedRect = this._activeDrag.armedPreviewRect;
        const candTarget = this._activeDrag.candidateTarget;
        const candRect = this._activeDrag.candidatePreviewRect;
        if (armedTarget && armedRect) {
            const label = this._getDropLabel(armedTarget);
            previewHTML = `
                <div class="exp-drop-preview is-armed" id="exp-drop-preview" data-drop-armed="1" style="left: ${armedRect.x}px; top: ${armedRect.y}px; width: ${armedRect.width}px; height: ${armedRect.height}px;">
                    <span class="exp-drop-preview-badge">${this._escapeHTML(label)}</span>
                </div>
            `;
        } else if (candTarget && candRect) {
            const label = `${LOC('experimental.panel_hold_to_dock')} — ${this._getDropLabel(candTarget)}`;
            previewHTML = `
                <div class="exp-drop-preview is-dwelling" id="exp-drop-preview" data-drop-armed="0" style="left: ${candRect.x}px; top: ${candRect.y}px; width: ${candRect.width}px; height: ${candRect.height}px;">
                    <span class="exp-drop-preview-badge">${this._escapeHTML(label)}</span>
                </div>
            `;
        }

        return `
            <div class="exp-drop-overlay" id="exp-drop-overlay">
                ${emptyEdgeGuides}
                ${centerGuideHTML}
                ${previewHTML}
            </div>
        `;
    }

    private _saveStageScrollPositions(): Map<string, { left: number; top: number }> {
        const scrollMap = new Map<string, { left: number; top: number }>();
        if (!this._rootEl) {
            return scrollMap;
        }
        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-nodes-stage]').forEach((stage) => {
            const id = stage.dataset.expNodesStage;
            if (id) {
                scrollMap.set(id, { left: stage.scrollLeft, top: stage.scrollTop });
            }
        });
        return scrollMap;
    }

    private _restoreStageScrollPositions(scrollMap: Map<string, { left: number; top: number }>): void {
        if (!this._rootEl || scrollMap.size === 0) {
            return;
        }
        scrollMap.forEach((pos, panelId) => {
            const stage = this._rootEl?.querySelector<HTMLElement>(`[data-exp-nodes-stage="${panelId}"]`);
            if (stage) {
                stage.scrollLeft = pos.left;
                stage.scrollTop = pos.top;
            }
        });
    }

    private _render(): void {
        if (!this._isActive || !this._rootEl) {
            return;
        }
        const scrollMap = this._saveStageScrollPositions();
        this._cameraEntries.forEach((entry) => {
            entry.canvas.remove();
        });
        this._restoreCanvasToColCanvas(true);

        const { width, height } = this._getWorkspaceMetrics();
        const layout = computeDockLayout(this._state, width, height);

        this._rootEl.classList.toggle('is-dragging-panel', Boolean(this._activeDrag));
        this._rootEl.innerHTML = `
            ${this._renderDockedCenterHTML(layout)}
            ${this._renderDockedSidesHTML(layout)}
            ${this._renderCornerHandlesHTML(layout)}
            ${this._renderDropGuidesHTML(layout, width, height)}
            ${this._renderFloatingPanelsHTML()}
            ${this._renderActionBarDropGuidesHTML()}
            ${this._renderActionBarHTML()}
            ${this._renderExpBuildPlannerPopoverHTML()}
        `;

        this._mountAllCameraCanvases();
        this._restoreStageScrollPositions(scrollMap);
        this._wireEvents();
        this._wireExpBuildPlannerPopover();
        this._syncAllPanelWiresDOM();
        this.syncCameraUI();
        this._hooks?.onLayoutChanged();
    }

    private _resolveExpBlockMeshSource(preferredPanelId?: string | null): {
        key: string;
        nodeId: string;
        panelId: string | null;
        records: IBuildBlockRecord[];
        colourLookup: Map<string, string>;
        structureName: string;
    } | null {
        let targetRuntime: INodeRuntimeState | undefined;
        let targetNodeId: string | undefined;

        const camId = preferredPanelId ?? this._resolveActiveCameraPanelId();
        if (camId) {
            const entry = this._cameraEntries.get(camId);
            if (entry?.boundSourceId) {
                const rt = this._runtimeByNodeId.get(entry.boundSourceId);
                if (rt?.kind === 'blocks' && rt.data instanceof BlockMesh) {
                    targetRuntime = rt;
                    targetNodeId = entry.boundSourceId;
                }
            }
        }

        if (!targetRuntime) {
            this._runtimeByNodeId.forEach((rt, nodeId) => {
                if (!targetRuntime && rt.kind === 'blocks' && rt.data instanceof BlockMesh) {
                    targetRuntime = rt;
                    targetNodeId = nodeId;
                }
            });
        }

        if (!targetRuntime || !(targetRuntime.data instanceof BlockMesh) || !targetNodeId) {
            return null;
        }

        const blockMesh = targetRuntime.data;
        const rawBlocks = blockMesh.getBlocks();
        if (rawBlocks.length === 0) {
            return null;
        }

        const records: IBuildBlockRecord[] = [];
        const colourLookup = new Map<string, string>();
        for (let i = 0; i < rawBlocks.length; ++i) {
            const b = rawBlocks[i];
            const name = b.blockInfo.name;
            records.push({
                x: Math.round(b.voxel.position.x),
                y: Math.round(b.voxel.position.y),
                z: Math.round(b.voxel.position.z),
                blockName: name,
            });
            if (!colourLookup.has(name) && b.blockInfo.colour) {
                colourLookup.set(name, RGBAUtil.toHexString(b.blockInfo.colour));
            }
        }

        return {
            key: `${targetNodeId}:${targetRuntime.version}`,
            nodeId: targetNodeId,
            panelId: camId,
            records,
            colourLookup,
            structureName: this._sanitizeExportBaseName(targetRuntime.filename),
        };
    }

    private _handleExpSelectStage(
        sourceKey: string,
        sourceNodeId: string,
        preferredPanelId: string | null,
        trip: IBuildTripPlan | null,
        plan: IBuildPlanSummary | null,
    ): void {
        if (!trip || !plan) {
            this._cameraEntries.forEach((camEntry) => {
                if (camEntry.boundSourceId === sourceNodeId) {
                    const camScene = this._getOrBuildGpuScene(camEntry.boundSceneKey);
                    Renderer.Get.syncExperimentalBlockStageMap(camScene, null);
                    camEntry.dirty = true;
                }
            });
            if (this._activeExpStagePreview) {
                this._activeExpStagePreview = null;
                this._markVisibleCamerasDirty();
            }
            return;
        }

        let targetEntry = preferredPanelId ? this._cameraEntries.get(preferredPanelId) : undefined;
        if (!targetEntry || targetEntry.boundSourceId !== sourceNodeId) {
            const activeId = this._resolveActiveCameraPanelId();
            const activeEntry = activeId ? this._cameraEntries.get(activeId) : undefined;
            if (activeEntry && activeEntry.boundSourceId === sourceNodeId) {
                targetEntry = activeEntry;
            } else {
                this._cameraEntries.forEach((candidate) => {
                    if (candidate.boundSourceId === sourceNodeId) {
                        targetEntry = candidate;
                    }
                });
            }
        }

        const gpuScene = targetEntry ? this._getOrBuildGpuScene(targetEntry.boundSceneKey) : null;
        const gridOffset = gpuScene?.kind === 'blocks' ?
            { x: gpuScene.gridOffset[0], y: gpuScene.gridOffset[1], z: gpuScene.gridOffset[2] } :
            { x: 0, y: 0.5, z: 0 };
        const voxelSize = gpuScene?.kind === 'blocks' ? gpuScene.voxelSize : Renderer.Get.getVoxelSize();
        const focus = computeBuildStageFocus(plan, trip.iteration, gridOffset, voxelSize);
        if (!focus) {
            this._activeExpStagePreview = null;
            this._markVisibleCamerasDirty();
            return;
        }

        const stageMap = getModelBlockStageMap(plan);
        this._activeExpStagePreview = {
            sourceKey,
            sourceNodeId,
            preview: {
                activeStage: trip.iteration,
                maxVisibleY: focus.maxVisibleY,
                highlightMinY: focus.highlightMinY,
                highlightMaxY: focus.highlightMaxY,
            },
        };

        this._cameraEntries.forEach((camEntry) => {
            if (camEntry.boundSourceId === sourceNodeId) {
                const camScene = this._getOrBuildGpuScene(camEntry.boundSceneKey);
                Renderer.Get.syncExperimentalBlockStageMap(camScene, stageMap);
                camEntry.dirty = true;
            }
        });

        if (targetEntry) {
            targetEntry.camera.focusWorldBounds(
                focus.center,
                focus.halfExtents,
                voxelSize,
                gpuScene?.kind === 'blocks' ? gpuScene.collider : null,
            );
            targetEntry.dirty = true;
        }
    }

    private _handleExpSelectStageBlocks(
        sourceNodeId: string,
        iteration: number | null,
        blockNames: string[],
    ): void {
        if (!this._activeExpStagePreview || this._activeExpStagePreview.sourceNodeId !== sourceNodeId) {
            return;
        }
        const activeIter = this._activeExpStagePreview.preview.activeStage ?? 0;
        if (iteration !== null && iteration === activeIter && blockNames.length > 0) {
            this._activeExpStagePreview.preview.selectedBlockNames = blockNames.slice();
        } else {
            this._activeExpStagePreview.preview.selectedBlockNames = undefined;
        }
        this._markVisibleCamerasDirty();
    }

    private _renderExpBuildPlannerPopoverHTML(): string {
        const source = this._resolveExpBlockMeshSource();
        const isOpen = this._isExpPlannerOpen && source !== null;
        const posStyle = this._expPlannerPos ?
            `style="left: ${this._expPlannerPos.x}px; top: ${this._expPlannerPos.y}px; right: auto;"` :
            'style="top: 64px; right: 20px;"';
        return `
            <div id="exp-build-planner-popover" class="camera-settings-popover preview-panel-popover is-planner-tab ${isOpen ? '' : 'hide'}" ${posStyle}>
                <div class="camera-settings-header" id="exp-build-planner-header">
                    <span class="camera-settings-title">${this._escapeHTML(LOC('toolbar.toggle_build_planner'))}</span>
                    <button type="button" class="camera-settings-close-btn" id="exp-build-planner-close" title="${this._escapeHTML(LOC('misc.close'))}" aria-label="${this._escapeHTML(LOC('misc.close'))}">×</button>
                </div>
                <div class="camera-settings-body preview-panel-body" id="exp-build-planner-host"></div>
            </div>
        `;
    }

    private _wireExpBuildPlannerPopover(): void {
        if (!this._rootEl) return;
        const panel = this._rootEl.querySelector<HTMLElement>('#exp-build-planner-popover');
        const header = this._rootEl.querySelector<HTMLElement>('#exp-build-planner-header');
        const closeBtn = this._rootEl.querySelector<HTMLElement>('#exp-build-planner-close');
        const host = this._rootEl.querySelector<HTMLElement>('#exp-build-planner-host');

        if (!panel || !host) {
            return;
        }

        const source = this._resolveExpBlockMeshSource();
        if (this._isExpPlannerOpen && source) {
            if (this._lastExpPlannerKey !== source.key) {
                this._lastExpPlannerKey = source.key;
                this._activeExpStagePreview = null;
                this._expPlannerView.setSource({
                    records: source.records,
                    colourLookup: source.colourLookup,
                    structureName: source.structureName,
                    enabled: true,
                    onSelectStage: (trip, plan) => {
                        this._handleExpSelectStage(source.key, source.nodeId, source.panelId, trip, plan);
                    },
                    onSelectStageBlocks: (iteration, blockNames) => {
                        this._handleExpSelectStageBlocks(source.nodeId, iteration, blockNames);
                    },
                });
            }
            this._expPlannerView.mount(host);
        } else {
            this._expPlannerView.mount(null);
            panel.classList.add('hide');
        }

        panel.addEventListener('mousedown', (e) => e.stopPropagation());
        closeBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._isExpPlannerOpen = false;
            panel.classList.add('hide');
            this.syncCameraUI();
        });

        header?.addEventListener('mousedown', (e: MouseEvent) => {
            if ((e.target as HTMLElement).closest('.camera-settings-close-btn')) return;
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = panel.getBoundingClientRect();
            const offsetX = e.clientX - rect.left;
            const offsetY = e.clientY - rect.top;
            const onMove = (mv: MouseEvent) => {
                const pw = panel.offsetWidth || 460;
                const ph = panel.offsetHeight || 260;
                const cx = Math.max(10, Math.min(window.innerWidth - pw - 10, mv.clientX - offsetX));
                const cy = Math.max(10, Math.min(window.innerHeight - ph - 10, mv.clientY - offsetY));
                this._expPlannerPos = { x: cx, y: cy };
                panel.style.left = `${cx}px`;
                panel.style.top = `${cy}px`;
                panel.style.right = 'auto';
            };
            const onUp = () => {
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        });
    }

    private _wireActionBarEvents(): void {
        if (!this._rootEl) return;

        this._rootEl.querySelector('#exp-add-panel-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._isAddMenuOpen = !this._isAddMenuOpen;
            this._renderActionBarOnly();
        });

        this._rootEl.querySelector('#exp-exit-btn')?.addEventListener('click', () => {
            this._hooks?.onExitRequested();
        });

        this._rootEl.querySelector('[data-exp-actionbar-pin]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this._actionBar.mode === 'floating') {
                this._actionBar = { ...this._actionBar, mode: 'edge', pinned: true };
            } else {
                this._actionBar = { ...this._actionBar, pinned: !this._actionBar.pinned };
            }
            this._persistWorkspace();
            this._renderActionBarOnly();
        });

        this._rootEl.querySelector('[data-exp-actionbar-undock]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const { width, height } = this._getWorkspaceMetrics();
            if (this._actionBar.mode === 'floating') {
                this._actionBar = { ...this._actionBar, mode: 'edge' };
            } else {
                const barEl = this._rootEl?.querySelector<HTMLElement>('#exp-actions-bar');
                const rect = barEl?.getBoundingClientRect();
                const barW = rect?.width || 300;
                const barH = rect?.height || 40;
                const defaultX = Math.round((width - barW) * 0.5);
                const defaultY = 58;
                const clamped = clampActionBarFloatingPos(defaultX, defaultY, barW, barH, width, height);
                this._actionBar = {
                    ...this._actionBar,
                    mode: 'floating',
                    x: clamped.x,
                    y: clamped.y,
                };
            }
            this._isAddMenuOpen = false;
            this._persistWorkspace();
            this._renderActionBarOnly();
        });

        this._rootEl.querySelector<HTMLElement>('[data-exp-actionbar-drag]')?.addEventListener('mousedown', (e: MouseEvent) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            this._beginActionBarDrag(e);
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-add-panel]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const kind = btn.dataset.expAddPanel as TExperimentalPanelKind | undefined;
                if (!kind) return;
                const { width, height } = this._getWorkspaceMetrics();
                const title = kind === 'viewport-camera' ?
                    LOC('experimental.panel_camera') :
                    LOC('experimental.panel_nodes');
                const res = addFloatingPanel(this._state, kind, title, width, height);
                this._state = res.state;
                if (kind === 'nodes') {
                    this._getOrCreateGraph(res.panelId);
                } else if (kind === 'viewport-camera') {
                    this._activeCameraPanelId = res.panelId;
                }
                this._isAddMenuOpen = false;
                this._persistWorkspace();
                this._render();
                if (kind === 'viewport-camera') {
                    this._syncViewportWithViewerNodes();
                }
            });
        });
    }

    private _wireCameraPanelEvents(): void {
        if (!this._rootEl) return;

        this._scaleHudBindings.clear();
        this._rootEl.querySelectorAll<HTMLElement>('.camera-scale-hud[data-panel-id]').forEach((hudEl) => {
            const panelId = hudEl.dataset.panelId;
            if (!panelId) return;
            const entry = this._ensureCameraEntry(panelId);
            const binding = bindCameraScaleHud(hudEl, {
                getScale: () => entry.camera.getScale(),
                setScale: (scale) => {
                    this._activeCameraPanelId = panelId;
                    entry.camera.setScale(scale);
                    entry.dirty = true;
                },
                isCharacterMode: () => entry.camera.isCharacterMode(),
            });
            this._scaleHudBindings.set(panelId, binding);
        });

        this._rootEl.querySelectorAll<HTMLElement>('.exp-camera-controls').forEach((toolbar) => {
            toolbar.addEventListener('mousedown', (e) => e.stopPropagation());
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-cam-action]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.expCamAction;
                const panelId = btn.dataset.panelId;
                if (!action || !panelId) return;

                const entry = this._ensureCameraEntry(panelId);
                this._activeCameraPanelId = panelId;

                switch (action) {
                    case 'persp':
                        entry.camera.setCameraMode('perspective');
                        entry.dirty = true;
                        this.syncCameraUI();
                        break;
                    case 'orth':
                        entry.camera.setCameraMode('orthographic');
                        entry.dirty = true;
                        this.syncCameraUI();
                        break;
                    case 'charmode': {
                        const gpuScene = this._getOrBuildGpuScene(entry.boundSceneKey);
                        const nextMode = entry.camera.toggleControlMode(
                            Renderer.Get.getSceneBlockUnit(gpuScene),
                            Renderer.Get.getSceneCollider(gpuScene),
                        );
                        if (nextMode === 'character') {
                            this._requestCameraPointerLock(panelId);
                        } else {
                            this._exitCameraPointerLock();
                        }
                        entry.dirty = true;
                        this.syncCameraUI();
                        break;
                    }
                    case 'grid':
                        if (entry.camera.isCharacterMode()) {
                            break;
                        }
                        Renderer.Get.toggleIsGridEnabled();
                        this._markVisibleCamerasDirty();
                        this.syncCameraUI();
                        break;
                    case 'zout':
                        entry.camera.onZoomOut();
                        entry.dirty = true;
                        break;
                    case 'zin':
                        entry.camera.onZoomIn();
                        entry.dirty = true;
                        break;
                    case 'reset': {
                        const gpuScene = this._getOrBuildGpuScene(entry.boundSceneKey);
                        entry.camera.reset(
                            Renderer.Get.getSceneBlockUnit(gpuScene),
                            Renderer.Get.getSceneCollider(gpuScene),
                        );
                        entry.dirty = true;
                        this.syncCameraUI();
                        break;
                    }
                    case 'settings':
                        this._hooks?.onToggleCameraSettings();
                        this.syncCameraUI();
                        break;
                    case 'buildplan': {
                        const source = this._resolveExpBlockMeshSource(panelId);
                        if (!source) break;
                        this._isExpPlannerOpen = !this._isExpPlannerOpen;
                        const pop = this._rootEl?.querySelector<HTMLElement>('#exp-build-planner-popover');
                        const host = this._rootEl?.querySelector<HTMLElement>('#exp-build-planner-host');
                        if (this._isExpPlannerOpen && pop && host) {
                            this._lastExpPlannerKey = source.key;
                            this._activeExpStagePreview = null;
                            this._expPlannerView.setSource({
                                records: source.records,
                                colourLookup: source.colourLookup,
                                structureName: source.structureName,
                                enabled: true,
                                onSelectStage: (trip, plan) => {
                                    this._handleExpSelectStage(source.key, source.nodeId, panelId, trip, plan);
                                },
                                onSelectStageBlocks: (iteration, blockNames) => {
                                    this._handleExpSelectStageBlocks(source.nodeId, iteration, blockNames);
                                },
                            });
                            this._expPlannerView.mount(host);
                            pop.classList.remove('hide');
                        } else if (pop) {
                            pop.classList.add('hide');
                        }
                        this.syncCameraUI();
                        break;
                    }
                }
            });
        });
    }

    private _wireEvents(): void {
        if (!this._rootEl) return;
        this._wireActionBarEvents();
        this._wireCameraPanelEvents();

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-close-panel]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => {
                e.stopPropagation();
            });
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expClosePanel;
                if (!panelId) return;
                this._state = closePanel(this._state, panelId);
                this._cleanupClosedPanelData(panelId);
                this._persistWorkspace();
                this._render();
                this._syncViewportWithViewerNodes();
            });
        });

        const allSlots = [
            ...this._state.sides.left.slots,
            ...this._state.sides.right.slots,
            ...this._state.sides.top.slots,
            ...this._state.sides.bottom.slots,
            ...this._state.center,
        ];

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-select-tab]').forEach((tabBtn) => {
            tabBtn.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                const slotId = tabBtn.dataset.slotId;
                const tabId = tabBtn.dataset.expSelectTab;
                if (!slotId || !tabId) return;

                if (allSlots.some((s) => s.id === slotId && s.activeTabId !== tabId)) {
                    this._state = setActiveTab(this._state, slotId, tabId);
                    this._persistWorkspace();
                    this._render();
                    this._syncViewportWithViewerNodes();
                }

                this._armUndockOnThreshold(tabId, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-undock-drag]').forEach((gripBtn) => {
            gripBtn.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const panelId = gripBtn.dataset.expUndockDrag;
                if (!panelId) return;
                this._beginImmediateUndockDrag(panelId, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-floating-id]').forEach((panelEl) => {
            panelEl.addEventListener('mousedown', () => {
                const id = panelEl.dataset.floatingId;
                if (!id) return;
                const next = bringFloatingPanelToFront(this._state, id);
                if (next !== this._state) {
                    this._state = next;
                    this._persistWorkspace();
                    this._render();
                }
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-float-drag]').forEach((headerEl) => {
            headerEl.addEventListener('mousedown', (e: MouseEvent) => {
                if ((e.target as HTMLElement).closest('.exp-close-btn')) return;
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const panelId = headerEl.dataset.expFloatDrag;
                if (!panelId) return;
                this._beginFloatingDrag(panelId, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-float-resize]').forEach((handleEl) => {
            handleEl.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const panelId = handleEl.dataset.panelId;
                const dir = handleEl.dataset.expFloatResize;
                if (!panelId || !dir) return;
                this._beginFloatingResize(panelId, dir, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-resize-side]').forEach((resizerEl) => {
            resizerEl.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const side = resizerEl.dataset.expResizeSide as TDockSide | undefined;
                if (!side) return;
                this._beginDockedSideResize(side, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-split-side]').forEach((splitEl) => {
            splitEl.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const side = splitEl.dataset.expSplitSide as TDockSide | undefined;
                const idx = parseInt(splitEl.dataset.expSplitIndex ?? '-1', 10);
                if (!side || idx < 0) return;
                this._beginSlotSplitResize(side, idx, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-center-split-index]').forEach((splitEl) => {
            splitEl.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const idx = parseInt(splitEl.dataset.expCenterSplitIndex ?? '-1', 10);
                if (idx < 0) return;
                this._beginCenterSlotSplitResize(idx, e);
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-corner]').forEach((cornerBtn) => {
            cornerBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const corner = cornerBtn.dataset.expCorner as TCornerKey | undefined;
                if (!corner) return;
                this._state = toggleCornerPriority(this._state, corner);
                this._persistWorkspace();
                this._render();
            });
        });

        this._wireNodesPanelEvents();
    }

    private _wireNodesPanelEvents(): void {
        if (!this._rootEl) return;

        // Top bar "Добавить" button
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-add]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expNodesAdd;
                if (!panelId) return;
                if (this._openAddNodeMenuPanelId === panelId) {
                    this._openAddNodeMenuPanelId = null;
                    this._openCatalogPanelId = null;
                } else {
                    this._openAddNodeMenuPanelId = panelId;
                    this._openCatalogPanelId = null;
                }
                this._render();
            });
        });

        // Menu option "Ноду" -> opens node catalog
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-menu-node]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expNodesMenuNode;
                if (!panelId) return;
                this._openAddNodeMenuPanelId = panelId;
                this._openCatalogPanelId = this._openCatalogPanelId === panelId ? null : panelId;
                this._render();
            });
        });

        // Node creation catalog buttons
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-create]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeType = btn.dataset.expNodesCreate as TExperimentalNodeType | undefined;
                if (!panelId || !nodeType) return;

                const graph = this._getOrCreateGraph(panelId);
                const view = getNodeGraphView(graph);
                const stagger = (graph.nodes.length % 6) * 26;
                const baseX = (32 - view.panX) / view.zoom + stagger;
                const baseY = (28 - view.panY) / view.zoom + stagger;

                const added = addGraphNode(graph, nodeType, baseX, baseY);
                this._graphsByPanelId[panelId] = added.graph;
                this._openAddNodeMenuPanelId = null;
                this._openCatalogPanelId = null;
                this._pendingSocket = null;
                this._persistWorkspace();
                this._render();
            });
        });

        // Delete node button
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-node-delete]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expNodeDelete;
                if (!panelId || !nodeId) return;

                const graph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = removeGraphNode(graph, nodeId);
                this._runtimeByNodeId.delete(nodeId);
                this._runningNodeIds.delete(nodeId);
                this._exportFeedbackByNodeId.delete(nodeId);
                if (this._pendingSocket?.nodeId === nodeId) {
                    this._pendingSocket = null;
                }
                this._pruneInvalidNodeRuntimes(panelId);
                this._persistWorkspace();
                this._render();
                this._syncViewportWithViewerNodes();
            });
        });

        // Drag node card header
        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-node-drag]').forEach((headerEl) => {
            headerEl.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('[data-exp-node-delete]')) return;
                e.stopPropagation();
                e.preventDefault();

                const panelId = headerEl.dataset.panelId;
                const nodeId = headerEl.dataset.expNodeDrag;
                if (!panelId || !nodeId) return;
                this._beginNodeCardDrag(panelId, nodeId, e);
            });
        });

        // Import buttons & file inputs
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-node-import]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expNodeImport;
                if (!panelId || !nodeId) return;
                const fileInput = this._rootEl?.querySelector<HTMLInputElement>(
                    `[data-exp-node-file="${nodeId}"][data-panel-id="${panelId}"]`,
                );
                if (fileInput) {
                    fileInput.value = '';
                    fileInput.click();
                }
            });
        });

        this._rootEl.querySelectorAll<HTMLInputElement>('[data-exp-node-file]').forEach((input) => {
            input.addEventListener('click', (e) => e.stopPropagation());
            input.addEventListener('change', () => {
                const panelId = input.dataset.panelId;
                const nodeId = input.dataset.expNodeFile;
                const file = input.files?.[0];
                if (!panelId || !nodeId || !file) return;
                void this._handleNodeFileImport(panelId, nodeId, file);
            });
        });

        // Export format dropdown
        this._rootEl.querySelectorAll<HTMLSelectElement>('[data-exp-node-format]').forEach((select) => {
            select.addEventListener('mousedown', (e) => e.stopPropagation());
            select.addEventListener('change', (e) => {
                e.stopPropagation();
                const panelId = select.dataset.panelId;
                const nodeId = select.dataset.expNodeFormat;
                if (!panelId || !nodeId) return;
                const graph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = setGraphNodeExportFormat(graph, nodeId, select.value);
                this._exportFeedbackByNodeId.delete(nodeId);
                this._persistWorkspace();
                this._render();
            });
        });

        // Viewer target camera selector
        this._rootEl.querySelectorAll<HTMLSelectElement>('[data-exp-node-camera]').forEach((select) => {
            select.addEventListener('mousedown', (e) => e.stopPropagation());
            select.addEventListener('change', (e) => {
                e.stopPropagation();
                const panelId = select.dataset.panelId;
                const nodeId = select.dataset.expNodeCamera;
                if (!panelId || !nodeId) return;
                const graph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = setGraphNodeTargetCamera(
                    graph,
                    nodeId,
                    select.value || undefined,
                );
                this._persistWorkspace();
                this._render();
                this._syncViewportWithViewerNodes();
            });
        });

        // Export button
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-node-export]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expNodeExport;
                if (!panelId || !nodeId) return;
                this._handleNodeExport(panelId, nodeId);
            });
        });

        // Node algorithm execute / Apply buttons
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-node-run]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expNodeRun;
                if (!panelId || !nodeId) return;
                this._handleNodeRun(panelId, nodeId);
            });
        });

        // Socket drag + click-to-connect
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-socket-dir]').forEach((dot) => {
            dot.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.preventDefault();

                const panelId = dot.dataset.expPanelId;
                const nodeId = dot.dataset.expNodeId;
                const socketId = dot.dataset.expSocketId;
                const dir = dot.dataset.expSocketDir as 'in' | 'out' | undefined;
                const dataType = dot.dataset.expSocketType as TNodeSocketDataType | undefined;
                if (!panelId || !nodeId || !socketId || !dir || !dataType) return;

                this._beginSocketInteraction(panelId, nodeId, socketId, dir, dataType, e);
            });
        });

        // Prevent node controls from dragging/panning canvas
        this._rootEl.querySelectorAll<HTMLElement>('.exp-node-controls').forEach((controlsEl) => {
            controlsEl.addEventListener('mousedown', (e) => {
                e.stopPropagation();
            });
            controlsEl.addEventListener('wheel', (e) => {
                if (controlsEl.querySelector('.exp-lights-list:hover')) {
                    e.stopPropagation();
                }
            });
        });

        // Generic node parameter controls (selects, ranges, numbers, text, checkboxes)
        this._rootEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-exp-param]').forEach((ctrl) => {
            const parseControlValue = (): unknown => {
                const ptype = ctrl.dataset.expPtype;
                if (ptype === 'bool') {
                    return (ctrl as HTMLInputElement).checked;
                }
                if (ptype === 'int') {
                    const parsed = parseInt(ctrl.value, 10);
                    return Number.isFinite(parsed) ? parsed : 0;
                }
                if (ptype === 'float') {
                    const parsed = parseFloat(ctrl.value);
                    return Number.isFinite(parsed) ? parsed : 0;
                }
                return ctrl.value;
            };

            const applyParamUpdate = (commitRender: boolean) => {
                const panelId = ctrl.dataset.panelId;
                const nodeId = ctrl.dataset.nodeId;
                const key = ctrl.dataset.expParam;
                if (!panelId || !nodeId || !key) return;
                const val = parseControlValue();
                const graph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = updateGraphNodeSettings(graph, nodeId, { [key]: val });
                this._clearExportFeedbackForUpstream(panelId, nodeId);

                if (ctrl.type === 'range') {
                    const readout = this._rootEl?.querySelector<HTMLElement>(
                        `[data-exp-val-for="${nodeId}:${key}"]`,
                    );
                    if (readout && typeof val === 'number') {
                        if (key.startsWith('rot') || key === 'rotationDeg') {
                            readout.textContent = `${Math.round(val)}°`;
                        } else if (ctrl.dataset.expPtype === 'int') {
                            readout.textContent = `${Math.round(val)}`;
                        } else {
                            readout.textContent = key === 'errorWeight' ? val.toFixed(1) : val.toFixed(2);
                        }
                    }
                }

                if (commitRender) {
                    this._persistWorkspace();
                    if (ctrl.type === 'range') {
                        this._refreshNodeRunStateDOM(panelId, nodeId);
                    } else {
                        this._render();
                    }
                } else {
                    this._refreshNodeRunStateDOM(panelId, nodeId);
                    this._scheduleViewPersist();
                }
            };

            if (ctrl.type === 'range' || ctrl.type === 'number' || ctrl.type === 'text') {
                ctrl.addEventListener('input', (e) => {
                    e.stopPropagation();
                    applyParamUpdate(false);
                });
                ctrl.addEventListener('change', (e) => {
                    e.stopPropagation();
                    applyParamUpdate(true);
                });
            } else {
                ctrl.addEventListener('change', (e) => {
                    e.stopPropagation();
                    applyParamUpdate(true);
                });
            }
        });

        // Advanced section accordion toggles
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-adv-toggle]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expAdvToggle;
                if (!panelId || !nodeId) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const cur = Boolean((node.settings as { advancedOpen?: boolean } | undefined)?.advancedOpen);
                this._graphsByPanelId[panelId] = updateGraphNodeSettings(graph, nodeId, { advancedOpen: !cur });
                this._persistWorkspace();
                this._render();
            });
        });

        // Rotate Voxels quick reset (updates parameters without running the algorithm)
        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-rotate-reset]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expRotateReset;
                if (!panelId || !nodeId) return;
                const graph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = updateGraphNodeSettings(graph, nodeId, { rotX: 0, rotY: 0, rotZ: 0 });
                this._clearExportFeedbackForUpstream(panelId, nodeId);
                this._persistWorkspace();
                this._render();
            });
        });

        // Scene Lights node controls (updates settings; user clicks Apply to bake lights)
        const commitSceneLights = (panelId: string, nodeId: string, nextLights: ISceneLight[], selectedLightId: string | null, commitRender: boolean) => {
            const graph = this._getOrCreateGraph(panelId);
            this._graphsByPanelId[panelId] = updateGraphNodeSettings(graph, nodeId, {
                lights: nextLights,
                selectedLightId,
            });
            this._clearExportFeedbackForUpstream(panelId, nodeId);
            if (commitRender) {
                this._persistWorkspace();
                this._render();
            } else {
                this._refreshNodeRunStateDOM(panelId, nodeId);
                this._scheduleViewPersist();
            }
        };

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-light-add]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.nodeId;
                const lightType = btn.dataset.expLightAdd as TSceneLightType | undefined;
                if (!panelId || !nodeId || !lightType) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                if (s.lights.length >= MAX_SCENE_LIGHTS) return;
                const base = createDefaultSceneLight(s.lights, { x: 0, y: 0.2, z: 0 }, 1.0, s.lights.length + 1);
                const created = patchSceneLight(base, { type: lightType });
                commitSceneLights(panelId, nodeId, [...s.lights, created], created.id, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-light-reset]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expLightReset;
                if (!panelId || !nodeId) return;
                const starter = createDefaultSceneLight([], { x: 0, y: 0.2, z: 0 }, 1.0, 1);
                commitSceneLights(panelId, nodeId, [starter], starter.id, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-light-clear]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.expLightClear;
                if (!panelId || !nodeId) return;
                commitSceneLights(panelId, nodeId, [], null, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-light-select]').forEach((row) => {
            row.addEventListener('click', (e) => {
                if ((e.target as HTMLElement).closest('[data-exp-light-toggle], [data-exp-light-delete]')) return;
                e.stopPropagation();
                const panelId = row.dataset.panelId;
                const nodeId = row.dataset.nodeId;
                const lightId = row.dataset.expLightSelect;
                if (!panelId || !nodeId || !lightId) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                commitSceneLights(panelId, nodeId, s.lights, lightId, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLInputElement>('[data-exp-light-toggle]').forEach((cb) => {
            cb.addEventListener('change', (e) => {
                e.stopPropagation();
                const panelId = cb.dataset.panelId;
                const nodeId = cb.dataset.nodeId;
                const lightId = cb.dataset.expLightToggle;
                if (!panelId || !nodeId || !lightId) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                const nextLights = s.lights.map((l) => l.id === lightId ? patchSceneLight(l, { enabled: cb.checked }) : l);
                commitSceneLights(panelId, nodeId, nextLights, s.selectedLightId, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-light-delete]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.panelId;
                const nodeId = btn.dataset.nodeId;
                const lightId = btn.dataset.expLightDelete;
                if (!panelId || !nodeId || !lightId) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                const nextLights = s.lights.filter((l) => l.id !== lightId);
                const nextSel = s.selectedLightId === lightId ? (nextLights[0]?.id ?? null) : s.selectedLightId;
                commitSceneLights(panelId, nodeId, nextLights, nextSel, true);
            });
        });

        this._rootEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-exp-light-prop]').forEach((ctrl) => {
            const applyProp = (commitRender: boolean) => {
                const panelId = ctrl.dataset.panelId;
                const nodeId = ctrl.dataset.nodeId;
                const lightId = ctrl.dataset.lightId;
                const prop = ctrl.dataset.expLightProp;
                const ltype = ctrl.dataset.expLtype;
                if (!panelId || !nodeId || !lightId || !prop) return;
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                const val = ltype === 'bool' ?
                    (ctrl as HTMLInputElement).checked :
                    ltype === 'float' ?
                        parseFloat(ctrl.value) :
                        ctrl.value;
                const nextLights = s.lights.map((l) => l.id === lightId ? patchSceneLight(l, { [prop]: val }) : l);
                if (ctrl.type === 'range' && typeof val === 'number' && Number.isFinite(val)) {
                    const readout = this._rootEl?.querySelector<HTMLElement>(
                        `[data-exp-lval-for="${nodeId}:${lightId}:${prop}"]`,
                    );
                    if (readout) {
                        readout.textContent = prop === 'spotAngleDeg' ?
                            `${Math.round(val)}°` :
                            prop === 'range' ? val.toFixed(1) : val.toFixed(2);
                    }
                }
                commitSceneLights(panelId, nodeId, nextLights, s.selectedLightId, commitRender);
            };

            if (ctrl.type === 'range' || ctrl.type === 'color' || ctrl.type === 'number') {
                ctrl.addEventListener('input', (e) => {
                    e.stopPropagation();
                    applyProp(false);
                });
                ctrl.addEventListener('change', (e) => {
                    e.stopPropagation();
                    applyProp(true);
                });
            } else {
                ctrl.addEventListener('change', (e) => {
                    e.stopPropagation();
                    applyProp(true);
                });
            }
        });

        this._rootEl.querySelectorAll<HTMLInputElement>('[data-exp-light-vec]').forEach((ctrl) => {
            const applyVec = (commitRender: boolean) => {
                const panelId = ctrl.dataset.panelId;
                const nodeId = ctrl.dataset.nodeId;
                const lightId = ctrl.dataset.lightId;
                const vecPath = ctrl.dataset.expLightVec;
                if (!panelId || !nodeId || !lightId || !vecPath) return;
                const numVal = parseFloat(ctrl.value);
                if (!Number.isFinite(numVal)) return;
                const [vecName, axis] = vecPath.split('.') as ['position' | 'rotationDeg', 'x' | 'y' | 'z'];
                const graph = this._getOrCreateGraph(panelId);
                const node = graph.nodes.find((n) => n.id === nodeId);
                if (!node) return;
                const s = getNodeSettings<ISceneLightsNodeSettings>(node);
                const nextLights = s.lights.map((l) => {
                    if (l.id !== lightId) return l;
                    if (vecName === 'position') {
                        return patchSceneLight(l, { position: { ...l.position, [axis]: numVal } });
                    }
                    return patchSceneLight(l, { rotationDeg: { ...l.rotationDeg, [axis]: numVal } });
                });
                commitSceneLights(panelId, nodeId, nextLights, s.selectedLightId, commitRender);
            };

            ctrl.addEventListener('input', (e) => {
                e.stopPropagation();
                applyVec(false);
            });
            ctrl.addEventListener('change', (e) => {
                e.stopPropagation();
                applyVec(true);
            });
        });

        // Topbar zoom controls (-, reset %, +)
        const zoomByButton = (panelId: string, multiplier: number) => {
            const stageEl = this._rootEl?.querySelector<HTMLElement>(`[data-exp-nodes-stage="${panelId}"]`);
            const rect = stageEl?.getBoundingClientRect();
            const anchorX = rect ? rect.width * 0.5 : 240;
            const anchorY = rect ? rect.height * 0.5 : 180;
            const curGraph = this._getOrCreateGraph(panelId);
            const curView = getNodeGraphView(curGraph);
            const nextView = zoomNodeGraphViewAtPoint(curView, curView.zoom * multiplier, anchorX, anchorY);
            this._graphsByPanelId[panelId] = setNodeGraphView(curGraph, nextView);
            this._applyNodeStageTransformDOM(panelId);
            this._persistWorkspace();
        };

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-zoom-out]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expNodesZoomOut;
                if (panelId) {
                    zoomByButton(panelId, 1 / 1.2);
                }
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-zoom-in]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expNodesZoomIn;
                if (panelId) {
                    zoomByButton(panelId, 1.2);
                }
            });
        });

        this._rootEl.querySelectorAll<HTMLButtonElement>('[data-exp-nodes-zoom-reset]').forEach((btn) => {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const panelId = btn.dataset.expNodesZoomReset;
                if (!panelId) return;
                const curGraph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = setNodeGraphView(curGraph, createDefaultNodeGraphView());
                this._applyNodeStageTransformDOM(panelId);
                this._persistWorkspace();
            });
        });

        // Mouse wheel zoom + background/middle-mouse panning in node stage
        this._rootEl.querySelectorAll<HTMLElement>('[data-exp-nodes-stage]').forEach((stage) => {
            const panelId = stage.dataset.expNodesStage;
            if (!panelId) return;

            stage.addEventListener('wheel', (e: WheelEvent) => {
                e.preventDefault();
                e.stopPropagation();

                const rect = stage.getBoundingClientRect();
                const anchorX = e.clientX - rect.left;
                const anchorY = e.clientY - rect.top;

                let rawDelta = e.deltaY;
                if (e.deltaMode === 1) {
                    rawDelta *= 16;
                } else if (e.deltaMode === 2) {
                    rawDelta *= 400;
                }
                const clampedDelta = Math.max(-240, Math.min(240, rawDelta));
                if (Math.abs(clampedDelta) < 0.01) {
                    return;
                }

                const factor = Math.exp(-clampedDelta * 0.0016);
                const curGraph = this._getOrCreateGraph(panelId);
                const curView = getNodeGraphView(curGraph);
                const nextView = zoomNodeGraphViewAtPoint(curView, curView.zoom * factor, anchorX, anchorY);
                if (
                    Math.abs(nextView.zoom - curView.zoom) < 1e-6 &&
                    Math.abs(nextView.panX - curView.panX) < 1e-6 &&
                    Math.abs(nextView.panY - curView.panY) < 1e-6
                ) {
                    return;
                }
                this._graphsByPanelId[panelId] = setNodeGraphView(curGraph, nextView);
                this._applyNodeStageTransformDOM(panelId);
                this._scheduleViewPersist();
            }, { passive: false });

            stage.addEventListener('mousedown', (e: MouseEvent) => {
                if (e.button !== 0 && e.button !== 1) {
                    return;
                }
                const target = e.target as HTMLElement | null;
                if (e.button === 0 && (target?.closest('.exp-node-card') || target?.closest('[data-exp-edge-id]'))) {
                    return;
                }
                if (e.button === 1) {
                    e.preventDefault();
                }

                const startX = e.clientX;
                const startY = e.clientY;
                let lastX = e.clientX;
                let lastY = e.clientY;
                let moved = false;

                const onMouseMove = (moveEvent: MouseEvent) => {
                    const stepDx = moveEvent.clientX - lastX;
                    const stepDy = moveEvent.clientY - lastY;
                    lastX = moveEvent.clientX;
                    lastY = moveEvent.clientY;

                    if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) >= 4) {
                        moved = true;
                        document.body.style.cursor = 'grabbing';
                        document.body.style.userSelect = 'none';
                    }
                    if (!moved) {
                        return;
                    }
                    const curGraph = this._getOrCreateGraph(panelId);
                    const curView = getNodeGraphView(curGraph);
                    const nextView = panNodeGraphViewBy(curView, stepDx, stepDy);
                    this._graphsByPanelId[panelId] = setNodeGraphView(curGraph, nextView);
                    this._applyNodeStageTransformDOM(panelId);
                };

                const onMouseUp = () => {
                    window.removeEventListener('mousemove', onMouseMove);
                    window.removeEventListener('mouseup', onMouseUp);
                    if (moved) {
                        document.body.style.cursor = '';
                        document.body.style.userSelect = '';
                        this._persistWorkspace();
                    } else if (e.button === 0 && this._pendingSocket) {
                        this._pendingSocket = null;
                        this._render();
                    }
                };

                window.addEventListener('mousemove', onMouseMove);
                window.addEventListener('mouseup', onMouseUp);
            });
        });
    }

    private _beginNodeCardDrag(panelId: string, nodeId: string, startEvent: MouseEvent): void {
        const graph = this._getOrCreateGraph(panelId);
        const node = graph.nodes.find((n) => n.id === nodeId);
        if (!node) return;

        const startX = startEvent.clientX;
        const startY = startEvent.clientY;
        const origX = node.x;
        const origY = node.y;

        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent: MouseEvent) => {
            const curGraph = this._getOrCreateGraph(panelId);
            const zoom = getNodeGraphView(curGraph).zoom;
            const dx = (moveEvent.clientX - startX) / zoom;
            const dy = (moveEvent.clientY - startY) / zoom;
            const nextGraph = moveGraphNode(curGraph, nodeId, origX + dx, origY + dy);
            this._graphsByPanelId[panelId] = nextGraph;

            const updatedNode = nextGraph.nodes.find((n) => n.id === nodeId);
            const cardEl = this._rootEl?.querySelector<HTMLElement>(
                `.exp-node-card[data-node-id="${nodeId}"][data-panel-id="${panelId}"]`,
            );
            if (cardEl && updatedNode) {
                cardEl.style.left = `${updatedNode.x}px`;
                cardEl.style.top = `${updatedNode.y}px`;
            }
            this._syncPanelWiresDOM(panelId);
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            this._persistWorkspace();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginSocketInteraction(
        panelId: string,
        nodeId: string,
        socketId: string,
        dir: 'in' | 'out',
        dataType: TNodeSocketDataType,
        startEvent: MouseEvent,
    ): void {
        const startX = startEvent.clientX;
        const startY = startEvent.clientY;
        let dragged = false;

        const previewPath = this._rootEl?.querySelector<SVGPathElement>(`#exp-wire-preview-${panelId}`);
        const surfaceEl = this._rootEl?.querySelector<HTMLElement>(`[data-exp-nodes-surface="${panelId}"]`);
        const originDot = this._rootEl?.querySelector<HTMLElement>(
            `.exp-socket-dot[data-exp-panel-id="${panelId}"][data-exp-node-id="${nodeId}"][data-exp-socket-id="${socketId}"][data-exp-socket-dir="${dir}"]`,
        );

        const updatePreviewPath = (clientX: number, clientY: number) => {
            if (!previewPath || !surfaceEl || !originDot) return;
            const zoom = getNodeGraphView(this._getOrCreateGraph(panelId)).zoom;
            const sRect = surfaceEl.getBoundingClientRect();
            const dRect = originDot.getBoundingClientRect();
            const ox = (dRect.left + dRect.width * 0.5 - sRect.left) / zoom;
            const oy = (dRect.top + dRect.height * 0.5 - sRect.top) / zoom;
            const tx = (clientX - sRect.left) / zoom;
            const ty = (clientY - sRect.top) / zoom;
            const d = dir === 'out' ?
                this._buildWireBezier(ox, oy, tx, ty) :
                this._buildWireBezier(tx, ty, ox, oy);
            previewPath.setAttribute('d', d);
            previewPath.classList.remove('hide');
        };

        const onMouseMove = (moveEvent: MouseEvent) => {
            if (!dragged && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) >= 5) {
                dragged = true;
                document.body.style.userSelect = 'none';
            }
            if (dragged) {
                updatePreviewPath(moveEvent.clientX, moveEvent.clientY);
            }
        };

        const onMouseUp = (upEvent: MouseEvent) => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.userSelect = '';
            previewPath?.classList.add('hide');

            if (dragged) {
                const hitEl = document.elementFromPoint(upEvent.clientX, upEvent.clientY) as HTMLElement | null;
                const targetDot = hitEl?.closest<HTMLElement>('.exp-socket-dot');
                if (targetDot) {
                    const tPanelId = targetDot.dataset.expPanelId;
                    const tNodeId = targetDot.dataset.expNodeId;
                    const tSocketId = targetDot.dataset.expSocketId;
                    const tDir = targetDot.dataset.expSocketDir as 'in' | 'out' | undefined;
                    if (tPanelId === panelId && tNodeId && tSocketId && tDir && tDir !== dir) {
                        this._tryConnectSockets(
                            panelId,
                            dir === 'out' ? nodeId : tNodeId,
                            dir === 'out' ? socketId : tSocketId,
                            dir === 'in' ? nodeId : tNodeId,
                            dir === 'in' ? socketId : tSocketId,
                        );
                    }
                }
                return;
            }

            // Click behavior
            const pending = this._pendingSocket;
            if (pending && pending.panelId === panelId && pending.dir !== dir) {
                const fromNodeId = dir === 'out' ? nodeId : pending.nodeId;
                const fromSocketId = dir === 'out' ? socketId : pending.socketId;
                const toNodeId = dir === 'in' ? nodeId : pending.nodeId;
                const toSocketId = dir === 'in' ? socketId : pending.socketId;
                const graph = this._getOrCreateGraph(panelId);
                if (canConnectGraphSockets(graph, fromNodeId, fromSocketId, toNodeId, toSocketId)) {
                    this._tryConnectSockets(panelId, fromNodeId, fromSocketId, toNodeId, toSocketId);
                    return;
                }
            }

            if (
                pending &&
                pending.panelId === panelId &&
                pending.nodeId === nodeId &&
                pending.socketId === socketId &&
                pending.dir === dir
            ) {
                this._pendingSocket = null;
                this._render();
                return;
            }

            if (dir === 'in') {
                const graph = this._getOrCreateGraph(panelId);
                const nextGraph = disconnectInputSocket(graph, nodeId, socketId);
                if (nextGraph !== graph) {
                    this._graphsByPanelId[panelId] = nextGraph;
                    this._pendingSocket = null;
                    this._exportFeedbackByNodeId.delete(nodeId);
                    this._pruneInvalidNodeRuntimes(panelId);
                    this._persistWorkspace();
                    this._render();
                    this._syncViewportWithViewerNodes();
                    return;
                }
            }

            this._pendingSocket = { panelId, nodeId, socketId, dir, dataType };
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _tryConnectSockets(
        panelId: string,
        fromNodeId: string,
        fromSocketId: string,
        toNodeId: string,
        toSocketId: string,
    ): void {
        const graph = this._getOrCreateGraph(panelId);
        if (!canConnectGraphSockets(graph, fromNodeId, fromSocketId, toNodeId, toSocketId)) {
            this._pendingSocket = null;
            this._render();
            return;
        }
        this._graphsByPanelId[panelId] = connectGraphSockets(graph, fromNodeId, fromSocketId, toNodeId, toSocketId);
        this._pendingSocket = null;
        this._exportFeedbackByNodeId.delete(toNodeId);
        this._pruneInvalidNodeRuntimes(panelId);
        this._persistWorkspace();
        this._render();
        this._syncViewportWithViewerNodes();
    }

    private _buildWireBezier(x1: number, y1: number, x2: number, y2: number): string {
        const dx = Math.max(42, Math.abs(x2 - x1) * 0.55);
        return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    }

    private _syncAllPanelWiresDOM(): void {
        const panelIds = getAllPanelIds(this._state);
        for (let i = 0; i < panelIds.length; ++i) {
            this._syncPanelWiresDOM(panelIds[i]);
        }
    }

    private _syncPanelWiresDOM(panelId: string): void {
        if (!this._rootEl) return;
        const surfaceEl = this._rootEl.querySelector<HTMLElement>(`[data-exp-nodes-surface="${panelId}"]`);
        const svgEl = this._rootEl.querySelector<SVGSVGElement>(`[data-exp-nodes-wires="${panelId}"]`);
        const wiresLayer = this._rootEl.querySelector<SVGGElement>(`[data-exp-wires-layer="${panelId}"]`);
        if (!surfaceEl || !wiresLayer) {
            return;
        }
        const surfaceRect = surfaceEl.getBoundingClientRect();
        if (surfaceRect.width <= 0 || surfaceRect.height <= 0) {
            return;
        }
        if (svgEl) {
            svgEl.setAttribute('viewBox', `0 0 ${NODE_STAGE_MIN_WIDTH} ${NODE_STAGE_MIN_HEIGHT}`);
        }

        const SVG_NS = 'http://www.w3.org/2000/svg';
        const graph = this._getOrCreateGraph(panelId);
        const zoom = getNodeGraphView(graph).zoom;
        wiresLayer.replaceChildren();

        for (let i = 0; i < graph.edges.length; ++i) {
            const edge = graph.edges[i];
            const fromDot = surfaceEl.querySelector<HTMLElement>(
                `.exp-socket-dot[data-exp-node-id="${edge.fromNodeId}"][data-exp-socket-id="${edge.fromSocketId}"][data-exp-socket-dir="out"]`,
            );
            const toDot = surfaceEl.querySelector<HTMLElement>(
                `.exp-socket-dot[data-exp-node-id="${edge.toNodeId}"][data-exp-socket-id="${edge.toSocketId}"][data-exp-socket-dir="in"]`,
            );
            if (!fromDot || !toDot) {
                continue;
            }
            const fRect = fromDot.getBoundingClientRect();
            const tRect = toDot.getBoundingClientRect();
            const x1 = (fRect.left + fRect.width * 0.5 - surfaceRect.left) / zoom;
            const y1 = (fRect.top + fRect.height * 0.5 - surfaceRect.top) / zoom;
            const x2 = (tRect.left + tRect.width * 0.5 - surfaceRect.left) / zoom;
            const y2 = (tRect.top + tRect.height * 0.5 - surfaceRect.top) / zoom;
            const d = this._buildWireBezier(x1, y1, x2, y2);
            const dtype = resolveNodeOutputDataType(graph, edge.fromNodeId, edge.fromSocketId);

            const wirePath = document.createElementNS(SVG_NS, 'path');
            wirePath.setAttribute('class', `exp-wire-path type-${dtype}`);
            wirePath.setAttribute('d', d);

            const hitPath = document.createElementNS(SVG_NS, 'path');
            hitPath.setAttribute('class', 'exp-wire-hit');
            hitPath.setAttribute('d', d);
            hitPath.setAttribute('data-exp-edge-id', edge.id);
            hitPath.setAttribute('data-exp-panel-id', panelId);

            const titleEl = document.createElementNS(SVG_NS, 'title');
            titleEl.textContent = LOC('experimental.wire_disconnect_hint');
            hitPath.appendChild(titleEl);

            hitPath.addEventListener('mousedown', (e) => {
                e.stopPropagation();
            });
            hitPath.addEventListener('click', (e) => {
                e.stopPropagation();
                const edgeId = hitPath.getAttribute('data-exp-edge-id');
                if (!edgeId) return;
                const curGraph = this._getOrCreateGraph(panelId);
                this._graphsByPanelId[panelId] = disconnectGraphEdge(curGraph, edgeId);
                this._pruneInvalidNodeRuntimes(panelId);
                this._persistWorkspace();
                this._render();
                this._syncViewportWithViewerNodes();
            });

            wiresLayer.appendChild(wirePath);
            wiresLayer.appendChild(hitPath);
        }
    }

    private _refreshNodeRunStateDOM(panelId: string, nodeId: string): void {
        if (!this._rootEl) return;
        const graph = this._getOrCreateGraph(panelId);
        const node = graph.nodes.find((n) => n.id === nodeId);
        if (!node || !nodeHasExecuteButton(node.type)) return;

        const cardEl = this._rootEl.querySelector<HTMLElement>(
            `.exp-node-card[data-node-id="${nodeId}"][data-panel-id="${panelId}"]`,
        );
        if (!cardEl) return;

        const runtime = this._runtimeByNodeId.get(nodeId);
        const info = this._getProcessNodeStatusInfo(graph, node, runtime);

        const runBtn = cardEl.querySelector<HTMLButtonElement>(`[data-exp-node-run="${nodeId}"][data-panel-id="${panelId}"]`);
        if (runBtn) {
            runBtn.disabled = !info.readiness.canRun || info.isRunning;
            runBtn.classList.toggle('is-pending', info.readiness.isStale && !info.isRunning);
            runBtn.textContent = info.isRunning ? LOC('experimental.status_processing') : LOC('experimental.btn_run');
        }

        const statusEl = cardEl.querySelector<HTMLElement>('.exp-node-status');
        if (statusEl) {
            statusEl.className = `exp-node-status ${info.statusClass}`;
            statusEl.textContent = info.statusText;
            statusEl.title = info.statusText;
        }
    }

    private _pruneInvalidNodeRuntimes(panelId: string): void {
        const graph = this._getOrCreateGraph(panelId);
        const validIds = pruneInvalidRuntimeIds(graph, this._buildRuntimeMetaMap());
        for (let i = 0; i < graph.nodes.length; ++i) {
            const nodeId = graph.nodes[i].id;
            if (!validIds.has(nodeId)) {
                this._runtimeByNodeId.delete(nodeId);
                this._runningNodeIds.delete(nodeId);
            }
        }
    }

    private _handleNodeRun(panelId: string, nodeId: string): void {
        if (this._runningNodeIds.has(nodeId)) {
            return;
        }
        const graph = this._getOrCreateGraph(panelId);
        const node = graph.nodes.find((n) => n.id === nodeId);
        if (!node || !nodeHasExecuteButton(node.type)) {
            return;
        }
        const readiness = evaluateNodeRunReadiness(graph, node, this._buildRuntimeMetaMap());
        if (!readiness.canRun) {
            return;
        }

        this._runningNodeIds.add(nodeId);
        this._refreshNodeRunStateDOM(panelId, nodeId);

        window.setTimeout(() => {
            this._runningNodeIds.delete(nodeId);
            if (!this._isActive) {
                return;
            }
            const curGraph = this._getOrCreateGraph(panelId);
            const curNode = curGraph.nodes.find((n) => n.id === nodeId);
            if (!curNode) {
                return;
            }
            this._executeSingleNode(panelId, curNode);
            this._clearExportFeedbackForUpstream(panelId, curNode.id);
            this._persistWorkspace();
            this._render();
            this._syncViewportWithViewerNodes();
        }, 0);
    }

    private _executeSingleNode(panelId: string, node: IExperimentalGraphNode): void {
        const graph = this._getOrCreateGraph(panelId);
        const expectedCacheKey = computeNodeCacheKey(graph, node, this._buildRuntimeMetaMap()) ?? undefined;

        try {
            if (node.type === 'voxelise') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data || !(up.data instanceof Mesh)) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<IVoxeliseNodeSettings>(node);
                const out = executeVoxeliseNode(up.data, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: 'voxels',
                    filename: up.filename,
                    summary: `${out.getVoxels().length} ${LOC('experimental.stat_voxels')}`,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'voxel-rotate') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data || !(up.data instanceof VoxelMesh)) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<IVoxelRotateNodeSettings>(node);
                const out = executeVoxelRotateNode(up.data, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: 'voxels',
                    filename: up.filename,
                    summary: `${out.getVoxels().length} ${LOC('experimental.stat_voxels')}`,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'assign-blocks') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data || !(up.data instanceof VoxelMesh)) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<IAssignBlocksNodeSettings>(node);
                const out = executeAssignBlocksNode(up.data, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: 'blocks',
                    filename: up.filename,
                    summary: `${out.getBlocks().length} ${LOC('experimental.stat_blocks')}`,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'monochrome') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<IMonochromeNodeSettings>(node);
                const out = executeMonochromeNode(up.data, settings);
                let summary = up.summary;
                let kind: TConcreteNodeDataType = up.kind;
                if (out instanceof BlockMesh) {
                    kind = 'blocks';
                    summary = `${out.getBlocks().length} ${LOC('experimental.stat_blocks')}`;
                } else if (out instanceof VoxelMesh) {
                    kind = 'voxels';
                    summary = `${out.getVoxels().length} ${LOC('experimental.stat_voxels')}`;
                } else if (out instanceof Mesh) {
                    kind = 'mesh';
                    summary = `${out._tris.length} ${LOC('experimental.stat_triangles')}`;
                }
                this._runtimeByNodeId.set(node.id, {
                    kind,
                    filename: up.filename,
                    summary,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'delight') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data || (!(up.data instanceof Mesh) && !(up.data instanceof VoxelMesh))) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<IDelightNodeSettings>(node);
                const out = executeDelightNode(up.data, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: out instanceof Mesh ? 'mesh' : 'voxels',
                    filename: up.filename,
                    summary: up.summary,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'scene-lights') {
                const src = getConnectedSourceForInput(graph, node.id, 'in');
                const up = src ? this._runtimeByNodeId.get(src.sourceNode.id) : undefined;
                if (!up?.data || (!(up.data instanceof Mesh) && !(up.data instanceof VoxelMesh))) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const settings = getNodeSettings<ISceneLightsNodeSettings>(node);
                const out = executeSceneLightsNode(up.data, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: out instanceof Mesh ? 'mesh' : 'voxels',
                    filename: up.filename,
                    summary: `${settings.lights.filter((l) => l.enabled).length}L · ${up.summary}`,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: out,
                });
            } else if (node.type === 'block-diagram') {
                const bSrc = getConnectedSourceForInput(graph, node.id, 'blocks');
                const bUp = bSrc ? this._runtimeByNodeId.get(bSrc.sourceNode.id) : undefined;
                if (!bUp?.data || !(bUp.data instanceof BlockMesh)) {
                    this._runtimeByNodeId.delete(node.id);
                    return;
                }
                const vSrc = getConnectedSourceForInput(graph, node.id, 'voxels');
                const vUp = vSrc ? this._runtimeByNodeId.get(vSrc.sourceNode.id) : undefined;
                if (vSrc && !(vUp?.data instanceof VoxelMesh)) {
                    return;
                }
                const extVoxels = vUp?.data instanceof VoxelMesh ? vUp.data : undefined;

                const settings = getNodeSettings<IBlockDiagramNodeSettings>(node);
                const res = executeBlockDiagramNode(bUp.data, extVoxels, settings);
                this._runtimeByNodeId.set(node.id, {
                    kind: 'blocks',
                    filename: bUp.filename,
                    summary: `ΔE00 ${res.metrics.avgDeltaE00.toFixed(2)} (${res.metrics.totalBlocks})`,
                    version: this._nextRuntimeVersion++,
                    cacheKey: expectedCacheKey,
                    data: res.heatmapBlocks,
                    diagramMetrics: res.metrics,
                });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const resolvedKind = (resolveNodeOutputDataType(graph, node.id, 'out') === 'any' ?
                'blocks' :
                resolveNodeOutputDataType(graph, node.id, 'out')) as TConcreteNodeDataType;
            this._runtimeByNodeId.set(node.id, {
                kind: resolvedKind,
                filename: '',
                summary: '',
                version: this._nextRuntimeVersion++,
                error: msg,
            });
        }
    }

    private async _handleNodeFileImport(panelId: string, nodeId: string, file: File): Promise<void> {
        const graph = this._getOrCreateGraph(panelId);
        const node = graph.nodes.find((n) => n.id === nodeId);
        if (!node) return;

        const kind = this._getDataTypeFromCategory(node.type);
        if (!kind) return;

        this._runtimeByNodeId.set(nodeId, {
            kind,
            filename: file.name,
            summary: '',
            version: this._nextRuntimeVersion++,
            loading: true,
        });
        this._clearExportFeedbackForUpstream(panelId, nodeId);
        this._render();

        try {
            if (node.type === 'load-mesh') {
                const lower = file.name.toLowerCase();
                let mesh: Mesh;
                if (lower.endsWith('.obj')) {
                    mesh = await new ObjImporter().import(file);
                } else if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
                    mesh = await new GltfLoader().import(file);
                } else {
                    throw new Error(`Unsupported 3D model extension: ${file.name}`);
                }
                mesh.processMesh(0, 0, 0);
                if (mesh._tris.length === 0) {
                    throw new Error('Mesh contains no triangles');
                }
                this._runtimeByNodeId.set(nodeId, {
                    kind: 'mesh',
                    filename: file.name,
                    summary: `${mesh._tris.length} ${LOC('experimental.stat_triangles')}`,
                    version: this._nextRuntimeVersion++,
                    data: mesh,
                });
            } else if (node.type === 'load-voxels') {
                const text = await file.text();
                const parsed = parseVoxelModelJson(text);
                const voxelMesh = new VoxelMesh({
                    voxelOverlapRule: parsed.meta.voxelOverlapRule ?? 'average',
                    enableAmbientOcclusion: parsed.meta.enableAmbientOcclusion ?? true,
                });
                voxelMesh.loadSavedVoxels(parsed.voxels);
                voxelMesh.calculateNeighbours();
                this._runtimeByNodeId.set(nodeId, {
                    kind: 'voxels',
                    filename: file.name,
                    summary: `${parsed.voxels.length} ${LOC('experimental.stat_voxels')}`,
                    version: this._nextRuntimeVersion++,
                    data: voxelMesh,
                });
            } else if (node.type === 'load-blocks') {
                const buffer = await file.arrayBuffer();
                const parsed = parseBlockModelBuffer(new Uint8Array(buffer), file.name);
                if (parsed.records.length === 0) {
                    throw new Error('Block model contains no blocks');
                }
                const blockMesh = BlockMesh.createFromBlockRecords(parsed.records, 'vanilla');
                this._runtimeByNodeId.set(nodeId, {
                    kind: 'blocks',
                    filename: file.name,
                    summary: `${parsed.records.length} ${LOC('experimental.stat_blocks')}`,
                    version: this._nextRuntimeVersion++,
                    data: blockMesh,
                });
            } else if (node.type === 'load-chunks') {
                const buffer = await file.arrayBuffer();
                const parsed = parseOtsChunksToBlockRecords(new Uint8Array(buffer), {
                    loadMode: 'full',
                    cullHiddenInterior: true,
                    normalizeOrigin: true,
                    maxRecords: 2_000_000,
                });
                if (parsed.records.length === 0) {
                    throw new Error('Chunk archive contains no visible blocks');
                }
                const blockMesh = BlockMesh.createFromBlockRecords(parsed.records, 'mc-26.4.1', parsed.entities);
                const chunkCount = parsed.archive.chunks.length;
                const truncNote = parsed.truncated ? ' (capped)' : '';
                const extraParts: string[] = [];
                if (parsed.totalBlockEntities > 0) extraParts.push(`${parsed.totalBlockEntities} BE`);
                if (parsed.totalEntities > 0) extraParts.push(`${parsed.totalEntities} ent`);
                const extraNote = extraParts.length > 0 ? ` · ${extraParts.join(' · ')}` : '';
                this._runtimeByNodeId.set(nodeId, {
                    kind: 'blocks',
                    filename: file.name,
                    summary: `${chunkCount} ch · ${parsed.records.length} ${LOC('experimental.stat_blocks')}${extraNote}${truncNote}`,
                    version: this._nextRuntimeVersion++,
                    data: blockMesh,
                });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this._runtimeByNodeId.set(nodeId, {
                kind,
                filename: file.name,
                summary: '',
                version: this._nextRuntimeVersion++,
                error: msg,
            });
        }

        this._render();
        this._syncViewportWithViewerNodes();
    }

    private _clearExportFeedbackForUpstream(panelId: string, sourceNodeId: string): void {
        const graph = this._getOrCreateGraph(panelId);
        for (let i = 0; i < graph.edges.length; ++i) {
            const edge = graph.edges[i];
            if (edge.fromNodeId === sourceNodeId) {
                this._exportFeedbackByNodeId.delete(edge.toNodeId);
            }
        }
    }

    private _sanitizeExportBaseName(filename: string): string {
        const withoutExt = filename
            .replace(/\.voxels\.json$/i, '')
            .replace(/\.[^.]+$/, '');
        const clean = withoutExt.replace(/[^a-zA-Z0-9_\-.]/g, '_').replace(/^_+|_+$/g, '');
        return clean || 'model';
    }

    private _handleNodeExport(panelId: string, nodeId: string): void {
        const graph = this._getOrCreateGraph(panelId);
        const node = graph.nodes.find((n) => n.id === nodeId);
        if (!node) return;

        const connected = getConnectedSourceForInput(graph, nodeId, 'in');
        const sourceRuntime = connected ? this._runtimeByNodeId.get(connected.sourceNode.id) : undefined;
        if (!sourceRuntime?.data) {
            return;
        }

        const def = EXPERIMENTAL_NODE_DEFINITIONS[node.type];
        const baseName = this._sanitizeExportBaseName(sourceRuntime.filename);

        if (node.type === 'export-blocks' && sourceRuntime.data instanceof BlockMesh) {
            const format = (node.exportFormat ?? def.defaultExportFormat ?? 'litematic') as TExporters;
            const exporter = ExporterFactory.GetExporter(format);
            const result = exporter.export(sourceRuntime.data);
            if (result.type === 'single') {
                download(result.content, `${baseName}${result.extension}`);
            } else {
                const files = result.regions.map((region) => ({
                    content: region.content,
                    filename: `${region.name}${result.extension}`,
                }));
                downloadAsZip(`${baseName}.zip`, files);
            }
            this._exportFeedbackByNodeId.set(nodeId, `${LOC('experimental.status_exported')} (${format})`);
            this._render();
            return;
        }

        if (node.type === 'export-voxels' && sourceRuntime.data instanceof VoxelMesh) {
            const voxels = sourceRuntime.data.getVoxels();
            const content = serializeVoxelModel(voxels, {
                modelName: deriveModelNameFromVoxelFilename(sourceRuntime.filename),
            });
            download(content, `${baseName}.voxels.json`);
            this._exportFeedbackByNodeId.set(nodeId, LOC('experimental.status_exported'));
            this._render();
            return;
        }

        if (node.type === 'export-mesh' && sourceRuntime.data instanceof Mesh) {
            const baked = bakeMeshModifiersForExport(sourceRuntime.data);
            const exported = exportMeshToGlb(baked, {
                modelName: baseName,
                groundAndCenter: true,
            });
            download(exported.glbBytes, `${baseName}.glb`);
            this._exportFeedbackByNodeId.set(nodeId, LOC('experimental.status_exported'));
            this._render();
        }
    }

    private _disposeAllGpuScenes(): void {
        this._gpuScenesByKey.forEach((cached) => {
            Renderer.Get.disposeExperimentalScene(cached.gpuScene);
        });
        this._gpuScenesByKey.clear();
    }

    private _pruneUnusedGpuScenes(): void {
        const activeKeys = new Set<string>();
        this._cameraEntries.forEach((entry) => {
            if (entry.boundSceneKey) {
                activeKeys.add(entry.boundSceneKey);
            }
        });
        const keys = Array.from(this._gpuScenesByKey.keys());
        for (let i = 0; i < keys.length; ++i) {
            const key = keys[i];
            if (!activeKeys.has(key)) {
                const cached = this._gpuScenesByKey.get(key);
                Renderer.Get.disposeExperimentalScene(cached?.gpuScene);
                this._gpuScenesByKey.delete(key);
            }
        }
    }

    private _getOrBuildGpuScene(sceneKey: string | null): IExperimentalGpuScene | null {
        if (!sceneKey) {
            return null;
        }
        const existing = this._gpuScenesByKey.get(sceneKey);
        if (existing) {
            return existing.gpuScene;
        }
        const sepIdx = sceneKey.lastIndexOf(':');
        if (sepIdx <= 0) {
            return null;
        }
        const sourceNodeId = sceneKey.slice(0, sepIdx);
        const version = parseInt(sceneKey.slice(sepIdx + 1), 10);
        const runtime = this._runtimeByNodeId.get(sourceNodeId);
        if (!runtime?.data || runtime.version !== version) {
            return null;
        }

        let gpuScene: IExperimentalGpuScene | null = null;
        if (runtime.kind === 'mesh' && runtime.data instanceof Mesh) {
            gpuScene = Renderer.Get.createExperimentalSceneFromMesh(runtime.data);
        } else if (runtime.kind === 'voxels' && runtime.data instanceof VoxelMesh) {
            gpuScene = Renderer.Get.createExperimentalSceneFromVoxels(runtime.data, true);
        } else if (runtime.kind === 'blocks' && runtime.data instanceof BlockMesh) {
            gpuScene = Renderer.Get.createExperimentalSceneFromBlocks(runtime.data);
        }

        this._gpuScenesByKey.set(sceneKey, {
            sourceNodeId,
            version,
            gpuScene,
        });
        return gpuScene;
    }

    private _markVisibleCamerasDirty(): void {
        this._cameraEntries.forEach((entry) => {
            entry.dirty = true;
        });
    }

    private _syncViewportWithViewerNodes(): void {
        if (!this._isActive) {
            return;
        }
        const openCameraIds = this._getOpenCameraPanels().map((c) => c.id);
        const panelIds = getAllPanelIds(this._state);
        const viewers: IViewerBindingInput[] = [];

        for (let i = 0; i < panelIds.length; ++i) {
            const panelId = panelIds[i];
            const graph = this._graphsByPanelId[panelId];
            if (!graph) continue;
            for (let j = 0; j < graph.nodes.length; ++j) {
                const node = graph.nodes[j];
                if (node.type !== 'viewer') continue;
                const connected = getConnectedSourceForInput(graph, node.id, 'in');
                if (!connected) continue;
                const runtime = this._runtimeByNodeId.get(connected.sourceNode.id);
                if (!runtime?.data) continue;
                viewers.push({
                    panelId,
                    nodeId: node.id,
                    targetCameraPanelId: node.targetCameraPanelId,
                    sourceNodeId: connected.sourceNode.id,
                    runtimeVersion: runtime.version,
                });
            }
        }

        const bindings = resolveCameraPanelBindings(openCameraIds, viewers);
        for (let i = 0; i < openCameraIds.length; ++i) {
            const camId = openCameraIds[i];
            const entry = this._ensureCameraEntry(camId);
            const bound = bindings.get(camId) ?? null;
            const nextSceneKey = bound ? bound.sceneCacheKey : null;
            const nextSourceId = bound ? bound.sourceNodeId : null;
            if (entry.boundSceneKey !== nextSceneKey) {
                if (nextSourceId && nextSourceId !== entry.boundSourceId) {
                    entry.camera.reset();
                }
                entry.boundSourceId = nextSourceId;
                entry.boundSceneKey = nextSceneKey;
                entry.dirty = true;
            }
        }

        this._pruneUnusedGpuScenes();
    }

    private _armUndockOnThreshold(panelId: string, startEvent: MouseEvent): void {
        const startX = startEvent.clientX;
        const startY = startEvent.clientY;

        const onMouseMove = (moveEvent: MouseEvent) => {
            const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
            if (dist >= 6) {
                cleanup();
                this._beginImmediateUndockDrag(panelId, moveEvent);
            }
        };

        const onMouseUp = () => {
            cleanup();
        };

        const cleanup = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginImmediateUndockDrag(panelId: string, event: MouseEvent): void {
        const { el, width, height } = this._getWorkspaceMetrics();
        const wsRect = el.getBoundingClientRect();
        const localX = event.clientX - wsRect.left;
        const localY = event.clientY - wsRect.top;

        const undocked = undockPanel(this._state, panelId, localX, localY, width, height);
        this._state = undocked.state;
        const floatPanel = undocked.floatingPanel;
        if (!floatPanel) {
            this._persistWorkspace();
            this._render();
            return;
        }
        this._startFloatingDragLoop(panelId, floatPanel, event.clientX, event.clientY);
    }

    private _beginFloatingDrag(panelId: string, startEvent: MouseEvent): void {
        this._state = bringFloatingPanelToFront(this._state, panelId);
        const floatPanel = this._state.floating.find((f) => f.item.id === panelId);
        if (!floatPanel) {
            return;
        }
        this._startFloatingDragLoop(panelId, floatPanel, startEvent.clientX, startEvent.clientY);
    }

    private _updatePanelDropPreviewDOM(): void {
        if (!this._rootEl || !this._activeDrag) return;
        const dropOverlay = this._rootEl.querySelector<HTMLElement>('#exp-drop-overlay');
        if (!dropOverlay) return;

        const drag = this._activeDrag;
        const existingPreview = dropOverlay.querySelector<HTMLElement>('#exp-drop-preview');
        const activeTarget = drag.armedTarget ?? drag.candidateTarget;
        const activeRect = drag.armedTarget ? drag.armedPreviewRect : drag.candidatePreviewRect;
        const isArmed = Boolean(drag.armedTarget && drag.armedPreviewRect);

        if (activeTarget && activeRect) {
            const targetLabel = this._getDropLabel(activeTarget);
            const label = isArmed ? targetLabel : `${LOC('experimental.panel_hold_to_dock')} — ${targetLabel}`;
            if (existingPreview) {
                existingPreview.style.left = `${activeRect.x}px`;
                existingPreview.style.top = `${activeRect.y}px`;
                existingPreview.style.width = `${activeRect.width}px`;
                existingPreview.style.height = `${activeRect.height}px`;
                existingPreview.classList.toggle('is-armed', isArmed);
                existingPreview.classList.toggle('is-dwelling', !isArmed);
                existingPreview.setAttribute('data-drop-armed', isArmed ? '1' : '0');
                const badge = existingPreview.querySelector('.exp-drop-preview-badge');
                if (badge) badge.textContent = label;
            } else {
                dropOverlay.insertAdjacentHTML('beforeend', `
                    <div class="exp-drop-preview ${isArmed ? 'is-armed' : 'is-dwelling'}" id="exp-drop-preview" data-drop-armed="${isArmed ? '1' : '0'}" style="left: ${activeRect.x}px; top: ${activeRect.y}px; width: ${activeRect.width}px; height: ${activeRect.height}px;">
                        <span class="exp-drop-preview-badge">${this._escapeHTML(label)}</span>
                    </div>
                `);
            }
        } else if (existingPreview) {
            existingPreview.remove();
        }
    }

    private _startFloatingDragLoop(
        panelId: string,
        initialPanel: IFloatingPanel,
        startClientX: number,
        startClientY: number,
    ): void {
        const { el } = this._getWorkspaceMetrics();
        const wsRect = el.getBoundingClientRect();
        const localStartX = startClientX - wsRect.left;
        const localStartY = startClientY - wsRect.top;

        this._activeDrag = {
            panelId,
            grabOffsetX: Math.max(24, Math.min(initialPanel.width - 24, localStartX - initialPanel.x)),
            grabOffsetY: Math.max(8, Math.min(28, localStartY - initialPanel.y)),
            candidateTarget: null,
            candidatePreviewRect: null,
            armedTarget: null,
            armedPreviewRect: null,
            dwellTimer: null,
        };

        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        this._render();

        const schedulePanelDwell = (target: TDockDropTarget, previewRect: IWorkspaceRect) => {
            if (!this._activeDrag) return;
            if (this._activeDrag.dwellTimer !== null) {
                window.clearTimeout(this._activeDrag.dwellTimer);
            }
            this._activeDrag.dwellTimer = window.setTimeout(() => {
                if (
                    !this._isActive ||
                    !this._activeDrag ||
                    !areDockDropTargetsEqual(this._activeDrag.candidateTarget, target)
                ) {
                    return;
                }
                this._activeDrag.armedTarget = this._activeDrag.candidateTarget;
                this._activeDrag.armedPreviewRect = this._activeDrag.candidatePreviewRect ?? previewRect;
                this._activeDrag.dwellTimer = null;
                this._updatePanelDropPreviewDOM();
            }, PANEL_DOCK_DWELL_MS);
        };

        const onMouseMove = (moveEvent: MouseEvent) => {
            if (!this._activeDrag) return;
            const { el: curEl, width, height } = this._getWorkspaceMetrics();
            const curRect = curEl.getBoundingClientRect();
            const px = moveEvent.clientX - curRect.left;
            const py = moveEvent.clientY - curRect.top;

            this._state = moveFloatingPanel(
                this._state,
                panelId,
                px - this._activeDrag.grabOffsetX,
                py - this._activeDrag.grabOffsetY,
                width,
                height,
            );

            const panelEl = this._rootEl?.querySelector<HTMLElement>(`[data-floating-id="${panelId}"]`);
            const updatedFloat = this._state.floating.find((f) => f.item.id === panelId);
            if (panelEl && updatedFloat) {
                panelEl.style.left = `${updatedFloat.x}px`;
                panelEl.style.top = `${updatedFloat.y}px`;
            }

            const resolved = resolveDockDropTarget(this._state, px, py, width, height);
            const nextTarget = resolved?.target ?? null;
            const nextRect = resolved?.previewRect ?? null;

            if (!areDockDropTargetsEqual(nextTarget, this._activeDrag.candidateTarget)) {
                if (this._activeDrag.dwellTimer !== null) {
                    window.clearTimeout(this._activeDrag.dwellTimer);
                    this._activeDrag.dwellTimer = null;
                }
                this._activeDrag.candidateTarget = nextTarget;
                this._activeDrag.candidatePreviewRect = nextRect;
                this._activeDrag.armedTarget = null;
                this._activeDrag.armedPreviewRect = null;
                if (nextTarget && nextRect) {
                    schedulePanelDwell(nextTarget, nextRect);
                }
            } else {
                this._activeDrag.candidatePreviewRect = nextRect;
                if (this._activeDrag.armedTarget) {
                    this._activeDrag.armedPreviewRect = nextRect;
                }
            }

            this._updatePanelDropPreviewDOM();
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';

            const drag = this._activeDrag;
            if (drag?.dwellTimer !== null && drag?.dwellTimer !== undefined) {
                window.clearTimeout(drag.dwellTimer);
            }
            const armedTarget = drag?.armedTarget ?? null;
            this._activeDrag = null;
            if (armedTarget) {
                this._state = dockPanel(this._state, panelId, armedTarget);
            }
            this._persistWorkspace();
            this._render();
            this._syncViewportWithViewerNodes();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginFloatingResize(panelId: string, dir: string, startEvent: MouseEvent): void {
        const panel = this._state.floating.find((f) => f.item.id === panelId);
        if (!panel) return;
        const startRect = { x: panel.x, y: panel.y, width: panel.width, height: panel.height };
        const startX = startEvent.clientX;
        const startY = startEvent.clientY;

        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent: MouseEvent) => {
            const { width: wsW, height: wsH } = this._getWorkspaceMetrics();
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;

            let nextX = startRect.x;
            let nextY = startRect.y;
            let nextW = startRect.width;
            let nextH = startRect.height;

            if (dir.includes('e')) {
                nextW = Math.max(FLOATING_MIN_WIDTH, startRect.width + dx);
            }
            if (dir.includes('w')) {
                const maxLeft = startRect.x + startRect.width - FLOATING_MIN_WIDTH;
                nextX = Math.min(maxLeft, Math.max(0, startRect.x + dx));
                nextW = startRect.x + startRect.width - nextX;
            }
            if (dir.includes('s')) {
                nextH = Math.max(FLOATING_MIN_HEIGHT, startRect.height + dy);
            }
            if (dir.includes('n')) {
                const maxTop = startRect.y + startRect.height - FLOATING_MIN_HEIGHT;
                nextY = Math.min(maxTop, Math.max(0, startRect.y + dy));
                nextH = startRect.y + startRect.height - nextY;
            }

            this._state = resizeFloatingPanel(
                this._state,
                panelId,
                { x: nextX, y: nextY, width: nextW, height: nextH },
                wsW,
                wsH,
            );

            const panelEl = this._rootEl?.querySelector<HTMLElement>(`[data-floating-id="${panelId}"]`);
            const updated = this._state.floating.find((f) => f.item.id === panelId);
            if (panelEl && updated) {
                panelEl.style.left = `${updated.x}px`;
                panelEl.style.top = `${updated.y}px`;
                panelEl.style.width = `${updated.width}px`;
                panelEl.style.height = `${updated.height}px`;
            }
            const entry = this._cameraEntries.get(panelId);
            if (entry) {
                entry.dirty = true;
            }
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.userSelect = '';
            this._persistWorkspace();
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginDockedSideResize(side: TDockSide, startEvent: MouseEvent): void {
        const startThickness = this._state.sides[side].thickness;
        const startX = startEvent.clientX;
        const startY = startEvent.clientY;
        const cursor = (side === 'left' || side === 'right') ? 'ew-resize' : 'ns-resize';

        document.body.style.cursor = cursor;
        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent: MouseEvent) => {
            const { width, height } = this._getWorkspaceMetrics();
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;
            let requested = startThickness;
            if (side === 'left') requested = startThickness + dx;
            else if (side === 'right') requested = startThickness - dx;
            else if (side === 'top') requested = startThickness + dy;
            else requested = startThickness - dy;

            this._state = resizeDockedSide(this._state, side, requested, width, height);
            this._applyDockedLayoutWithoutRewiring();
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            this._persistWorkspace();
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginSlotSplitResize(side: TDockSide, leftSlotIndex: number, startEvent: MouseEvent): void {
        const horizontal = side === 'top' || side === 'bottom';
        let lastCoord = horizontal ? startEvent.clientX : startEvent.clientY;
        const cursor = horizontal ? 'col-resize' : 'row-resize';

        document.body.style.cursor = cursor;
        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent: MouseEvent) => {
            const { width, height } = this._getWorkspaceMetrics();
            const layout = computeDockLayout(this._state, width, height);
            const sideRect = layout.sideRects[side];
            if (!sideRect) return;

            const curCoord = horizontal ? moveEvent.clientX : moveEvent.clientY;
            const delta = curCoord - lastCoord;
            lastCoord = curCoord;
            const totalSpan = horizontal ? sideRect.width : sideRect.height;

            this._state = resizeDockedSlotSplit(this._state, side, leftSlotIndex, delta, totalSpan);
            this._applyDockedLayoutWithoutRewiring();
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            this._persistWorkspace();
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _updateActionBarDropOverlayDOM(): void {
        if (!this._rootEl || !this._actionBarDrag) return;
        const drag = this._actionBarDrag;
        const activeBar = this._rootEl.querySelector<HTMLElement>('#exp-actions-bar');
        if (activeBar) {
            activeBar.setAttribute('data-bar-armed-side', drag.armedSide ?? '');
            activeBar.setAttribute('data-bar-side', drag.armedSide ?? this._actionBar.side);
        }
        this._rootEl.querySelectorAll<HTMLElement>('#exp-actionbar-drop-overlay [data-bar-edge]').forEach((zone) => {
            const side = zone.dataset.barEdge as TDockSide | undefined;
            if (!side) return;
            const isContact = drag.contactSide === side;
            const isArmed = drag.armedSide === side;
            const isDwelling = isContact && !isArmed;
            zone.classList.toggle('is-dwelling', isDwelling);
            zone.classList.toggle('is-hovered', isArmed);
            zone.classList.toggle('is-armed', isArmed);
            const hint = zone.querySelector<HTMLElement>('.exp-bar-edge-hint');
            if (hint) {
                hint.textContent = isArmed ?
                    this._getDropLabel({ side, mode: 'side' }) :
                    isDwelling ?
                        LOC('experimental.action_bar_hold_to_dock') :
                        '';
            }
        });
    }

    private _beginActionBarDrag(startEvent: MouseEvent): void {
        if (!this._rootEl) return;
        const barEl = this._rootEl.querySelector<HTMLElement>('#exp-actions-bar');
        if (!barEl) return;

        const { el, width, height } = this._getWorkspaceMetrics();
        const wsRect = el.getBoundingClientRect();
        const barRect = barEl.getBoundingClientRect();
        const grabOffsetX = Math.max(8, Math.min(barRect.width - 8, startEvent.clientX - barRect.left));
        const grabOffsetY = Math.max(8, Math.min(barRect.height - 8, startEvent.clientY - barRect.top));

        const initialPos = clampActionBarFloatingPos(
            barRect.left - wsRect.left,
            barRect.top - wsRect.top,
            barRect.width,
            barRect.height,
            width,
            height,
        );

        const startedOnEdgeSide = this._actionBar.mode === 'edge' ? this._actionBar.side : null;
        this._isAddMenuOpen = false;
        this._actionBarDrag = {
            startedOnEdgeSide,
            pulledAwayFromStartEdge: false,
            previewX: initialPos.x,
            previewY: initialPos.y,
            contactSide: startedOnEdgeSide,
            armedSide: startedOnEdgeSide,
            dwellTimer: null,
        };

        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        this._render();

        const scheduleDwellForSide = (targetSide: TDockSide) => {
            if (!this._actionBarDrag) return;
            if (this._actionBarDrag.dwellTimer !== null) {
                window.clearTimeout(this._actionBarDrag.dwellTimer);
            }
            this._actionBarDrag.dwellTimer = window.setTimeout(() => {
                if (!this._isActive || !this._actionBarDrag || this._actionBarDrag.contactSide !== targetSide) {
                    return;
                }
                this._actionBarDrag.armedSide = targetSide;
                this._actionBarDrag.dwellTimer = null;
                this._updateActionBarDropOverlayDOM();
            }, ACTION_BAR_DWELL_MS);
        };

        const onMouseMove = (moveEvent: MouseEvent) => {
            if (!this._actionBarDrag) return;
            const { el: curEl, width: curW, height: curH } = this._getWorkspaceMetrics();
            const curWs = curEl.getBoundingClientRect();
            const px = moveEvent.clientX - curWs.left;
            const py = moveEvent.clientY - curWs.top;

            const activeBar = this._rootEl?.querySelector<HTMLElement>('#exp-actions-bar');
            const barW = activeBar?.offsetWidth || barRect.width || 280;
            const barH = activeBar?.offsetHeight || barRect.height || 38;
            const rawBarX = px - grabOffsetX;
            const rawBarY = py - grabOffsetY;
            const nextPos = clampActionBarFloatingPos(
                rawBarX,
                rawBarY,
                barW,
                barH,
                curW,
                curH,
            );
            this._actionBarDrag.previewX = nextPos.x;
            this._actionBarDrag.previewY = nextPos.y;

            if (activeBar) {
                activeBar.style.left = `${nextPos.x}px`;
                activeBar.style.top = `${nextPos.y}px`;
            }

            let contact = resolveActionBarEdgeContact(
                rawBarX,
                rawBarY,
                barW,
                barH,
                px,
                py,
                curW,
                curH,
            );

            // While sliding along the initially docked edge before pulling away into floating,
            // keep that starting edge preferred so corners do not immediately interrupt sliding.
            const startSide = this._actionBarDrag.startedOnEdgeSide;
            if (startSide && !this._actionBarDrag.pulledAwayFromStartEdge) {
                const stillNearStartEdge = (
                    (startSide === 'top' && (rawBarY <= 16 || py <= 20)) ||
                    (startSide === 'bottom' && (rawBarY + barH >= curH - 16 || py >= curH - 20)) ||
                    (startSide === 'left' && (rawBarX <= 16 || px <= 20)) ||
                    (startSide === 'right' && (rawBarX + barW >= curW - 16 || px >= curW - 20))
                );
                if (stillNearStartEdge) {
                    contact = startSide;
                } else {
                    this._actionBarDrag.pulledAwayFromStartEdge = true;
                }
            }

            if (contact !== this._actionBarDrag.contactSide) {
                if (this._actionBarDrag.dwellTimer !== null) {
                    window.clearTimeout(this._actionBarDrag.dwellTimer);
                    this._actionBarDrag.dwellTimer = null;
                }
                this._actionBarDrag.contactSide = contact;
                if (contact === null) {
                    this._actionBarDrag.armedSide = null;
                } else if (
                    startSide &&
                    !this._actionBarDrag.pulledAwayFromStartEdge &&
                    contact === startSide
                ) {
                    this._actionBarDrag.armedSide = contact;
                } else {
                    this._actionBarDrag.armedSide = null;
                    scheduleDwellForSide(contact);
                }
                this._updateActionBarDropOverlayDOM();
            } else if (contact === null && this._actionBarDrag.armedSide !== null) {
                this._actionBarDrag.armedSide = null;
                this._updateActionBarDropOverlayDOM();
            }
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';

            const drag = this._actionBarDrag;
            if (drag?.dwellTimer !== null && drag?.dwellTimer !== undefined) {
                window.clearTimeout(drag.dwellTimer);
            }
            const activeBar = this._rootEl?.querySelector<HTMLElement>('#exp-actions-bar');
            const barW = activeBar?.offsetWidth || barRect.width || 280;
            const barH = activeBar?.offsetHeight || barRect.height || 38;
            const { width: curW, height: curH } = this._getWorkspaceMetrics();

            this._actionBarDrag = null;
            if (drag) {
                if (drag.armedSide) {
                    const edgeOffset = computeActionBarEdgeOffset(
                        drag.previewX,
                        drag.previewY,
                        barW,
                        barH,
                        drag.armedSide,
                        curW,
                        curH,
                    );
                    this._actionBar = {
                        ...this._actionBar,
                        mode: 'edge',
                        side: drag.armedSide,
                        edgeOffset,
                    };
                } else {
                    this._actionBar = {
                        ...this._actionBar,
                        mode: 'floating',
                        x: drag.previewX,
                        y: drag.previewY,
                    };
                }
            }
            this._persistWorkspace();
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _beginCenterSlotSplitResize(leftSlotIndex: number, startEvent: MouseEvent): void {
        let lastCoord = startEvent.clientX;
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const onMouseMove = (moveEvent: MouseEvent) => {
            const { width, height } = this._getWorkspaceMetrics();
            const layout = computeDockLayout(this._state, width, height);
            const delta = moveEvent.clientX - lastCoord;
            lastCoord = moveEvent.clientX;
            this._state = resizeCenterSlotSplit(this._state, leftSlotIndex, delta, layout.viewport.width);
            this._applyDockedLayoutWithoutRewiring();
        };

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            this._persistWorkspace();
            this._render();
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    }

    private _applyDockedLayoutWithoutRewiring(): void {
        if (!this._rootEl) return;
        const { width, height } = this._getWorkspaceMetrics();
        const layout = computeDockLayout(this._state, width, height);

        const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
        for (const side of sides) {
            const sideRect = layout.sideRects[side];
            const slots = this._state.sides[side].slots;
            if (!sideRect || slots.length === 0) continue;
            const horizontal = side === 'top' || side === 'bottom';

            const sideResizer = this._rootEl.querySelector<HTMLElement>(`[data-exp-resize-side="${side}"]`);
            if (sideResizer) {
                if (side === 'left') {
                    sideResizer.style.left = `${sideRect.x + sideRect.width - 3}px`;
                    sideResizer.style.top = `${sideRect.y}px`;
                    sideResizer.style.height = `${sideRect.height}px`;
                } else if (side === 'right') {
                    sideResizer.style.left = `${sideRect.x - 3}px`;
                    sideResizer.style.top = `${sideRect.y}px`;
                    sideResizer.style.height = `${sideRect.height}px`;
                } else if (side === 'top') {
                    sideResizer.style.left = `${sideRect.x}px`;
                    sideResizer.style.top = `${sideRect.y + sideRect.height - 3}px`;
                    sideResizer.style.width = `${sideRect.width}px`;
                } else {
                    sideResizer.style.left = `${sideRect.x}px`;
                    sideResizer.style.top = `${sideRect.y - 3}px`;
                    sideResizer.style.width = `${sideRect.width}px`;
                }
            }

            slots.forEach((slot, idx) => {
                const slotRect = layout.slotRects[slot.id];
                const slotEl = this._rootEl?.querySelector<HTMLElement>(`[data-slot-id="${slot.id}"].exp-slot`);
                if (slotEl && slotRect) {
                    slotEl.style.left = `${slotRect.x}px`;
                    slotEl.style.top = `${slotRect.y}px`;
                    slotEl.style.width = `${slotRect.width}px`;
                    slotEl.style.height = `${slotRect.height}px`;
                }
                const splitResizer = this._rootEl?.querySelector<HTMLElement>(
                    `[data-exp-split-side="${side}"][data-exp-split-index="${idx}"]`,
                );
                if (splitResizer && slotRect) {
                    if (horizontal) {
                        splitResizer.style.left = `${slotRect.x + slotRect.width - 3}px`;
                        splitResizer.style.top = `${slotRect.y}px`;
                        splitResizer.style.height = `${slotRect.height}px`;
                    } else {
                        splitResizer.style.left = `${slotRect.x}px`;
                        splitResizer.style.top = `${slotRect.y + slotRect.height - 3}px`;
                        splitResizer.style.width = `${slotRect.width}px`;
                    }
                }
            });
        }

        this._state.center.forEach((slot, idx) => {
            const slotRect = layout.slotRects[slot.id];
            const slotEl = this._rootEl?.querySelector<HTMLElement>(`[data-slot-id="${slot.id}"].exp-slot`);
            if (slotEl && slotRect) {
                slotEl.style.left = `${slotRect.x}px`;
                slotEl.style.top = `${slotRect.y}px`;
                slotEl.style.width = `${slotRect.width}px`;
                slotEl.style.height = `${slotRect.height}px`;
            }
            const splitResizer = this._rootEl?.querySelector<HTMLElement>(
                `[data-exp-center-split-index="${idx}"]`,
            );
            if (splitResizer && slotRect) {
                splitResizer.style.left = `${slotRect.x + slotRect.width - 3}px`;
                splitResizer.style.top = `${slotRect.y}px`;
                splitResizer.style.height = `${slotRect.height}px`;
            }
        });

        layout.cornerHandles.forEach((h) => {
            const cEl = this._rootEl?.querySelector<HTMLElement>(`[data-exp-corner="${h.corner}"]`);
            if (cEl) {
                cEl.style.left = `${h.x}px`;
                cEl.style.top = `${h.y}px`;
            }
        });

        this._markVisibleCamerasDirty();
        this._syncAllPanelWiresDOM();
        this._hooks?.onLayoutChanged();
    }

    private _escapeHTML(str: string): string {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
}
