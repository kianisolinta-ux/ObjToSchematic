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

  const inspectState = async (tag) => {
    await page.waitForTimeout(150);
    return await page.evaluate((t) => {
      const col = document.getElementById('col-canvas');
      const canvas = document.getElementById('canvas');
      let nonBgPixels = 0;
      let glErr = 0;
      let badAttribs = [];
      if (canvas) {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          glErr = gl.getError();
          const maxAttribs = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);
          for (let i = 0; i < Math.min(maxAttribs, 16); i++) {
            const en = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED);
            const buf = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
            if (en) {
              const isBuf = buf ? gl.isBuffer(buf) : false;
              if (!buf || !isBuf) badAttribs.push(`${i}:${buf ? 'deleted' : 'null'}`);
            }
          }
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
      return {
        tag: t,
        voxels: col?.dataset.voxelCount,
        faces: col?.dataset.exposedFaceCount,
        nonBgPixels,
        glErr,
        badAttribs: badAttribs.join(','),
      };
    }, tag);
  };

  const results = [];
  await page.locator('input[type=file]').first().setInputFiles('res/samples/skull.obj');
  await waitReadyFor('Load mesh');
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  await page.getByText('Voxelise mesh', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  results.push(await inspectState('1_voxelised'));

  // Apply rotation immediately (without Assign)
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('div')).filter(e => (e.textContent || '').trim() === '3.5. VOXEL POST-ADJUST');
    const section = headings[0]?.parentElement;
    const inputs = section ? Array.from(section.querySelectorAll('input[type=number]')) : [];
    if (inputs[0]) { inputs[0].value = '30'; inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  results.push(await inspectState('2_apply_before_assign'));

  // Assign blocks
  await page.getByText('Assign blocks', { exact: true }).first().click();
  await waitReadyFor('Export structure');
  results.push(await inspectState('3_after_assign'));

  // Apply rotation from BlockMesh
  await page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('div')).filter(e => (e.textContent || '').trim() === '3.5. VOXEL POST-ADJUST');
    const section = headings[0]?.parentElement;
    const inputs = section ? Array.from(section.querySelectorAll('input[type=number]')) : [];
    if (inputs[1]) { inputs[1].value = '45'; inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await page.getByText('Apply rotation', { exact: true }).first().click();
  await waitReadyFor('Apply rotation');
  results.push(await inspectState('4_apply_from_blockmesh'));

  // Load mesh again
  await page.getByText('Load mesh', { exact: true }).first().click();
  await waitReadyFor('Voxelise mesh');
  results.push(await inspectState('5_reload_mesh'));

  return { results, uniqueLogs: Array.from(uniqueLogs.entries()) };
}
