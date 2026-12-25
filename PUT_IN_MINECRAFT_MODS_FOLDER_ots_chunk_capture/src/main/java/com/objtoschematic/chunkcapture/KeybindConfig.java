package com.objtoschematic.chunkcapture;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Properties;

import com.mojang.blaze3d.platform.InputConstants;

import net.minecraft.client.Minecraft;

/**
 * Self-contained keybind configuration stored in `.minecraft/ots_chunk_capture/keys.properties`.
 * Completely bypasses Minecraft's `options.txt` so stale cached bindings can never override defaults.
 *
 * Defaults:
 * - #1 Open keybind settings menu : UNBOUND (-1) -> shows "OTS Клавиши" button in ESC menu
 * - #2 Toggle chunk recording     : KEY_COMMA (physical `,` = RU `б`)
 * - #3 Open captured chunk map    : KEY_N (physical `N` = RU `т`)
 */
public final class KeybindConfig {
    public static final int UNBOUND = -1;
    public static final int DEFAULT_OPEN_SETTINGS = UNBOUND;
    public static final int DEFAULT_TOGGLE_RECORD = InputConstants.KEY_COMMA; // `,` / RU `б`
    public static final int DEFAULT_OPEN_MAP = InputConstants.KEY_N;          // `N` / RU `т`

    private static final KeybindConfig INSTANCE = new KeybindConfig();

    private static final Map<Integer, String> RU_HINTS = Map.ofEntries(
            Map.entry(InputConstants.KEY_Q, "й"),
            Map.entry(InputConstants.KEY_W, "ц"),
            Map.entry(InputConstants.KEY_E, "у"),
            Map.entry(InputConstants.KEY_R, "к"),
            Map.entry(InputConstants.KEY_T, "е"),
            Map.entry(InputConstants.KEY_Y, "н"),
            Map.entry(InputConstants.KEY_U, "г"),
            Map.entry(InputConstants.KEY_I, "ш"),
            Map.entry(InputConstants.KEY_O, "щ"),
            Map.entry(InputConstants.KEY_P, "з"),
            Map.entry(InputConstants.KEY_LBRACKET, "х"),
            Map.entry(InputConstants.KEY_RBRACKET, "ъ"),
            Map.entry(InputConstants.KEY_A, "ф"),
            Map.entry(InputConstants.KEY_S, "ы"),
            Map.entry(InputConstants.KEY_D, "в"),
            Map.entry(InputConstants.KEY_F, "а"),
            Map.entry(InputConstants.KEY_G, "п"),
            Map.entry(InputConstants.KEY_H, "р"),
            Map.entry(InputConstants.KEY_J, "о"),
            Map.entry(InputConstants.KEY_K, "л"),
            Map.entry(InputConstants.KEY_L, "д"),
            Map.entry(InputConstants.KEY_SEMICOLON, "ж"),
            Map.entry(InputConstants.KEY_APOSTROPHE, "э"),
            Map.entry(InputConstants.KEY_Z, "я"),
            Map.entry(InputConstants.KEY_X, "ч"),
            Map.entry(InputConstants.KEY_C, "с"),
            Map.entry(InputConstants.KEY_V, "м"),
            Map.entry(InputConstants.KEY_B, "и"),
            Map.entry(InputConstants.KEY_N, "т"),
            Map.entry(InputConstants.KEY_M, "ь"),
            Map.entry(InputConstants.KEY_COMMA, "б"),
            Map.entry(InputConstants.KEY_PERIOD, "ю"),
            Map.entry(InputConstants.KEY_SLASH, "."),
            Map.entry(InputConstants.KEY_GRAVE, "ё")
    );

    private boolean loaded = false;
    private int openSettingsKey = DEFAULT_OPEN_SETTINGS;
    private int toggleRecordKey = DEFAULT_TOGGLE_RECORD;
    private int openMapKey = DEFAULT_OPEN_MAP;

    private KeybindConfig() {}

    public static KeybindConfig get() {
        return INSTANCE;
    }

    private Path getConfigFile() {
        return Minecraft.getInstance().gameDirectory.toPath()
                .resolve("ots_chunk_capture")
                .resolve("keys.properties");
    }

    public void ensureLoaded() {
        if (this.loaded) {
            return;
        }
        load();
    }

    public void load() {
        this.loaded = true;
        Path file = getConfigFile();
        if (!Files.exists(file)) {
            this.openSettingsKey = DEFAULT_OPEN_SETTINGS;
            this.toggleRecordKey = DEFAULT_TOGGLE_RECORD;
            this.openMapKey = DEFAULT_OPEN_MAP;
            save();
            return;
        }
        Properties props = new Properties();
        try (InputStream in = Files.newInputStream(file)) {
            props.load(in);
            this.openSettingsKey = parseInt(props.getProperty("open_settings"), DEFAULT_OPEN_SETTINGS);
            this.toggleRecordKey = parseInt(props.getProperty("toggle_record"), DEFAULT_TOGGLE_RECORD);
            this.openMapKey = parseInt(props.getProperty("open_map"), DEFAULT_OPEN_MAP);
        } catch (IOException ignored) {
            this.openSettingsKey = DEFAULT_OPEN_SETTINGS;
            this.toggleRecordKey = DEFAULT_TOGGLE_RECORD;
            this.openMapKey = DEFAULT_OPEN_MAP;
        }
    }

    public void save() {
        Path file = getConfigFile();
        Properties props = new Properties();
        props.setProperty("open_settings", Integer.toString(this.openSettingsKey));
        props.setProperty("toggle_record", Integer.toString(this.toggleRecordKey));
        props.setProperty("open_map", Integer.toString(this.openMapKey));
        try {
            Files.createDirectories(file.getParent());
            try (OutputStream out = Files.newOutputStream(file)) {
                props.store(out, "OTS Chunk Capture keybinds (GLFW key codes; -1 = unbound)");
            }
        } catch (IOException ignored) {
        }
    }

    public void resetDefaults() {
        this.openSettingsKey = DEFAULT_OPEN_SETTINGS;
        this.toggleRecordKey = DEFAULT_TOGGLE_RECORD;
        this.openMapKey = DEFAULT_OPEN_MAP;
        save();
    }

    public int getOpenSettingsKey() {
        ensureLoaded();
        return this.openSettingsKey;
    }

    public void setOpenSettingsKey(int keyCode) {
        ensureLoaded();
        this.openSettingsKey = keyCode < 0 ? UNBOUND : keyCode;
        save();
    }

    public boolean isSettingsKeyBound() {
        return getOpenSettingsKey() >= 0;
    }

    public int getToggleRecordKey() {
        ensureLoaded();
        return this.toggleRecordKey;
    }

    public void setToggleRecordKey(int keyCode) {
        ensureLoaded();
        this.toggleRecordKey = keyCode < 0 ? UNBOUND : keyCode;
        save();
    }

    public int getOpenMapKey() {
        ensureLoaded();
        return this.openMapKey;
    }

    public void setOpenMapKey(int keyCode) {
        ensureLoaded();
        this.openMapKey = keyCode < 0 ? UNBOUND : keyCode;
        save();
    }

    public static String formatKeyLabel(int keyCode) {
        if (keyCode < 0) {
            return "Не назначена";
        }
        String display;
        try {
            display = InputConstants.Type.KEYBOARD.getOrCreate(keyCode).getDisplayName().getString();
        } catch (Throwable ignored) {
            display = "Key " + keyCode;
        }
        String ru = RU_HINTS.get(keyCode);
        if (ru != null) {
            return display + " (" + ru + ")";
        }
        return display;
    }

    private static int parseInt(String raw, int fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        try {
            int val = Integer.parseInt(raw.trim());
            return val < 0 ? UNBOUND : val;
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }
}
