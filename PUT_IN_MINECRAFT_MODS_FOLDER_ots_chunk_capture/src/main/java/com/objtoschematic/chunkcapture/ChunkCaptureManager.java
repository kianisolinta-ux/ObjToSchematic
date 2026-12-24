package com.objtoschematic.chunkcapture;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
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
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtIo;
import net.minecraft.network.chat.Component;
import net.minecraft.util.ProblemReporter;
import net.minecraft.util.Util;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.chunk.LevelChunk;
import net.minecraft.world.level.chunk.LevelChunkSection;
import net.minecraft.world.level.chunk.PalettedContainer;
import net.minecraft.world.level.levelgen.Heightmap;
import net.minecraft.world.level.storage.TagValueOutput;

/**
 * Two-stage, freeze-free chunk capture manager:
 *
 * Stage 1 (Minecraft main thread, tiny budget per tick):
 *   - Takes an instant PalettedContainer.copy() snapshot of every non-air section from
 *     minY (bedrock) to maxY.
 *   - Snapshots 16x16 top-down RGB preview bytes.
 *   - Serializes every BlockEntity (chests, signs, banners, shulkers, spawners, ...)
 *     and every non-player Entity/Mob in the chunk to exact lossless NBT bytes.
 *   - Enqueues the lightweight snapshot for background processing.
 *
 * Stage 2 (single dedicated daemon worker thread `ots-chunk-worker`):
 *   - Decodes all sections into compact byte[4096] (or short[4096]) palette arrays
 *     using a worker-private BlockState->String cache.
 *   - Publishes finished chunks and marks dirty 16x16 GPU map regions.
 *   - Writes gzipped `.otschunks` v2 archives with Deflater.BEST_SPEED and a single
 *     reused buffer, so gameplay NEVER freezes during capture or autosaves.
 */
public final class ChunkCaptureManager {
    private static final ChunkCaptureManager INSTANCE = new ChunkCaptureManager();
    public static final int REGION_CHUNKS = 16;

    private static final int MAX_SNAPSHOTS_PER_TICK = 3;
    private static final int MAX_PENDING_QUEUE = 64;
    private static final int AUTOSAVE_INTERVAL_TICKS = 300; // 15 seconds
    private static final int AUTOSAVE_DIRTY_THRESHOLD = 160;
    private static final int STATUS_NOTIFY_INTERVAL_TICKS = 20;

    private static final class RawSectionSnapshot {
        final int sectionY;
        final PalettedContainer<BlockState> statesCopy;

        RawSectionSnapshot(int sectionY, PalettedContainer<BlockState> statesCopy) {
            this.sectionY = sectionY;
            this.statesCopy = statesCopy;
        }
    }

    private static final class RawChunkSnapshot {
        final int chunkX;
        final int chunkZ;
        final byte[] previewRgb;
        final List<RawSectionSnapshot> sections;
        final List<OtsChunksFormat.SavedBlockEntity> blockEntities;
        final List<OtsChunksFormat.SavedEntity> entities;

        RawChunkSnapshot(
                int chunkX,
                int chunkZ,
                byte[] previewRgb,
                List<RawSectionSnapshot> sections,
                List<OtsChunksFormat.SavedBlockEntity> blockEntities,
                List<OtsChunksFormat.SavedEntity> entities
        ) {
            this.chunkX = chunkX;
            this.chunkZ = chunkZ;
            this.previewRgb = previewRgb;
            this.sections = sections;
            this.blockEntities = blockEntities;
            this.entities = entities;
        }

        long key() {
            return ChunkPos.pack(this.chunkX, this.chunkZ);
        }
    }

    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "ots-chunk-worker");
        t.setDaemon(true);
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });

    private final ConcurrentLinkedQueue<RawChunkSnapshot> snapshotQueue = new ConcurrentLinkedQueue<>();
    private final Set<Long> queuedKeys = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean drainScheduled = new AtomicBoolean(false);
    private final AtomicBoolean saveRequested = new AtomicBoolean(false);
    private final AtomicInteger pendingSnapshotCount = new AtomicInteger(0);
    private volatile Future<?> lastFlushFuture = null;

    // Accessed ONLY by worker thread
    private final Map<BlockState, String> workerStateNameCache = new HashMap<>(8192);

    private volatile OtsChunksFormat.SessionData session = new OtsChunksFormat.SessionData();
    private final ConcurrentHashMap<Long, Set<Long>> regionChunkKeys = new ConcurrentHashMap<>();
    private final Set<Long> dirtyRegionKeys = ConcurrentHashMap.newKeySet();
    private final AtomicInteger mapRevision = new AtomicInteger(1);
    private final AtomicBoolean allRegionsDirty = new AtomicBoolean(true);

    private final AtomicInteger totalBlockEntityCount = new AtomicInteger(0);
    private final AtomicInteger totalEntityCount = new AtomicInteger(0);

    private int cachedSpiralRadius = -1;
    private int[][] cachedSpiralOffsets = new int[0][0];

    private boolean loadedFromDisk = false;
    private volatile boolean recording = false;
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
                this.lastStatusMessage = "Loaded " + this.session.chunks.size() + " ch (BE:"
                        + this.totalBlockEntityCount.get() + " Ent:" + this.totalEntityCount.get() + ")";
            } catch (IOException e) {
                this.session = new OtsChunksFormat.SessionData();
                rebuildRegionIndex();
                this.lastStatusMessage = "Load failed: " + e.getMessage();
            }
        }
    }

    private void rebuildRegionIndex() {
        this.regionChunkKeys.clear();
        int beTotal = 0;
        int entTotal = 0;
        for (OtsChunksFormat.SavedChunk ch : this.session.chunks.values()) {
            long rKey = packRegionKey(Math.floorDiv(ch.chunkX, REGION_CHUNKS), Math.floorDiv(ch.chunkZ, REGION_CHUNKS));
            this.regionChunkKeys.computeIfAbsent(rKey, ignored -> ConcurrentHashMap.newKeySet()).add(ch.key());
            beTotal += ch.blockEntities.size();
            entTotal += ch.entities.size();
        }
        this.totalBlockEntityCount.set(beTotal);
        this.totalEntityCount.set(entTotal);
        this.dirtyRegionKeys.clear();
        this.allRegionsDirty.set(true);
        this.mapRevision.incrementAndGet();
    }

    private void publishChunk(OtsChunksFormat.SavedChunk saved) {
        long key = saved.key();
        OtsChunksFormat.SavedChunk prev = this.session.chunks.put(key, saved);
        if (prev != null) {
            this.totalBlockEntityCount.addAndGet(-prev.blockEntities.size());
            this.totalEntityCount.addAndGet(-prev.entities.size());
        }
        this.totalBlockEntityCount.addAndGet(saved.blockEntities.size());
        this.totalEntityCount.addAndGet(saved.entities.size());

        long rKey = packRegionKey(Math.floorDiv(saved.chunkX, REGION_CHUNKS), Math.floorDiv(saved.chunkZ, REGION_CHUNKS));
        this.regionChunkKeys.computeIfAbsent(rKey, ignored -> ConcurrentHashMap.newKeySet()).add(key);
        this.dirtyRegionKeys.add(rKey);
        this.mapRevision.incrementAndGet();
        this.dirty = true;
        ++this.dirtySinceSave;
    }

    public int getMapRevision() {
        ensureLoaded();
        return this.mapRevision.get();
    }

    public boolean consumeAllRegionsDirty() {
        if (this.allRegionsDirty.compareAndSet(true, false)) {
            this.dirtyRegionKeys.clear();
            return true;
        }
        return false;
    }

    public Set<Long> getDirtyRegionKeys() {
        return this.dirtyRegionKeys;
    }

    public void markRegionDirty(long regionKey) {
        this.dirtyRegionKeys.add(regionKey);
    }

    public Set<Long> getRegionKeys() {
        ensureLoaded();
        return this.regionChunkKeys.keySet();
    }

    public List<OtsChunksFormat.SavedChunk> getChunksInRegion(long regionKey) {
        ensureLoaded();
        Set<Long> keys = this.regionChunkKeys.get(regionKey);
        if (keys == null || keys.isEmpty()) {
            return List.of();
        }
        List<OtsChunksFormat.SavedChunk> out = new ArrayList<>(keys.size());
        for (Long key : keys) {
            OtsChunksFormat.SavedChunk ch = this.session.chunks.get(key);
            if (ch != null) {
                out.add(ch);
            }
        }
        return out;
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

    public int getBlockEntityCount() {
        ensureLoaded();
        return this.totalBlockEntityCount.get();
    }

    public int getEntityCount() {
        ensureLoaded();
        return this.totalEntityCount.get();
    }

    public int getPendingCount() {
        return this.pendingSnapshotCount.get();
    }

    public String getLastStatusMessage() {
        return this.lastStatusMessage;
    }

    public void toggleRecording(Minecraft client) {
        ensureLoaded();
        String recKey = OtsChunkCaptureClient.getToggleRecordKeyLabel();
        if (this.recording) {
            this.recording = false;
            this.pendingActionBarAdded = 0;
            saveAsync(client);
            notifyActionBar(client, "§c[OTS " + recKey + "] Запись стоп. Чанков: " + this.session.chunks.size()
                    + " | BE: " + this.totalBlockEntityCount.get() + " | Мобы: " + this.totalEntityCount.get());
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
            int queued = snapshotChunksBudgeted(client, MAX_SNAPSHOTS_PER_TICK);
            this.pendingActionBarAdded += queued;
            notifyActionBar(client, "§a[OTS " + recKey + "] Запись ВКЛ (чанков: " + this.session.chunks.size() + ")");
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

        // Backpressure: don't bloat memory if the player teleports/flies faster than the worker decodes
        if (this.pendingSnapshotCount.get() < MAX_PENDING_QUEUE) {
            int queued = snapshotChunksBudgeted(client, MAX_SNAPSHOTS_PER_TICK);
            if (queued > 0) {
                this.pendingActionBarAdded += queued;
            }
        }

        if (this.pendingActionBarAdded > 0 && (this.tickCounter - this.lastNotifyTick) >= STATUS_NOTIFY_INTERVAL_TICKS) {
            notifyActionBar(client, "§a[OTS] Запись: " + this.session.chunks.size() + " ch | BE: "
                    + this.totalBlockEntityCount.get() + " | Мобы: " + this.totalEntityCount.get());
            this.pendingActionBarAdded = 0;
            this.lastNotifyTick = this.tickCounter;
        }

        if (this.dirty && !this.saveRequested.get() && (
                this.dirtySinceSave >= AUTOSAVE_DIRTY_THRESHOLD ||
                (this.tickCounter - this.lastSaveTick) >= AUTOSAVE_INTERVAL_TICKS
        )) {
            saveAsync(client);
        }
    }

    public void onDisconnect(Minecraft client) {
        if (this.recording) {
            this.recording = false;
            this.pendingActionBarAdded = 0;
        }
        if (this.dirty || this.pendingSnapshotCount.get() > 0 || this.saveRequested.get()) {
            saveAsync(client);
            Future<?> f = this.lastFlushFuture;
            if (f != null) {
                try {
                    f.get(10, TimeUnit.SECONDS);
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

    private int snapshotChunksBudgeted(Minecraft client, int budget) {
        ClientLevel level = client.level;
        if (level == null || client.player == null || budget <= 0) {
            return 0;
        }
        int playerChunkX = client.player.chunkPosition().x();
        int playerChunkZ = client.player.chunkPosition().z();
        int radius = Math.max(1, client.options.renderDistance().get());
        int[][] offsets = getSpiralOffsets(radius);

        // Select up to `budget` closest uncaptured loaded chunks first
        List<LevelChunk> targets = new ArrayList<>(budget);
        Set<Long> targetKeys = new HashSet<>(budget * 2);
        for (int i = 0; i < offsets.length && targets.size() < budget; ++i) {
            int cx = playerChunkX + offsets[i][0];
            int cz = playerChunkZ + offsets[i][1];
            long key = ChunkPos.pack(cx, cz);
            if (this.session.chunks.containsKey(key) || this.queuedKeys.contains(key)) {
                continue;
            }
            LevelChunk chunk = level.getChunkSource().getChunkNow(cx, cz);
            if (chunk == null) {
                continue;
            }
            targets.add(chunk);
            targetKeys.add(key);
        }

        if (targets.isEmpty()) {
            return 0;
        }

        // Single pass over world entities per tick (instead of once per chunk!)
        Map<Long, List<OtsChunksFormat.SavedEntity>> entitiesByChunk = collectEntitiesForChunks(level, targetKeys);

        int queued = 0;
        for (int i = 0; i < targets.size(); ++i) {
            LevelChunk chunk = targets.get(i);
            long key = ChunkPos.pack(chunk.getPos().x(), chunk.getPos().z());
            List<OtsChunksFormat.SavedEntity> chunkEntities = entitiesByChunk.getOrDefault(key, List.of());
            RawChunkSnapshot snap = snapshotChunkOnMainThread(level, chunk, chunkEntities);
            if (this.queuedKeys.add(key)) {
                this.snapshotQueue.add(snap);
                this.pendingSnapshotCount.incrementAndGet();
                ++queued;
            }
        }

        if (queued > 0) {
            scheduleWorkerDrain(client);
        }
        return queued;
    }

    private static Map<Long, List<OtsChunksFormat.SavedEntity>> collectEntitiesForChunks(
            ClientLevel level,
            Set<Long> targetChunkKeys
    ) {
        Map<Long, List<OtsChunksFormat.SavedEntity>> grouped = null;
        for (Entity entity : level.entitiesForRendering()) {
            if (entity == null || entity.isRemoved() || entity instanceof Player) {
                continue;
            }
            ChunkPos cp = entity.chunkPosition();
            long key = ChunkPos.pack(cp.x(), cp.z());
            if (!targetChunkKeys.contains(key)) {
                continue;
            }
            OtsChunksFormat.SavedEntity saved = serializeEntity(level, entity);
            if (saved == null) {
                continue;
            }
            if (grouped == null) {
                grouped = new HashMap<>();
            }
            grouped.computeIfAbsent(key, ignored -> new ArrayList<>()).add(saved);
        }
        return grouped != null ? grouped : Map.of();
    }

    private static OtsChunksFormat.SavedEntity serializeEntity(ClientLevel level, Entity entity) {
        try {
            String id = BuiltInRegistries.ENTITY_TYPE.getKey(entity.getType()).toString();
            TagValueOutput out = TagValueOutput.createWithContext(ProblemReporter.DISCARDING, level.registryAccess());
            if (!entity.saveAsPassenger(out)) {
                entity.saveWithoutId(out);
                out.putString("id", id);
            }
            CompoundTag tag = out.buildResult();
            byte[] nbtBytes = writeTagBytes(tag);
            return new OtsChunksFormat.SavedEntity(
                    id,
                    entity.getX(),
                    entity.getY(),
                    entity.getZ(),
                    entity.getYRot(),
                    entity.getXRot(),
                    nbtBytes
            );
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static RawChunkSnapshot snapshotChunkOnMainThread(
            ClientLevel level,
            LevelChunk chunk,
            List<OtsChunksFormat.SavedEntity> entities
    ) {
        int cx = chunk.getPos().x();
        int cz = chunk.getPos().z();
        int baseX = cx * 16;
        int baseZ = cz * 16;
        int minY = level.getMinY();

        // 1) Compact 16x16 top-down RGB preview (256 surface lookups only)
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

        // 2) Instant PalettedContainer.copy() of EVERY non-air section from bedrock (minY) to maxY
        LevelChunkSection[] sections = chunk.getSections();
        List<RawSectionSnapshot> sectionSnapshots = new ArrayList<>(sections.length);
        for (int sIdx = 0; sIdx < sections.length; ++sIdx) {
            LevelChunkSection sec = sections[sIdx];
            if (sec == null || sec.hasOnlyAir()) {
                continue;
            }
            int secY = chunk.getSectionYFromSectionIndex(sIdx);
            sectionSnapshots.add(new RawSectionSnapshot(secY, sec.getStates().copy()));
        }

        // 3) Full lossless BlockEntity NBT snapshots (chests, signs, banners, shulkers, spawners, ...)
        Map<BlockPos, BlockEntity> blockEntityMap = chunk.getBlockEntities();
        List<OtsChunksFormat.SavedBlockEntity> blockEntities;
        if (blockEntityMap.isEmpty()) {
            blockEntities = List.of();
        } else {
            blockEntities = new ArrayList<>(blockEntityMap.size());
            for (BlockEntity be : blockEntityMap.values()) {
                if (be == null) {
                    continue;
                }
                try {
                    BlockPos pos = be.getBlockPos();
                    String id = String.valueOf(BuiltInRegistries.BLOCK_ENTITY_TYPE.getKey(be.getType()));
                    CompoundTag tag = be.saveWithFullMetadata(level.registryAccess());
                    byte[] nbtBytes = writeTagBytes(tag);
                    blockEntities.add(new OtsChunksFormat.SavedBlockEntity(pos.getX(), pos.getY(), pos.getZ(), id, nbtBytes));
                } catch (Throwable ignored) {
                }
            }
        }

        return new RawChunkSnapshot(cx, cz, preview, sectionSnapshots, blockEntities, entities);
    }

    private static byte[] writeTagBytes(CompoundTag tag) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(256);
        try (DataOutputStream dos = new DataOutputStream(baos)) {
            NbtIo.write(tag, dos);
        }
        return baos.toByteArray();
    }

    private OtsChunksFormat.SavedChunk decodeSnapshotOnWorker(RawChunkSnapshot snap) {
        List<String> palette = new ArrayList<>(32);
        Map<BlockState, Integer> stateToIndex = new HashMap<>(64);
        palette.add("minecraft:air");

        List<OtsChunksFormat.SavedSection> encodedSections = new ArrayList<>(snap.sections.size());
        // Temp int buffer per section only if palette grows past 256; usually stays byte[4096] directly
        for (int s = 0; s < snap.sections.size(); ++s) {
            RawSectionSnapshot secSnap = snap.sections.get(s);
            PalettedContainer<BlockState> states = secSnap.statesCopy;
            boolean hasAnyNonAir = false;
            boolean overflowToShort = palette.size() > 256;
            byte[] byteIdx = overflowToShort ? null : new byte[OtsChunksFormat.SECTION_VOLUME];
            short[] shortIdx = overflowToShort ? new short[OtsChunksFormat.SECTION_VOLUME] : null;

            for (int ly = 0; ly < 16; ++ly) {
                int yOff = ly << 8;
                for (int lz = 0; lz < 16; ++lz) {
                    int yzOff = yOff | (lz << 4);
                    for (int lx = 0; lx < 16; ++lx) {
                        BlockState state = states.get(lx, ly, lz);
                        if (state.isAir()) {
                            continue;
                        }
                        hasAnyNonAir = true;
                        Integer existing = stateToIndex.get(state);
                        int pIdx;
                        if (existing != null) {
                            pIdx = existing;
                        } else {
                            int nextIdx = palette.size();
                            if (nextIdx >= 65536) {
                                pIdx = 0;
                            } else {
                                palette.add(getWorkerCachedBlockStateName(state));
                                stateToIndex.put(state, nextIdx);
                                pIdx = nextIdx;
                                if (!overflowToShort && pIdx > 255) {
                                    overflowToShort = true;
                                    shortIdx = new short[OtsChunksFormat.SECTION_VOLUME];
                                    for (int k = 0; k < (yzOff | lx); ++k) {
                                        shortIdx[k] = (short) (byteIdx[k] & 0xFF);
                                    }
                                    byteIdx = null;
                                }
                            }
                        }
                        if (overflowToShort) {
                            shortIdx[yzOff | lx] = (short) pIdx;
                        } else {
                            byteIdx[yzOff | lx] = (byte) pIdx;
                        }
                    }
                }
            }

            if (hasAnyNonAir) {
                if (overflowToShort) {
                    encodedSections.add(new OtsChunksFormat.SavedSection(secSnap.sectionY, shortIdx));
                } else {
                    encodedSections.add(new OtsChunksFormat.SavedSection(secSnap.sectionY, byteIdx));
                }
            }
        }

        return new OtsChunksFormat.SavedChunk(
                snap.chunkX,
                snap.chunkZ,
                snap.previewRgb,
                palette,
                encodedSections,
                snap.blockEntities,
                snap.entities
        );
    }

    private String getWorkerCachedBlockStateName(BlockState state) {
        String cached = this.workerStateNameCache.get(state);
        if (cached != null) {
            return cached;
        }
        String formatted = formatBlockState(state);
        this.workerStateNameCache.put(state, formatted);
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

    private void scheduleWorkerDrain(Minecraft client) {
        if (!this.drainScheduled.compareAndSet(false, true)) {
            return;
        }
        this.lastFlushFuture = this.worker.submit(() -> runWorkerLoop(client));
    }

    private void runWorkerLoop(Minecraft client) {
        try {
            while (true) {
                // 1) Drain all queued chunk snapshots first
                RawChunkSnapshot snap;
                while ((snap = this.snapshotQueue.poll()) != null) {
                    long key = snap.key();
                    try {
                        OtsChunksFormat.SavedChunk decoded = decodeSnapshotOnWorker(snap);
                        publishChunk(decoded);
                    } finally {
                        this.queuedKeys.remove(key);
                        this.pendingSnapshotCount.decrementAndGet();
                    }
                }

                // 2) If a save was requested, write the latest consistent archive with zero GC churn
                if (this.saveRequested.compareAndSet(true, false)) {
                    writeArchiveOnWorker(client);
                }

                // Check if more work arrived before releasing the drain flag
                if (this.snapshotQueue.isEmpty() && !this.saveRequested.get()) {
                    this.drainScheduled.set(false);
                    if (this.snapshotQueue.isEmpty() && !this.saveRequested.get()) {
                        break;
                    }
                    if (!this.drainScheduled.compareAndSet(false, true)) {
                        break;
                    }
                }
            }
        } finally {
            this.drainScheduled.set(false);
        }
    }

    private void writeArchiveOnWorker(Minecraft client) {
        OtsChunksFormat.SessionData current = this.session;
        List<OtsChunksFormat.SavedChunk> list = new ArrayList<>(current.chunks.values());
        Path file = getArchiveFile();
        this.dirty = false;
        this.dirtySinceSave = 0;
        this.lastSaveTick = this.tickCounter;
        this.lastStatusMessage = "Saving " + list.size() + " ch...";

        try {
            OtsChunksFormat.save(file, current, list);
            long sizeKb = Math.max(1L, Files.size(file) / 1024L);
            this.lastStatusMessage = "Saved " + list.size() + " ch (" + sizeKb + " KB) | BE:"
                    + this.totalBlockEntityCount.get() + " Ent:" + this.totalEntityCount.get();
        } catch (IOException e) {
            this.dirty = true;
            this.lastStatusMessage = "Save error: " + e.getMessage();
            if (client != null) {
                client.execute(() -> notifyActionBar(client, "§c[OTS] Ошибка сохранения: " + e.getMessage()));
            }
        }
    }

    public int deleteChunks(Collection<Long> keys) {
        ensureLoaded();
        int removed = 0;
        for (Long key : keys) {
            OtsChunksFormat.SavedChunk prev = this.session.chunks.remove(key);
            if (prev != null) {
                ++removed;
                this.totalBlockEntityCount.addAndGet(-prev.blockEntities.size());
                this.totalEntityCount.addAndGet(-prev.entities.size());
                long rKey = packRegionKey(Math.floorDiv(prev.chunkX, REGION_CHUNKS), Math.floorDiv(prev.chunkZ, REGION_CHUNKS));
                Set<Long> set = this.regionChunkKeys.get(rKey);
                if (set != null) {
                    set.remove(key);
                    if (set.isEmpty()) {
                        this.regionChunkKeys.remove(rKey);
                    }
                }
                this.dirtyRegionKeys.add(rKey);
            }
        }
        if (removed > 0) {
            this.mapRevision.incrementAndGet();
            this.dirty = true;
            this.dirtySinceSave += removed;
            saveAsync(Minecraft.getInstance());
        }
        return removed;
    }

    public void clearAll() {
        ensureLoaded();
        this.snapshotQueue.clear();
        this.queuedKeys.clear();
        this.pendingSnapshotCount.set(0);
        this.session.chunks.clear();
        rebuildRegionIndex();
        this.dirty = true;
        saveAsync(Minecraft.getInstance());
    }

    public void saveAsync(Minecraft client) {
        ensureLoaded();
        this.saveRequested.set(true);
        scheduleWorkerDrain(client);
    }

    public boolean saveNow(Minecraft client) {
        saveAsync(client);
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
