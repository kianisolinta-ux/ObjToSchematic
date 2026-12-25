package com.objtoschematic.chunkcapture;

import com.mojang.blaze3d.platform.InputConstants;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.network.chat.Component;

/**
 * Shared 3-key settings screen logic for both Minecraft 26.3 and 26.4.1.
 * Version-specific subclasses adapt only the Screen.extractRenderState signature.
 *
 * Slots:
 * - 0: Open this keybind settings menu (default: UNBOUND -> button shown in ESC menu)
 * - 1: Toggle chunk recording          (default: KEY_COMMA / RU `б`)
 * - 2: Open captured chunk map         (default: KEY_N / RU `т`)
 */
abstract class KeybindSettingsScreenBase extends Screen {
    private static final int PANEL_W = 392;
    private static final int PANEL_H = 198;
    private static final int ROW_START_OFFSET = 42;
    private static final int ROW_STEP = 30;
    private static final int KEY_BTN_W = 132;
    private static final int CLEAR_BTN_W = 22;

    private final Screen parent;
    private final Button[] keyButtons = new Button[3];
    private final Button[] clearButtons = new Button[3];
    private int listeningSlot = -1;

    KeybindSettingsScreenBase(Screen parent) {
        super(Component.translatable("screen.otschunkcapture.keys_title"));
        this.parent = parent;
        KeybindConfig.get().ensureLoaded();
    }

    private int panelX() {
        return (this.width - PANEL_W) / 2;
    }

    private int panelY() {
        return (this.height - PANEL_H) / 2;
    }

    @Override
    protected void init() {
        super.init();
        int px = panelX();
        int py = panelY();
        int clearX = px + PANEL_W - 14 - CLEAR_BTN_W;
        int keyX = clearX - 4 - KEY_BTN_W;

        for (int i = 0; i < 3; i++) {
            final int slot = i;
            int ry = py + ROW_START_OFFSET + i * ROW_STEP;
            this.keyButtons[i] = this.addRenderableWidget(
                    Button.builder(Component.empty(), btn -> {
                        if (this.listeningSlot == slot) {
                            this.listeningSlot = -1;
                        } else {
                            this.listeningSlot = slot;
                        }
                        refreshButtonStates();
                    }).bounds(keyX, ry, KEY_BTN_W, 20).build()
            );
            this.clearButtons[i] = this.addRenderableWidget(
                    Button.builder(Component.literal("✕"), btn -> {
                        applySlotKey(slot, KeybindConfig.UNBOUND);
                        this.listeningSlot = -1;
                        refreshButtonStates();
                    }).bounds(clearX, ry, CLEAR_BTN_W, 20).build()
            );
        }

        int bottomY = py + PANEL_H - 30;
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.reset_keys"), btn -> {
                    KeybindConfig.get().resetDefaults();
                    this.listeningSlot = -1;
                    refreshButtonStates();
                    OtsChunkCaptureClient.refreshPauseScreenButton();
                }).bounds(px + 14, bottomY, 94, 20).build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.open_map"), btn -> {
                    this.listeningSlot = -1;
                    OtsChunkCaptureClient.syncHeldKeyStates();
                    Minecraft.getInstance().gui.setScreen(new ChunkMapScreen(this));
                }).bounds(px + 114, bottomY, 134, 20).build()
        );
        this.addRenderableWidget(
                Button.builder(Component.translatable("button.otschunkcapture.done"), btn -> onClose())
                        .bounds(px + PANEL_W - 14 - 110, bottomY, 110, 20)
                        .build()
        );

        refreshButtonStates();
    }

    private int getSlotKey(int slot) {
        KeybindConfig cfg = KeybindConfig.get();
        return switch (slot) {
            case 0 -> cfg.getOpenSettingsKey();
            case 1 -> cfg.getToggleRecordKey();
            case 2 -> cfg.getOpenMapKey();
            default -> KeybindConfig.UNBOUND;
        };
    }

    private void applySlotKey(int slot, int keyCode) {
        KeybindConfig cfg = KeybindConfig.get();
        switch (slot) {
            case 0 -> cfg.setOpenSettingsKey(keyCode);
            case 1 -> cfg.setToggleRecordKey(keyCode);
            case 2 -> cfg.setOpenMapKey(keyCode);
            default -> {}
        }
        OtsChunkCaptureClient.refreshPauseScreenButton();
        OtsChunkCaptureClient.syncHeldKeyStates();
    }

    private void refreshButtonStates() {
        for (int i = 0; i < 3; i++) {
            int key = getSlotKey(i);
            if (this.listeningSlot == i) {
                this.keyButtons[i].setMessage(Component.literal("§e> Нажмите... <"));
            } else if (key < 0) {
                this.keyButtons[i].setMessage(Component.literal("§7Не назначена"));
            } else {
                this.keyButtons[i].setMessage(Component.literal(KeybindConfig.formatKeyLabel(key)));
            }
            this.clearButtons[i].active = (key >= 0);
        }
    }

    protected void renderSettingsContent(GuiGraphicsExtractor g) {
        int px = panelX();
        int py = panelY();

        // Dark translucent backdrop & framed panel
        g.fill(0, 0, this.width, this.height, 0x99000000);
        g.fill(px, py, px + PANEL_W, py + PANEL_H, 0xEE181A20);
        g.outline(px, py, PANEL_W, PANEL_H, 0xFF3E4556);

        // Header
        g.fill(px + 1, py + 1, px + PANEL_W - 1, py + 28, 0xFF222630);
        g.centeredText(this.font, this.title, this.width / 2, py + 10, 0xFFFFFFFF);

        // Row labels
        String[] labels = new String[] {
                "1. Открыть настройки клавиш",
                "2. Начать / остановить запись",
                "3. Открыть карту чанков"
        };
        for (int i = 0; i < 3; i++) {
            int ry = py + ROW_START_OFFSET + i * ROW_STEP;
            g.text(this.font, labels[i], px + 16, ry + 6, 0xFFE5E7EB);
        }

        // Dynamic hint / ESC button visibility status
        int hintY = py + ROW_START_OFFSET + 3 * ROW_STEP + 6;
        if (this.listeningSlot >= 0) {
            g.centeredText(
                    this.font,
                    "§eНажмите нужную клавишу • Esc — отмена • Del/Backspace — сбросить",
                    this.width / 2,
                    hintY,
                    0xFFFFE066
            );
        } else if (!KeybindConfig.get().isSettingsKeyBound()) {
            g.centeredText(
                    this.font,
                    "§aКнопка «OTS Клавиши» видна в меню ESC",
                    this.width / 2,
                    hintY,
                    0xFF6EE7B7
            );
        } else {
            String keyLabel = KeybindConfig.formatKeyLabel(KeybindConfig.get().getOpenSettingsKey());
            g.centeredText(
                    this.font,
                    "§eКнопка скрыта из ESC • открытие на: " + keyLabel,
                    this.width / 2,
                    hintY,
                    0xFFFCD34D
            );
        }

        g.centeredText(
                this.font,
                "§7По умолчанию: 1 — нет, 2 — б (,), 3 — т (N) • Настройки в keys.properties",
                this.width / 2,
                hintY + 13,
                0xFF9CA3AF
        );
    }

    @Override
    public boolean keyPressed(KeyEvent event) {
        if (this.listeningSlot >= 0) {
            int keyCode = event.key();
            if (keyCode == InputConstants.KEY_ESCAPE) {
                this.listeningSlot = -1;
            } else if (keyCode == InputConstants.KEY_DELETE || keyCode == InputConstants.KEY_BACKSPACE) {
                applySlotKey(this.listeningSlot, KeybindConfig.UNBOUND);
                this.listeningSlot = -1;
            } else if (keyCode >= 0) {
                applySlotKey(this.listeningSlot, keyCode);
                this.listeningSlot = -1;
            }
            refreshButtonStates();
            return true;
        }
        return super.keyPressed(event);
    }

    @Override
    public void onClose() {
        this.listeningSlot = -1;
        OtsChunkCaptureClient.refreshPauseScreenButton();
        OtsChunkCaptureClient.syncHeldKeyStates();
        Minecraft.getInstance().gui.setScreen(this.parent);
    }
}
