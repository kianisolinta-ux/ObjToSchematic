package com.objtoschematic.chunkcapture;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;

/** Minecraft 26.3 Screen adapter (extractRenderState with mouseX/mouseY/partialTick args). */
public final class ChunkMapScreen extends ChunkMapScreenBase {
    public ChunkMapScreen(Screen parent) {
        super(parent);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        renderMapContent(g, mouseX, mouseY);
        super.extractRenderState(g, mouseX, mouseY, partialTick);
    }
}
