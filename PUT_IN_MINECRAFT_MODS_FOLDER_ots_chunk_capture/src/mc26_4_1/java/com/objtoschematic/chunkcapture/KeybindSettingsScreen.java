package com.objtoschematic.chunkcapture;

import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;

/** Minecraft 26.4.1 Screen adapter (extractRenderState without mouse/tick args). */
public final class KeybindSettingsScreen extends KeybindSettingsScreenBase {
    public KeybindSettingsScreen(Screen parent) {
        super(parent);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g) {
        renderSettingsContent(g);
        super.extractRenderState(g);
    }

    static void setButtonVisible(net.minecraft.client.gui.components.Button button, boolean visible) {
        button.setVisible(visible);
    }
}
