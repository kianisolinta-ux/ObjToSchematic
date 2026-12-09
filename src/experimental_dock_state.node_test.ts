import assert from 'node:assert/strict';
import test from 'node:test';

import {
    addFloatingPanel,
    areDockDropTargetsEqual,
    CENTER_GUIDE_HEIGHT,
    CENTER_GUIDE_WIDTH,
    clampActionBarFloatingPos,
    closePanel,
    computeActionBarEdgeOffset,
    computeDockLayout,
    createInitialActionBarState,
    createInitialDockState,
    deserializeExperimentalWorkspaceState,
    dockPanel,
    EDGE_GUIDE_DEPTH,
    EDGE_GUIDE_HORIZONTAL_SPAN,
    EDGE_GUIDE_VERTICAL_SPAN,
    getCenterDropGuideRect,
    getEdgeDropGuideRect,
    PANEL_DOCK_DWELL_MS,
    resizeCenterSlotSplit,
    resizeDockedSide,
    resizeDockedSlotSplit,
    resizeFloatingPanel,
    resolveActionBarDropSide,
    resolveActionBarEdgeContact,
    resolveDockDropTarget,
    serializeExperimentalWorkspaceState,
    setActiveTab,
    toggleCornerPriority,
    undockPanel,
} from './experimental_dock_state';
import { addGraphNode, connectGraphSockets, createEmptyNodeGraph } from './experimental_node_graph';

test('adding floating panel creates centered nodes or camera panel and allows resizing/clamping', () => {
    const s0 = createInitialDockState();
    const added = addFloatingPanel(s0, 'nodes', 'Панель нод', 1200, 800);
    assert.equal(added.state.floating.length, 1);
    assert.equal(added.state.floating[0].item.id, added.panelId);
    assert.equal(added.state.floating[0].item.kind, 'nodes');
    assert.ok(added.state.floating[0].x >= 12);
    assert.ok(added.state.floating[0].y >= 56);

    const cam = addFloatingPanel(added.state, 'viewport-camera', 'Viewport Camera', 1200, 800);
    assert.equal(cam.state.floating.length, 2);
    assert.equal(cam.state.floating[1].item.kind, 'viewport-camera');
    assert.equal(cam.state.floating[1].width, 520);
    assert.equal(cam.state.floating[1].height, 380);

    const resized = resizeFloatingPanel(added.state, added.panelId, { width: 500, height: 400 }, 1200, 800);
    assert.equal(resized.floating[0].width, 500);
    assert.equal(resized.floating[0].height, 400);

    const clamped = resizeFloatingPanel(resized, added.panelId, { width: 20, height: 20 }, 1200, 800);
    assert.equal(clamped.floating[0].width, 220);
    assert.equal(clamped.floating[0].height, 150);
});

test('docking to all 4 sides computes non-overlapping rectangles and viewport shrinks properly', () => {
    let state = createInitialDockState();
    const p1 = addFloatingPanel(state, 'nodes', 'N1', 1200, 800);
    const p2 = addFloatingPanel(p1.state, 'nodes', 'N2', 1200, 800);
    const p3 = addFloatingPanel(p2.state, 'nodes', 'N3', 1200, 800);
    const p4 = addFloatingPanel(p3.state, 'nodes', 'N4', 1200, 800);
    state = p4.state;

    state = dockPanel(state, p1.panelId, { side: 'left', mode: 'side' });
    state = dockPanel(state, p2.panelId, { side: 'right', mode: 'side' });
    state = dockPanel(state, p3.panelId, { side: 'top', mode: 'side' });
    state = dockPanel(state, p4.panelId, { side: 'bottom', mode: 'side' });

    assert.equal(state.floating.length, 0);
    const layout = computeDockLayout(state, 1200, 800);
    assert.deepEqual(layout.viewport, { x: 280, y: 220, width: 640, height: 360 });
    assert.equal(layout.cornerHandles.length, 4);
    assert.deepEqual(layout.sideRects.top, { x: 0, y: 0, width: 1200, height: 220 });
    assert.deepEqual(layout.sideRects.left, { x: 0, y: 220, width: 280, height: 360 });
});

test('toggleCornerPriority swaps corner ownership cleanly between perpendicular docked panels', () => {
    let state = createInitialDockState();
    const p1 = addFloatingPanel(state, 'nodes', 'Top', 1000, 800);
    const p2 = addFloatingPanel(p1.state, 'nodes', 'Left', 1000, 800);
    state = dockPanel(p2.state, p1.panelId, { side: 'top', mode: 'side' });
    state = dockPanel(state, p2.panelId, { side: 'left', mode: 'side' });

    const before = computeDockLayout(state, 1000, 800);
    assert.equal(before.cornerHandles.length, 1);
    assert.equal(before.cornerHandles[0].corner, 'topLeft');
    assert.equal(before.cornerHandles[0].activeSide, 'top');
    assert.deepEqual(before.sideRects.top, { x: 0, y: 0, width: 1000, height: 220 });
    assert.deepEqual(before.sideRects.left, { x: 0, y: 220, width: 280, height: 580 });

    state = toggleCornerPriority(state, 'topLeft');
    const after = computeDockLayout(state, 1000, 800);
    assert.equal(after.cornerHandles[0].activeSide, 'left');
    assert.deepEqual(after.sideRects.top, { x: 280, y: 0, width: 720, height: 220 });
    assert.deepEqual(after.sideRects.left, { x: 0, y: 0, width: 280, height: 800 });
    assert.deepEqual(after.viewport, before.viewport);
});

test('attaching to an already occupied side supports both tabs and side-by-side splits, plus undocking & closing', () => {
    let state = createInitialDockState();
    const p1 = addFloatingPanel(state, 'nodes', 'N1', 1200, 800);
    const p2 = addFloatingPanel(p1.state, 'nodes', 'N2', 1200, 800);
    const p3 = addFloatingPanel(p2.state, 'nodes', 'N3', 1200, 800);
    state = dockPanel(p3.state, p1.panelId, { side: 'right', mode: 'side' });
    const firstSlotId = state.sides.right.slots[0].id;

    state = dockPanel(state, p2.panelId, { side: 'right', mode: 'tab', slotId: firstSlotId });
    assert.equal(state.sides.right.slots.length, 1);
    assert.equal(state.sides.right.slots[0].tabs.length, 2);
    assert.equal(state.sides.right.slots[0].activeTabId, p2.panelId);

    state = setActiveTab(state, firstSlotId, p1.panelId);
    assert.equal(state.sides.right.slots[0].activeTabId, p1.panelId);

    state = dockPanel(state, p3.panelId, { side: 'right', mode: 'split-after', slotId: firstSlotId });
    assert.equal(state.sides.right.slots.length, 2);
    const splitLayout = computeDockLayout(state, 1200, 800);
    const slot0Rect = splitLayout.slotRects[firstSlotId];
    const slot1Rect = splitLayout.slotRects[state.sides.right.slots[1].id];
    assert.equal(slot0Rect.y + slot0Rect.height, slot1Rect.y);

    state = resizeDockedSlotSplit(state, 'right', 0, 80, 800);
    assert.ok(state.sides.right.slots[0].sizeFraction > state.sides.right.slots[1].sizeFraction);

    const undocked = undockPanel(state, p2.panelId, 500, 400, 1200, 800);
    state = undocked.state;
    assert.equal(state.floating.length, 1);
    assert.equal(state.sides.right.slots[0].tabs.length, 1);
    assert.equal(state.sides.right.slots[0].activeTabId, p1.panelId);

    state = closePanel(state, p3.panelId);
    assert.equal(state.sides.right.slots.length, 1);
    assert.equal(state.sides.right.slots[0].sizeFraction, 1);
});

test('center docking fills viewport between side panels, supports tabs, splits, undocking, and closing', () => {
    let state = createInitialDockState();
    const leftNodes = addFloatingPanel(state, 'nodes', 'Nodes', 1200, 800);
    const cam = addFloatingPanel(leftNodes.state, 'viewport-camera', 'Viewport Camera', 1200, 800);
    const extra = addFloatingPanel(cam.state, 'nodes', 'Nodes 2', 1200, 800);
    state = dockPanel(extra.state, leftNodes.panelId, { side: 'left', mode: 'side' });

    const preLayout = computeDockLayout(state, 1200, 800);
    const centerGuide = getCenterDropGuideRect(preLayout.viewport);
    assert.ok(centerGuide !== null);
    assert.ok(centerGuide.width <= CENTER_GUIDE_WIDTH);
    assert.ok(centerGuide.height <= CENTER_GUIDE_HEIGHT);
    // Dragging inside viewport away from the small center guide pad must NOT trigger center dock
    assert.equal(resolveDockDropTarget(state, preLayout.viewport.x + 120, preLayout.viewport.y + 120, 1200, 800), null);

    const rightGuide = getEdgeDropGuideRect(state, preLayout, 'right', 1200, 800);
    assert.ok(rightGuide !== null);
    assert.ok(rightGuide.width <= EDGE_GUIDE_DEPTH);
    assert.ok(rightGuide.height <= EDGE_GUIDE_VERTICAL_SPAN);
    const topGuide = getEdgeDropGuideRect(state, preLayout, 'top', 1200, 800);
    assert.ok(topGuide !== null);
    assert.ok(topGuide.height <= EDGE_GUIDE_DEPTH);
    assert.ok(topGuide.width <= EDGE_GUIDE_HORIZONTAL_SPAN);
    // Dragging near the outer right edge outside the small centered edge pad must NOT trigger right dock
    assert.equal(resolveDockDropTarget(state, 1192, 60, 1200, 800), null);

    const hitCenter = resolveDockDropTarget(
        state,
        centerGuide.x + centerGuide.width * 0.5,
        centerGuide.y + centerGuide.height * 0.5,
        1200,
        800,
    );
    assert.deepEqual(hitCenter?.target, { mode: 'center' });
    assert.deepEqual(hitCenter?.previewRect, preLayout.viewport);

    state = dockPanel(state, cam.panelId, { mode: 'center' });
    assert.equal(state.center.length, 1);
    const centerSlotId = state.center[0].id;
    const afterCenterLayout = computeDockLayout(state, 1200, 800);
    assert.deepEqual(afterCenterLayout.slotRects[centerSlotId], { x: 280, y: 0, width: 920, height: 800 });

    // Resizing docked left side shrinks center slot automatically
    state = resizeDockedSide(state, 'left', 360, 1200, 800);
    const resizedLayout = computeDockLayout(state, 1200, 800);
    assert.deepEqual(resizedLayout.slotRects[centerSlotId], { x: 360, y: 0, width: 840, height: 800 });

    // Dragging over center slot middle resolves to center-tab, away from pad returns null, narrow right band resolves to center-split-after
    const tabHit = resolveDockDropTarget(state, 360 + 420, 400, 1200, 800);
    assert.deepEqual(tabHit?.target, { mode: 'center-tab', slotId: centerSlotId });
    assert.equal(resolveDockDropTarget(state, 600, 200, 1200, 800), null);
    const splitHit = resolveDockDropTarget(state, 1188, 200, 1200, 800);
    assert.deepEqual(splitHit?.target, { mode: 'center-split-after', slotId: centerSlotId });

    // Outer empty right edge centered pad still resolves to right side even when center is occupied
    const rightEdgeHit = resolveDockDropTarget(state, 1192, 400, 1200, 800);
    assert.deepEqual(rightEdgeHit?.target, { side: 'right', mode: 'side' });

    // Split center slot and resize split
    state = dockPanel(state, extra.panelId, { mode: 'center-split-after', slotId: centerSlotId });
    assert.equal(state.center.length, 2);
    state = resizeCenterSlotSplit(state, 0, 100, 840);
    assert.ok(state.center[0].sizeFraction > state.center[1].sizeFraction);

    // Undock and close center panels
    const undockedCam = undockPanel(state, cam.panelId, 600, 400, 1200, 800);
    assert.equal(undockedCam.state.center.length, 1);
    assert.equal(undockedCam.floatingPanel?.item.id, cam.panelId);
    const closedExtra = closePanel(undockedCam.state, extra.panelId);
    assert.equal(closedExtra.center.length, 0);
});

test('resizeDockedSide clamps thickness and resolveDockDropTarget picks empty edge or occupied tab/split zone', () => {
    let state = createInitialDockState();
    const p1 = addFloatingPanel(state, 'nodes', 'N1', 1000, 800);
    state = p1.state;

    const emptyLeft = resolveDockDropTarget(state, 8, 400, 1000, 800);
    assert.ok(emptyLeft !== null);
    assert.deepEqual(emptyLeft.target, { side: 'left', mode: 'side' });

    state = dockPanel(state, p1.panelId, emptyLeft.target);
    state = resizeDockedSide(state, 'left', 400, 1000, 800);
    assert.equal(state.sides.left.thickness, 400);

    const slotId = state.sides.left.slots[0].id;
    const midHit = resolveDockDropTarget(state, 200, 400, 1000, 800);
    assert.deepEqual(midHit?.target, { side: 'left', mode: 'tab', slotId });
    assert.equal(resolveDockDropTarget(state, 200, 200, 1000, 800), null);

    const topHit = resolveDockDropTarget(state, 200, 12, 1000, 800);
    assert.deepEqual(topHit?.target, { side: 'left', mode: 'split-before', slotId });

    const bottomHit = resolveDockDropTarget(state, 200, 790, 1000, 800);
    assert.deepEqual(bottomHit?.target, { side: 'left', mode: 'split-after', slotId });

    assert.ok(PANEL_DOCK_DWELL_MS >= 300);
    assert.equal(areDockDropTargetsEqual(null, null), true);
    assert.equal(areDockDropTargetsEqual({ mode: 'center' }, { mode: 'center' }), true);
    assert.equal(areDockDropTargetsEqual({ mode: 'center' }, null), false);
    assert.equal(areDockDropTargetsEqual({ side: 'left', mode: 'side' }, { side: 'right', mode: 'side' }), false);
    assert.equal(
        areDockDropTargetsEqual({ side: 'left', mode: 'tab', slotId: 's1' }, { side: 'left', mode: 'tab', slotId: 's1' }),
        true,
    );
    assert.equal(
        areDockDropTargetsEqual({ side: 'left', mode: 'tab', slotId: 's1' }, { side: 'left', mode: 'tab', slotId: 's2' }),
        false,
    );
});

test('resolveActionBarDropSide, resolveActionBarEdgeContact, computeActionBarEdgeOffset, and clamping work accurately', () => {
    assert.equal(resolveActionBarDropSide(500, 8, 1200, 800), 'top');
    assert.equal(resolveActionBarDropSide(500, 792, 1200, 800), 'bottom');
    assert.equal(resolveActionBarDropSide(8, 400, 1200, 800), 'left');
    assert.equal(resolveActionBarDropSide(1192, 400, 1200, 800), 'right');
    assert.equal(resolveActionBarDropSide(500, 24, 1200, 800), null);

    // Floating near top (y=26, pointer y=42) does NOT trigger accidental edge snap!
    assert.equal(resolveActionBarEdgeContact(450, 26, 300, 40, 480, 42, 1200, 800), null);
    // Pushing bar right up against top/right/left/bottom edge triggers contact even when grip is on left side
    assert.equal(resolveActionBarEdgeContact(450, 8, 300, 40, 480, 24, 1200, 800), 'top');
    assert.equal(resolveActionBarEdgeContact(900, 300, 300, 40, 920, 316, 1200, 800), 'right');
    assert.equal(resolveActionBarEdgeContact(450, 755, 300, 40, 480, 770, 1200, 800), 'bottom');
    assert.equal(resolveActionBarEdgeContact(8, 300, 300, 40, 24, 316, 1200, 800), 'left');

    // Compute normalized edgeOffset along top/bottom and left/right edges
    assert.equal(computeActionBarEdgeOffset(8, 8, 300, 40, 'top', 1200, 800), 0);
    assert.equal(computeActionBarEdgeOffset(892, 8, 300, 40, 'top', 1200, 800), 1);
    const midTop = computeActionBarEdgeOffset(450, 8, 300, 40, 'top', 1200, 800);
    assert.ok(midTop > 0.49 && midTop < 0.51);

    assert.equal(computeActionBarEdgeOffset(8, 8, 140, 200, 'left', 1200, 800), 0);
    assert.equal(computeActionBarEdgeOffset(8, 592, 140, 200, 'left', 1200, 800), 1);

    const clamped = clampActionBarFloatingPos(-40, 900, 260, 40, 1200, 800);
    assert.deepEqual(clamped, { x: 8, y: 752 });
});

test('serializeExperimentalWorkspaceState and deserializeExperimentalWorkspaceState preserve center, camera panels, actionBar, and graphs', () => {
    let state = createInitialDockState();
    const p1 = addFloatingPanel(state, 'nodes', 'Панель нод', 1200, 800);
    const p2 = addFloatingPanel(p1.state, 'viewport-camera', 'Viewport Camera', 1200, 800);
    state = dockPanel(p2.state, p1.panelId, { side: 'left', mode: 'side' });
    state = dockPanel(state, p2.panelId, { mode: 'center' });

    let g1 = createEmptyNodeGraph();
    const src = addGraphNode(g1, 'load-blocks', 30, 50);
    const view = addGraphNode(src.graph, 'viewer', 320, 60);
    g1 = connectGraphSockets(view.graph, src.nodeId, 'out', view.nodeId, 'in');

    const actionBar = {
        ...createInitialActionBarState(),
        mode: 'edge' as const,
        side: 'right' as const,
        pinned: true,
        edgeOffset: 0.25,
    };

    const json = serializeExperimentalWorkspaceState({
        isActive: true,
        dockState: state,
        graphsByPanelId: {
            [p1.panelId]: g1,
            'stale-deleted-panel': createEmptyNodeGraph(),
        },
        actionBar,
    });

    const restored = deserializeExperimentalWorkspaceState(json, {
        nodes: 'Панель нод',
        camera: 'Camera',
    });
    assert.equal(restored.isActive, true);
    assert.equal(restored.dockState.sides.left.slots.length, 1);
    assert.equal(restored.dockState.center.length, 1);
    assert.equal(restored.dockState.center[0].tabs[0].kind, 'viewport-camera');
    assert.equal(restored.dockState.center[0].tabs[0].title, 'Camera');
    assert.equal(restored.actionBar.side, 'right');
    assert.equal(restored.actionBar.pinned, true);
    assert.equal(restored.actionBar.edgeOffset, 0.25);
    assert.equal(restored.graphsByPanelId[p1.panelId]?.nodes.length, 2);
    assert.equal(restored.graphsByPanelId[p1.panelId]?.edges.length, 1);
    assert.equal(restored.graphsByPanelId['stale-deleted-panel'], undefined);

    const corrupt = deserializeExperimentalWorkspaceState('{not-valid-json', 'Панель нод');
    assert.equal(corrupt.isActive, false);
    assert.equal(corrupt.dockState.floating.length, 0);
    assert.equal(corrupt.actionBar.side, 'top');
    assert.equal(corrupt.actionBar.pinned, false);
    assert.equal(corrupt.actionBar.edgeOffset, 0.5);
});
