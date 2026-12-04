async (page) => {
  await page.waitForFunction(() => {
    const inp = document.querySelector('input[type=file]');
    return inp && !inp.disabled;
  }, { timeout: 25000 });

  const waitReadyFor = async (text) => {
    await page.waitForFunction((label) => {
      const els = Array.from(document.querySelectorAll('.button, button'));
      const btn = els.find(e => (e.textContent || '').trim() === label);
      return btn && !btn.classList.contains('disabled') && !btn.hasAttribute('disabled');
    }, text, { timeout: 35000 });
  };

  await page.locator('input[type=file]').first().setInputFiles('res/samples/skull.obj');
  await waitReadyFor('Load mesh');
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');

  // Assign blocks
  await page.getByText('Assign blocks', { exact: true }).first().click();
  await waitReadyFor('Export structure');

  // Set X=35 and Apply rotation
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('div')).filter(e => (e.textContent || '').trim() === '3.5. VOXEL POST-ADJUST');
    const section = headings[0]?.parentElement;
    const inputs = section ? Array.from(section.querySelectorAll('input[type=number]')) : [];
    if (inputs[0]) { inputs[0].value = '35'; inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  await page.waitForTimeout(300);
  await page.screenshot({ path: '.playwright-cli/diag_after_apply_from_block.png' });

  // Switch to View Mesh
  await page.locator('#toolbar .container-icon-button').nth(0).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: '.playwright-cli/diag_view_mesh.png' });

  // Load mesh again
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.waitForTimeout(300);
  await page.screenshot({ path: '.playwright-cli/diag_after_reload.png' });

  // Check if canvas is actually blank or drawn on SwiftShader
  const glCheck = await page.evaluate(() => {
    const canvas = document.getElementById('canvas');
    const gl = canvas.getContext('webgl2');
    const err = gl.getError();
    return { err, w: canvas.width, h: canvas.height };
  });
  return glCheck;
}
