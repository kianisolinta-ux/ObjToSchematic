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
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

import net.minecraft.world.level.ChunkPos;

/**
 * Single-file gzipped binary format ("OTSCHK01") shared byte-for-byte with
 * ObjToSchematic's TypeScript importer (src/importers/otschunks_importer.ts).
 * All integers are stored in little-endian order.
 */
public final class OtsChunksFormat {
    public static final String MAGIC = "OTSCHK01";
    public static final int FORMAT_VERSION = 1;
    public static final int PREVIEW_BYTES = 16 * 16 * 3; // 768 bytes RGB (z*16 + x)*3
    public static final int SECTION_VOLUME = 16 * 16 * 16; // 4096

    private OtsChunksFormat() {}

    public static final class SavedSection {
        public final int sectionY;
        /** 4096 palette indices in (localY * 256 + localZ * 16 + localX) order. */
        public final int[] indices;

        public SavedSection(int sectionY, int[] indices) {
            this.sectionY = sectionY;
            this.indices = indices;
        }
    }

    public static final class SavedChunk {
        public final int chunkX;
        public final int chunkZ;
        public final byte[] previewRgb;
        public final List<String> palette;
        public final List<SavedSection> sections;

        public SavedChunk(
                int chunkX,
                int chunkZ,
                byte[] previewRgb,
                List<String> palette,
                List<SavedSection> sections
        ) {
            this.chunkX = chunkX;
            this.chunkZ = chunkZ;
            this.previewRgb = previewRgb;
            this.palette = palette;
            this.sections = sections;
        }

        public long key() {
            return ChunkPos.asLong(this.chunkX, this.chunkZ);
        }
    }

    public static final class SessionData {
        public String dimension = "minecraft:overworld";
        public String mcVersion = "1.21.4";
        public int minY = -64;
        public int maxY = 320;
        public final Map<Long, SavedChunk> chunks = new LinkedHashMap<>();
    }

    public static void save(Path targetFile, SessionData data) throws IOException {
        Files.createDirectories(targetFile.getParent());
        Path tmpFile = targetFile.resolveSibling(targetFile.getFileName().toString() + ".tmp");

        try (OutputStream fos = Files.newOutputStream(tmpFile);
             BufferedOutputStream bos = new BufferedOutputStream(fos, 65536);
             GZIPOutputStream gzos = new GZIPOutputStream(bos);
             DataOutputStream out = new DataOutputStream(gzos)) {

            out.write(MAGIC.getBytes(StandardCharsets.US_ASCII));
            writeIntLE(out, FORMAT_VERSION);
            writeStringLE(out, data.dimension != null ? data.dimension : "minecraft:overworld");
            writeStringLE(out, data.mcVersion != null ? data.mcVersion : "1.21.4");
            writeIntLE(out, data.minY);
            writeIntLE(out, data.maxY);
            writeIntLE(out, data.chunks.size());

            for (SavedChunk chunk : data.chunks.values()) {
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
                for (String entry : chunk.palette) {
                    writeStringLE(out, entry);
                }

                writeShortLE(out, chunk.sections.size());
                int bytesPerIndex = chunk.palette.size() <= 256 ? 1 : 2;
                for (SavedSection sec : chunk.sections) {
                    writeIntLE(out, sec.sectionY);
                    out.writeByte(bytesPerIndex);
                    if (bytesPerIndex == 1) {
                        byte[] buf = new byte[SECTION_VOLUME];
                        for (int i = 0; i < SECTION_VOLUME; ++i) {
                            buf[i] = (byte) (sec.indices[i] & 0xFF);
                        }
                        out.write(buf);
                    } else {
                        byte[] buf = new byte[SECTION_VOLUME * 2];
                        for (int i = 0; i < SECTION_VOLUME; ++i) {
                            int v = sec.indices[i];
                            buf[i * 2] = (byte) (v & 0xFF);
                            buf[i * 2 + 1] = (byte) ((v >>> 8) & 0xFF);
                        }
                        out.write(buf);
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

        try (InputStream fis = Files.newInputStream(file);
             BufferedInputStream bis = new BufferedInputStream(fis, 65536);
             GZIPInputStream gzis = new GZIPInputStream(bis);
             DataInputStream in = new DataInputStream(gzis)) {

            byte[] magicBytes = new byte[MAGIC.length()];
            in.readFully(magicBytes);
            String magic = new String(magicBytes, StandardCharsets.US_ASCII);
            if (!MAGIC.equals(magic)) {
                throw new IOException("Invalid .otschunks magic: " + magic);
            }

            int version = readIntLE(in);
            if (version != FORMAT_VERSION) {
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
                    if (bytesPerIndex != 1 && bytesPerIndex != 2) {
                        throw new IOException("Unsupported bytesPerIndex: " + bytesPerIndex);
                    }
                    int[] indices = new int[SECTION_VOLUME];
                    if (bytesPerIndex == 1) {
                        byte[] buf = new byte[SECTION_VOLUME];
                        in.readFully(buf);
                        for (int i = 0; i < SECTION_VOLUME; ++i) {
                            indices[i] = buf[i] & 0xFF;
                        }
                    } else {
                        byte[] buf = new byte[SECTION_VOLUME * 2];
                        in.readFully(buf);
                        for (int i = 0; i < SECTION_VOLUME; ++i) {
                            indices[i] = (buf[i * 2] & 0xFF) | ((buf[i * 2 + 1] & 0xFF) << 8);
                        }
                    }
                    sections.add(new SavedSection(secY, indices));
                }

                SavedChunk chunk = new SavedChunk(cx, cz, preview, palette, sections);
                data.chunks.put(chunk.key(), chunk);
            }
        }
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

    private static String readStringLE(DataInputStream in) throws IOException {
        int len = readUnsignedShortLE(in);
        byte[] bytes = new byte[len];
        in.readFully(bytes);
        return new String(bytes, StandardCharsets.UTF_8);
    }
}
