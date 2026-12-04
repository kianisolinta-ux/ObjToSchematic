async (page) => {
  const uniqueLogs = new Map();
  page.on('pageerror', (err) => {
    const key = `pageerror:${err.message}`;
    uniqueLogs.set(key, (uniqueLogs.get(key) || 0) + 1);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /webgl|invalid_operation|uncaught|exception|typeerror|referenceerror/i.test(msg.text())) {
      const key = `${msg.type()}:${msg.text()}`;
      uniqueLogs.set(key, (uniqueLogs.get(key) || 0) + 1);
    }
  });

  await page.evaluate(() => {
    window.__rafCount = 0;
    const orig = window.requestAnimationFrame;
    window.requestAnimationFrame = function (cb) {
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
      const btn = els.find((e) => (e.textContent || '').trim() === label);
      return btn && !btn.classList.contains('disabled') && !btn.hasAttribute('disabled');
    }, text, { timeout: 35000 });
  };

  const inspectGL = async (tag) => {
    const r1 = await page.evaluate(() => window.__rafCount);
    await page.waitForTimeout(250);
    const r2 = await page.evaluate(() => window.__rafCount);
    return await page.evaluate(({ t, rafDelta }) => {
      const col = document.getElementById('col-canvas');
      const canvas = document.getElementById('canvas');
      let glErr = 0;
      const badAttribs = [];
      if (canvas) {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          glErr = gl.getError();
          const maxAttribs = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);
          for (let i = 0; i < Math.min(maxAttribs, 32); i++) {
            const en = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED);
            const buf = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
            if (en && (!buf || !gl.isBuffer(buf))) {
              badAttribs.push(`${i}:${buf ? 'deleted' : 'null'}`);
            }
          }
        }
      }
      return {
        tag: t,
        rafDelta,
        voxels: col?.dataset.voxelCount,
        faces: col?.dataset.exposedFaceCount,
        glErr,
        badAttribs: badAttribs.join(','),
      };
    }, { t: tag, rafDelta: r2 - r1 });
  };

  const results = [];

  await page.locator('input[type=file]').first().setInputFiles('res/samples/skull.obj');
  await waitReadyFor('Load mesh');
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');

  // Assign blocks -> BlockMesh active
  await page.getByText('Assign blocks', { exact: true }).first().click();
  await waitReadyFor('Export structure');
  results.push(await inspectGL('1_assigned_blockmesh'));
  await page.screenshot({ path: '.playwright-cli/verify_after_assign.png' });

  // Open/set 3.5 Voxel Post-Adjust rotation & gizmo, then Apply rotation from BlockMesh
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('div')).filter((e) => (e.textContent || '').trim() === '3.5. VOXEL POST-ADJUST');
    const section = headings[0]?.parentElement;
    const inputs = section ? Array.from(section.querySelectorAll('input[type=number]')) : [];
    if (inputs[0]) { inputs[0].value = '35'; inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
    if (inputs[1]) { inputs[1].value = '20'; inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
    const cb = section?.querySelector('input[type=checkbox]');
    if (cb && !cb.checked) cb.click();
  });
  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  results.push(await inspectGL('2_after_apply_rotation'));
  await page.screenshot({ path: '.playwright-cli/verify_after_apply_from_block.png' });

  // Switch to View Mesh
  await page.locator('#toolbar .container-icon-button').nth(0).click();
  results.push(await inspectGL('3_view_mesh'));
  await page.screenshot({ path: '.playwright-cli/verify_view_mesh.png' });

  // Switch back to View Voxel Mesh + Grayscale + Strict Monochrome
  await page.locator('#toolbar .container-icon-button').nth(1).click();
  results.push(await inspectGL('4_view_voxel_mesh'));
  await page.locator('#toolbar .container-icon-button').nth(4).click();
  results.push(await inspectGL('5_grayscale'));
  await page.locator('#toolbar .container-icon-button').nth(5).click();
  results.push(await inspectGL('6_strict_monochrome'));
  await page.screenshot({ path: '.playwright-cli/verify_view_voxel_mono.png' });

  // Load mesh again + Voxelise again
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  results.push(await inspectGL('7_reload_mesh'));
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  results.push(await inspectGL('8_revoxelise'));
  await page.screenshot({ path: '.playwright-cli/verify_after_reload_and_voxelize.png' });

  return { results, uniqueLogs: Array.from(uniqueLogs.entries()) };
}
