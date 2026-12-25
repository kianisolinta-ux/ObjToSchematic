package com.objtoschematic.chunkcapture;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;

/** Minecraft 26.3 Screen adapter (extractRenderState with mouseX/mouseY/partialTick args). */
public final class KeybindSettingsScreen extends KeybindSettingsScreenBase {
    public KeybindSettingsScreen(Screen parent) {
        super(parent);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        renderSettingsContent(g);
        super.extractRenderState(g, mouseX, mouseY, partialTick);
    }

    static void setButtonVisible(net.minecraft.client.gui.components.Button button, boolean visible) {
        button.visible = visible;
    }
}
