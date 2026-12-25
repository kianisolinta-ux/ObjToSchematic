package com.objtoschematic.chunkcapture;

import java.lang.ref.WeakReference;

import com.mojang.blaze3d.platform.InputConstants;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.fabricmc.fabric.api.client.screen.v1.ScreenEvents;
import net.fabricmc.fabric.api.client.screen.v1.Screens;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.network.chat.Component;

/**
 * Fabric client entrypoint using a self-contained 3-key config (`ots_chunk_capture/keys.properties`)
 * instead of Minecraft's options.txt:
 * - #1 Open keybind settings menu : default UNBOUND -> adds "OTS Клавиши" button to ESC PauseScreen
 *                                   (auto-hidden from ESC whenever #1 is assigned)
 * - #2 Toggle chunk recording     : default KEY_COMMA (physical `,` / RU `б`)
 * - #3 Open captured chunk map    : default KEY_N (physical `N` / RU `т`)
 */
public final class OtsChunkCaptureClient implements ClientModInitializer {
    private static boolean prevSettingsDown = false;
    private static boolean prevRecordDown = false;
    private static boolean prevMapDown = false;

    private static WeakReference<Button> pauseKeysButtonRef = new WeakReference<>(null);

    public static String getToggleRecordKeyLabel() {
        return KeybindConfig.formatKeyLabel(KeybindConfig.get().getToggleRecordKey());
    }

    public static String getOpenMapKeyLabel() {
        return KeybindConfig.formatKeyLabel(KeybindConfig.get().getOpenMapKey());
    }

    public static void syncHeldKeyStates() {
        KeybindConfig cfg = KeybindConfig.get();
        prevSettingsDown = isKeyDownSafe(cfg.getOpenSettingsKey());
        prevRecordDown = isKeyDownSafe(cfg.getToggleRecordKey());
        prevMapDown = isKeyDownSafe(cfg.getOpenMapKey());
    }

    public static void refreshPauseScreenButton() {
        Button btn = pauseKeysButtonRef.get();
        if (btn != null) {
            boolean show = !KeybindConfig.get().isSettingsKeyBound();
            KeybindSettingsScreen.setButtonVisible(btn, show);
            btn.active = show;
        }
    }

    private static boolean isKeyDownSafe(int keyCode) {
        if (keyCode < 0) {
            return false;
        }
        try {
            return InputConstants.isKeyDown(keyCode);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onInitializeClient() {
        KeybindConfig.get().load();

        ScreenEvents.AFTER_INIT.register((client, screen, scaledWidth, scaledHeight) -> {
            if (screen instanceof PauseScreen) {
                if (!KeybindConfig.get().isSettingsKeyBound()) {
                    Button btn = Button.builder(
                            Component.translatable("button.otschunkcapture.open_keys"),
                            b -> client.gui.setScreen(new KeybindSettingsScreen(screen))
                    ).bounds(scaledWidth - 116, 8, 108, 20).build();
                    Screens.getWidgets(screen).add(btn);
                    pauseKeysButtonRef = new WeakReference<>(btn);
                } else {
                    pauseKeysButtonRef = new WeakReference<>(null);
                }
            }
        });

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            KeybindConfig cfg = KeybindConfig.get();
            boolean settingsDown = isKeyDownSafe(cfg.getOpenSettingsKey());
            boolean recordDown = isKeyDownSafe(cfg.getToggleRecordKey());
            boolean mapDown = isKeyDownSafe(cfg.getOpenMapKey());

            if (client.gui.screen() == null) {
                if (settingsDown && !prevSettingsDown) {
                    client.gui.setScreen(new KeybindSettingsScreen(null));
                } else if (recordDown && !prevRecordDown) {
                    ChunkCaptureManager.get().toggleRecording(client);
                } else if (mapDown && !prevMapDown) {
                    client.gui.setScreen(new ChunkMapScreen(null));
                }
            }

            prevSettingsDown = settingsDown;
            prevRecordDown = recordDown;
            prevMapDown = mapDown;

            ChunkCaptureManager.get().tick(client);
        });

        ClientPlayConnectionEvents.DISCONNECT.register((handler, client) ->
                ChunkCaptureManager.get().onDisconnect(client)
        );
    }
}
