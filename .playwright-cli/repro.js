async (page) => {
  const logs = [];
  page.on('pageerror', (err) => logs.push({ type: 'pageerror', msg: err.message, stack: err.stack }));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /uncaught|exception|typeerror|referenceerror/i.test(msg.text())) {
      logs.push({ type: msg.type(), text: msg.text() });
    }
  });

  await page.evaluate(() => {
    window.__rafCount = 0;
    const orig = window.requestAnimationFrame;
    window.requestAnimationFrame = function(cb) {
      window.__rafCount++;
      return orig.call(window, cb);
    };
  });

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

  const check = async (tag) => {
    const r1 = await page.evaluate(() => window.__rafCount);
    await page.waitForTimeout(200);
    const r2 = await page.evaluate(() => window.__rafCount);
    const res = await page.evaluate(() => {
      const col = document.getElementById('col-canvas');
      const canvas = document.getElementById('canvas');
      let nonBgPixels = 0;
      let glErr = 0;
      if (canvas) {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          glErr = gl.getError();
          const w = canvas.width, h = canvas.height;
          const px = new Uint8Array(4);
          for (let y = Math.floor(h * 0.15); y < h * 0.85; y += Math.max(1, Math.floor(h / 12))) {
            for (let x = Math.floor(w * 0.15); x < w * 0.85; x += Math.max(1, Math.floor(w / 12))) {
              gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
              if (Math.abs(px[0] - 32) > 15 || Math.abs(px[1] - 32) > 15 || Math.abs(px[2] - 32) > 15) {
                nonBgPixels++;
              }
            }
          }
        }
      }
      return `${col?.dataset.voxelCount}|${col?.dataset.exposedFaceCount}|${nonBgPixels}|gl=${glErr}`;
    });
    return `${tag}: raf=${r2 - r1} ${res}`;
  };

  await page.locator('input[type=file]').first().setInputFiles('res/samples/skull.obj');
  await waitReadyFor('Load mesh');
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');

  const summary = [];
  summary.push(await check('voxelised'));

  // Switch to Strict Monochrome
  await page.locator('#toolbar .container-icon-button').nth(5).click();
  await page.waitForTimeout(200);
  summary.push(await check('mono_on'));

  // Set X=30 and Apply
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('div')).filter(e => (e.textContent || '').trim() === '3.5. VOXEL POST-ADJUST');
    const section = headings[0]?.parentElement;
    const inputs = section ? Array.from(section.querySelectorAll('input[type=number]')) : [];
    if (inputs[0]) { inputs[0].value = '30'; inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
    const cb = section?.querySelector('input[type=checkbox]');
    if (cb && !cb.checked) cb.click();
  });
  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  summary.push(await check('apply_mono_gizmo'));

  // Assign blocks -> Apply while BlockMesh active
  await page.getByText('Assign blocks', { exact: true }).first().click();
  await waitReadyFor('Export structure');
  summary.push(await check('assigned'));

  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  summary.push(await check('apply_from_blockmesh'));

  // Switch to View Mesh (0), Apply
  await page.locator('#toolbar .container-icon-button').nth(0).click();
  await page.waitForTimeout(150);
  summary.push(await check('view_mesh'));

  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  summary.push(await check('apply_from_trimesh'));

  // Try clicking View Mesh, View Voxel Mesh, Grayscale, Monochrome
  await page.locator('#toolbar .container-icon-button').nth(0).click();
  await page.waitForTimeout(150);
  summary.push(await check('toggle_mesh'));

  await page.locator('#toolbar .container-icon-button').nth(1).click();
  await page.waitForTimeout(150);
  summary.push(await check('toggle_voxel'));

  await page.locator('#toolbar .container-icon-button').nth(4).click();
  await page.waitForTimeout(150);
  summary.push(await check('toggle_grayscale'));

  await page.locator('#toolbar .container-icon-button').nth(5).click();
  await page.waitForTimeout(150);
  summary.push(await check('toggle_mono'));

  return { summary, logs };
}
