package com.objtoschematic.chunkcapture;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;

/** Minecraft 26.4.1 Screen adapter (extractRenderState without mouse/tick args). */
public final class ChunkMapScreen extends ChunkMapScreenBase {
    public ChunkMapScreen(Screen parent) {
        super(parent);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g) {
        renderMapContent(g, g.mouseX(), g.mouseY());
        super.extractRenderState(g);
    }
}
