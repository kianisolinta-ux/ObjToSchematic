package com.objtoschematic.chunkcapture;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import com.mojang.blaze3d.platform.InputConstants;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.world.level.ChunkPos;

/**
 * Interactive top-down map of all captured chunks stored in the single .otschunks archive.
 * - Left-click: toggle selection of a chunk
 * - Left-drag: rectangle multi-select chunks
 * - Right-drag / Middle-drag: pan map
 * - Mouse wheel: zoom in/out
 * - Delete / Backspace: delete selected chunks and persist to the single file
 */
public final class ChunkMapScreen extends Screen {
    private static final int HEADER_HEIGHT = 28;
    private static final int FOOTER_HEIGHT = 54;

    private final Screen parent;
    private final Set<Long> selectedKeys = new HashSet<>();

    private double centerChunkX = 0;
    private double centerChunkZ = 0;
    private double pixelsPerChunk = 18.0;

    private boolean panning = false;
    private double lastPanX = 0;
    private double lastPanY = 0;

    private boolean boxSelecting = false;
    private double boxStartX = 0;
    private double boxStartY = 0;
    private double boxCurX = 0;
    private double boxCurY = 0;

    private Button deleteButton;
    private Button recordButton;
    private String bannerText = "";

    public ChunkMapScreen(Screen parent) {
        super(Component.translatable("screen.otschunkcapture.map_title"));
        this.parent = parent;
        ChunkCaptureManager.get().ensureLoaded();
        centerOnPlayerOrArchive();
    }

    private void centerOnPlayerOrArchive() {
        Minecraft mc = Minecraft.getInstance();
        if (mc.player != null) {
            this.centerChunkX = mc.player.chunkPosition().x() + 0.5;
            this.centerChunkZ = mc.player.chunkPosition().z() + 0.5;
            return;
        }
        Map<Long, OtsChunksFormat.SavedChunk> chunks = ChunkCaptureManager.get().getSession().chunks;
        if (!chunks.isEmpty()) {
            double sx = 0;
            double sz = 0;
            for (OtsChunksFormat.SavedChunk ch : chunks.values()) {
                sx += ch.chunkX + 0.5;
                sz += ch.chunkZ + 0.5;
            }
            this.centerChunkX = sx / chunks.size();
            this.centerChunkZ = sz / chunks.size();
        }
    }

    @Override
    protected void init() {
        super.init();
        int y1 = this.height - 46;
        int y2 = this.height - 23;
        int cx = this.width / 2;

        this.deleteButton = this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.delete_selected"), btn -> deleteSelected())
                        .bounds(cx - 210, y1, 120, 20)
                        .build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.select_all"), btn -> selectAll())
                        .bounds(cx - 86, y1, 86, 20)
                        .build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.clear_selection"), btn -> this.selectedKeys.clear())
                        .bounds(cx + 4, y1, 86, 20)
                        .build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.save"), btn -> {
                    ChunkCaptureManager.get().saveNow(Minecraft.getInstance());
                    this.bannerText = ChunkCaptureManager.get().getLastStatusMessage();
                }).bounds(cx + 94, y1, 116, 20).build()
        );

        this.recordButton = this.addRenderableWidget(
                Button.builder(getRecordButtonLabel(), btn -> {
                    ChunkCaptureManager.get().toggleRecording(Minecraft.getInstance());
                    this.recordButton.setMessage(getRecordButtonLabel());
                    this.bannerText = ChunkCaptureManager.get().getLastStatusMessage();
                }).bounds(cx - 210, y2, 110, 20).build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.open_folder"), btn -> ChunkCaptureManager.get().openFolder())
                        .bounds(cx - 96, y2, 100, 20)
                        .build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.clear_all"), btn -> {
                    ChunkCaptureManager.get().clearAll();
                    this.selectedKeys.clear();
                    this.bannerText = "Cleared all chunks and updated capture.otschunks";
                }).bounds(cx + 8, y2, 100, 20).build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.done"), btn -> onClose())
                        .bounds(cx + 112, y2, 98, 20)
                        .build()
        );
    }

    private Component getRecordButtonLabel() {
        return Component.translatable(
                ChunkCaptureManager.get().isRecording()
                        ? "button.otschunkcapture.record_stop"
                        : "button.otschunkcapture.record_start"
        );
    }

    private void selectAll() {
        this.selectedKeys.clear();
        this.selectedKeys.addAll(ChunkCaptureManager.get().getSession().chunks.keySet());
    }

    private void deleteSelected() {
        if (this.selectedKeys.isEmpty()) {
            return;
        }
        int removed = ChunkCaptureManager.get().deleteChunks(this.selectedKeys);
        this.selectedKeys.clear();
        this.bannerText = "Deleted " + removed + " chunks → " + ChunkCaptureManager.get().getLastStatusMessage();
    }

    private int mapLeft() {
        return 0;
    }

    private int mapTop() {
        return HEADER_HEIGHT;
    }

    private int mapBottom() {
        return this.height - FOOTER_HEIGHT;
    }

    private boolean isInsideMap(double mx, double my) {
        return my >= mapTop() && my <= mapBottom();
    }

    private double chunkToScreenX(double cx) {
        return (this.width / 2.0) + (cx - this.centerChunkX) * this.pixelsPerChunk;
    }

    private double chunkToScreenY(double cz) {
        double mapMidY = (mapTop() + mapBottom()) / 2.0;
        return mapMidY + (cz - this.centerChunkZ) * this.pixelsPerChunk;
    }

    private double screenToChunkX(double sx) {
        return this.centerChunkX + (sx - (this.width / 2.0)) / this.pixelsPerChunk;
    }

    private double screenToChunkZ(double sy) {
        double mapMidY = (mapTop() + mapBottom()) / 2.0;
        return this.centerChunkZ + (sy - mapMidY) / this.pixelsPerChunk;
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g) {
        int mouseX = g.mouseX();
        int mouseY = g.mouseY();

        // Dark background
        g.fill(0, 0, this.width, this.height, 0xFF14181F);
        g.fill(mapLeft(), mapTop(), this.width, mapBottom(), 0xFF0D1117);

        // Clip map viewport
        g.enableScissor(0, mapTop(), this.width, mapBottom());
        renderGrid(g);
        renderChunks(g);
        renderPlayerMarker(g);

        if (this.boxSelecting) {
            int x0 = (int) Math.min(this.boxStartX, this.boxCurX);
            int y0 = (int) Math.min(this.boxStartY, this.boxCurY);
            int x1 = (int) Math.max(this.boxStartX, this.boxCurX);
            int y1 = (int) Math.max(this.boxStartY, this.boxCurY);
            g.fill(x0, y0, x1, y1, 0x44FF4D4F);
            g.outline(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0), 0xFFFF4D4F);
        }
        g.disableScissor();

        // Header bar
        g.fill(0, 0, this.width, HEADER_HEIGHT, 0xFF1B222C);
        int totalChunks = ChunkCaptureManager.get().getChunkCount();
        String recTag = ChunkCaptureManager.get().isRecording() ? "§a[REC]" : "§7[IDLE]";
        g.text(
                this.font,
                "OTS Chunk Map  " + recTag + "  §fChunks: " + totalChunks + "  §cSelected: " + this.selectedKeys.size(),
                10, 10, 0xFFFFFFFF
        );

        String infoRight = this.bannerText.isEmpty() ? ChunkCaptureManager.get().getLastStatusMessage() : this.bannerText;
        if (!infoRight.isEmpty()) {
            int w = this.font.width(infoRight);
            g.text(this.font, infoRight, Math.max(10, this.width - w - 10), 10, 0xFF9FB1C8);
        }

        // Footer bar background
        g.fill(0, mapBottom(), this.width, this.height, 0xFF1B222C);

        // Hover tooltip
        if (isInsideMap(mouseX, mouseY)) {
            int hcx = (int) Math.floor(screenToChunkX(mouseX));
            int hcz = (int) Math.floor(screenToChunkZ(mouseY));
            boolean exists = ChunkCaptureManager.get().getSession().chunks.containsKey(ChunkPos.pack(hcx, hcz));
            String tip = String.format("Chunk (%d, %d) | X:%d..%d Z:%d..%d%s",
                    hcx, hcz, hcx * 16, hcx * 16 + 15, hcz * 16, hcz * 16 + 15,
                    exists ? " [saved]" : " [empty]");
            g.text(this.font, tip, 10, mapBottom() - 12, 0xFFD6E2F0);
        }

        if (this.deleteButton != null) {
            this.deleteButton.active = !this.selectedKeys.isEmpty();
        }
        if (this.recordButton != null) {
            this.recordButton.setMessage(getRecordButtonLabel());
        }

        super.extractRenderState(g);
    }

    private void renderGrid(GuiGraphicsExtractor g) {
        if (this.pixelsPerChunk < 6.0) {
            return;
        }
        int minCx = (int) Math.floor(screenToChunkX(0)) - 1;
        int maxCx = (int) Math.ceil(screenToChunkX(this.width)) + 1;
        int minCz = (int) Math.floor(screenToChunkZ(mapTop())) - 1;
        int maxCz = (int) Math.ceil(screenToChunkZ(mapBottom())) + 1;

        for (int cx = minCx; cx <= maxCx; ++cx) {
            int sx = (int) Math.round(chunkToScreenX(cx));
            int col = (cx == 0) ? 0x556AAEFF : 0x22FFFFFF;
            g.fill(sx, mapTop(), sx + 1, mapBottom(), col);
        }
        for (int cz = minCz; cz <= maxCz; ++cz) {
            int sy = (int) Math.round(chunkToScreenY(cz));
            int col = (cz == 0) ? 0x55FF8888 : 0x22FFFFFF;
            g.fill(0, sy, this.width, sy + 1, col);
        }
    }

    private void renderChunks(GuiGraphicsExtractor g) {
        Map<Long, OtsChunksFormat.SavedChunk> chunks = ChunkCaptureManager.get().getSession().chunks;
        int sizePx = Math.max(1, (int) Math.ceil(this.pixelsPerChunk));
        boolean drawDetail = this.pixelsPerChunk >= 16.0;
        int step = this.pixelsPerChunk >= 32.0 ? 1 : this.pixelsPerChunk >= 16.0 ? 2 : 4;

        for (OtsChunksFormat.SavedChunk chunk : chunks.values()) {
            double sxD = chunkToScreenX(chunk.chunkX);
            double syD = chunkToScreenY(chunk.chunkZ);
            if (sxD + sizePx < 0 || sxD > this.width || syD + sizePx < mapTop() || syD > mapBottom()) {
                continue;
            }
            int sx = (int) Math.floor(sxD);
            int sy = (int) Math.floor(syD);
            int ex = (int) Math.ceil(sxD + this.pixelsPerChunk);
            int ey = (int) Math.ceil(syD + this.pixelsPerChunk);

            if (drawDetail) {
                for (int lz = 0; lz < 16; lz += step) {
                    int py0 = sy + (int) Math.floor((lz / 16.0) * (ey - sy));
                    int py1 = sy + (int) Math.ceil(((lz + step) / 16.0) * (ey - sy));
                    for (int lx = 0; lx < 16; lx += step) {
                        int px0 = sx + (int) Math.floor((lx / 16.0) * (ex - sx));
                        int px1 = sx + (int) Math.ceil(((lx + step) / 16.0) * (ex - sx));
                        int off = (lz * 16 + lx) * 3;
                        int r = chunk.previewRgb[off] & 0xFF;
                        int gr = chunk.previewRgb[off + 1] & 0xFF;
                        int b = chunk.previewRgb[off + 2] & 0xFF;
                        g.fill(px0, py0, px1, py1, 0xFF000000 | (r << 16) | (gr << 8) | b);
                    }
                }
            } else {
                // Average color for zoomed-out view
                int rSum = 0, gSum = 0, bSum = 0, count = 0;
                for (int i = 0; i < OtsChunksFormat.PREVIEW_BYTES; i += 12) {
                    rSum += chunk.previewRgb[i] & 0xFF;
                    gSum += chunk.previewRgb[i + 1] & 0xFF;
                    bSum += chunk.previewRgb[i + 2] & 0xFF;
                    ++count;
                }
                int avg = 0xFF000000 | ((rSum / count) << 16) | ((gSum / count) << 8) | (bSum / count);
                g.fill(sx, sy, ex, ey, avg);
            }

            if (this.selectedKeys.contains(chunk.key())) {
                g.fill(sx, sy, ex, ey, 0x77FF3344);
                g.outline(sx, sy, Math.max(1, ex - sx), Math.max(1, ey - sy), 0xFFFF5566);
            }
        }
    }

    private void renderPlayerMarker(GuiGraphicsExtractor g) {
        Minecraft mc = Minecraft.getInstance();
        if (mc.player == null) {
            return;
        }
        int px = (int) Math.round(chunkToScreenX(mc.player.getX() / 16.0));
        int py = (int) Math.round(chunkToScreenY(mc.player.getZ() / 16.0));
        g.fill(px - 3, py - 3, px + 4, py + 4, 0xFF00E5FF);
        g.fill(px - 1, py - 1, px + 2, py + 2, 0xFFFFFFFF);
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent event, boolean isDoubleClick) {
        if (super.mouseClicked(event, isDoubleClick)) {
            return true;
        }
        double mouseX = event.x();
        double mouseY = event.y();
        if (!isInsideMap(mouseX, mouseY)) {
            return false;
        }
        if (event.isRightMouse() || event.isMiddleMouse()) {
            this.panning = true;
            this.lastPanX = mouseX;
            this.lastPanY = mouseY;
            return true;
        }
        if (event.isLeftMouse()) {
            this.boxSelecting = true;
            this.boxStartX = mouseX;
            this.boxStartY = mouseY;
            this.boxCurX = mouseX;
            this.boxCurY = mouseY;
            return true;
        }
        return false;
    }

    @Override
    public boolean mouseDragged(MouseButtonEvent event, double dragX, double dragY) {
        double mouseX = event.x();
        double mouseY = event.y();
        if (this.panning) {
            double dx = mouseX - this.lastPanX;
            double dy = mouseY - this.lastPanY;
            this.centerChunkX -= dx / this.pixelsPerChunk;
            this.centerChunkZ -= dy / this.pixelsPerChunk;
            this.lastPanX = mouseX;
            this.lastPanY = mouseY;
            return true;
        }
        if (this.boxSelecting) {
            this.boxCurX = mouseX;
            this.boxCurY = mouseY;
            return true;
        }
        return super.mouseDragged(event, dragX, dragY);
    }

    @Override
    public boolean mouseReleased(MouseButtonEvent event) {
        double mouseX = event.x();
        double mouseY = event.y();
        if (this.panning && (event.isRightMouse() || event.isMiddleMouse())) {
            this.panning = false;
            return true;
        }
        if (this.boxSelecting && event.isLeftMouse()) {
            this.boxSelecting = false;
            double dist = Math.hypot(mouseX - this.boxStartX, mouseY - this.boxStartY);
            Map<Long, OtsChunksFormat.SavedChunk> chunks = ChunkCaptureManager.get().getSession().chunks;
            if (dist < 5.0) {
                int cx = (int) Math.floor(screenToChunkX(mouseX));
                int cz = (int) Math.floor(screenToChunkZ(mouseY));
                long key = ChunkPos.pack(cx, cz);
                if (chunks.containsKey(key)) {
                    if (!this.selectedKeys.add(key)) {
                        this.selectedKeys.remove(key);
                    }
                }
            } else {
                double cMinX = Math.floor(screenToChunkX(Math.min(this.boxStartX, mouseX)));
                double cMaxX = Math.floor(screenToChunkX(Math.max(this.boxStartX, mouseX)));
                double cMinZ = Math.floor(screenToChunkZ(Math.min(this.boxStartY, mouseY)));
                double cMaxZ = Math.floor(screenToChunkZ(Math.max(this.boxStartY, mouseY)));
                for (OtsChunksFormat.SavedChunk ch : chunks.values()) {
                    if (ch.chunkX >= cMinX && ch.chunkX <= cMaxX && ch.chunkZ >= cMinZ && ch.chunkZ <= cMaxZ) {
                        this.selectedKeys.add(ch.key());
                    }
                }
            }
            return true;
        }
        return super.mouseReleased(event);
    }

    @Override
    public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
        if (!isInsideMap(mouseX, mouseY)) {
            return false;
        }
        double beforeX = screenToChunkX(mouseX);
        double beforeZ = screenToChunkZ(mouseY);
        double factor = scrollY > 0 ? 1.25 : 0.8;
        this.pixelsPerChunk = Math.max(2.0, Math.min(96.0, this.pixelsPerChunk * factor));
        this.centerChunkX += beforeX - screenToChunkX(mouseX);
        this.centerChunkZ += beforeZ - screenToChunkZ(mouseY);
        return true;
    }

    @Override
    public boolean keyPressed(KeyEvent event) {
        int keyCode = event.key();
        if (keyCode == InputConstants.KEY_DELETE || keyCode == InputConstants.KEY_BACKSPACE) {
            deleteSelected();
            return true;
        }
        return super.keyPressed(event);
    }

    @Override
    public void onClose() {
        Minecraft.getInstance().gui.setScreen(this.parent);
    }
}
