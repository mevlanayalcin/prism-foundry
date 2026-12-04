// Verifies every PRISM FOUNDRY chamber with the same engine the game ships.
// Run: node tools/verify-chambers.mjs
import assert from 'node:assert/strict';
import { LEVELS, ROT_STATES, traceLight, bfsSolve, solveLevel, countSolutions, interactiveIndices, hintMove, distanceFrom } from '../optics.js';

const clone = lv => lv.pieces.map(p => ({ ...p }));
const rotate = (ps, i) => { ps[i].rot = (ps[i].rot + 1) % ROT_STATES[ps[i].t]; };

// Plays the in-game Hint button repeatedly (the Auto-Solver does exactly this).
function playHints(lv, ps, limit = 64) {
  let steps = 0;
  while (!traceLight(ps).solved) {
    const i = hintMove(lv, ps);
    if (i < 0) return { stuck: true, steps };
    rotate(ps, i);
    if (++steps > limit) return { stuck: true, steps };
  }
  return { stuck: false, steps };
}

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

const rows = [];
let totalPar = 0, scrambles = 0;
const t0 = Date.now();
LEVELS.forEach((lv, n) => {
  const id = `#${n + 1} ${lv.name}`;
  assert.equal(solveLevel(lv), true, `${id} unsolvable`);
  assert.ok(lv.par >= 2, `${id} par ${lv.par} < 2`);
  if (n < 3) assert.ok(lv.par >= 2 && lv.par <= 3, `${id} early chamber par must be 2-3`);
  assert.equal(traceLight(lv.pieces).solved, false, `${id} starts solved`);
  assert.ok(lv.pieces.every(p => !('sol' in p) || typeof p.sol === 'number'), `${id} bad sol`);
  // no two pieces share a cell
  const cells = new Set(lv.pieces.map(p => p.x + ',' + p.y));
  assert.equal(cells.size, lv.pieces.length, `${id} overlapping pieces`);
  // the stored shortest path really solves it
  const ps = clone(lv); lv.sol.forEach(i => rotate(ps, i));
  assert.equal(traceLight(ps).solved, true, `${id} sol does not solve`);
  // Hint / Auto-Solver from the start state
  const h = playHints(lv, clone(lv));
  assert.equal(h.stuck, false, `${id} hint stuck`);
  assert.equal(h.steps, lv.par, `${id} hint took ${h.steps} != par ${lv.par}`);
  // Hint from 120 random player states must always finish (no dead ends anywhere)
  const idx = interactiveIndices(lv.pieces);
  for (let k = 0; k < 120; k++) {
    const rs = clone(lv);
    idx.forEach(i => { rs[i].rot = Math.floor(rnd() * ROT_STATES[rs[i].t]); });
    const want = distanceFrom(lv, rs);
    // independent cross-check: forward BFS agrees with the distance table
    if (k < 12) assert.equal(bfsSolve(rs).path.length, want, `${id} BFS/table mismatch`);
    const r = playHints(lv, rs);
    assert.equal(r.stuck, false, `${id} hint stuck from scrambled state`);
    assert.equal(r.steps, want, `${id} hint not optimal from scrambled state`);
    scrambles++;
  }
  const cs = countSolutions(lv.pieces);
  const types = [...new Set(lv.pieces.map(p => p.t))].sort().join('');
  const mixes = [...new Set(lv.pieces.filter(p => p.t === 'R').map(p => p.c))].sort().join(',');
  totalPar += lv.par;
  rows.push({ chamber: n + 1, name: lv.name, pieces: types, receptorMasks: mixes, states: cs.space, solutions: cs.solutions, par: lv.par, hintSteps: h.steps });
});
console.table(rows);
console.log(`PASS: ${LEVELS.length}/${LEVELS.length} chambers solvable, par >= 2, none pre-solved, ` +
  `Hint/Auto-Solver solve all ${LEVELS.length} in exactly par, ${scrambles} scrambled states never dead-end (hint optimal from each). ` +
  `Total par ${totalPar}. ${Date.now() - t0} ms`);
