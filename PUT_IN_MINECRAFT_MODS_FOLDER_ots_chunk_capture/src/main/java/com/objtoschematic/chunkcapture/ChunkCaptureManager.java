package com.objtoschematic.chunkcapture;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import net.minecraft.SharedConstants;
import net.minecraft.util.Util;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Manages live capture of loaded client chunks into one single .otschunks archive,
 * including automatic periodic saving, chunk deletion, and top-down RGB preview generation.
 */
public final class ChunkCaptureManager {
    private static final ChunkCaptureManager INSTANCE = new ChunkCaptureManager();
    private static final int SCAN_INTERVAL_TICKS = 10;
    private static final int AUTOSAVE_INTERVAL_TICKS = 200;
    private static final int AUTOSAVE_DIRTY_THRESHOLD = 100;

    private OtsChunksFormat.SessionData session = new OtsChunksFormat.SessionData();
    private boolean loadedFromDisk = false;
    private boolean recording = false;
    private boolean dirty = false;
    private int dirtySinceSave = 0;
    private int tickCounter = 0;
    private int lastSaveTick = 0;
    private String lastStatusMessage = "";

    private ChunkCaptureManager() {}

    public static ChunkCaptureManager get() {
        return INSTANCE;
    }

    public Path getStorageDir() {
        return Minecraft.getInstance().gameDirectory.toPath().resolve("ots_chunk_capture");
    }

    public Path getArchiveFile() {
        return getStorageDir().resolve("capture.otschunks");
    }

    public void ensureLoaded() {
        if (this.loadedFromDisk) {
            return;
        }
        this.loadedFromDisk = true;
        Path file = getArchiveFile();
        if (Files.exists(file)) {
            try {
                this.session = OtsChunksFormat.load(file);
                this.lastStatusMessage = "Loaded " + this.session.chunks.size() + " chunks from " + file.getFileName();
            } catch (IOException e) {
                this.session = new OtsChunksFormat.SessionData();
                this.lastStatusMessage = "Load failed: " + e.getMessage();
            }
        }
    }

    public boolean isRecording() {
        return this.recording;
    }

    public OtsChunksFormat.SessionData getSession() {
        ensureLoaded();
        return this.session;
    }

    public int getChunkCount() {
        ensureLoaded();
        return this.session.chunks.size();
    }

    public String getLastStatusMessage() {
        return this.lastStatusMessage;
    }

    public void toggleRecording(Minecraft client) {
        ensureLoaded();
        if (this.recording) {
            this.recording = false;
            saveNow(client);
            notifyActionBar(client, "§c[OTS] Запись остановлена. Всего чанков: " + this.session.chunks.size());
        } else {
            if (client.level != null) {
                String dim = client.level.dimension().identifier().toString();
                if (!this.session.chunks.isEmpty() && !dim.equals(this.session.dimension)) {
                    // Keep session dimension consistent if empty, otherwise update metadata when empty
                    notifyActionBar(client, "§e[OTS] Внимание: в файле чанки из " + this.session.dimension);
                } else {
                    this.session.dimension = dim;
                }
                this.session.mcVersion = SharedConstants.getCurrentVersion().name();
                this.session.minY = client.level.getMinY();
                this.session.maxY = client.level.getMaxY();
            }
            this.recording = true;
            scanLoadedChunksAroundPlayer(client);
            notifyActionBar(client, "§a[OTS] Запись чанков ВКЛ (сохранено: " + this.session.chunks.size() + ")");
        }
    }

    public void tick(Minecraft client) {
        if (!this.recording) {
            return;
        }
        if (client.level == null || client.player == null) {
            return;
        }
        ++this.tickCounter;
        if (this.tickCounter % SCAN_INTERVAL_TICKS == 0) {
            int added = scanLoadedChunksAroundPlayer(client);
            if (added > 0) {
                notifyActionBar(client, "§a[OTS] Запись: " + this.session.chunks.size() + " чанков (+" + added + ")");
            }
        }
        if (this.dirty && (
                this.dirtySinceSave >= AUTOSAVE_DIRTY_THRESHOLD ||
                (this.tickCounter - this.lastSaveTick) >= AUTOSAVE_INTERVAL_TICKS
        )) {
            saveNow(client);
        }
    }

    public void onDisconnect(Minecraft client) {
        if (this.recording) {
            this.recording = false;
        }
        if (this.dirty) {
            saveNow(client);
        }
    }

    private int scanLoadedChunksAroundPlayer(Minecraft client) {
        ClientLevel level = client.level;
        if (level == null || client.player == null) {
            return 0;
        }
        int playerChunkX = client.player.chunkPosition().x();
        int playerChunkZ = client.player.chunkPosition().z();
        int radius = Math.max(1, client.options.renderDistance().get());

        int added = 0;
        for (int dx = -radius; dx <= radius; ++dx) {
            for (int dz = -radius; dz <= radius; ++dz) {
                int cx = playerChunkX + dx;
                int cz = playerChunkZ + dz;
                long key = ChunkPos.pack(cx, cz);
                if (this.session.chunks.containsKey(key)) {
                    continue;
                }
                LevelChunk chunk = level.getChunkSource().getChunkNow(cx, cz);
                if (chunk == null) {
                    continue;
                }
                OtsChunksFormat.SavedChunk saved = captureChunk(level, chunk);
                this.session.chunks.put(key, saved);
                ++added;
                ++this.dirtySinceSave;
                this.dirty = true;
            }
        }
        return added;
    }

    private static OtsChunksFormat.SavedChunk captureChunk(ClientLevel level, LevelChunk chunk) {
        int cx = chunk.getPos().x();
        int cz = chunk.getPos().z();
        int baseX = cx * 16;
        int baseZ = cz * 16;

        // Build top-down 16x16 RGB preview with subtle height shading
        byte[] preview = new byte[OtsChunksFormat.PREVIEW_BYTES];
        BlockPos.MutableBlockPos mpos = new BlockPos.MutableBlockPos();
        int[] heights = new int[256];
        for (int lz = 0; lz < 16; ++lz) {
            for (int lx = 0; lx < 16; ++lx) {
                int topY = chunk.getHeight(Heightmap.Types.WORLD_SURFACE, lx, lz);
                if (topY < level.getMinY()) {
                    topY = level.getMinY();
                }
                heights[lz * 16 + lx] = topY;
                mpos.set(baseX + lx, topY, baseZ + lz);
                BlockState state = chunk.getBlockState(mpos);
                int searchY = topY;
                while (state.isAir() && searchY > level.getMinY()) {
                    --searchY;
                    mpos.set(baseX + lx, searchY, baseZ + lz);
                    state = chunk.getBlockState(mpos);
                }
                heights[lz * 16 + lx] = searchY;
                int rgb = state.getMapColor(level, mpos).col;
                if (rgb == 0) {
                    rgb = 0x556655;
                }
                double shade = 1.0;
                if (lz > 0) {
                    int prevH = heights[(lz - 1) * 16 + lx];
                    if (searchY > prevH) shade = 1.12;
                    else if (searchY < prevH) shade = 0.85;
                }
                int r = clampByte((int) (((rgb >> 16) & 0xFF) * shade));
                int g = clampByte((int) (((rgb >> 8) & 0xFF) * shade));
                int b = clampByte((int) ((rgb & 0xFF) * shade));
                int off = (lz * 16 + lx) * 3;
                preview[off] = (byte) r;
                preview[off + 1] = (byte) g;
                preview[off + 2] = (byte) b;
            }
        }

        // Build per-chunk deduplicated blockstate palette and non-empty 16x16x16 sections
        List<String> palette = new ArrayList<>();
        Map<BlockState, Integer> stateToIndex = new HashMap<>();
        palette.add("minecraft:air");

        List<OtsChunksFormat.SavedSection> savedSections = new ArrayList<>();
        LevelChunkSection[] sections = chunk.getSections();
        for (int sIdx = 0; sIdx < sections.length; ++sIdx) {
            LevelChunkSection sec = sections[sIdx];
            if (sec == null || sec.hasOnlyAir()) {
                continue;
            }
            int secY = chunk.getSectionYFromSectionIndex(sIdx);
            int[] indices = new int[OtsChunksFormat.SECTION_VOLUME];
            boolean hasAnyNonAir = false;
            for (int ly = 0; ly < 16; ++ly) {
                int yOff = ly << 8;
                for (int lz = 0; lz < 16; ++lz) {
                    int yzOff = yOff | (lz << 4);
                    for (int lx = 0; lx < 16; ++lx) {
                        BlockState state = sec.getBlockState(lx, ly, lz);
                        if (state.isAir()) {
                            indices[yzOff | lx] = 0;
                            continue;
                        }
                        hasAnyNonAir = true;
                        Integer existing = stateToIndex.get(state);
                        if (existing == null) {
                            int nextIdx = palette.size();
                            if (nextIdx >= 65536) {
                                existing = 0;
                            } else {
                                palette.add(formatBlockState(state));
                                stateToIndex.put(state, nextIdx);
                                existing = nextIdx;
                            }
                        }
                        indices[yzOff | lx] = existing;
                    }
                }
            }
            if (hasAnyNonAir) {
                savedSections.add(new OtsChunksFormat.SavedSection(secY, indices));
            }
        }

        return new OtsChunksFormat.SavedChunk(cx, cz, preview, palette, savedSections);
    }

    private static String formatBlockState(BlockState state) {
        String id = BuiltInRegistries.BLOCK.getKey(state.getBlock()).toString();
        Collection<Property<?>> props = state.getProperties();
        if (props.isEmpty()) {
            return id;
        }
        StringBuilder sb = new StringBuilder(id);
        sb.append('[');
        boolean first = true;
        for (Property<?> prop : props) {
            if (!first) {
                sb.append(',');
            }
            first = false;
            sb.append(prop.getName()).append('=').append(getPropertyValueName(state, prop));
        }
        sb.append(']');
        return sb.toString();
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static String getPropertyValueName(BlockState state, Property prop) {
        Comparable value = state.getValue(prop);
        return prop.getName(value);
    }

    public int deleteChunks(Collection<Long> keys) {
        ensureLoaded();
        int removed = 0;
        for (Long key : keys) {
            if (this.session.chunks.remove(key) != null) {
                ++removed;
            }
        }
        if (removed > 0) {
            this.dirty = true;
            this.dirtySinceSave += removed;
            saveNow(Minecraft.getInstance());
        }
        return removed;
    }

    public void clearAll() {
        ensureLoaded();
        this.session.chunks.clear();
        this.dirty = true;
        saveNow(Minecraft.getInstance());
    }

    public boolean saveNow(Minecraft client) {
        ensureLoaded();
        Path file = getArchiveFile();
        try {
            OtsChunksFormat.save(file, this.session);
            this.dirty = false;
            this.dirtySinceSave = 0;
            this.lastSaveTick = this.tickCounter;
            long sizeKb = Math.max(1L, Files.size(file) / 1024L);
            this.lastStatusMessage = "Saved " + this.session.chunks.size() + " ch (" + sizeKb + " KB) → capture.otschunks";
            return true;
        } catch (IOException e) {
            this.lastStatusMessage = "Save error: " + e.getMessage();
            if (client != null) {
                notifyActionBar(client, "§c[OTS] Ошибка сохранения: " + e.getMessage());
            }
            return false;
        }
    }

    public void openFolder() {
        try {
            Path dir = getStorageDir();
            Files.createDirectories(dir);
            String target = dir.toAbsolutePath().toString();
            Util.OS os = Util.getPlatform();
            if (os == Util.OS.WINDOWS) {
                new ProcessBuilder("explorer.exe", target).start();
            } else if (os == Util.OS.OSX) {
                new ProcessBuilder("open", target).start();
            } else {
                new ProcessBuilder("xdg-open", target).start();
            }
        } catch (IOException e) {
            this.lastStatusMessage = "Open folder failed: " + e.getMessage();
        }
    }

    private static void notifyActionBar(Minecraft client, String text) {
        if (client.player != null) {
            client.player.sendOverlayMessage(Component.literal(text));
        }
    }

    private static int clampByte(int v) {
        if (v < 0) return 0;
        if (v > 255) return 255;
        return v;
    }
}
