async (page) => {
  const logs = [];
  page.on('pageerror', (err) => logs.push(`PAGEERROR: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('no element with id:')) {
        logs.push(`CONSOLE_ERROR: ${txt}`);
      }
    }
  });

  await page.waitForFunction(() => {
    const inp = document.querySelector('input[type=file]');
    return inp && !inp.disabled;
  }, { timeout: 25000 });

  const waitReadyFor = async (label) => {
    await page.waitForFunction((text) => {
      const els = Array.from(document.querySelectorAll('.button, button'));
      const btn = els.find((e) => (e.textContent || '').trim() === text);
      return btn && !btn.classList.contains('disabled') && !btn.hasAttribute('disabled');
    }, label, { timeout: 45000 });
  };

  // 1. Load skull.obj
  await page.locator('input[type=file]').first().setInputFiles('res/samples/skull.obj');
  await waitReadyFor('Load mesh');
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.waitForTimeout(300);

  // 2. Test Delighting + Persistent Flat Mode
  const unlitBtn = page.locator('#lighting-monotone-unlit-btn');
  await unlitBtn.click();
  await page.waitForTimeout(150);

  const afterUnlit = await page.evaluate(() => {
    const col = document.getElementById('col-canvas');
    const btn = document.getElementById('lighting-monotone-unlit-btn');
    return {
      ariaPressed: btn?.getAttribute('aria-pressed'),
      unlitFlatMode: col?.dataset.unlitFlatMode,
    };
  });

  // 3. Add 3D light via bulb button -> delight mode must stay active!
  await page.locator('#lighting-add-bulb-btn').click();
  await page.waitForTimeout(250);

  const afterAddLight = await page.evaluate(() => {
    const col = document.getElementById('col-canvas');
    const badge = document.getElementById('lighting-count-badge');
    return {
      badge: badge?.textContent?.trim(),
      sceneLightCount: col?.dataset.sceneLightCount,
      selectedLightId: col?.dataset.selectedLightId,
      unlitFlatMode: col?.dataset.unlitFlatMode,
    };
  });

  // 4. Find light gizmo body by probing dblclick on canvas (using .hide check!)
  const canvasBox = await page.locator('#canvas').boundingBox();
  const cx = canvasBox.x + canvasBox.width * 0.5;
  const cy = canvasBox.y + canvasBox.height * 0.5;
  let lightHitPx = null;

  const isPopoverOpen = () => page.evaluate(() => {
    const p = document.getElementById('light-settings-popover');
    return Boolean(p && !p.classList.contains('hide'));
  });

  // Try upper-right candidate first, then radial scan
  const candidates = [{ x: Math.round(canvasBox.x + canvasBox.width * 0.825), y: Math.round(canvasBox.y + canvasBox.height * 0.29) }];
  for (let r = 340; r <= 480; r += 25) {
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      const px = Math.round(cx + Math.cos(ang) * r);
      const py = Math.round(cy + Math.sin(ang) * r);
      if (px >= canvasBox.x + 10 && px <= canvasBox.x + canvasBox.width - 10 && py >= canvasBox.y + 10 && py <= canvasBox.y + canvasBox.height - 10) {
        candidates.push({ x: px, y: py });
      }
    }
  }
  for (let r = 80; r < 340; r += 30) {
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      const px = Math.round(cx + Math.cos(ang) * r);
      const py = Math.round(cy + Math.sin(ang) * r);
      if (px >= canvasBox.x + 10 && px <= canvasBox.x + canvasBox.width - 10 && py >= canvasBox.y + 10 && py <= canvasBox.y + canvasBox.height - 10) {
        candidates.push({ x: px, y: py });
      }
    }
  }

  for (const pt of candidates) {
    await page.mouse.dblclick(pt.x, pt.y);
    if (await isPopoverOpen()) {
      lightHitPx = pt;
      break;
    }
  }

  const popoverCheck = await page.evaluate(() => {
    const p = document.getElementById('light-settings-popover');
    const castCb = document.getElementById('light-cast-shadows');
    const str = document.getElementById('light-shadow-strength-range');
    const soft = document.getElementById('light-shadow-softness-range');
    const bias = document.getElementById('light-shadow-bias-range');
    const rotX = document.getElementById('light-rot-x');
    const modeMove = document.getElementById('light-mode-move');
    const modeRot = document.getElementById('light-mode-rotate');
    return {
      visible: Boolean(p && !p.classList.contains('hide')),
      castShadowsChecked: Boolean(castCb && castCb.checked),
      hasStrength: Boolean(str),
      hasSoftness: Boolean(soft),
      hasBias: Boolean(bias),
      rotXDisabledInitially: Boolean(rotX && rotX.disabled),
      hasOldModeButtons: Boolean(modeMove || modeRot),
      posX: document.getElementById('light-pos-x')?.value,
      rotXVal: rotX?.value,
    };
  });

  if (popoverCheck.visible) {
    await page.locator('#light-settings-close').click();
    await page.waitForTimeout(100);
  }

  // Screenshot already verified in r1-mesh-lit.png

  // 5. Probe around lightHitPx to click 'aim-tip' cube and verify click-to-lock!
  let aimPickStarted = false;
  if (lightHitPx) {
    const aimCandidates = [
      { x: lightHitPx.x - 128, y: lightHitPx.y + 85 },
    ];
    for (let r = 80; r <= 200; r += 16) {
      for (let i = 0; i < 28; i++) {
        const ang = (i / 28) * Math.PI * 2;
        const px = Math.round(lightHitPx.x + Math.cos(ang) * r);
        const py = Math.round(lightHitPx.y + Math.sin(ang) * r);
        if (px >= canvasBox.x + 10 && px <= canvasBox.x + canvasBox.width - 10 && py >= canvasBox.y + 10 && py <= canvasBox.y + canvasBox.height - 10) {
          aimCandidates.push({ x: px, y: py });
        }
      }
    }
    for (const pt of aimCandidates) {
      await page.mouse.click(pt.x, pt.y);
      const picking = await page.evaluate(() => document.getElementById('col-canvas')?.dataset.aimPickLightId || '');
      if (picking) {
        aimPickStarted = true;
        break;
      }
    }
  }

  let aimLockResult = null;
  if (aimPickStarted) {
    await page.mouse.move(Math.round(cx), Math.round(cy));
    const cursorWhilePicking = await page.evaluate(() => document.getElementById('canvas')?.style.cursor);
    // Click on model center (skull)
    await page.mouse.click(Math.round(cx), Math.round(cy));
    await page.waitForTimeout(150);

    // Reopen popover via dblclick on lightHitPx to inspect locked rotation UI
    await page.mouse.dblclick(lightHitPx.x, lightHitPx.y);
    await page.waitForTimeout(100);

    const lockedState = await page.evaluate(() => {
      const col = document.getElementById('col-canvas');
      const lockRow = document.getElementById('light-aim-lock-row');
      const rotX = document.getElementById('light-rot-x');
      const rotY = document.getElementById('light-rot-y');
      const posX = document.getElementById('light-pos-x');
      return {
        selectedLightLocked: col?.dataset.selectedLightLocked,
        aimLockRowVisible: Boolean(lockRow && !lockRow.classList.contains('hide')),
        rotXDisabled: Boolean(rotX && rotX.disabled),
        rotYDisabled: Boolean(rotY && rotY.disabled),
        rotXBeforeMove: rotX?.value,
        rotYBeforeMove: rotY?.value,
        posXBeforeMove: posX?.value,
      };
    });
    lockedState.cursorWhilePicking = cursorWhilePicking;

    // Move light position X while locked -> aim rotation must auto-update while remaining locked
    await page.evaluate(() => {
      const posX = document.getElementById('light-pos-x');
      if (posX) {
        posX.value = String((parseFloat(posX.value || '0') + 0.6).toFixed(3));
        posX.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForTimeout(150);

    const afterMoveWhileLocked = await page.evaluate(() => {
      const col = document.getElementById('col-canvas');
      const rotX = document.getElementById('light-rot-x');
      const rotY = document.getElementById('light-rot-y');
      return {
        selectedLightLocked: col?.dataset.selectedLightLocked,
        rotXDisabled: Boolean(rotX && rotX.disabled),
        rotXAfterMove: rotX?.value,
        rotYAfterMove: rotY?.value,
      };
    });

    // Click unlock button and reset posX back so light stays near initial spot
    await page.locator('#light-unlock-aim-btn').click();
    await page.waitForTimeout(120);
    const afterUnlock = await page.evaluate(() => {
      const col = document.getElementById('col-canvas');
      const rotX = document.getElementById('light-rot-x');
      const lockRow = document.getElementById('light-aim-lock-row');
      return {
        selectedLightLocked: col?.dataset.selectedLightLocked,
        rotXDisabled: Boolean(rotX && rotX.disabled),
        aimLockRowVisible: Boolean(lockRow && !lockRow.classList.contains('hide')),
      };
    });

    await page.evaluate((origX) => {
      const posX = document.getElementById('light-pos-x');
      if (posX && origX !== undefined) {
        posX.value = origX;
        posX.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, lockedState.posXBeforeMove);

    if (await isPopoverOpen()) {
      await page.locator('#light-settings-close').click();
    }
    aimLockResult = { lockedState, afterMoveWhileLocked, afterUnlock };
  }

  // 6. Voxelise mesh -> switch to view voxel mesh -> capture screenshot & verify 2.5 affects voxels
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  await page.locator('#toolbar .container-icon-button').nth(1).click();
  await page.waitForTimeout(350);
  // Screenshot already verified in r1-voxel-lit.png

  const voxelBufLit = await page.locator('#canvas').screenshot();
  await page.locator('#lighting-monotone-unlit-btn').click();
  await page.waitForTimeout(250);
  const voxelBufChanged = await page.locator('#canvas').screenshot();
  // Restore unlit mode on before Assign
  await page.locator('#lighting-monotone-unlit-btn').click();
  await page.waitForTimeout(250);

  // 7. Assign blocks -> view block mesh active -> verify 2.5 controls do NOT affect view block mesh!
  await page.getByText('Assign blocks', { exact: true }).first().click();
  await waitReadyFor('Export structure');
  await page.waitForTimeout(350);
  // Screenshot already verified in r1-block-assigned.png

  const blockBufBefore = await page.locator('#canvas').screenshot();
  await page.locator('#lighting-monotone-unlit-btn').click();
  await page.waitForTimeout(250);
  const blockBufAfterToggle = await page.locator('#canvas').screenshot();

  let blockIsolatedFromShadowToggle = true;
  if (lightHitPx) {
    await page.mouse.dblclick(lightHitPx.x, lightHitPx.y);
    await page.waitForTimeout(150);
    if (await isPopoverOpen()) {
      await page.locator('#light-cast-shadows').click();
      await page.waitForTimeout(200);
      await page.locator('#light-settings-close').click();
      await page.waitForTimeout(150);
      const blockBufAfterShadowToggle = await page.locator('#canvas').screenshot();
      blockIsolatedFromShadowToggle = Buffer.compare(blockBufBefore, blockBufAfterShadowToggle) === 0;
    }
  }

  const glStatus = await page.evaluate(() => {
    const c = document.getElementById('canvas');
    const gl = c?.getContext('webgl2') || c?.getContext('webgl');
    return gl ? gl.getError() : -1;
  });

  const out = {
    afterUnlit,
    afterAddLight,
    lightHitPx,
    popoverCheck,
    aimPickStarted,
    aimLockResult,
    voxelChangedWhen25Toggled: Buffer.compare(voxelBufLit, voxelBufChanged) !== 0,
    blockMeshIsolatedFrom25Toggle: Buffer.compare(blockBufBefore, blockBufAfterToggle) === 0 && blockBufBefore.length > 500,
    blockIsolatedFromShadowToggle,
    glStatus,
    logs,
  };
  return JSON.stringify(out);
}
