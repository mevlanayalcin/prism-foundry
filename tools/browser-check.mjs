// Optional end-to-end check in a real headless Chrome (the Node verifier does not need it).
// Loads the page at several viewport sizes, measures the real HUD rectangles, and
// plays with real mouse clicks and key presses.
//
// Needs Node 20+, Chrome and playwright-core:
//   PLAYWRIGHT=/path/to/node_modules CHROME=/usr/bin/google-chrome node tools/browser-check.mjs [screenshot-dir]
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three.module.min.js';
import { LEVELS, ROT_STATES, bfsSolve } from '../optics.js';
import { fitBoard, CELL, CAMERA, BEAM_Y } from '../game.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const shotDir = process.argv[2] || null;
const require = createRequire(join(process.env.PLAYWRIGHT || root, 'x.js'));
const { chromium } = require('playwright-core');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
const server = http.createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const body = await readFile(join(root, path === '/' || path === '\\' ? 'index.html' : path));
    res.writeHead(200, { 'content-type': MIME[extname(path)] || 'text/html' }); res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
});

const toWorld = (gx, gy) => [(gx - 3) * CELL, (gy - 3) * CELL];
// Rebuilds the page's camera from the HUD rectangles measured in the page.
function cameraFrom(vp, hud, sway = 0) {
  const shown = r => r.width > 0 && r.height > 0;
  const side = vp.height <= 520 && vp.width > vp.height && vp.width >= 560;
  const insets = side
    ? { left: Math.max(hud.panel.right, shown(hud.tip) ? hud.tip.right : 0), right: vp.width - hud.actions.left }
    : { top: Math.max(hud.panel.bottom, hud.actions.bottom), bottom: (() => { const b = [hud.tip, hud.legend].filter(shown).map(r => r.top); return b.length ? vp.height - Math.min(...b) : 0; })() };
  const fit = fitBoard({ width: vp.width, height: vp.height, ...insets });
  const cam = new THREE.PerspectiveCamera(fit.fov, vp.width / vp.height, 0.1, 140);
  cam.setViewOffset(vp.width, vp.height, fit.offsetX, fit.offsetY, vp.width, vp.height);
  cam.position.set(CAMERA.pos[0] + sway, CAMERA.pos[1], CAMERA.pos[2]);
  cam.lookAt(...CAMERA.look); cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  return { cam, insets, side };
}
const project = (cam, vp, x, y, z) => { const v = new THREE.Vector3(x, y, z).project(cam); return [(v.x + 1) / 2 * vp.width, (1 - v.y) / 2 * vp.height]; };
const measure = page => page.evaluate(() => {
  const r = id => { const b = document.getElementById(id).getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  return { panel: r('lvl-panel'), actions: r('actions'), tip: r('tip'), legend: r('legend') };
});
const text = (page, id) => page.evaluate(i => document.getElementById(i).textContent, id);

const VIEWPORTS = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '844x390 phone landscape', width: 844, height: 390, touch: true },
  { name: '667x375 phone landscape', width: 667, height: 375, touch: true },
  { name: '390x844 phone portrait', width: 390, height: 844, touch: true },
  { name: '820x1180 tablet portrait', width: 820, height: 1180, touch: true },
];

const rows = [];
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: !!vp.touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [], failed = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('requestfailed', r => failed.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load' });
  await page.click('#start-play');
  await page.waitForTimeout(500);

  // Walk all 18 chambers with the Next button; on each, every HUD panel must be clear of every piece.
  let worstGap = Infinity, row6Gap = Infinity;
  for (let n = 0; n < LEVELS.length; n++) {
    assert.equal(await text(page, 'lvl-name'), LEVELS[n].name);
    const hud = await measure(page);
    const panels = Object.values(hud).filter(r => r.width > 0 && r.height > 0);
    for (const sway of [-CAMERA.sway, 0, CAMERA.sway]) {
      const { cam } = cameraFrom(vp, hud, sway);
      for (const p of LEVELS[n].pieces) {
        const [wx, wz] = toWorld(p.x, p.y);
        // footprint of the piece on screen: base, body and label
        const pts = [[-0.65, 0, 0.65], [0.65, 0, 0.65], [-0.65, 0, -0.65], [0.65, 0, -0.65], [-0.6, 1.25, 0], [0.6, 1.25, 0], [-0.4, 2.04, 0], [0.4, 2.04, 0]]
          .map(([dx, y, dz]) => project(cam, vp, wx + dx, y, wz + dz));
        const box = { left: Math.min(...pts.map(q => q[0])), right: Math.max(...pts.map(q => q[0])), top: Math.min(...pts.map(q => q[1])), bottom: Math.max(...pts.map(q => q[1])) };
        assert.ok(box.left >= 0 && box.right <= vp.width && box.top >= 0 && box.bottom <= vp.height, `${vp.name} chamber ${n + 1}: piece (${p.x},${p.y}) is off screen`);
        for (const r of panels) {
          const gap = Math.max(r.left - box.right, box.left - r.right, r.top - box.bottom, box.top - r.bottom);
          worstGap = Math.min(worstGap, gap);
          if (p.y === 6) row6Gap = Math.min(row6Gap, gap);
        }
      }
    }
    if (n < LEVELS.length - 1) { await page.click('#btn-next'); await page.waitForTimeout(60); }
  }
  assert.ok(worstGap > 0, `${vp.name}: a HUD panel overlaps a piece by ${(-worstGap).toFixed(1)} px`);
  if (shotDir) await page.screenshot({ path: join(shotDir, `prism-${vp.name.split(' ')[0]}.png`) });
  assert.deepEqual(errors, [], `${vp.name}: console errors`);
  assert.deepEqual(failed, [], `${vp.name}: failed requests`);
  const hud = await measure(page);
  rows.push({ viewport: vp.name, layout: cameraFrom(vp, hud).side ? 'side columns' : 'top + bottom bars', hudInsetsPx: Object.entries(cameraFrom(vp, hud).insets).map(([k, v]) => `${k} ${Math.round(v)}`).join(', '), legendShown: hud.legend.width > 0, minGapToAnyPiecePx: +worstGap.toFixed(1), minGapToRow6Px: +row6Gap.toFixed(1), consoleErrors: errors.length, failedRequests: failed.length });
  await ctx.close();
}
console.table(rows);

// ---- real play at 1280x720: mouse clicks, hint key, skip to 18, demo ----
{
  const vp = { width: 1280, height: 720 };
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  assert.equal(await page.evaluate(() => typeof window.__prism), 'undefined');
  assert.ok(await page.evaluate(() => !!document.querySelector('link[rel="icon"]')));
  await page.click('#start-play');
  await page.waitForTimeout(400);
  const clickPiece = async (lv, pi) => {
    const hud = await measure(page), { cam } = cameraFrom(vp, hud, 0);
    const p = lv.pieces[pi], [wx, wz] = toWorld(p.x, p.y), [sx, sy] = project(cam, vp, wx, 0.3, wz);
    await page.mouse.click(sx, sy);
  };
  const playOptimal = async n => { for (const pi of bfsSolve(LEVELS[n].pieces).path) { await clickPiece(LEVELS[n], pi); await page.waitForTimeout(140); } };

  // chamber 1 by mouse, at par
  await playOptimal(0);
  assert.equal(await text(page, 'moves-val'), String(LEVELS[0].par), 'aimed clicks did not register as moves');
  await page.waitForTimeout(900);
  assert.equal(await text(page, 'toast-stars'), '★★★');
  assert.equal(await text(page, 'solved-val'), '1 / 18');
  await page.waitForTimeout(2200); // auto-advance
  assert.equal(await text(page, 'lvl-name'), LEVELS[1].name);
  // chamber 2 by mashing H
  for (let k = 0; k < LEVELS[1].par; k++) { await page.keyboard.press('h'); await page.waitForTimeout(150); }
  assert.equal(await text(page, 'moves-val'), String(LEVELS[1].par * 3));
  await page.waitForTimeout(900);
  assert.equal(await text(page, 'toast-stars'), '★☆☆'); // 3x par is past the 2-star margin
  assert.equal(await text(page, 'stars-val'), '4 / 54');
  assert.equal(await page.evaluate(() => document.getElementById('hint-flag').hidden), true, 'flag should clear once the capped solve is banked');
  await page.waitForTimeout(2200);
  // row 6: click a piece on the front row in chamber 3 (the mirror at 3,6)
  assert.equal(await text(page, 'lvl-name'), LEVELS[2].name);
  const front = LEVELS[2].pieces.findIndex(p => p.y === 6 && ROT_STATES[p.t]);
  await clickPiece(LEVELS[2], front); await page.waitForTimeout(150);
  assert.equal(await text(page, 'moves-val'), '1', 'front-row piece is not clickable');
  // jump to chamber 18 from Chamber Select and solve only it
  await page.keyboard.press('l'); await page.waitForTimeout(200);
  await page.click('#grid-sel .tile:nth-child(18)'); await page.waitForTimeout(300);
  await playOptimal(17);
  await page.waitForTimeout(3600);
  assert.equal(await text(page, 'vic-kicker'), 'CHAMBER 18 ALIGNED · 3/18 COMPLETE');
  assert.equal(await text(page, 'vic-action'), 'NEXT UNSOLVED CHAMBER');
  assert.notEqual(await text(page, 'vic-title'), 'FOUNDRY COMPLETE');
  if (shotDir) await page.screenshot({ path: join(shotDir, 'prism-partial-ending.png') });
  await page.click('#vic-action'); await page.waitForTimeout(300);
  assert.equal(await text(page, 'lvl-name'), LEVELS[2].name, 'button should open the first unsolved chamber');
  // Auto-Solver: let it finish two chambers, then leave it
  const saved = await page.evaluate(() => localStorage.getItem('prismFoundry.v3'));
  await page.keyboard.press('Escape'); await page.click('#pause-title'); await page.click('#start-demo');
  await page.waitForFunction(() => document.getElementById('solved-val').textContent.startsWith('2 '), null, { timeout: 20000 });
  assert.equal(await text(page, 'progress-label'), 'DEMO');
  await page.keyboard.press('Escape'); await page.click('#pause-title'); await page.click('#start-play');
  await page.waitForTimeout(300);
  assert.equal(await text(page, 'progress-label'), 'SOLVED');
  assert.equal(await text(page, 'solved-val'), '3 / 18');
  assert.equal(await text(page, 'stars-val'), '7 / 54');
  assert.equal(await text(page, 'lvl-name'), LEVELS[2].name);
  assert.equal(await text(page, 'moves-val'), '0');
  assert.equal(await page.evaluate(() => localStorage.getItem('prismFoundry.v3')), saved, 'the demo changed the save');
  await page.keyboard.press('l'); await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#grid-sel .tile .p')].filter(e => e.textContent.includes('/')).length), 3, 'chamber grid shows demo results');
  assert.deepEqual(errors, []);
  console.log('real Chrome play: chamber 1 by mouse at par -> ★★★ | chamber 2 by H-mash -> ★☆☆, moves x3 | front-row piece clickable');
  console.log('chamber 18 only -> "CHAMBER 18 ALIGNED · 3/18 COMPLETE" + [NEXT UNSOLVED CHAMBER] | after leaving the Auto-Solver: 3/18, ★ 7/54, save unchanged, grid clean');
  await ctx.close();
}

await browser.close();
server.close();
console.log('PASS: browser checks');
