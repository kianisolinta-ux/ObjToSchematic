package com.objtoschematic.chunkcapture;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;

import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Util;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.levelgen.Heightmap;

/**
 * Manages live capture of loaded client chunks into one single .otschunks archive,
 * with lag-free per-tick capture budgeting, cross-chunk BlockState caching, dirty
 * region tracking for the GPU map, and off-thread gzipped disk persistence.
 */
public final class ChunkCaptureManager {
    private static final ChunkCaptureManager INSTANCE = new ChunkCaptureManager();
    public static final int REGION_CHUNKS = 16;

    private static final int MAX_CHUNKS_PER_TICK = 2;
    private static final int AUTOSAVE_INTERVAL_TICKS = 300; // 15 seconds
    private static final int AUTOSAVE_DIRTY_THRESHOLD = 160;
    private static final int STATUS_NOTIFY_INTERVAL_TICKS = 20;

    private final ExecutorService saveExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "ots-chunk-saver");
        t.setDaemon(true);
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    private final AtomicBoolean saveInFlight = new AtomicBoolean(false);
    private final AtomicBoolean saveRequestedWhileBusy = new AtomicBoolean(false);
    private volatile Future<?> lastSaveFuture = null;

    private OtsChunksFormat.SessionData session = new OtsChunksFormat.SessionData();
    private final Map<BlockState, String> blockStateNameCache = new HashMap<>(4096);
    private final Set<Long> dirtyRegionKeys = new HashSet<>();
    private final Map<Long, List<OtsChunksFormat.SavedChunk>> chunksByRegion = new HashMap<>();
    private int mapRevision = 1;
    private boolean allRegionsDirty = true;

    private int cachedSpiralRadius = -1;
    private int[][] cachedSpiralOffsets = new int[0][0];

    private boolean loadedFromDisk = false;
    private boolean recording = false;
    private volatile boolean dirty = false;
    private volatile int dirtySinceSave = 0;
    private int tickCounter = 0;
    private int lastSaveTick = 0;
    private int pendingActionBarAdded = 0;
    private int lastNotifyTick = 0;
    private volatile String lastStatusMessage = "";

    private ChunkCaptureManager() {}

    public static ChunkCaptureManager get() {
        return INSTANCE;
    }

    public static long packRegionKey(int rx, int rz) {
        return ChunkPos.pack(rx, rz);
    }

    public static int unpackRegionX(long key) {
        return ChunkPos.getX(key);
    }

    public static int unpackRegionZ(long key) {
        return ChunkPos.getZ(key);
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
                rebuildRegionIndex();
                this.lastStatusMessage = "Loaded " + this.session.chunks.size() + " chunks from " + file.getFileName();
            } catch (IOException e) {
                this.session = new OtsChunksFormat.SessionData();
                rebuildRegionIndex();
                this.lastStatusMessage = "Load failed: " + e.getMessage();
            }
        }
    }

    private void rebuildRegionIndex() {
        this.chunksByRegion.clear();
        for (OtsChunksFormat.SavedChunk ch : this.session.chunks.values()) {
            long rKey = packRegionKey(Math.floorDiv(ch.chunkX, REGION_CHUNKS), Math.floorDiv(ch.chunkZ, REGION_CHUNKS));
            this.chunksByRegion.computeIfAbsent(rKey, ignored -> new ArrayList<>()).add(ch);
        }
        this.dirtyRegionKeys.clear();
        this.allRegionsDirty = true;
        ++this.mapRevision;
    }

    public int getMapRevision() {
        ensureLoaded();
        return this.mapRevision;
    }

    public boolean consumeAllRegionsDirty() {
        if (this.allRegionsDirty) {
            this.allRegionsDirty = false;
            this.dirtyRegionKeys.clear();
            return true;
        }
        return false;
    }

    public List<Long> drainDirtyRegionKeys() {
        if (this.dirtyRegionKeys.isEmpty()) {
            return List.of();
        }
        List<Long> out = new ArrayList<>(this.dirtyRegionKeys);
        this.dirtyRegionKeys.clear();
        return out;
    }

    public Set<Long> getRegionKeys() {
        ensureLoaded();
        return this.chunksByRegion.keySet();
    }

    public List<OtsChunksFormat.SavedChunk> getChunksInRegion(long regionKey) {
        ensureLoaded();
        return this.chunksByRegion.getOrDefault(regionKey, List.of());
    }

    private void addChunkToIndexes(OtsChunksFormat.SavedChunk saved) {
        this.session.chunks.put(saved.key(), saved);
        long rKey = packRegionKey(Math.floorDiv(saved.chunkX, REGION_CHUNKS), Math.floorDiv(saved.chunkZ, REGION_CHUNKS));
        this.chunksByRegion.computeIfAbsent(rKey, ignored -> new ArrayList<>()).add(saved);
        this.dirtyRegionKeys.add(rKey);
        ++this.mapRevision;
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
            this.pendingActionBarAdded = 0;
            saveAsync(client, true);
            notifyActionBar(client, "§c[OTS] Запись остановлена. Всего чанков: " + this.session.chunks.size());
        } else {
            if (client.level != null) {
                String dim = client.level.dimension().identifier().toString();
                if (!this.session.chunks.isEmpty() && !dim.equals(this.session.dimension)) {
                    notifyActionBar(client, "§e[OTS] Внимание: в файле чанки из " + this.session.dimension);
                } else {
                    this.session.dimension = dim;
                }
                this.session.mcVersion = SharedConstants.getCurrentVersion().name();
                this.session.minY = client.level.getMinY();
                this.session.maxY = client.level.getMaxY();
            }
            this.recording = true;
            this.pendingActionBarAdded = 0;
            this.lastNotifyTick = this.tickCounter;
            int added = captureChunksBudgeted(client, MAX_CHUNKS_PER_TICK);
            this.pendingActionBarAdded += added;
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

        // Capture a tiny constant budget per tick (closest chunks first) so FPS stays completely smooth
        int added = captureChunksBudgeted(client, MAX_CHUNKS_PER_TICK);
        if (added > 0) {
            this.pendingActionBarAdded += added;
        }
        if (this.pendingActionBarAdded > 0 && (this.tickCounter - this.lastNotifyTick) >= STATUS_NOTIFY_INTERVAL_TICKS) {
            notifyActionBar(client, "§a[OTS] Запись: " + this.session.chunks.size() + " чанков (+" + this.pendingActionBarAdded + ")");
            this.pendingActionBarAdded = 0;
            this.lastNotifyTick = this.tickCounter;
        }

        if (this.dirty && !this.saveInFlight.get() && (
                this.dirtySinceSave >= AUTOSAVE_DIRTY_THRESHOLD ||
                (this.tickCounter - this.lastSaveTick) >= AUTOSAVE_INTERVAL_TICKS
        )) {
            saveAsync(client, false);
        }
    }

    public void onDisconnect(Minecraft client) {
        if (this.recording) {
            this.recording = false;
            this.pendingActionBarAdded = 0;
        }
        if (this.dirty || this.saveInFlight.get()) {
            saveAsync(client, true);
            Future<?> f = this.lastSaveFuture;
            if (f != null) {
                try {
                    f.get(5, TimeUnit.SECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                } catch (ExecutionException | TimeoutException ignored) {
                }
            }
        }
    }

    private int[][] getSpiralOffsets(int radius) {
        if (this.cachedSpiralRadius == radius) {
            return this.cachedSpiralOffsets;
        }
        List<int[]> list = new ArrayList<>((2 * radius + 1) * (2 * radius + 1));
        for (int dx = -radius; dx <= radius; ++dx) {
            for (int dz = -radius; dz <= radius; ++dz) {
                list.add(new int[]{dx, dz});
            }
        }
        list.sort(Comparator.comparingInt(a -> a[0] * a[0] + a[1] * a[1]));
        this.cachedSpiralOffsets = list.toArray(new int[0][]);
        this.cachedSpiralRadius = radius;
        return this.cachedSpiralOffsets;
    }

    private int captureChunksBudgeted(Minecraft client, int budget) {
        ClientLevel level = client.level;
        if (level == null || client.player == null || budget <= 0) {
            return 0;
        }
        int playerChunkX = client.player.chunkPosition().x();
        int playerChunkZ = client.player.chunkPosition().z();
        int radius = Math.max(1, client.options.renderDistance().get());
        int[][] offsets = getSpiralOffsets(radius);

        int added = 0;
        for (int i = 0; i < offsets.length && added < budget; ++i) {
            int cx = playerChunkX + offsets[i][0];
            int cz = playerChunkZ + offsets[i][1];
            long key = ChunkPos.pack(cx, cz);
            if (this.session.chunks.containsKey(key)) {
                continue;
            }
            LevelChunk chunk = level.getChunkSource().getChunkNow(cx, cz);
            if (chunk == null) {
                continue;
            }
            OtsChunksFormat.SavedChunk saved = captureChunk(level, chunk);
            addChunkToIndexes(saved);
            ++added;
            ++this.dirtySinceSave;
            this.dirty = true;
        }
        return added;
    }

    private OtsChunksFormat.SavedChunk captureChunk(ClientLevel level, LevelChunk chunk) {
        int cx = chunk.getPos().x();
        int cz = chunk.getPos().z();
        int baseX = cx * 16;
        int baseZ = cz * 16;
        int minY = level.getMinY();

        // Build top-down 16x16 RGB preview with subtle height shading
        byte[] preview = new byte[OtsChunksFormat.PREVIEW_BYTES];
        BlockPos.MutableBlockPos mpos = new BlockPos.MutableBlockPos();
        int[] heights = new int[256];
        for (int lz = 0; lz < 16; ++lz) {
            for (int lx = 0; lx < 16; ++lx) {
                int topY = chunk.getHeight(Heightmap.Types.WORLD_SURFACE, lx, lz);
                if (topY < minY) {
                    topY = minY;
                }
                mpos.set(baseX + lx, topY, baseZ + lz);
                BlockState state = chunk.getBlockState(mpos);
                int searchY = topY;
                while (state.isAir() && searchY > minY) {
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

        // Build per-chunk deduplicated blockstate palette using the global BlockState->String cache
        List<String> palette = new ArrayList<>();
        Map<BlockState, Integer> stateToIndex = new HashMap<>(64);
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
                                palette.add(getCachedBlockStateName(state));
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

    private String getCachedBlockStateName(BlockState state) {
        String cached = this.blockStateNameCache.get(state);
        if (cached != null) {
            return cached;
        }
        String formatted = formatBlockState(state);
        this.blockStateNameCache.put(state, formatted);
        return formatted;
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
            OtsChunksFormat.SavedChunk prev = this.session.chunks.remove(key);
            if (prev != null) {
                ++removed;
                long rKey = packRegionKey(Math.floorDiv(prev.chunkX, REGION_CHUNKS), Math.floorDiv(prev.chunkZ, REGION_CHUNKS));
                List<OtsChunksFormat.SavedChunk> list = this.chunksByRegion.get(rKey);
                if (list != null) {
                    list.remove(prev);
                    if (list.isEmpty()) {
                        this.chunksByRegion.remove(rKey);
                    }
                }
                this.dirtyRegionKeys.add(rKey);
            }
        }
        if (removed > 0) {
            ++this.mapRevision;
            this.dirty = true;
            this.dirtySinceSave += removed;
            saveAsync(Minecraft.getInstance(), true);
        }
        return removed;
    }

    public void clearAll() {
        ensureLoaded();
        this.session.chunks.clear();
        rebuildRegionIndex();
        this.dirty = true;
        saveAsync(Minecraft.getInstance(), true);
    }

    /**
     * Snapshots current session chunks on the caller (main) thread and writes gzipped
     * `.otschunks` completely off-thread so gameplay never freezes during autosaves.
     */
    public void saveAsync(Minecraft client, boolean forceFollowUp) {
        ensureLoaded();
        if (!this.saveInFlight.compareAndSet(false, true)) {
            if (forceFollowUp) {
                this.saveRequestedWhileBusy.set(true);
            }
            return;
        }
        dispatchSnapshotSave(client);
    }

    private void dispatchSnapshotSave(Minecraft client) {
        final OtsChunksFormat.SessionData snapshot = new OtsChunksFormat.SessionData();
        snapshot.dimension = this.session.dimension;
        snapshot.mcVersion = this.session.mcVersion;
        snapshot.minY = this.session.minY;
        snapshot.maxY = this.session.maxY;
        snapshot.chunks.putAll(this.session.chunks);

        final int chunkCount = snapshot.chunks.size();
        final Path file = getArchiveFile();
        this.dirty = false;
        this.dirtySinceSave = 0;
        this.lastSaveTick = this.tickCounter;
        this.lastStatusMessage = "Saving " + chunkCount + " ch...";

        this.lastSaveFuture = this.saveExecutor.submit(() -> {
            try {
                OtsChunksFormat.save(file, snapshot);
                long sizeKb = Math.max(1L, Files.size(file) / 1024L);
                this.lastStatusMessage = "Saved " + chunkCount + " ch (" + sizeKb + " KB) → capture.otschunks";
            } catch (IOException e) {
                this.dirty = true;
                this.lastStatusMessage = "Save error: " + e.getMessage();
                if (client != null) {
                    client.execute(() -> notifyActionBar(client, "§c[OTS] Ошибка сохранения: " + e.getMessage()));
                }
            } finally {
                this.saveInFlight.set(false);
                if (this.saveRequestedWhileBusy.compareAndSet(true, false) && client != null) {
                    client.execute(() -> saveAsync(client, false));
                }
            }
        });
    }

    public boolean saveNow(Minecraft client) {
        saveAsync(client, true);
        return true;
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
