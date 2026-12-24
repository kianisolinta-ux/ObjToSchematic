package com.objtoschematic.chunkcapture;

import com.mojang.blaze3d.platform.InputConstants;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.minecraft.client.KeyMapping;
import net.minecraft.resources.Identifier;

/**
 * Fabric client entrypoint registering two keybinds:
 * - ь (physical M): Toggle capturing full loaded chunks (blocks, block entities, entities/mobs)
 * - ю (physical .): Open interactive top-down map to select, delete, and save chunks
 *
 * Key IDs use `_v2` so Minecraft applies the new defaults immediately even if an older
 * options.txt still stores the previous K/M bindings.
 */
public final class OtsChunkCaptureClient implements ClientModInitializer {
    private static final KeyMapping.Category CATEGORY =
            KeyMapping.Category.register(Identifier.fromNamespaceAndPath("otschunkcapture", "main"));

    private static KeyMapping toggleRecordKey;
    private static KeyMapping openMapKey;

    public static String getToggleRecordKeyLabel() {
        return toggleRecordKey != null ? toggleRecordKey.getTranslatedKeyMessage().getString() : "M (ь)";
    }

    public static String getOpenMapKeyLabel() {
        return openMapKey != null ? openMapKey.getTranslatedKeyMessage().getString() : ". (ю)";
    }

    @Override
    public void onInitializeClient() {
        toggleRecordKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
                "key.otschunkcapture.toggle_record_v2",
                InputConstants.Type.KEYBOARD,
                InputConstants.KEY_M,
                CATEGORY
        ));

        openMapKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
                "key.otschunkcapture.open_map_v2",
                InputConstants.Type.KEYBOARD,
                InputConstants.KEY_PERIOD,
                CATEGORY
        ));

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            while (toggleRecordKey.consumeClick()) {
                ChunkCaptureManager.get().toggleRecording(client);
            }
            while (openMapKey.consumeClick()) {
                if (client.gui.screen() == null) {
                    client.gui.setScreen(new ChunkMapScreen(null));
                }
            }
            ChunkCaptureManager.get().tick(client);
        });

        ClientPlayConnectionEvents.DISCONNECT.register((handler, client) ->
                ChunkCaptureManager.get().onDisconnect(client)
        );
    }
}
