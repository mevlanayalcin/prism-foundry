// Verifies PRISM FOUNDRY headless, with the same modules the page ships:
//   A. chambers  - solvable, exact par, mixed offsets, no trivial scramble, no dead piece
//   B. session   - hint penalty and star cap, honest ending, Auto-Solver leaves no trace
//   C. view      - board always clear of the HUD, clicks never land on the piece in front
//   D. page      - no load-time solve, no debug hook, favicon, cross-browser canvas path
// Run: node tools/verify-chambers.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three.module.min.js';
import {
  LEVELS, TOTAL_PAR, ROT_STATES, COLORS, traceLight, bfsSolve, countSolutions, interactiveIndices,
  compileChamber, setState, isSolvedFast, hintMove, distanceFrom, distanceTable, starsFor, HINT_PENALTY,
} from '../optics.js';
import { Foundry, SAVE_KEY, fitBoard, BOARD_BOUNDS, CELL, CAMERA, HIT } from '../game.js';

const t0 = performance.now();
const clone = lv => lv.pieces.map(p => ({ ...p }));
const rotate = (ps, i) => { ps[i].rot = (ps[i].rot + 1) % ROT_STATES[ps[i].t]; };
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const section = t => console.log(`\n=== ${t} ===`);

// ---------------------------------------------------------------------------
// A. Chambers
// ---------------------------------------------------------------------------
section('A. CHAMBERS');
assert.equal(LEVELS.length, 18);
const rows = [];
const tally = { solvable: 0, clickOnce: 0, clickTwice: 0, clickThrice: 0, clickLit: 0, states: 0, mismatch: 0, scrambles: 0, decoys: 0, spoilers: 0 };
let slowestTable = 0;

LEVELS.forEach((lv, n) => {
  const id = `#${n + 1} ${lv.name}`;
  const idx = interactiveIndices(lv.pieces);
  const base = idx.map(i => ROT_STATES[lv.pieces[i].t]);
  const start = idx.map(i => lv.pieces[i].rot);

  // geometry sanity
  assert.equal(new Set(lv.pieces.map(p => p.x + ',' + p.y)).size, lv.pieces.length, `${id} overlapping pieces`);
  assert.ok(lv.pieces.every(p => p.x >= 0 && p.x < 7 && p.y >= 0 && p.y < 7), `${id} piece off the board`);
  assert.equal(traceLight(lv.pieces).solved, false, `${id} starts solved`);

  // exhaustive: renderer tracer and compiled solver agree on every state
  const c = compileChamber(lv.pieces), work = clone(lv);
  const solved = new Uint8Array(c.total);
  for (let k = 0; k < c.total; k++) {
    setState(c, k);
    idx.forEach((pi, b) => { work[pi].rot = c.rot[pi]; });
    const slow = traceLight(work).solved, fast = isSolvedFast(c);
    if (slow !== fast) tally.mismatch++;
    solved[k] = fast ? 1 : 0; tally.states++;
  }
  const enc = r => r.reduce((a, v, b) => a + v * c.stride[b], 0);
  const dec = k => idx.map((_, b) => Math.floor(k / c.stride[b]) % base[b]);

  // BFS: solvable, and the stored par is the exact optimum
  const res = bfsSolve(lv.pieces);
  assert.ok(res, `${id} unsolvable`);
  tally.solvable++;
  assert.equal(lv.par, res.path.length, `${id} stored par ${lv.par} != BFS optimum ${res.path.length}`);
  assert.ok(lv.par >= 2, `${id} par < 2`);
  if (n < 3) assert.ok(lv.par <= 3, `${id} early chamber par must be 2-3`);
  const ps = clone(lv); res.path.forEach(i => rotate(ps, i));
  assert.equal(traceLight(ps).solved, true, `${id} BFS path does not solve`);

  // the trivial scrambles: click every rotatable piece once / twice / three times
  const uniform = times => !!solved[enc(start.map((v, b) => (v + times) % base[b]))];
  if (uniform(1)) tally.clickOnce++;
  if (uniform(2)) tally.clickTwice++;
  if (uniform(3)) tally.clickThrice++;
  // and: click once every piece that a beam is touching at the start
  {
    const tr = traceLight(lv.pieces), lit = new Set(tr.segments.filter(s => s.mask && s.hit >= 0).map(s => s.hit));
    if (solved[enc(start.map((v, b) => (lit.has(idx[b]) ? (v + 1) % base[b] : v)))]) tally.clickLit++;
  }

  // offsets to every optimal goal
  const goals = [];
  for (let g = 0; g < c.total; g++) {
    if (!solved[g]) continue;
    const off = dec(g).map((v, b) => (v - start[b] + base[b]) % base[b]);
    if (off.reduce((a, v) => a + v, 0) === lv.par) goals.push({ g, off });
  }
  assert.ok(goals.length >= 1, `${id} no optimal goal`);
  const litAt = rots => {
    const w = clone(lv); idx.forEach((pi, b) => { w[pi].rot = rots[b]; });
    const tr = traceLight(w);
    return { tr, lit: new Set(tr.segments.filter(s => s.mask && s.hit >= 0).map(s => s.hit)) };
  };
  // critical: any other orientation of this piece breaks the solved circuit
  const critical = (g, b) => {
    const digit = Math.floor(g / c.stride[b]) % base[b];
    for (let o = 1; o < base[b]; o++) if (solved[g + (((digit + o) % base[b]) - digit) * c.stride[b]]) return false;
    return true;
  };
  const startView = litAt(start);
  const lockBits = tr => tr.receptors.reduce((a, r) => a + (r.got & 1) + (r.got >> 1 & 1) + (r.got >> 2 & 1), 0);
  let decoys = 0, spoilers = 0;
  for (const goal of goals) {
    const crit = idx.map((_, b) => critical(goal.g, b));
    assert.ok(goal.off.some((v, b) => v === 0 && crit[b]), `${id} needs a piece that is already correct and matters`);
    assert.ok(goal.off.some(v => v === 1), `${id} needs a piece exactly one click away`);
    if (base.includes(4)) assert.ok(goal.off.some((v, b) => base[b] === 4 && v >= 2), `${id} needs a combiner 2-3 clicks away`);
    const goalView = litAt(dec(goal.g));
    idx.forEach((pi, b) => {
      if (crit[b]) return;
      // Not critical, so it must be a real decoy: unlit in the solution, lit at the
      // start, and feeding light into a lock that its other orientation would not.
      assert.ok(!goalView.lit.has(pi), `${id} piece at (${lv.pieces[pi].x},${lv.pieces[pi].y}) is lit in the solution but does not matter`);
      assert.ok(startView.lit.has(pi), `${id} dead piece at (${lv.pieces[pi].x},${lv.pieces[pi].y}): never lit at the start`);
      const flipped = start.slice(); flipped[b] = (flipped[b] + 1) % base[b];
      assert.ok(lockBits(startView.tr) > lockBits(litAt(flipped).tr), `${id} decoy at (${lv.pieces[pi].x},${lv.pieces[pi].y}) does not touch any lock`);
    });
    decoys = crit.filter(v => !v).length;
    // spoiler: a splitter whose reflected copy must be thrown away (leaves the board or dies on an emitter/wall)
    spoilers = idx.filter((pi, b) => crit[b] && lv.pieces[pi].t === 'S' && goalView.tr.segments.some(s => s.mask && s.x0 === lv.pieces[pi].x && s.y0 === lv.pieces[pi].y && (s.hit < 0 || 'EW'.includes(lv.pieces[s.hit].t)))).length;
  }
  tally.decoys += decoys; tally.spoilers += spoilers;

  // every piece can be lit somewhere: nothing on the board is unreachable by light
  const everLit = new Set();
  for (let k = 0; k < c.total; k++) for (const i of litAt(dec(k)).lit) everLit.add(i);
  idx.forEach(pi => assert.ok(everLit.has(pi), `${id} piece ${pi} can never be lit`));

  // filters face across the beam they carry in the solved circuit
  {
    const tr = litAt(dec(goals[0].g)).tr;
    lv.pieces.forEach((p, i) => {
      if (p.t !== 'F') return;
      const seg = tr.segments.find(s => s.hit === i && s.mask);
      assert.ok(seg, `${id} filter at (${p.x},${p.y}) is unused`);
      assert.equal(!!p.h, seg.d === 1 || seg.d === 3, `${id} filter axis flag wrong`);
    });
  }

  // Hint / Auto-Solver: optimal from the start and from 120 random states, never stuck
  const tt = performance.now();
  lv._dist = null; distanceTable(lv);
  const tableMs = performance.now() - tt;
  slowestTable = Math.max(slowestTable, tableMs);
  const playHints = (ps2, limit = 80) => {
    let steps = 0;
    while (!traceLight(ps2).solved) { const i = hintMove(lv, ps2); if (i < 0 || ++steps > limit) return -1; rotate(ps2, i); }
    return steps;
  };
  assert.equal(playHints(clone(lv)), lv.par, `${id} hint is not optimal from the start`);
  for (let k = 0; k < 120; k++) {
    const rs = clone(lv);
    idx.forEach(i => { rs[i].rot = Math.floor(rnd() * ROT_STATES[rs[i].t]); });
    const want = distanceFrom(lv, rs);
    if (k < 12) assert.equal(bfsSolve(rs).path.length, want, `${id} BFS/table mismatch`);
    assert.equal(playHints(rs), want, `${id} hint not optimal from a scrambled state`);
    tally.scrambles++;
  }

  rows.push({
    chamber: n + 1, name: lv.name, pieces: idx.map(i => lv.pieces[i].t).join(''), states: c.total,
    solutions: countSolutions(lv.pieces).solutions, par: lv.par, offsets: goals.map(g => g.off.join('')).join('|'),
    decoys, spoilers, startLocks: `${startView.tr.litCount}/${startView.tr.total}`, clickOnce: uniform(1) ? 'SOLVES' : 'fails', tableMs: +tableMs.toFixed(1),
  });
});
console.table(rows);
assert.equal(tally.mismatch, 0, 'compiled solver disagrees with the renderer tracer');
assert.equal(tally.solvable, 18);
assert.equal(tally.clickOnce, 0, `${tally.clickOnce} chambers are solved by clicking every piece once`);
assert.equal(tally.clickTwice, 0);
assert.equal(tally.clickThrice, 0);
assert.equal(tally.clickLit, 0, 'a chamber is solved by clicking every lit piece once');
assert.equal(TOTAL_PAR, LEVELS.reduce((a, l) => a + l.par, 0));
const pars = LEVELS.map(l => l.par);
assert.ok(pars[17] === Math.max(...pars) && pars[0] === Math.min(...pars), 'difficulty should peak at the finale');
console.log(`solvable ${tally.solvable}/18 | stored par == BFS optimum 18/18 | total par ${TOTAL_PAR}`);
console.log(`click every piece once solves ${tally.clickOnce}/18 | twice ${tally.clickTwice}/18 | three times ${tally.clickThrice}/18 | every lit piece once ${tally.clickLit}/18`);
console.log(`decoy pieces ${tally.decoys}, spoiler splitters ${tally.spoilers}, dead pieces 0`);
console.log(`${tally.states} states: compiled solver == renderer tracer on all | ${tally.scrambles} random states: hint optimal, never stuck`);
console.log(`slowest hint table ${slowestTable.toFixed(1)} ms (built on first Hint, not at load)`);

// ---------------------------------------------------------------------------
// B. Session rules
// ---------------------------------------------------------------------------
section('B. SESSION RULES');
const memStore = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, raw: m }; };
const optimalPath = i => bfsSolve(LEVELS[i].pieces).path;
const solveClean = (g, i) => { g.load(i); let r; for (const pi of optimalPath(i)) r = g.rotate(pi); assert.ok(g.solved); return r.solve; };

// B1. Mash H through the whole game
{
  const g = new Foundry(memStore());
  let presses = 0, threeStars = 0;
  for (let i = 0; i < 18; i++) {
    g.load(i);
    while (!g.solved) { assert.ok(g.hint(), 'hint returned nothing'); presses++; assert.ok(presses < 2000); }
    const s = g.lastSolve;
    assert.equal(s.moves, LEVELS[i].par * (1 + HINT_PENALTY), `chamber ${i + 1}: each hint should cost ${1 + HINT_PENALTY} moves`);
    assert.ok(s.hinted && s.stars <= 2, `chamber ${i + 1}: hinted solve earned ${s.stars} stars`);
    if (g.bestFor(i).stars === 3) threeStars++;
  }
  assert.equal(threeStars, 0);
  assert.ok(g.starTotal() <= 36, `H-mash earned ${g.starTotal()} stars`);
  assert.equal(g.solvedCount(), 18);
  console.log(`H-mash: ${presses} presses, ${g.starTotal()}/54 stars, three-star chambers ${threeStars}/18 (cap is 36/54)`);
}
// B2. The cap survives Undo, Reset, leaving the chamber and a page reload
{
  const store = memStore(), g = new Foundry(store);
  g.load(8);
  g.hint(); assert.equal(g.moves, 1 + HINT_PENALTY);
  g.undo(); assert.equal(g.moves, HINT_PENALTY, 'undo must not refund the hint penalty');
  assert.ok(g.hinted);
  g.reset(); assert.equal(g.moves, 0); assert.ok(g.hinted, 'reset cleared the hint flag');
  g.load(3); g.load(8); assert.ok(g.hinted, 'leaving the chamber cleared the hint flag');
  const g2 = new Foundry(store); g2.load(8); assert.ok(g2.hinted, 'reload cleared the hint flag');
  for (const pi of optimalPath(8)) g2.rotate(pi);
  assert.equal(g2.moves, LEVELS[8].par); assert.equal(g2.lastSolve.stars, 2, 'peek, reset, replay at par must still be capped');
  assert.ok(!g2.hinted);
  // once the capped solve is banked, a clean replay earns the third star
  assert.equal(solveClean(g2, 8).stars, 3);
  assert.equal(g2.bestFor(8).stars, 3);
  console.log('hint, undo, reset, leave, reload, replay at par -> still 2 stars; a clean replay afterwards -> 3 stars');
}
// B3. starsFor
assert.equal(starsFor(5, 5), 3); assert.equal(starsFor(5, 5, true), 2); assert.equal(starsFor(6, 5), 2); assert.equal(starsFor(9, 5), 1); assert.equal(starsFor(9, 5, true), 1);

// B4. Skip to chamber 18, solve only that
{
  const g = new Foundry(memStore());
  const s = solveClean(g, 17);
  assert.equal(s.next, 'ending');
  const e = g.ending();
  assert.equal(e.kind, 'partial');
  assert.equal(e.kicker, 'CHAMBER 18 ALIGNED · 1/18 COMPLETE');
  assert.equal(e.button, 'NEXT UNSOLVED CHAMBER');
  assert.equal(e.nextLevel, 0);
  assert.ok(!/COMPLETE$/.test(e.title) && !/ALL 18/.test(e.kicker + e.title));
  console.log(`only chamber 18 solved -> "${e.kicker}" / "${e.title}" / [${e.button}] -> chamber ${e.nextLevel + 1}`);
  // B5. finish the rest in any order: the ending fires on the solve that completes the set
  const order = [3, 0, 16, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
  order.forEach((i, k) => {
    const sv = solveClean(g, i);
    assert.equal(sv.next, k === order.length - 1 ? 'ending' : 'advance', `chamber ${i + 1}`);
    if (k < order.length - 1) assert.equal(g.ending().kind, 'partial');
  });
  const done = g.ending();
  assert.equal(done.kind, 'complete'); assert.equal(done.kicker, 'ALL 18 CHAMBERS ALIGNED'); assert.equal(done.title, 'FOUNDRY COMPLETE');
  assert.equal(done.stars, 54); assert.equal(done.moves, TOTAL_PAR);
  console.log(`all 18 solved cleanly at par -> "${done.kicker}" / "${done.title}", ${done.stars}/54 stars, ${done.moves} moves`);
}
// B6. Auto-Solver demo never leaks into the player's progress
{
  const store = memStore(), g = new Foundry(store);
  solveClean(g, 0); solveClean(g, 1);
  g.load(2); g.rotate(interactiveIndices(g.pieces)[0]); // player is mid-chamber 3
  const before = { solved: g.solvedCount(), stars: g.starTotal(), raw: store.getItem(SAVE_KEY) };
  g.startDemo();
  let steps = 0;
  for (let i = 0; i < 18; i++) {
    assert.equal(g.level, i);
    while (!g.solved) { g.hint(); steps++; }
    assert.equal(g.lastSolve.moves, LEVELS[i].par, 'the demo should play at par with no penalty');
    if (i < 17) { assert.equal(g.lastSolve.next, 'advance'); g.load(i + 1); }
  }
  assert.equal(g.lastSolve.next, 'ending');
  assert.equal(g.solvedCount(), 18);                 // what the demo HUD shows while it runs
  const de = g.ending();
  assert.equal(de.kind, 'demo'); assert.ok(!/FOUNDRY COMPLETE|ALL 18/.test(de.kicker + de.title));
  assert.equal(store.getItem(SAVE_KEY), before.raw, 'the demo wrote to the save');
  assert.equal(g.stopDemo(), true);
  const leakedStars = g.starTotal() - before.stars, leakedSolved = g.solvedCount() - before.solved;
  assert.equal(leakedStars, 0); assert.equal(leakedSolved, 0);
  assert.equal(Object.keys(g.runBest).length, 0);
  assert.equal(g.level, 2, 'player should be back on their own chamber');
  assert.equal(g.moves, 0); assert.equal(g.solved, false);
  assert.deepEqual(g.pieces.map(p => p.rot), LEVELS[2].pieces.map(p => p.rot), 'board should be fresh after the demo');
  assert.equal(g.ending().kind, 'partial');
  for (let i = 2; i < 18; i++) assert.equal(g.bestFor(i), undefined);
  assert.equal(store.getItem(SAVE_KEY), before.raw);
  // stop in the middle of a demo chamber
  g.startDemo(); g.hint(); g.load(5); g.hint();
  g.stopDemo();
  assert.equal(g.solvedCount(), before.solved); assert.equal(g.starTotal(), before.stars); assert.equal(g.level, 2); assert.equal(g.moves, 0);
  console.log(`demo solved 18/18 in ${steps} moves; after stopDemo: leaked stars ${leakedStars}, leaked chambers ${leakedSolved}, save untouched, player back on chamber 3 with a fresh board`);
}
// B7. corrupt or hostile saves are ignored
{
  const s1 = memStore(); s1.setItem(SAVE_KEY, '{not json');
  assert.equal(new Foundry(s1).solvedCount(), 0);
  const s2 = memStore(); s2.setItem(SAVE_KEY, JSON.stringify({ best: { 0: { moves: 2, stars: 3 }, 1: { moves: 'x', stars: 9 }, 99: { moves: 1, stars: 3 } } }));
  assert.equal(new Foundry(s2).solvedCount(), 1);
  assert.equal(new Foundry(null).solvedCount(), 0);
}

// ---------------------------------------------------------------------------
// C. View geometry, with the real three.js camera and raycaster
// ---------------------------------------------------------------------------
section('C. VIEW');
const toWorld = (gx, gy) => [(gx - 3) * CELL, (gy - 3) * CELL];
function cameraFor(vp, sway) {
  const fit = fitBoard(vp);
  const cam = new THREE.PerspectiveCamera(fit.fov, vp.width / vp.height, 0.1, 140);
  cam.setViewOffset(vp.width, vp.height, fit.offsetX, fit.offsetY, vp.width, vp.height);
  cam.position.set(CAMERA.pos[0] + sway, CAMERA.pos[1], CAMERA.pos[2]);
  cam.lookAt(CAMERA.look[0], CAMERA.look[1], CAMERA.look[2]);
  cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  return { cam, fit };
}
const toScreen = (cam, vp, x, y, z) => { const v = new THREE.Vector3(x, y, z).project(cam); return [(v.x + 1) / 2 * vp.width, (1 - v.y) / 2 * vp.height]; };

// HUD insets in CSS px. These are the bar sizes measured in headless Chrome
// (tools/browser-check.mjs measures them live and repeats this check in the page).
const VIEWPORTS = [
  { name: '1280x720 desktop', width: 1280, height: 720, top: 103, bottom: 73 },
  { name: '1024x768 desktop', width: 1024, height: 768, top: 103, bottom: 73 },
  { name: '1920x1080 desktop', width: 1920, height: 1080, top: 103, bottom: 73 },
  { name: '844x390 phone landscape', width: 844, height: 390, left: 180, right: 96 },
  { name: '667x375 phone landscape', width: 667, height: 375, left: 180, right: 96 },
  { name: '390x844 phone portrait', width: 390, height: 844, top: 118, bottom: 52 },
  { name: '820x1180 tablet portrait', width: 820, height: 1180, top: 78, bottom: 37 },
];
const viewRows = [];
for (const vp of VIEWPORTS) {
  const safe = { l: vp.left || 0, r: vp.width - (vp.right || 0), t: vp.top || 0, b: vp.height - (vp.bottom || 0) };
  let minGap = Infinity, row6Bottom = 0;
  for (const sway of [-CAMERA.sway, -0.35, 0, 0.35, CAMERA.sway]) {
    const { cam } = cameraFor(vp, sway);
    const pts = BOARD_BOUNDS.slice();
    // every cell of the grid, from the base to the top of the tallest label, including row 6
    for (let gx = 0; gx < 7; gx++) for (let gy = 0; gy < 7; gy++) {
      const [wx, wz] = toWorld(gx, gy);
      for (const [dx, y] of [[-0.65, 0], [0.65, 0], [-0.6, 1.25], [0.6, 1.25], [-0.4, 2.04], [0.4, 2.04]]) pts.push([wx + dx, y, wz]);
    }
    for (const [x, y, z] of pts) {
      const [sx, sy] = toScreen(cam, vp, x, y, z);
      minGap = Math.min(minGap, sx - safe.l, safe.r - sx, sy - safe.t, safe.b - sy);
    }
    for (let gx = 0; gx < 7; gx++) { const [wx, wz] = toWorld(gx, 6); row6Bottom = Math.max(row6Bottom, toScreen(cam, vp, wx, 0, wz + 0.65)[1]); }
  }
  assert.ok(minGap >= 0, `${vp.name}: the board reaches ${(-minGap).toFixed(1)} px under the HUD`);
  viewRows.push({ viewport: vp.name, hudFreeArea: `${safe.r - safe.l}x${safe.b - safe.t}`, row6BottomPx: +row6Bottom.toFixed(1), hudEdgePx: safe.b, clearancePx: +minGap.toFixed(1) });
}
console.table(viewRows);
console.log('board (all 49 cells, labels, frame) stays inside the HUD-free area on every viewport, across the whole camera sway');

// Picking: a click on a piece must select that piece, even with another one directly in front of it
function pickStats(hit) {
  const geo = new THREE.CylinderGeometry(hit.radius, hit.radius, hit.height, 12);
  const mat = new THREE.MeshBasicMaterial();
  const ray = new THREE.Raycaster();
  const vp = VIEWPORTS[0];
  let clicks = 0, wrong = 0, blockedPairs = 0;
  LEVELS.forEach(lv => {
    const idx = interactiveIndices(lv.pieces);
    const scene = new THREE.Scene(), meshes = [];
    idx.forEach(pi => {
      const [wx, wz] = toWorld(lv.pieces[pi].x, lv.pieces[pi].y);
      const m = new THREE.Mesh(geo, mat); m.position.set(wx, hit.y, wz); m.userData.pi = pi; scene.add(m); meshes.push(m);
    });
    scene.updateMatrixWorld(true);
    for (const sway of [-CAMERA.sway, 0, CAMERA.sway]) {
      const { cam } = cameraFor(vp, sway);
      for (const pi of idx) {
        const p = lv.pieces[pi], [wx, wz] = toWorld(p.x, p.y);
        const inFront = idx.some(q => lv.pieces[q].x === p.x && lv.pieces[q].y === p.y + 1);
        if (inFront && sway === 0) blockedPairs++;
        // aim at the brass base and at the centre of the plate
        for (const y of [0.1, 0.3, 0.58]) {
          const v = new THREE.Vector3(wx, y, wz).project(cam);
          ray.setFromCamera(new THREE.Vector2(v.x, v.y), cam);
          const hits = ray.intersectObjects(meshes, false);
          clicks++;
          if (!hits.length || hits[0].object.userData.pi !== pi) wrong++;
        }
      }
    }
  });
  return { clicks, wrong, blockedPairs };
}
const oldPick = pickStats({ radius: 0.78, height: 1.3, y: 0.6 });
const newPick = pickStats(HIT);
assert.equal(HIT.height, 0.68);
assert.equal(newPick.wrong, 0, `${newPick.wrong} clicks land on the wrong piece`);
console.log(`picking, ${newPick.clicks} aimed clicks over 18 chambers (${newPick.blockedPairs} pieces have another directly in front): old 1.3-high cylinder mis-picks ${oldPick.wrong}, new ${HIT.height}-high cylinder mis-picks ${newPick.wrong}`);

// ---------------------------------------------------------------------------
// D. Page checks
// ---------------------------------------------------------------------------
section('D. PAGE');
const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
const script = html.slice(html.indexOf('<script type="module">'));
assert.ok(!/window\.__prism|__prism/.test(html), 'debug hook still present');
assert.ok(!/\.roundRect\(/.test(script), 'CanvasRenderingContext2D.roundRect still used');
assert.ok(/function roundRectPath\(/.test(script));
assert.ok(/<link rel="icon"[^>]+data:image\/svg\+xml/.test(html), 'inline SVG favicon missing');
assert.ok(!/solveLevel|bfsSolve|distanceTable\(/.test(script), 'the page still solves chambers at load');
assert.ok(!/'Inter'/.test(html), "font stack still names 'Inter', which is never loaded");
assert.ok(/@media \(max-width:900px\),\(max-height:520px\)/.test(html), 'compact HUD breakpoint missing');
assert.ok(/game\.stopDemo\(\)/.test(script) && /game\.ending\(\)/.test(script) && /game\.hint\(\)/.test(script), 'page must use the Foundry rules');
// module load: importing optics.js must not run a solver
{
  const src = readFileSync(fileURLToPath(new URL('../optics.js', import.meta.url)), 'utf8');
  const top = src.replace(/export function [\s\S]*?\n}\n/g, '').replace(/function [\s\S]*?\n}\n/g, '');
  assert.ok(!/bfsSolve\(|distanceTable\(|solveLevel\(/.test(top), 'optics.js runs a solver at import');
  const tImport = performance.now();
  await import('../optics.js?fresh=' + Date.now());
  const importMs = performance.now() - tImport;
  assert.ok(importMs < 15, `optics.js import took ${importMs.toFixed(1)} ms`);
  console.log(`optics.js fresh import (all load-time chamber work): ${importMs.toFixed(2)} ms, 0 BFS solves at load (was 18 solves, about 300 ms)`);
}
console.log('no debug hook, no roundRect, inline SVG favicon, system font stack, compact breakpoint present');

console.log(`\nPASS: all PRISM FOUNDRY checks in ${(performance.now() - t0).toFixed(0)} ms`);
