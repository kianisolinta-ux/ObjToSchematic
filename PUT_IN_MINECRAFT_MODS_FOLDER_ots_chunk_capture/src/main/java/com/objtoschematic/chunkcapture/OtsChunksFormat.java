package com.objtoschematic.chunkcapture;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.Deflater;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

import net.minecraft.world.level.ChunkPos;

/**
 * Single-file gzipped binary format ("OTSCHK01", v2 with backward-compatible v1 reader)
 * shared byte-for-byte with ObjToSchematic's TypeScript importer
 * (src/importers/otschunks_importer.ts).
 *
 * v2 captures every non-air block from minY (bedrock) to maxY using compact byte[]/short[]
 * palette indices, plus full raw binary NBT for all block entities (chests, signs, banners,
 * shulkers, spawners, etc.) and entities/mobs (villagers, animals, armor stands, item frames,
 * paintings, boats, minecarts, items, etc.).
 *
 * All multi-byte integers/floats are stored in little-endian order.
 */
public final class OtsChunksFormat {
    public static final String MAGIC = "OTSCHK01";
    public static final int FORMAT_VERSION = 2;
    public static final int PREVIEW_BYTES = 16 * 16 * 3; // 768 bytes RGB (z*16 + x)*3
    public static final int SECTION_VOLUME = 16 * 16 * 16; // 4096

    private OtsChunksFormat() {}

    /** Fast GZIP stream using Deflater.BEST_SPEED (~5x faster autosaves, minimal size difference). */
    private static final class FastGzipOutputStream extends GZIPOutputStream {
        FastGzipOutputStream(OutputStream out, int bufferSize) throws IOException {
            super(out, bufferSize);
            this.def.setLevel(Deflater.BEST_SPEED);
        }
    }

    public static final class SavedSection {
        public final int sectionY;
        /** Non-null when palette.size() <= 256 (4 KB/section, zero-copy write). */
        public final byte[] byteIndices;
        /** Non-null when palette.size() > 256 (8 KB/section). */
        public final short[] shortIndices;

        public SavedSection(int sectionY, byte[] byteIndices) {
            this.sectionY = sectionY;
            this.byteIndices = byteIndices;
            this.shortIndices = null;
        }

        public SavedSection(int sectionY, short[] shortIndices) {
            this.sectionY = sectionY;
            this.byteIndices = null;
            this.shortIndices = shortIndices;
        }

        public int bytesPerIndex() {
            return this.byteIndices != null ? 1 : 2;
        }
    }

    public static final class SavedBlockEntity {
        public final int x;
        public final int y;
        public final int z;
        public final String id;
        /** Uncompressed binary NBT CompoundTag written via NbtIo.write(). */
        public final byte[] nbt;

        public SavedBlockEntity(int x, int y, int z, String id, byte[] nbt) {
            this.x = x;
            this.y = y;
            this.z = z;
            this.id = id;
            this.nbt = nbt != null ? nbt : new byte[0];
        }
    }

    public static final class SavedEntity {
        public final String id;
        public final double x;
        public final double y;
        public final double z;
        public final float yRot;
        public final float xRot;
        /** Uncompressed binary NBT CompoundTag written via NbtIo.write(). */
        public final byte[] nbt;

        public SavedEntity(String id, double x, double y, double z, float yRot, float xRot, byte[] nbt) {
            this.id = id;
            this.x = x;
            this.y = y;
            this.z = z;
            this.yRot = yRot;
            this.xRot = xRot;
            this.nbt = nbt != null ? nbt : new byte[0];
        }
    }

    public static final class SavedChunk {
        public final int chunkX;
        public final int chunkZ;
        public final byte[] previewRgb;
        public final List<String> palette;
        public final List<SavedSection> sections;
        public final List<SavedBlockEntity> blockEntities;
        public final List<SavedEntity> entities;

        public SavedChunk(
                int chunkX,
                int chunkZ,
                byte[] previewRgb,
                List<String> palette,
                List<SavedSection> sections,
                List<SavedBlockEntity> blockEntities,
                List<SavedEntity> entities
        ) {
            this.chunkX = chunkX;
            this.chunkZ = chunkZ;
            this.previewRgb = previewRgb;
            this.palette = palette;
            this.sections = sections;
            this.blockEntities = blockEntities != null ? blockEntities : List.of();
            this.entities = entities != null ? entities : List.of();
        }

        public long key() {
            return ChunkPos.pack(this.chunkX, this.chunkZ);
        }
    }

    public static final class SessionData {
        public volatile String dimension = "minecraft:overworld";
        public volatile String mcVersion = "26.4.1";
        public volatile int minY = -64;
        public volatile int maxY = 320;
        public final Map<Long, SavedChunk> chunks = new ConcurrentHashMap<>();
    }

    public static void save(Path targetFile, SessionData data, List<SavedChunk> orderedChunks) throws IOException {
        Files.createDirectories(targetFile.getParent());
        Path tmpFile = targetFile.resolveSibling(targetFile.getFileName().toString() + ".tmp");

        // Reuse ONE scratch buffer for all sections so saving thousands of chunks produces minimal GC garbage
        byte[] scratch = new byte[SECTION_VOLUME * 2];

        try (OutputStream fos = Files.newOutputStream(tmpFile);
             BufferedOutputStream bos = new BufferedOutputStream(fos, 65536);
             GZIPOutputStream gzos = new FastGzipOutputStream(bos, 65536);
             DataOutputStream out = new DataOutputStream(gzos)) {

            out.write(MAGIC.getBytes(StandardCharsets.US_ASCII));
            writeIntLE(out, FORMAT_VERSION);
            writeStringLE(out, data.dimension != null ? data.dimension : "minecraft:overworld");
            writeStringLE(out, data.mcVersion != null ? data.mcVersion : "26.4.1");
            writeIntLE(out, data.minY);
            writeIntLE(out, data.maxY);
            writeIntLE(out, orderedChunks.size());

            for (int c = 0; c < orderedChunks.size(); ++c) {
                SavedChunk chunk = orderedChunks.get(c);
                writeIntLE(out, chunk.chunkX);
                writeIntLE(out, chunk.chunkZ);
                if (chunk.previewRgb.length == PREVIEW_BYTES) {
                    out.write(chunk.previewRgb);
                } else {
                    byte[] padded = new byte[PREVIEW_BYTES];
                    System.arraycopy(chunk.previewRgb, 0, padded, 0, Math.min(chunk.previewRgb.length, PREVIEW_BYTES));
                    out.write(padded);
                }

                writeIntLE(out, chunk.palette.size());
                for (int p = 0; p < chunk.palette.size(); ++p) {
                    writeStringLE(out, chunk.palette.get(p));
                }

                writeShortLE(out, chunk.sections.size());
                int bytesPerIndex = chunk.palette.size() <= 256 ? 1 : 2;
                for (int s = 0; s < chunk.sections.size(); ++s) {
                    SavedSection sec = chunk.sections.get(s);
                    writeIntLE(out, sec.sectionY);
                    out.writeByte(bytesPerIndex);
                    if (bytesPerIndex == 1) {
                        if (sec.byteIndices != null) {
                            out.write(sec.byteIndices, 0, SECTION_VOLUME);
                        } else {
                            for (int i = 0; i < SECTION_VOLUME; ++i) {
                                scratch[i] = (byte) (sec.shortIndices[i] & 0xFF);
                            }
                            out.write(scratch, 0, SECTION_VOLUME);
                        }
                    } else {
                        if (sec.shortIndices != null) {
                            for (int i = 0; i < SECTION_VOLUME; ++i) {
                                int v = sec.shortIndices[i] & 0xFFFF;
                                scratch[i * 2] = (byte) (v & 0xFF);
                                scratch[i * 2 + 1] = (byte) ((v >>> 8) & 0xFF);
                            }
                        } else {
                            for (int i = 0; i < SECTION_VOLUME; ++i) {
                                int v = sec.byteIndices[i] & 0xFF;
                                scratch[i * 2] = (byte) (v & 0xFF);
                                scratch[i * 2 + 1] = 0;
                            }
                        }
                        out.write(scratch, 0, SECTION_VOLUME * 2);
                    }
                }

                // v2: Block entities (chests, signs, banners, shulkers, spawners, etc.)
                writeIntLE(out, chunk.blockEntities.size());
                for (int i = 0; i < chunk.blockEntities.size(); ++i) {
                    SavedBlockEntity be = chunk.blockEntities.get(i);
                    writeIntLE(out, be.x);
                    writeIntLE(out, be.y);
                    writeIntLE(out, be.z);
                    writeStringLE(out, be.id != null ? be.id : "");
                    writeIntLE(out, be.nbt.length);
                    if (be.nbt.length > 0) {
                        out.write(be.nbt);
                    }
                }

                // v2: Entities / mobs (villagers, animals, armor stands, item frames, paintings, etc.)
                writeIntLE(out, chunk.entities.size());
                for (int i = 0; i < chunk.entities.size(); ++i) {
                    SavedEntity ent = chunk.entities.get(i);
                    writeStringLE(out, ent.id != null ? ent.id : "");
                    writeDoubleLE(out, ent.x);
                    writeDoubleLE(out, ent.y);
                    writeDoubleLE(out, ent.z);
                    writeFloatLE(out, ent.yRot);
                    writeFloatLE(out, ent.xRot);
                    writeIntLE(out, ent.nbt.length);
                    if (ent.nbt.length > 0) {
                        out.write(ent.nbt);
                    }
                }
            }
        }

        try {
            Files.move(tmpFile, targetFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException ignored) {
            Files.move(tmpFile, targetFile, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    public static SessionData load(Path file) throws IOException {
        SessionData data = new SessionData();
        if (!Files.exists(file)) {
            return data;
        }

        Map<Long, SavedChunk> loaded = new LinkedHashMap<>();
        byte[] scratch = new byte[SECTION_VOLUME * 2];

        try (InputStream fis = Files.newInputStream(file);
             BufferedInputStream bis = new BufferedInputStream(fis, 65536);
             GZIPInputStream gzis = new GZIPInputStream(bis, 65536);
             DataInputStream in = new DataInputStream(gzis)) {

            byte[] magicBytes = new byte[MAGIC.length()];
            in.readFully(magicBytes);
            String magic = new String(magicBytes, StandardCharsets.US_ASCII);
            if (!MAGIC.equals(magic)) {
                throw new IOException("Invalid .otschunks magic: " + magic);
            }

            int version = readIntLE(in);
            if (version != 1 && version != FORMAT_VERSION) {
                throw new IOException("Unsupported .otschunks version: " + version);
            }

            data.dimension = readStringLE(in);
            data.mcVersion = readStringLE(in);
            data.minY = readIntLE(in);
            data.maxY = readIntLE(in);
            int chunkCount = readIntLE(in);

            for (int c = 0; c < chunkCount; ++c) {
                int cx = readIntLE(in);
                int cz = readIntLE(in);
                byte[] preview = new byte[PREVIEW_BYTES];
                in.readFully(preview);

                int palCount = readIntLE(in);
                List<String> palette = new ArrayList<>(palCount);
                for (int p = 0; p < palCount; ++p) {
                    palette.add(readStringLE(in));
                }

                int secCount = readUnsignedShortLE(in);
                List<SavedSection> sections = new ArrayList<>(secCount);
                for (int s = 0; s < secCount; ++s) {
                    int secY = readIntLE(in);
                    int bytesPerIndex = in.readUnsignedByte();
                    if (bytesPerIndex == 1) {
                        byte[] buf = new byte[SECTION_VOLUME];
                        in.readFully(buf);
                        sections.add(new SavedSection(secY, buf));
                    } else if (bytesPerIndex == 2) {
                        in.readFully(scratch, 0, SECTION_VOLUME * 2);
                        short[] indices = new short[SECTION_VOLUME];
                        for (int i = 0; i < SECTION_VOLUME; ++i) {
                            indices[i] = (short) ((scratch[i * 2] & 0xFF) | ((scratch[i * 2 + 1] & 0xFF) << 8));
                        }
                        sections.add(new SavedSection(secY, indices));
                    } else {
                        throw new IOException("Unsupported bytesPerIndex: " + bytesPerIndex);
                    }
                }

                List<SavedBlockEntity> blockEntities = List.of();
                List<SavedEntity> entities = List.of();
                if (version >= 2) {
                    int beCount = readIntLE(in);
                    if (beCount > 0) {
                        blockEntities = new ArrayList<>(beCount);
                        for (int i = 0; i < beCount; ++i) {
                            int bx = readIntLE(in);
                            int by = readIntLE(in);
                            int bz = readIntLE(in);
                            String id = readStringLE(in);
                            int nbtLen = readIntLE(in);
                            byte[] nbt = nbtLen > 0 ? new byte[nbtLen] : new byte[0];
                            if (nbtLen > 0) {
                                in.readFully(nbt);
                            }
                            blockEntities.add(new SavedBlockEntity(bx, by, bz, id, nbt));
                        }
                    }

                    int entCount = readIntLE(in);
                    if (entCount > 0) {
                        entities = new ArrayList<>(entCount);
                        for (int i = 0; i < entCount; ++i) {
                            String id = readStringLE(in);
                            double ex = readDoubleLE(in);
                            double ey = readDoubleLE(in);
                            double ez = readDoubleLE(in);
                            float yRot = readFloatLE(in);
                            float xRot = readFloatLE(in);
                            int nbtLen = readIntLE(in);
                            byte[] nbt = nbtLen > 0 ? new byte[nbtLen] : new byte[0];
                            if (nbtLen > 0) {
                                in.readFully(nbt);
                            }
                            entities.add(new SavedEntity(id, ex, ey, ez, yRot, xRot, nbt));
                        }
                    }
                }

                SavedChunk chunk = new SavedChunk(cx, cz, preview, palette, sections, blockEntities, entities);
                loaded.put(chunk.key(), chunk);
            }
        }
        data.chunks.putAll(loaded);
        return data;
    }

    private static void writeShortLE(DataOutputStream out, int v) throws IOException {
        out.writeByte(v & 0xFF);
        out.writeByte((v >>> 8) & 0xFF);
    }

    private static void writeIntLE(DataOutputStream out, int v) throws IOException {
        out.writeByte(v & 0xFF);
        out.writeByte((v >>> 8) & 0xFF);
        out.writeByte((v >>> 16) & 0xFF);
        out.writeByte((v >>> 24) & 0xFF);
    }

    private static void writeLongLE(DataOutputStream out, long v) throws IOException {
        out.writeByte((int) (v & 0xFFL));
        out.writeByte((int) ((v >>> 8) & 0xFFL));
        out.writeByte((int) ((v >>> 16) & 0xFFL));
        out.writeByte((int) ((v >>> 24) & 0xFFL));
        out.writeByte((int) ((v >>> 32) & 0xFFL));
        out.writeByte((int) ((v >>> 40) & 0xFFL));
        out.writeByte((int) ((v >>> 48) & 0xFFL));
        out.writeByte((int) ((v >>> 56) & 0xFFL));
    }

    private static void writeFloatLE(DataOutputStream out, float v) throws IOException {
        writeIntLE(out, Float.floatToRawIntBits(v));
    }

    private static void writeDoubleLE(DataOutputStream out, double v) throws IOException {
        writeLongLE(out, Double.doubleToRawLongBits(v));
    }

    private static void writeStringLE(DataOutputStream out, String s) throws IOException {
        byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
        writeShortLE(out, bytes.length);
        out.write(bytes);
    }

    private static int readUnsignedShortLE(DataInputStream in) throws IOException {
        int b0 = in.readUnsignedByte();
        int b1 = in.readUnsignedByte();
        return b0 | (b1 << 8);
    }

    private static int readIntLE(DataInputStream in) throws IOException {
        int b0 = in.readUnsignedByte();
        int b1 = in.readUnsignedByte();
        int b2 = in.readUnsignedByte();
        int b3 = in.readUnsignedByte();
        return b0 | (b1 << 8) | (b2 << 16) | (b3 << 24);
    }

    private static long readLongLE(DataInputStream in) throws IOException {
        long b0 = in.readUnsignedByte();
        long b1 = in.readUnsignedByte();
        long b2 = in.readUnsignedByte();
        long b3 = in.readUnsignedByte();
        long b4 = in.readUnsignedByte();
        long b5 = in.readUnsignedByte();
        long b6 = in.readUnsignedByte();
        long b7 = in.readUnsignedByte();
        return b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)
                | (b4 << 32) | (b5 << 40) | (b6 << 48) | (b7 << 56);
    }

    private static float readFloatLE(DataInputStream in) throws IOException {
        return Float.intBitsToFloat(readIntLE(in));
    }

    private static double readDoubleLE(DataInputStream in) throws IOException {
        return Double.longBitsToDouble(readLongLE(in));
    }

    private static String readStringLE(DataInputStream in) throws IOException {
        int len = readUnsignedShortLE(in);
        byte[] bytes = new byte[len];
        in.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }
}
