package com.objtoschematic.chunkcapture;

import org.lwjgl.glfw.GLFW;

import com.mojang.blaze3d.platform.InputConstants;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keybinding.v1.KeyBindingHelper;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.minecraft.client.KeyMapping;

/**
 * Fabric client entrypoint registering two keybinds:
 * - K: Toggle capturing loaded chunks around the player into capture.otschunks
 * - M: Open interactive top-down map to select, delete, and save chunks
 */
public final class OtsChunkCaptureClient implements ClientModInitializer {
    private static KeyMapping toggleRecordKey;
    private static KeyMapping openMapKey;

    @Override
    public void onInitializeClient() {
        toggleRecordKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
                "key.otschunkcapture.toggle_record",
                InputConstants.Type.KEYSYM,
                GLFW.GLFW_KEY_K,
                "category.otschunkcapture"
        ));

        openMapKey = KeyBindingHelper.registerKeyBinding(new KeyMapping(
                "key.otschunkcapture.open_map",
                InputConstants.Type.KEYSYM,
                GLFW.GLFW_KEY_M,
                "category.otschunkcapture"
        ));

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            while (toggleRecordKey.consumeClick()) {
                ChunkCaptureManager.get().toggleRecording(client);
            }
            while (openMapKey.consumeClick()) {
                if (client.screen == null) {
                    client.setScreen(new ChunkMapScreen(null));
                }
            }
            ChunkCaptureManager.get().tick(client);
        });

        ClientPlayConnectionEvents.DISCONNECT.register((handler, client) ->
                ChunkCaptureManager.get().onDisconnect(client)
        );
    }
}
