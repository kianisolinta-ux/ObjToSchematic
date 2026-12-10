import {
    deserializeNodeGraph,
    IExperimentalNodeGraphState,
    serializeNodeGraph,
} from './experimental_node_graph';

export type TDockSide = 'left' | 'right' | 'top' | 'bottom';
export type TCornerKey = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
export type TExperimentalPanelKind = 'nodes' | 'viewport-camera';
export type TActionBarMode = 'edge' | 'floating';

export interface IExperimentalPanelItem {
    id: string;
    kind: TExperimentalPanelKind;
    title: string;
}

export interface IDockSlot {
    id: string;
    tabs: IExperimentalPanelItem[];
    activeTabId: string;
    sizeFraction: number;
}

export interface IDockedSide {
    thickness: number;
    slots: IDockSlot[];
}

export interface IFloatingPanel {
    item: IExperimentalPanelItem;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface IExperimentalActionBarState {
    mode: TActionBarMode;
    side: TDockSide;
    pinned: boolean;
    edgeOffset: number;
    x: number;
    y: number;
}

export interface IWorkspaceRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface ICornerHandleLayout {
    corner: TCornerKey;
    x: number;
    y: number;
    sideA: TDockSide;
    sideB: TDockSide;
    activeSide: TDockSide;
}

export interface IComputedDockLayout {
    viewport: IWorkspaceRect;
    sideRects: Record<TDockSide, IWorkspaceRect | null>;
    slotRects: Record<string, IWorkspaceRect>;
    cornerHandles: ICornerHandleLayout[];
}

export type TDockDropTarget =
    | { side: TDockSide; mode: 'side' }
    | { side: TDockSide; mode: 'tab'; slotId: string }
    | { side: TDockSide; mode: 'split-before' | 'split-after'; slotId: string }
    | { mode: 'center' }
    | { mode: 'center-tab'; slotId: string }
    | { mode: 'center-split-before' | 'center-split-after'; slotId: string };

export interface IExperimentalDockState {
    sides: Record<TDockSide, IDockedSide>;
    center: IDockSlot[];
    corners: Record<TCornerKey, TDockSide>;
    floating: IFloatingPanel[];
    nextPanelSeq: number;
}

export interface IDefaultPanelTitles {
    nodes: string;
    camera: string;
}

export const DOCK_MIN_SIDE_THICKNESS = 180;
export const DOCK_DEFAULT_SIDE_THICKNESS = 280;
export const DOCK_DEFAULT_TOP_BOTTOM_THICKNESS = 220;
export const DOCK_MIN_VIEWPORT_WIDTH = 200;
export const DOCK_MIN_VIEWPORT_HEIGHT = 150;
export const FLOATING_MIN_WIDTH = 220;
export const FLOATING_MIN_HEIGHT = 150;
export const FLOATING_DEFAULT_WIDTH = 340;
export const FLOATING_DEFAULT_HEIGHT = 260;
export const CAMERA_FLOATING_DEFAULT_WIDTH = 520;
export const CAMERA_FLOATING_DEFAULT_HEIGHT = 380;

export const ACTION_BAR_DWELL_MS = 420;
export const PANEL_DOCK_DWELL_MS = 420;
export const ACTION_BAR_EDGE_PRESS_THRESHOLD = 10;
export const ACTION_BAR_EDGE_POINTER_THRESHOLD = 12;

export function createInitialActionBarState(): IExperimentalActionBarState {
    return {
        mode: 'edge',
        side: 'top',
        pinned: false,
        edgeOffset: 0.5,
        x: 24,
        y: 12,
    };
}

export function createInitialDockState(): IExperimentalDockState {
    return {
        sides: {
            left: { thickness: DOCK_DEFAULT_SIDE_THICKNESS, slots: [] },
            right: { thickness: DOCK_DEFAULT_SIDE_THICKNESS, slots: [] },
            top: { thickness: DOCK_DEFAULT_TOP_BOTTOM_THICKNESS, slots: [] },
            bottom: { thickness: DOCK_DEFAULT_TOP_BOTTOM_THICKNESS, slots: [] },
        },
        center: [],
        corners: {
            topLeft: 'top',
            topRight: 'top',
            bottomLeft: 'bottom',
            bottomRight: 'bottom',
        },
        floating: [],
        nextPanelSeq: 1,
    };
}

function cloneSlots(slots: IDockSlot[]): IDockSlot[] {
    return slots.map((s) => ({
        ...s,
        tabs: s.tabs.map((t) => ({ ...t })),
    }));
}

function cloneState(state: IExperimentalDockState): IExperimentalDockState {
    return {
        sides: {
            left: {
                thickness: state.sides.left.thickness,
                slots: cloneSlots(state.sides.left.slots),
            },
            right: {
                thickness: state.sides.right.thickness,
                slots: cloneSlots(state.sides.right.slots),
            },
            top: {
                thickness: state.sides.top.thickness,
                slots: cloneSlots(state.sides.top.slots),
            },
            bottom: {
                thickness: state.sides.bottom.thickness,
                slots: cloneSlots(state.sides.bottom.slots),
            },
        },
        center: cloneSlots(state.center),
        corners: { ...state.corners },
        floating: state.floating.map((f) => ({
            ...f,
            item: { ...f.item },
        })),
        nextPanelSeq: state.nextPanelSeq,
    };
}

function normalizeSlotFractions(slots: IDockSlot[]): void {
    if (slots.length === 0) {
        return;
    }
    let sum = 0;
    for (let i = 0; i < slots.length; ++i) {
        sum += Math.max(0.05, slots[i].sizeFraction);
    }
    if (sum <= 0) {
        const equal = 1 / slots.length;
        for (let i = 0; i < slots.length; ++i) {
            slots[i].sizeFraction = equal;
        }
        return;
    }
    for (let i = 0; i < slots.length; ++i) {
        slots[i].sizeFraction = Math.max(0.05, slots[i].sizeFraction) / sum;
    }
}

function clampSidePairThickness(
    reqA: number,
    hasA: boolean,
    reqB: number,
    hasB: boolean,
    totalSpan: number,
    minViewportSpan: number,
): [number, number] {
    if (!hasA && !hasB) {
        return [0, 0];
    }
    const maxCombined = Math.max(0, totalSpan - minViewportSpan);
    const a = hasA ? Math.max(DOCK_MIN_SIDE_THICKNESS, reqA) : 0;
    const b = hasB ? Math.max(DOCK_MIN_SIDE_THICKNESS, reqB) : 0;
    if (a + b <= maxCombined) {
        return [Math.round(a), Math.round(b)];
    }
    if (maxCombined <= 0) {
        return [0, 0];
    }
    if (hasA && hasB) {
        const ratio = maxCombined / (a + b);
        const clampedA = Math.round(a * ratio);
        const clampedB = Math.max(0, Math.round(maxCombined - clampedA));
        return [clampedA, clampedB];
    }
    if (hasA) {
        return [Math.round(maxCombined), 0];
    }
    return [0, Math.round(maxCombined)];
}

function layoutSlotsLinear(
    slots: IDockSlot[],
    containerRect: IWorkspaceRect,
    horizontal: boolean,
    slotRects: Record<string, IWorkspaceRect>,
): void {
    if (slots.length === 0 || containerRect.width <= 0 || containerRect.height <= 0) {
        return;
    }
    let cursor = horizontal ? containerRect.x : containerRect.y;
    const totalSpan = horizontal ? containerRect.width : containerRect.height;
    let fractionSum = 0;
    for (let i = 0; i < slots.length; ++i) {
        fractionSum += Math.max(0.05, slots[i].sizeFraction);
    }
    for (let i = 0; i < slots.length; ++i) {
        const slot = slots[i];
        const isLast = i === slots.length - 1;
        const span = isLast ?
            Math.max(0, (horizontal ? containerRect.x + containerRect.width : containerRect.y + containerRect.height) - cursor) :
            Math.round(totalSpan * (Math.max(0.05, slot.sizeFraction) / fractionSum));
        slotRects[slot.id] = horizontal ?
            { x: cursor, y: containerRect.y, width: span, height: containerRect.height } :
            { x: containerRect.x, y: cursor, width: containerRect.width, height: span };
        cursor += span;
    }
}

export function computeDockLayout(
    state: IExperimentalDockState,
    workspaceWidth: number,
    workspaceHeight: number,
): IComputedDockLayout {
    const W = Math.max(1, Math.round(workspaceWidth));
    const H = Math.max(1, Math.round(workspaceHeight));

    const hasLeft = state.sides.left.slots.length > 0;
    const hasRight = state.sides.right.slots.length > 0;
    const hasTop = state.sides.top.slots.length > 0;
    const hasBottom = state.sides.bottom.slots.length > 0;

    const [leftW, rightW] = clampSidePairThickness(
        state.sides.left.thickness,
        hasLeft,
        state.sides.right.thickness,
        hasRight,
        W,
        DOCK_MIN_VIEWPORT_WIDTH,
    );
    const [topH, bottomH] = clampSidePairThickness(
        state.sides.top.thickness,
        hasTop,
        state.sides.bottom.thickness,
        hasBottom,
        H,
        DOCK_MIN_VIEWPORT_HEIGHT,
    );

    const sideRects: Record<TDockSide, IWorkspaceRect | null> = {
        left: null,
        right: null,
        top: null,
        bottom: null,
    };

    if (hasTop && topH > 0) {
        const leftOffset = (hasLeft && state.corners.topLeft === 'left') ? leftW : 0;
        const rightOffset = (hasRight && state.corners.topRight === 'right') ? rightW : 0;
        sideRects.top = {
            x: leftOffset,
            y: 0,
            width: Math.max(0, W - leftOffset - rightOffset),
            height: topH,
        };
    }

    if (hasBottom && bottomH > 0) {
        const leftOffset = (hasLeft && state.corners.bottomLeft === 'left') ? leftW : 0;
        const rightOffset = (hasRight && state.corners.bottomRight === 'right') ? rightW : 0;
        sideRects.bottom = {
            x: leftOffset,
            y: H - bottomH,
            width: Math.max(0, W - leftOffset - rightOffset),
            height: bottomH,
        };
    }

    if (hasLeft && leftW > 0) {
        const topOffset = (hasTop && state.corners.topLeft === 'top') ? topH : 0;
        const bottomOffset = (hasBottom && state.corners.bottomLeft === 'bottom') ? bottomH : 0;
        sideRects.left = {
            x: 0,
            y: topOffset,
            width: leftW,
            height: Math.max(0, H - topOffset - bottomOffset),
        };
    }

    if (hasRight && rightW > 0) {
        const topOffset = (hasTop && state.corners.topRight === 'top') ? topH : 0;
        const bottomOffset = (hasBottom && state.corners.bottomRight === 'bottom') ? bottomH : 0;
        sideRects.right = {
            x: W - rightW,
            y: topOffset,
            width: rightW,
            height: Math.max(0, H - topOffset - bottomOffset),
        };
    }

    const viewport: IWorkspaceRect = {
        x: leftW,
        y: topH,
        width: Math.max(0, W - leftW - rightW),
        height: Math.max(0, H - topH - bottomH),
    };

    const slotRects: Record<string, IWorkspaceRect> = {};
    const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
    for (const side of sides) {
        const sRect = sideRects[side];
        const slots = state.sides[side].slots;
        if (!sRect || slots.length === 0) {
            continue;
        }
        layoutSlotsLinear(slots, sRect, side === 'top' || side === 'bottom', slotRects);
    }

    if (state.center.length > 0) {
        layoutSlotsLinear(state.center, viewport, true, slotRects);
    }

    const cornerHandles: ICornerHandleLayout[] = [];
    if (hasTop && hasLeft && topH > 0 && leftW > 0) {
        cornerHandles.push({
            corner: 'topLeft',
            x: leftW,
            y: topH,
            sideA: 'top',
            sideB: 'left',
            activeSide: state.corners.topLeft,
        });
    }
    if (hasTop && hasRight && topH > 0 && rightW > 0) {
        cornerHandles.push({
            corner: 'topRight',
            x: W - rightW,
            y: topH,
            sideA: 'top',
            sideB: 'right',
            activeSide: state.corners.topRight,
        });
    }
    if (hasBottom && hasLeft && bottomH > 0 && leftW > 0) {
        cornerHandles.push({
            corner: 'bottomLeft',
            x: leftW,
            y: H - bottomH,
            sideA: 'bottom',
            sideB: 'left',
            activeSide: state.corners.bottomLeft,
        });
    }
    if (hasBottom && hasRight && bottomH > 0 && rightW > 0) {
        cornerHandles.push({
            corner: 'bottomRight',
            x: W - rightW,
            y: H - bottomH,
            sideA: 'bottom',
            sideB: 'right',
            activeSide: state.corners.bottomRight,
        });
    }

    return {
        viewport,
        sideRects,
        slotRects,
        cornerHandles,
    };
}

export const EDGE_GUIDE_DEPTH = 10;
export const EDGE_GUIDE_HIT_DEPTH = 14;
export const EDGE_GUIDE_HORIZONTAL_SPAN = 84;
export const EDGE_GUIDE_VERTICAL_SPAN = 72;
export const CENTER_GUIDE_WIDTH = 76;
export const CENTER_GUIDE_HEIGHT = 28;

export function getCenterDropGuideRect(viewport: IWorkspaceRect): IWorkspaceRect | null {
    if (viewport.width < 48 || viewport.height < 40) {
        return null;
    }
    const width = Math.min(viewport.width - 12, CENTER_GUIDE_WIDTH);
    const height = Math.min(viewport.height - 12, CENTER_GUIDE_HEIGHT);
    const x = viewport.x + Math.round((viewport.width - width) * 0.5);
    const y = viewport.y + Math.round((viewport.height - height) * 0.5);
    return { x, y, width, height };
}

export function getEdgeDropGuideRect(
    state: IExperimentalDockState,
    layout: IComputedDockLayout,
    side: TDockSide,
    workspaceWidth: number,
    workspaceHeight: number,
): IWorkspaceRect | null {
    if (state.sides[side].slots.length > 0) {
        return null;
    }
    const W = Math.max(1, Math.round(workspaceWidth));
    const H = Math.max(1, Math.round(workspaceHeight));

    if (side === 'left' || side === 'right') {
        const y0 = layout.sideRects.top && state.corners.topLeft === 'top' && side === 'left' ?
            layout.sideRects.top.height :
            layout.sideRects.top && state.corners.topRight === 'top' && side === 'right' ?
                layout.sideRects.top.height :
                0;
        const y1 = layout.sideRects.bottom && state.corners.bottomLeft === 'bottom' && side === 'left' ?
            H - layout.sideRects.bottom.height :
            layout.sideRects.bottom && state.corners.bottomRight === 'bottom' && side === 'right' ?
                H - layout.sideRects.bottom.height :
                H;
        const availH = Math.max(0, y1 - y0);
        if (availH < 40) {
            return null;
        }
        const height = Math.min(availH - 16, EDGE_GUIDE_VERTICAL_SPAN);
        const y = y0 + Math.round((availH - height) * 0.5);
        const x = side === 'left' ? 2 : Math.max(0, W - EDGE_GUIDE_DEPTH - 2);
        return { x, y, width: EDGE_GUIDE_DEPTH, height };
    }

    const x0 = layout.sideRects.left && state.corners.topLeft === 'left' && side === 'top' ?
        layout.sideRects.left.width :
        layout.sideRects.left && state.corners.bottomLeft === 'left' && side === 'bottom' ?
            layout.sideRects.left.width :
            0;
    const x1 = layout.sideRects.right && state.corners.topRight === 'right' && side === 'top' ?
        W - layout.sideRects.right.width :
        layout.sideRects.right && state.corners.bottomRight === 'right' && side === 'bottom' ?
            W - layout.sideRects.right.width :
            W;
    const availW = Math.max(0, x1 - x0);
    if (availW < 48) {
        return null;
    }
    const width = Math.min(availW - 16, EDGE_GUIDE_HORIZONTAL_SPAN);
    const x = x0 + Math.round((availW - width) * 0.5);
    const y = side === 'top' ? 2 : Math.max(0, H - EDGE_GUIDE_DEPTH - 2);
    return { x, y, width, height: EDGE_GUIDE_DEPTH };
}

export function addFloatingPanel(
    state: IExperimentalDockState,
    kind: TExperimentalPanelKind,
    title: string,
    workspaceWidth: number,
    workspaceHeight: number,
): { state: IExperimentalDockState; panelId: string } {
    const next = cloneState(state);
    const seq = next.nextPanelSeq++;
    const panelId = `exp-panel-${seq}`;
    const defaultW = kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_WIDTH : FLOATING_DEFAULT_WIDTH;
    const defaultH = kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_HEIGHT : FLOATING_DEFAULT_HEIGHT;
    const width = Math.min(defaultW, Math.max(FLOATING_MIN_WIDTH, workspaceWidth - 40));
    const height = Math.min(defaultH, Math.max(FLOATING_MIN_HEIGHT, workspaceHeight - 80));
    const offset = ((next.floating.length) % 6) * 26;
    const rawX = Math.round((workspaceWidth - width) * 0.5) + offset;
    const rawY = Math.round((workspaceHeight - height) * 0.5) + offset;
    const x = Math.max(12, Math.min(Math.max(12, workspaceWidth - width - 12), rawX));
    const y = Math.max(56, Math.min(Math.max(56, workspaceHeight - height - 12), rawY));

    next.floating.push({
        item: {
            id: panelId,
            kind,
            title,
        },
        x,
        y,
        width,
        height,
    });

    return { state: next, panelId };
}

function extractFromSlotList(slots: IDockSlot[], panelId: string): IExperimentalPanelItem | null {
    for (let si = 0; si < slots.length; ++si) {
        const slot = slots[si];
        const ti = slot.tabs.findIndex((t) => t.id === panelId);
        if (ti !== -1) {
            const [removed] = slot.tabs.splice(ti, 1);
            if (slot.tabs.length === 0) {
                slots.splice(si, 1);
                normalizeSlotFractions(slots);
            } else if (slot.activeTabId === panelId) {
                const nextIdx = Math.min(ti, slot.tabs.length - 1);
                slot.activeTabId = slot.tabs[nextIdx].id;
            }
            return removed;
        }
    }
    return null;
}

function extractPanelItem(
    state: IExperimentalDockState,
    panelId: string,
): IExperimentalPanelItem | null {
    const floatIdx = state.floating.findIndex((f) => f.item.id === panelId);
    if (floatIdx !== -1) {
        const [removed] = state.floating.splice(floatIdx, 1);
        return removed.item;
    }

    const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
    for (const side of sides) {
        const removed = extractFromSlotList(state.sides[side].slots, panelId);
        if (removed) {
            return removed;
        }
    }

    return extractFromSlotList(state.center, panelId);
}

export function moveFloatingPanel(
    state: IExperimentalDockState,
    panelId: string,
    x: number,
    y: number,
    workspaceWidth: number,
    workspaceHeight: number,
): IExperimentalDockState {
    const next = cloneState(state);
    const panel = next.floating.find((f) => f.item.id === panelId);
    if (!panel) {
        return next;
    }
    panel.x = Math.max(0, Math.min(Math.max(0, workspaceWidth - panel.width), Math.round(x)));
    panel.y = Math.max(0, Math.min(Math.max(0, workspaceHeight - panel.height), Math.round(y)));
    return next;
}

export function resizeFloatingPanel(
    state: IExperimentalDockState,
    panelId: string,
    rect: Partial<IWorkspaceRect>,
    workspaceWidth: number,
    workspaceHeight: number,
): IExperimentalDockState {
    const next = cloneState(state);
    const panel = next.floating.find((f) => f.item.id === panelId);
    if (!panel) {
        return next;
    }
    const maxW = Math.max(FLOATING_MIN_WIDTH, workspaceWidth - 16);
    const maxH = Math.max(FLOATING_MIN_HEIGHT, workspaceHeight - 16);
    const width = Math.max(FLOATING_MIN_WIDTH, Math.min(maxW, Math.round(rect.width ?? panel.width)));
    const height = Math.max(FLOATING_MIN_HEIGHT, Math.min(maxH, Math.round(rect.height ?? panel.height)));
    const x = Math.max(0, Math.min(Math.max(0, workspaceWidth - width), Math.round(rect.x ?? panel.x)));
    const y = Math.max(0, Math.min(Math.max(0, workspaceHeight - height), Math.round(rect.y ?? panel.y)));
    panel.x = x;
    panel.y = y;
    panel.width = width;
    panel.height = height;
    return next;
}

export function bringFloatingPanelToFront(
    state: IExperimentalDockState,
    panelId: string,
): IExperimentalDockState {
    const idx = state.floating.findIndex((f) => f.item.id === panelId);
    if (idx === -1 || idx === state.floating.length - 1) {
        return state;
    }
    const next = cloneState(state);
    const [picked] = next.floating.splice(idx, 1);
    next.floating.push(picked);
    return next;
}

function dockIntoSlotList(
    slots: IDockSlot[],
    item: IExperimentalPanelItem,
    nextSeq: () => number,
    mode: 'root' | 'tab' | 'split-before' | 'split-after',
    targetSlotId?: string,
): void {
    if (slots.length === 0 || mode === 'root') {
        const slotId = `slot-${nextSeq()}`;
        slots.push({
            id: slotId,
            tabs: [item],
            activeTabId: item.id,
            sizeFraction: slots.length === 0 ? 1 : 1 / (slots.length + 1),
        });
        normalizeSlotFractions(slots);
        return;
    }

    const slotIdx = targetSlotId ? slots.findIndex((s) => s.id === targetSlotId) : -1;
    if (slotIdx === -1) {
        const slotId = `slot-${nextSeq()}`;
        slots.push({
            id: slotId,
            tabs: [item],
            activeTabId: item.id,
            sizeFraction: 1 / (slots.length + 1),
        });
        normalizeSlotFractions(slots);
        return;
    }

    if (mode === 'tab') {
        const slot = slots[slotIdx];
        slot.tabs.push(item);
        slot.activeTabId = item.id;
        return;
    }

    const targetSlot = slots[slotIdx];
    const halfFraction = Math.max(0.1, targetSlot.sizeFraction * 0.5);
    targetSlot.sizeFraction = halfFraction;
    const newSlot: IDockSlot = {
        id: `slot-${nextSeq()}`,
        tabs: [item],
        activeTabId: item.id,
        sizeFraction: halfFraction,
    };
    const insertIdx = mode === 'split-before' ? slotIdx : slotIdx + 1;
    slots.splice(insertIdx, 0, newSlot);
    normalizeSlotFractions(slots);
}

export function dockPanel(
    state: IExperimentalDockState,
    panelId: string,
    target: TDockDropTarget,
): IExperimentalDockState {
    const next = cloneState(state);
    const item = extractPanelItem(next, panelId);
    if (!item) {
        return next;
    }

    switch (target.mode) {
        case 'center':
        case 'center-tab':
        case 'center-split-before':
        case 'center-split-after': {
            const mappedMode = target.mode === 'center' ?
                'root' :
                target.mode === 'center-tab' ?
                    'tab' :
                    target.mode === 'center-split-before' ?
                        'split-before' :
                        'split-after';
            dockIntoSlotList(
                next.center,
                item,
                () => next.nextPanelSeq++,
                mappedMode,
                'slotId' in target ? target.slotId : undefined,
            );
            return next;
        }
        case 'side':
        case 'tab':
        case 'split-before':
        case 'split-after': {
            const sideObj = next.sides[target.side];
            if ((sideObj.slots.length === 0 || target.mode === 'side') && sideObj.thickness < DOCK_MIN_SIDE_THICKNESS) {
                sideObj.thickness = (target.side === 'top' || target.side === 'bottom') ?
                    DOCK_DEFAULT_TOP_BOTTOM_THICKNESS :
                    DOCK_DEFAULT_SIDE_THICKNESS;
            }
            const mappedMode = target.mode === 'side' ? 'root' : target.mode;
            dockIntoSlotList(
                sideObj.slots,
                item,
                () => next.nextPanelSeq++,
                mappedMode,
                'slotId' in target ? target.slotId : undefined,
            );
            return next;
        }
    }
}

export function undockPanel(
    state: IExperimentalDockState,
    panelId: string,
    pointerX: number,
    pointerY: number,
    workspaceWidth: number,
    workspaceHeight: number,
): { state: IExperimentalDockState; floatingPanel: IFloatingPanel | null } {
    const next = cloneState(state);
    const existingFloat = next.floating.find((f) => f.item.id === panelId);
    if (existingFloat) {
        return { state: next, floatingPanel: existingFloat };
    }

    const item = extractPanelItem(next, panelId);
    if (!item) {
        return { state: next, floatingPanel: null };
    }

    const defaultW = item.kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_WIDTH : FLOATING_DEFAULT_WIDTH;
    const defaultH = item.kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_HEIGHT : FLOATING_DEFAULT_HEIGHT;
    const width = Math.min(defaultW, Math.max(FLOATING_MIN_WIDTH, workspaceWidth - 32));
    const height = Math.min(defaultH, Math.max(FLOATING_MIN_HEIGHT, workspaceHeight - 32));
    const x = Math.max(0, Math.min(Math.max(0, workspaceWidth - width), Math.round(pointerX - width * 0.5)));
    const y = Math.max(0, Math.min(Math.max(0, workspaceHeight - height), Math.round(pointerY - 16)));
    const floatingPanel: IFloatingPanel = {
        item,
        x,
        y,
        width,
        height,
    };
    next.floating.push(floatingPanel);
    return { state: next, floatingPanel };
}

export function closePanel(state: IExperimentalDockState, panelId: string): IExperimentalDockState {
    const next = cloneState(state);
    extractPanelItem(next, panelId);
    return next;
}

export function setActiveTab(
    state: IExperimentalDockState,
    slotId: string,
    tabId: string,
): IExperimentalDockState {
    const next = cloneState(state);
    const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
    for (const side of sides) {
        const slot = next.sides[side].slots.find((s) => s.id === slotId);
        if (slot && slot.tabs.some((t) => t.id === tabId)) {
            slot.activeTabId = tabId;
            return next;
        }
    }
    const centerSlot = next.center.find((s) => s.id === slotId);
    if (centerSlot && centerSlot.tabs.some((t) => t.id === tabId)) {
        centerSlot.activeTabId = tabId;
        return next;
    }
    return next;
}

export function resizeDockedSide(
    state: IExperimentalDockState,
    side: TDockSide,
    newThickness: number,
    workspaceWidth: number,
    workspaceHeight: number,
): IExperimentalDockState {
    const next = cloneState(state);
    const isHorizontal = side === 'left' || side === 'right';
    const opposite: TDockSide = side === 'left' ? 'right' : side === 'right' ? 'left' : side === 'top' ? 'bottom' : 'top';
    const oppOccupied = next.sides[opposite].slots.length > 0;
    const totalSpan = isHorizontal ? workspaceWidth : workspaceHeight;
    const minViewport = isHorizontal ? DOCK_MIN_VIEWPORT_WIDTH : DOCK_MIN_VIEWPORT_HEIGHT;
    const oppThickness = oppOccupied ? next.sides[opposite].thickness : 0;
    const maxThickness = Math.max(DOCK_MIN_SIDE_THICKNESS, totalSpan - minViewport - oppThickness);
    next.sides[side].thickness = Math.max(
        DOCK_MIN_SIDE_THICKNESS,
        Math.min(maxThickness, Math.round(newThickness)),
    );
    return next;
}

function resizeLinearSlotSplit(
    slots: IDockSlot[],
    leftSlotIndex: number,
    deltaPixels: number,
    totalSideSpanPixels: number,
): void {
    if (leftSlotIndex < 0 || leftSlotIndex + 1 >= slots.length || totalSideSpanPixels <= 1) {
        return;
    }
    const a = slots[leftSlotIndex];
    const b = slots[leftSlotIndex + 1];
    const combined = a.sizeFraction + b.sizeFraction;
    const minFrac = Math.min(combined * 0.45, Math.max(0.08, 80 / totalSideSpanPixels));
    const deltaFrac = deltaPixels / totalSideSpanPixels;
    const nextA = Math.max(minFrac, Math.min(combined - minFrac, a.sizeFraction + deltaFrac));
    const nextB = combined - nextA;
    a.sizeFraction = nextA;
    b.sizeFraction = nextB;
}

export function resizeDockedSlotSplit(
    state: IExperimentalDockState,
    side: TDockSide,
    leftSlotIndex: number,
    deltaPixels: number,
    totalSideSpanPixels: number,
): IExperimentalDockState {
    const next = cloneState(state);
    resizeLinearSlotSplit(next.sides[side].slots, leftSlotIndex, deltaPixels, totalSideSpanPixels);
    return next;
}

export function resizeCenterSlotSplit(
    state: IExperimentalDockState,
    leftSlotIndex: number,
    deltaPixels: number,
    totalCenterWidth: number,
): IExperimentalDockState {
    const next = cloneState(state);
    resizeLinearSlotSplit(next.center, leftSlotIndex, deltaPixels, totalCenterWidth);
    return next;
}

export function toggleCornerPriority(
    state: IExperimentalDockState,
    corner: TCornerKey,
): IExperimentalDockState {
    const next = cloneState(state);
    switch (corner) {
        case 'topLeft':
            next.corners.topLeft = next.corners.topLeft === 'top' ? 'left' : 'top';
            break;
        case 'topRight':
            next.corners.topRight = next.corners.topRight === 'top' ? 'right' : 'top';
            break;
        case 'bottomLeft':
            next.corners.bottomLeft = next.corners.bottomLeft === 'bottom' ? 'left' : 'bottom';
            break;
        case 'bottomRight':
            next.corners.bottomRight = next.corners.bottomRight === 'bottom' ? 'right' : 'bottom';
            break;
    }
    return next;
}

function pointInRect(px: number, py: number, r: IWorkspaceRect, pad = 0): boolean {
    return (
        px >= r.x - pad &&
        px <= r.x + r.width + pad &&
        py >= r.y - pad &&
        py <= r.y + r.height + pad
    );
}

export function resolveDockDropTarget(
    state: IExperimentalDockState,
    pointerX: number,
    pointerY: number,
    workspaceWidth: number,
    workspaceHeight: number,
): { target: TDockDropTarget; previewRect: IWorkspaceRect } | null {
    const W = Math.max(1, workspaceWidth);
    const H = Math.max(1, workspaceHeight);
    const layout = computeDockLayout(state, W, H);
    const px = Math.max(0, Math.min(W, pointerX));
    const py = Math.max(0, Math.min(H, pointerY));

    // 1. Check existing occupied sides (compact split edge bands + header/center tab area)
    const occupiedSides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
    for (const side of occupiedSides) {
        const sRect = layout.sideRects[side];
        const slots = state.sides[side].slots;
        if (!sRect || slots.length === 0) {
            continue;
        }
        const innerPad = 4;
        const expandedRect: IWorkspaceRect = {
            x: sRect.x - (side === 'right' ? innerPad : 0),
            y: sRect.y - (side === 'bottom' ? innerPad : 0),
            width: sRect.width + (side === 'left' || side === 'right' ? innerPad : 0),
            height: sRect.height + (side === 'top' || side === 'bottom' ? innerPad : 0),
        };
        if (!pointInRect(px, py, expandedRect)) {
            continue;
        }

        const horizontal = side === 'top' || side === 'bottom';
        let matchedSlot = slots[0];
        let matchedRect = layout.slotRects[matchedSlot.id];
        for (let i = 0; i < slots.length; ++i) {
            const candidate = slots[i];
            const cRect = layout.slotRects[candidate.id];
            if (!cRect) continue;
            if (horizontal) {
                if (px >= cRect.x && px <= cRect.x + cRect.width) {
                    matchedSlot = candidate;
                    matchedRect = cRect;
                    break;
                }
            } else {
                if (py >= cRect.y && py <= cRect.y + cRect.height) {
                    matchedSlot = candidate;
                    matchedRect = cRect;
                    break;
                }
            }
        }
        if (!matchedRect) {
            continue;
        }

        const span = horizontal ? matchedRect.width : matchedRect.height;
        const splitBand = Math.min(16, Math.max(8, Math.round(span * 0.12)));
        const localPos = horizontal ? (px - matchedRect.x) : (py - matchedRect.y);

        if (localPos <= splitBand) {
            return {
                target: { side, mode: 'split-before', slotId: matchedSlot.id },
                previewRect: horizontal ?
                    { x: matchedRect.x, y: matchedRect.y, width: Math.round(matchedRect.width * 0.5), height: matchedRect.height } :
                    { x: matchedRect.x, y: matchedRect.y, width: matchedRect.width, height: Math.round(matchedRect.height * 0.5) },
            };
        }
        if (localPos >= span - splitBand) {
            return {
                target: { side, mode: 'split-after', slotId: matchedSlot.id },
                previewRect: horizontal ?
                    {
                        x: matchedRect.x + Math.round(matchedRect.width * 0.5),
                        y: matchedRect.y,
                        width: Math.round(matchedRect.width * 0.5),
                        height: matchedRect.height,
                    } :
                    {
                        x: matchedRect.x,
                        y: matchedRect.y + Math.round(matchedRect.height * 0.5),
                        width: matchedRect.width,
                        height: Math.round(matchedRect.height * 0.5),
                    },
            };
        }

        const slotCenterGuide = getCenterDropGuideRect(matchedRect);
        const inTabHeader = py <= matchedRect.y + 24;
        if (inTabHeader || (slotCenterGuide && pointInRect(px, py, slotCenterGuide))) {
            return {
                target: { side, mode: 'tab', slotId: matchedSlot.id },
                previewRect: { ...matchedRect },
            };
        }
        return null;
    }

    // 2. Check compact outer edge pads for currently empty sides
    const emptyCandidates: Array<{ side: TDockSide; dist: number; previewRect: IWorkspaceRect }> = [];
    const checkEmptyEdge = (side: TDockSide, dist: number, previewRect: IWorkspaceRect) => {
        const guide = getEdgeDropGuideRect(state, layout, side, W, H);
        if (!guide) return;
        const pad = 2;
        const hitRect: IWorkspaceRect = side === 'left' ?
            { x: 0, y: guide.y, width: EDGE_GUIDE_HIT_DEPTH, height: guide.height } :
            side === 'right' ?
                { x: Math.max(0, W - EDGE_GUIDE_HIT_DEPTH), y: guide.y, width: EDGE_GUIDE_HIT_DEPTH, height: guide.height } :
                side === 'top' ?
                    { x: guide.x, y: 0, width: guide.width, height: EDGE_GUIDE_HIT_DEPTH } :
                    { x: guide.x, y: Math.max(0, H - EDGE_GUIDE_HIT_DEPTH), width: guide.width, height: EDGE_GUIDE_HIT_DEPTH };
        if (pointInRect(px, py, hitRect, pad)) {
            emptyCandidates.push({ side, dist, previewRect });
        }
    };

    if (state.sides.left.slots.length === 0) {
        const w = Math.min(DOCK_DEFAULT_SIDE_THICKNESS, Math.round(W * 0.35));
        const y0 = layout.sideRects.top && state.corners.topLeft === 'top' ? layout.sideRects.top.height : 0;
        const y1 = layout.sideRects.bottom && state.corners.bottomLeft === 'bottom' ? H - layout.sideRects.bottom.height : H;
        checkEmptyEdge('left', px, { x: 0, y: y0, width: w, height: Math.max(60, y1 - y0) });
    }
    if (state.sides.right.slots.length === 0) {
        const w = Math.min(DOCK_DEFAULT_SIDE_THICKNESS, Math.round(W * 0.35));
        const y0 = layout.sideRects.top && state.corners.topRight === 'top' ? layout.sideRects.top.height : 0;
        const y1 = layout.sideRects.bottom && state.corners.bottomRight === 'bottom' ? H - layout.sideRects.bottom.height : H;
        checkEmptyEdge('right', W - px, { x: W - w, y: y0, width: w, height: Math.max(60, y1 - y0) });
    }
    if (state.sides.top.slots.length === 0) {
        const h = Math.min(DOCK_DEFAULT_TOP_BOTTOM_THICKNESS, Math.round(H * 0.35));
        const x0 = layout.sideRects.left && state.corners.topLeft === 'left' ? layout.sideRects.left.width : 0;
        const x1 = layout.sideRects.right && state.corners.topRight === 'right' ? W - layout.sideRects.right.width : W;
        checkEmptyEdge('top', py, { x: x0, y: 0, width: Math.max(80, x1 - x0), height: h });
    }
    if (state.sides.bottom.slots.length === 0) {
        const h = Math.min(DOCK_DEFAULT_TOP_BOTTOM_THICKNESS, Math.round(H * 0.35));
        const x0 = layout.sideRects.left && state.corners.bottomLeft === 'left' ? layout.sideRects.left.width : 0;
        const x1 = layout.sideRects.right && state.corners.bottomRight === 'right' ? W - layout.sideRects.right.width : W;
        checkEmptyEdge('bottom', H - py, { x: x0, y: H - h, width: Math.max(80, x1 - x0), height: h });
    }

    if (emptyCandidates.length > 0) {
        emptyCandidates.sort((a, b) => a.dist - b.dist);
        const winner = emptyCandidates[0];
        return {
            target: { side: winner.side, mode: 'side' },
            previewRect: winner.previewRect,
        };
    }

    // 3. Check compact center viewport zone (or split edges / small center pad when occupied)
    if (state.center.length > 0 && pointInRect(px, py, layout.viewport)) {
        let matchedSlot = state.center[0];
        let matchedRect = layout.slotRects[matchedSlot.id];
        for (let i = 0; i < state.center.length; ++i) {
            const candidate = state.center[i];
            const cRect = layout.slotRects[candidate.id];
            if (cRect && px >= cRect.x && px <= cRect.x + cRect.width) {
                matchedSlot = candidate;
                matchedRect = cRect;
                break;
            }
        }
        if (matchedRect) {
            const splitBand = Math.min(18, Math.max(8, Math.round(matchedRect.width * 0.1)));
            const localX = px - matchedRect.x;
            if (localX <= splitBand) {
                return {
                    target: { mode: 'center-split-before', slotId: matchedSlot.id },
                    previewRect: {
                        x: matchedRect.x,
                        y: matchedRect.y,
                        width: Math.round(matchedRect.width * 0.5),
                        height: matchedRect.height,
                    },
                };
            }
            if (localX >= matchedRect.width - splitBand) {
                return {
                    target: { mode: 'center-split-after', slotId: matchedSlot.id },
                    previewRect: {
                        x: matchedRect.x + Math.round(matchedRect.width * 0.5),
                        y: matchedRect.y,
                        width: Math.round(matchedRect.width * 0.5),
                        height: matchedRect.height,
                    },
                };
            }
            const centerSlotGuide = getCenterDropGuideRect(matchedRect);
            const inTabHeader = py <= matchedRect.y + 24;
            if (inTabHeader || (centerSlotGuide && pointInRect(px, py, centerSlotGuide))) {
                return {
                    target: { mode: 'center-tab', slotId: matchedSlot.id },
                    previewRect: { ...matchedRect },
                };
            }
        }
    }

    if (state.center.length === 0) {
        const centerGuide = getCenterDropGuideRect(layout.viewport);
        if (centerGuide && pointInRect(px, py, centerGuide)) {
            return {
                target: { mode: 'center' },
                previewRect: { ...layout.viewport },
            };
        }
    }

    return null;
}

export function areDockDropTargetsEqual(
    a: TDockDropTarget | null,
    b: TDockDropTarget | null,
): boolean {
    if (a === b) {
        return true;
    }
    if (!a || !b || a.mode !== b.mode) {
        return false;
    }
    switch (a.mode) {
        case 'center':
            return true;
        case 'center-tab':
        case 'center-split-before':
        case 'center-split-after':
            return a.slotId === (b as typeof a).slotId;
        case 'side':
            return a.side === (b as typeof a).side;
        case 'tab':
        case 'split-before':
        case 'split-after':
            return a.side === (b as typeof a).side && a.slotId === (b as typeof a).slotId;
    }
}

export function resolveActionBarDropSide(
    pointerX: number,
    pointerY: number,
    workspaceWidth: number,
    workspaceHeight: number,
    threshold: number = ACTION_BAR_EDGE_POINTER_THRESHOLD,
): TDockSide | null {
    const W = Math.max(1, workspaceWidth);
    const H = Math.max(1, workspaceHeight);
    const px = Math.max(0, Math.min(W, pointerX));
    const py = Math.max(0, Math.min(H, pointerY));

    const candidates: Array<{ side: TDockSide; dist: number }> = [];
    if (py <= threshold) candidates.push({ side: 'top', dist: py });
    if (py >= H - threshold) candidates.push({ side: 'bottom', dist: H - py });
    if (px <= threshold) candidates.push({ side: 'left', dist: px });
    if (px >= W - threshold) candidates.push({ side: 'right', dist: W - px });

    if (candidates.length === 0) {
        return null;
    }
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0].side;
}

export function resolveActionBarEdgeContact(
    rawBarX: number,
    rawBarY: number,
    barWidth: number,
    barHeight: number,
    pointerX: number,
    pointerY: number,
    workspaceWidth: number,
    workspaceHeight: number,
): TDockSide | null {
    const W = Math.max(1, workspaceWidth);
    const H = Math.max(1, workspaceHeight);
    const barPad = ACTION_BAR_EDGE_PRESS_THRESHOLD;
    const ptrPad = ACTION_BAR_EDGE_POINTER_THRESHOLD;

    const candidates: Array<{ side: TDockSide; dist: number }> = [];
    if (rawBarY <= barPad || pointerY <= ptrPad) {
        candidates.push({ side: 'top', dist: Math.min(Math.max(0, rawBarY), Math.max(0, pointerY)) });
    }
    if (rawBarY + barHeight >= H - barPad || pointerY >= H - ptrPad) {
        candidates.push({
            side: 'bottom',
            dist: Math.min(Math.max(0, H - (rawBarY + barHeight)), Math.max(0, H - pointerY)),
        });
    }
    if (rawBarX <= barPad || pointerX <= ptrPad) {
        candidates.push({ side: 'left', dist: Math.min(Math.max(0, rawBarX), Math.max(0, pointerX)) });
    }
    if (rawBarX + barWidth >= W - barPad || pointerX >= W - ptrPad) {
        candidates.push({
            side: 'right',
            dist: Math.min(Math.max(0, W - (rawBarX + barWidth)), Math.max(0, W - pointerX)),
        });
    }

    if (candidates.length === 0) {
        return null;
    }
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0].side;
}

export function computeActionBarEdgeOffset(
    barX: number,
    barY: number,
    barWidth: number,
    barHeight: number,
    side: TDockSide,
    workspaceWidth: number,
    workspaceHeight: number,
): number {
    if (side === 'top' || side === 'bottom') {
        const usable = Math.max(1, workspaceWidth - barWidth - 16);
        const raw = (barX - 8) / usable;
        return Math.max(0, Math.min(1, Math.round(raw * 1000) / 1000));
    }
    const usable = Math.max(1, workspaceHeight - barHeight - 16);
    const raw = (barY - 8) / usable;
    return Math.max(0, Math.min(1, Math.round(raw * 1000) / 1000));
}

export function clampActionBarFloatingPos(
    x: number,
    y: number,
    barWidth: number,
    barHeight: number,
    workspaceWidth: number,
    workspaceHeight: number,
): { x: number; y: number } {
    const maxX = Math.max(8, workspaceWidth - barWidth - 8);
    const maxY = Math.max(8, workspaceHeight - barHeight - 8);
    return {
        x: Math.max(8, Math.min(maxX, Math.round(x))),
        y: Math.max(8, Math.min(maxY, Math.round(y))),
    };
}

export interface IPersistedExperimentalWorkspaceState {
    version: 1;
    isActive: boolean;
    dockState: IExperimentalDockState;
    graphsByPanelId: Record<string, IExperimentalNodeGraphState>;
    actionBar: IExperimentalActionBarState;
}

function resolveDefaultTitles(titles?: string | Partial<IDefaultPanelTitles>): IDefaultPanelTitles {
    if (typeof titles === 'string') {
        return { nodes: titles || 'Nodes', camera: 'Camera' };
    }
    return {
        nodes: titles?.nodes && titles.nodes.trim() ? titles.nodes : 'Nodes',
        camera: titles?.camera && titles.camera.trim() ? titles.camera : 'Camera',
    };
}

function sanitizePanelItem(
    raw: unknown,
    seenIds: Set<string>,
    defaultTitles: IDefaultPanelTitles,
): IExperimentalPanelItem | null {
    if (!raw || typeof raw !== 'object') {
        return null;
    }
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id || seenIds.has(obj.id)) {
        return null;
    }
    if (obj.kind !== 'nodes' && obj.kind !== 'viewport-camera') {
        return null;
    }
    seenIds.add(obj.id);
    const fallbackTitle = obj.kind === 'viewport-camera' ? defaultTitles.camera : defaultTitles.nodes;
    const rawTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
    const isLegacyCameraTitle = obj.kind === 'viewport-camera' && (
        /^Viewport Camera(?:\s+#?\d+)?$/.test(rawTitle) ||
        /^Видовая камера(?:\s+#?\d+)?$/.test(rawTitle)
    );
    const title = rawTitle.length > 0 && !isLegacyCameraTitle ?
        rawTitle.slice(0, 80) :
        fallbackTitle;
    return {
        id: obj.id,
        kind: obj.kind,
        title,
    };
}

function collectMaxSeqFromId(id: string): number {
    const match = /^(?:exp-panel|slot)-(\d+)$/.exec(id);
    return match ? parseInt(match[1], 10) : 0;
}

function sanitizeSlotList(
    rawSlots: unknown,
    seenSlotIds: Set<string>,
    seenPanelIds: Set<string>,
    defaultTitles: IDefaultPanelTitles,
    onMaxSeq: (seq: number) => void,
): IDockSlot[] {
    const arr = Array.isArray(rawSlots) ? rawSlots : [];
    const sanitizedSlots: IDockSlot[] = [];
    for (let i = 0; i < arr.length; ++i) {
        const rawSlot = arr[i];
        if (!rawSlot || typeof rawSlot !== 'object') {
            continue;
        }
        const slotObj = rawSlot as Record<string, unknown>;
        if (typeof slotObj.id !== 'string' || !slotObj.id || seenSlotIds.has(slotObj.id)) {
            continue;
        }
        const rawTabs = Array.isArray(slotObj.tabs) ? slotObj.tabs : [];
        const tabs: IExperimentalPanelItem[] = [];
        for (let t = 0; t < rawTabs.length; ++t) {
            const item = sanitizePanelItem(rawTabs[t], seenPanelIds, defaultTitles);
            if (item) {
                tabs.push(item);
                onMaxSeq(collectMaxSeqFromId(item.id));
            }
        }
        if (tabs.length === 0) {
            continue;
        }
        seenSlotIds.add(slotObj.id);
        onMaxSeq(collectMaxSeqFromId(slotObj.id));
        const activeTabId = typeof slotObj.activeTabId === 'string' &&
            tabs.some((tab) => tab.id === slotObj.activeTabId) ?
            slotObj.activeTabId :
            tabs[0].id;
        const sizeFraction = typeof slotObj.sizeFraction === 'number' &&
            Number.isFinite(slotObj.sizeFraction) &&
            slotObj.sizeFraction > 0 ?
            slotObj.sizeFraction :
            1;
        sanitizedSlots.push({
            id: slotObj.id,
            tabs,
            activeTabId,
            sizeFraction,
        });
    }
    normalizeSlotFractions(sanitizedSlots);
    return sanitizedSlots;
}

export function sanitizeActionBarState(raw: unknown): IExperimentalActionBarState {
    const def = createInitialActionBarState();
    if (!raw || typeof raw !== 'object') {
        return def;
    }
    const obj = raw as Record<string, unknown>;
    const side: TDockSide = (obj.side === 'left' || obj.side === 'right' || obj.side === 'top' || obj.side === 'bottom') ?
        obj.side :
        def.side;
    const mode: TActionBarMode = (obj.mode === 'floating' || obj.mode === 'edge') ? obj.mode : def.mode;
    const pinned = Boolean(obj.pinned);
    const edgeOffset = typeof obj.edgeOffset === 'number' && Number.isFinite(obj.edgeOffset) ?
        Math.max(0, Math.min(1, obj.edgeOffset)) :
        def.edgeOffset;
    const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? Math.max(8, Math.round(obj.x)) : def.x;
    const y = typeof obj.y === 'number' && Number.isFinite(obj.y) ? Math.max(8, Math.round(obj.y)) : def.y;
    return { mode, side, pinned, edgeOffset, x, y };
}

export function sanitizeDockState(
    raw: unknown,
    defaultTitlesArg: string | Partial<IDefaultPanelTitles> = 'Nodes',
): IExperimentalDockState {
    const fallback = createInitialDockState();
    if (!raw || typeof raw !== 'object') {
        return fallback;
    }
    const defaultTitles = resolveDefaultTitles(defaultTitlesArg);
    const obj = raw as Record<string, unknown>;
    const seenPanelIds = new Set<string>();
    const seenSlotIds = new Set<string>();
    let maxSeq = 0;
    const updateSeq = (seq: number) => {
        maxSeq = Math.max(maxSeq, seq);
    };

    const rawSides = (obj.sides && typeof obj.sides === 'object') ?
        (obj.sides as Record<string, unknown>) :
        {};
    const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];

    for (const side of sides) {
        const rawSide = rawSides[side];
        if (!rawSide || typeof rawSide !== 'object') {
            continue;
        }
        const sideObj = rawSide as Record<string, unknown>;
        const defaultThickness = (side === 'top' || side === 'bottom') ?
            DOCK_DEFAULT_TOP_BOTTOM_THICKNESS :
            DOCK_DEFAULT_SIDE_THICKNESS;
        if (typeof sideObj.thickness === 'number' && Number.isFinite(sideObj.thickness)) {
            fallback.sides[side].thickness = Math.max(
                DOCK_MIN_SIDE_THICKNESS,
                Math.min(1200, Math.round(sideObj.thickness)),
            );
        } else {
            fallback.sides[side].thickness = defaultThickness;
        }

        fallback.sides[side].slots = sanitizeSlotList(
            sideObj.slots,
            seenSlotIds,
            seenPanelIds,
            defaultTitles,
            updateSeq,
        );
    }

    fallback.center = sanitizeSlotList(
        obj.center,
        seenSlotIds,
        seenPanelIds,
        defaultTitles,
        updateSeq,
    );

    const rawCorners = (obj.corners && typeof obj.corners === 'object') ?
        (obj.corners as Record<string, unknown>) :
        {};
    if (rawCorners.topLeft === 'top' || rawCorners.topLeft === 'left') {
        fallback.corners.topLeft = rawCorners.topLeft;
    }
    if (rawCorners.topRight === 'top' || rawCorners.topRight === 'right') {
        fallback.corners.topRight = rawCorners.topRight;
    }
    if (rawCorners.bottomLeft === 'bottom' || rawCorners.bottomLeft === 'left') {
        fallback.corners.bottomLeft = rawCorners.bottomLeft;
    }
    if (rawCorners.bottomRight === 'bottom' || rawCorners.bottomRight === 'right') {
        fallback.corners.bottomRight = rawCorners.bottomRight;
    }

    const rawFloating = Array.isArray(obj.floating) ? obj.floating : [];
    for (let i = 0; i < rawFloating.length; ++i) {
        const rawPanel = rawFloating[i];
        if (!rawPanel || typeof rawPanel !== 'object') {
            continue;
        }
        const fObj = rawPanel as Record<string, unknown>;
        const item = sanitizePanelItem(fObj.item, seenPanelIds, defaultTitles);
        if (!item) {
            continue;
        }
        maxSeq = Math.max(maxSeq, collectMaxSeqFromId(item.id));
        const defaultW = item.kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_WIDTH : FLOATING_DEFAULT_WIDTH;
        const defaultH = item.kind === 'viewport-camera' ? CAMERA_FLOATING_DEFAULT_HEIGHT : FLOATING_DEFAULT_HEIGHT;
        const width = typeof fObj.width === 'number' && Number.isFinite(fObj.width) ?
            Math.max(FLOATING_MIN_WIDTH, Math.min(2000, Math.round(fObj.width))) :
            defaultW;
        const height = typeof fObj.height === 'number' && Number.isFinite(fObj.height) ?
            Math.max(FLOATING_MIN_HEIGHT, Math.min(2000, Math.round(fObj.height))) :
            defaultH;
        const x = typeof fObj.x === 'number' && Number.isFinite(fObj.x) ?
            Math.max(0, Math.round(fObj.x)) :
            40;
        const y = typeof fObj.y === 'number' && Number.isFinite(fObj.y) ?
            Math.max(0, Math.round(fObj.y)) :
            60;
        fallback.floating.push({ item, x, y, width, height });
    }

    fallback.nextPanelSeq = typeof obj.nextPanelSeq === 'number' && Number.isFinite(obj.nextPanelSeq) ?
        Math.max(maxSeq + 1, Math.floor(obj.nextPanelSeq)) :
        maxSeq + 1;

    return fallback;
}

export function getAllPanelIds(state: IExperimentalDockState): string[] {
    const ids: string[] = [];
    const sides: TDockSide[] = ['left', 'right', 'top', 'bottom'];
    for (const side of sides) {
        for (const slot of state.sides[side].slots) {
            for (const tab of slot.tabs) {
                ids.push(tab.id);
            }
        }
    }
    for (const slot of state.center) {
        for (const tab of slot.tabs) {
            ids.push(tab.id);
        }
    }
    for (const floating of state.floating) {
        ids.push(floating.item.id);
    }
    return ids;
}

export function serializeExperimentalWorkspaceState(snapshot: {
    isActive: boolean;
    dockState: IExperimentalDockState;
    graphsByPanelId: Record<string, IExperimentalNodeGraphState>;
    actionBar?: IExperimentalActionBarState;
}): string {
    const activePanelIds = new Set(getAllPanelIds(snapshot.dockState));
    const filteredGraphs: Record<string, IExperimentalNodeGraphState> = {};
    activePanelIds.forEach((panelId) => {
        const graph = snapshot.graphsByPanelId[panelId];
        if (graph) {
            filteredGraphs[panelId] = serializeNodeGraph(graph);
        }
    });

    const payload: IPersistedExperimentalWorkspaceState = {
        version: 1,
        isActive: Boolean(snapshot.isActive),
        dockState: cloneState(snapshot.dockState),
        graphsByPanelId: filteredGraphs,
        actionBar: snapshot.actionBar ? { ...snapshot.actionBar } : createInitialActionBarState(),
    };
    return JSON.stringify(payload);
}

export function deserializeExperimentalWorkspaceState(
    rawJson: string | null | undefined,
    defaultTitlesArg: string | Partial<IDefaultPanelTitles> = 'Nodes',
): IPersistedExperimentalWorkspaceState {
    const empty: IPersistedExperimentalWorkspaceState = {
        version: 1,
        isActive: false,
        dockState: createInitialDockState(),
        graphsByPanelId: {},
        actionBar: createInitialActionBarState(),
    };
    if (!rawJson || typeof rawJson !== 'string') {
        return empty;
    }
    try {
        const parsed = JSON.parse(rawJson) as unknown;
        if (!parsed || typeof parsed !== 'object') {
            return empty;
        }
        const obj = parsed as Record<string, unknown>;
        const dockState = sanitizeDockState(obj.dockState, defaultTitlesArg);
        const panelIds = getAllPanelIds(dockState);
        const rawGraphs = (obj.graphsByPanelId && typeof obj.graphsByPanelId === 'object') ?
            (obj.graphsByPanelId as Record<string, unknown>) :
            {};
        const graphsByPanelId: Record<string, IExperimentalNodeGraphState> = {};
        for (const panelId of panelIds) {
            if (panelId in rawGraphs) {
                graphsByPanelId[panelId] = deserializeNodeGraph(rawGraphs[panelId]);
            }
        }
        return {
            version: 1,
            isActive: Boolean(obj.isActive),
            dockState,
            graphsByPanelId,
            actionBar: sanitizeActionBarState(obj.actionBar),
        };
    } catch {
        return empty;
    }
}
