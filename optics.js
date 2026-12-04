// PRISM FOUNDRY — additive RGB optics engine, chamber data and BFS solver.
// Pure logic: no DOM, no three.js. Shared by game.js, index.html and the Node verifier.

// Grid directions: 0=N (y-1), 1=E (x+1), 2=S (y+1), 3=W (x-1)
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const GRID = 7;

// 3-bit RGB colour masks. Beams that meet are OR-ed together (additive light).
export const COLORS = {
  1: { css: '#ff3b5c', hex: 0xff3b5c, tag: 'R', name: 'Red' },
  2: { css: '#2ee67a', hex: 0x2ee67a, tag: 'G', name: 'Green' },
  4: { css: '#3aa8ff', hex: 0x3aa8ff, tag: 'B', name: 'Blue' },
  3: { css: '#ffd93b', hex: 0xffd93b, tag: 'Y', name: 'Yellow' },
  5: { css: '#ff47e8', hex: 0xff47e8, tag: 'M', name: 'Magenta' },
  6: { css: '#26f7ff', hex: 0x26f7ff, tag: 'C', name: 'Cyan' },
  7: { css: '#ffffff', hex: 0xffffff, tag: 'W', name: 'White' },
};

// Number of orientations per interactive piece. Each click advances one step.
//   M mirror      : '/' or '\'  (90° flip)
//   S splitter    : '/' or '\'  (50/50: passes straight AND reflects)
//   D dichroic    : '/' or '\'  (passes its `pass` primaries straight, reflects the rest)
//   C combiner    : output face N/E/S/W (ORs every beam that enters, emits the mix)
// Fixed pieces: E emitter, R receptor, F colour filter (beam & mask), W obstacle.
export const ROT_STATES = { M: 2, S: 2, D: 2, C: 4 };

export const reflectDir = (d, rot) => (rot === 0 ? [1, 0, 3, 2] : [3, 2, 1, 0])[d];

// ---------------------------------------------------------------------------
// 18 handcrafted chambers. `rot` values are the scrambled start state.
//
// Scramble rules (enforced by tools/verify-chambers.mjs):
//   - Offsets are mixed. Every chamber has at least one piece that is already
//     correct (and breaks the circuit if touched), at least one piece exactly
//     one click away, and, where combiners exist, a combiner two or three
//     clicks away. Mirrors, splitters and dichroics have only two orientations,
//     so they can only ever be 0 or 1 click off.
//   - Clicking every piece once (or twice, or three times) never solves a chamber.
//   - Chambers 5, 7, 8, 10, 12 and 15 carry a decoy mirror: the misrouted start
//     beam lands on it and it feeds wrong light into a lock, but it is not part
//     of the solution. Chambers 11, 13, 14 and 16 carry a spoiler splitter that
//     sits on a live beam and pollutes a lock in one of its two orientations.
//   - No piece is dead: every rotatable piece is either critical to the
//     solution or a decoy that is lit at the start.
//
// `par` is the exact BFS optimum, precomputed here so the page never solves a
// chamber at load. The verifier recomputes every par and fails on a mismatch.
// F(x, y, colour, true) marks a filter whose beam runs east-west.
// ---------------------------------------------------------------------------
const E = (x, y, dir, c) => ({ t: 'E', x, y, dir, c });
const R = (x, y, c) => ({ t: 'R', x, y, c });
const M = (x, y, rot) => ({ t: 'M', x, y, rot });
const S = (x, y, rot) => ({ t: 'S', x, y, rot });
const D = (x, y, rot, pass) => ({ t: 'D', x, y, rot, pass });
const C = (x, y, rot) => ({ t: 'C', x, y, rot });
const F = (x, y, c, h = false) => ({ t: 'F', x, y, c, h });
const W = (x, y) => ({ t: 'W', x, y });

export const LEVELS = [
  { name: 'FIRST REFLECTION', par: 2, tip: 'Click a brass mirror to flip it 90°. Guide the red beam into the red lock. One mirror is already set: leave it alone.',
    pieces: [E(0, 5, 1, 1), M(2, 5, 1), M(2, 1, 0), M(5, 1, 0), R(5, 4, 1), W(4, 4), W(0, 2)] },
  { name: 'TWIN HARMONIC', par: 2, tip: 'Quartz splitters pass the beam straight AND reflect a copy. A lock lit by the wrong route may have to go dark first.',
    pieces: [E(0, 3, 1, 2), S(3, 3, 0), M(3, 0, 0), M(5, 3, 1), R(5, 0, 2), R(0, 0, 2), W(5, 5)] },
  { name: 'RUBY FILTER', par: 3, tip: 'Fixed filters subtract light: white through a red filter leaves only red.',
    pieces: [E(0, 6, 1, 7), M(3, 6, 1), F(3, 4, 1), M(3, 1, 1), M(6, 1, 1), M(6, 4, 1), R(4, 4, 1), W(5, 3), W(1, 2)] },
  { name: 'AMBER CONFLUENCE', par: 4, tip: 'Combiner prisms add every beam that enters and fire the mix out of their arrow face. Red + Green = Yellow.',
    pieces: [E(0, 1, 1, 1), E(0, 5, 1, 2), M(3, 1, 0), M(3, 5, 0), C(3, 3, 2), R(6, 3, 3), W(5, 1), W(5, 5)] },
  { name: 'MAGENTA SPLIT', par: 4, tip: 'Red + Blue = Magenta. Stray blue spoils the red lock: fix the cause, not the mirror the stray beam lands on.',
    pieces: [E(0, 2, 1, 1), E(5, 0, 2, 4), S(2, 2, 1), M(5, 5, 1), C(2, 5, 0), M(6, 5, 0), R(6, 2, 1), R(0, 5, 5), W(4, 3)] },
  { name: 'CYAN CROSSING', par: 4, tip: 'Beams cross without interfering. Green feeds two mixes at once.',
    pieces: [E(0, 3, 1, 2), E(0, 1, 1, 1), E(4, 6, 0, 4), S(2, 3, 1), C(2, 1, 2), C(4, 3, 0), R(6, 1, 3), R(4, 0, 6), W(6, 5), W(1, 5)] },
  { name: 'DICHROIC GATE', par: 3, tip: 'Dichroic crystals pass their tagged primary and reflect the rest of the spectrum. An almost-right lock is still wrong.',
    pieces: [E(0, 3, 1, 7), D(3, 3, 1, 1), M(5, 3, 0), D(3, 1, 0, 2), M(1, 1, 1), M(3, 5, 0), R(5, 0, 1), R(3, 0, 2), R(1, 5, 4), W(5, 5)] },
  { name: 'SPECTRAL SORTER', par: 5, tip: 'Mix magenta, split it, then filter one copy back down to pure red.',
    pieces: [E(0, 0, 2, 1), E(6, 4, 3, 4), M(0, 3, 1), M(2, 4, 0), C(2, 3, 2), S(3, 3, 0), M(2, 6, 1), F(3, 5, 1), R(6, 3, 5), R(3, 6, 1), W(5, 1)] },
  { name: 'OVEREXPOSURE', par: 5, tip: 'Too much light is also wrong: a yellow lock rejects white. Keep blue out of the mix.',
    pieces: [E(0, 1, 1, 1), E(0, 3, 1, 2), E(0, 5, 1, 4), M(4, 1, 0), M(4, 5, 1), C(4, 3, 2), M(5, 3, 1), R(5, 0, 3), R(4, 6, 4), W(2, 0)] },
  { name: 'RECOMBINATION', par: 5, tip: 'Take white apart with dichroics, then put red and green back together.',
    pieces: [E(0, 3, 1, 7), D(2, 3, 0, 1), D(2, 5, 0, 4), M(5, 5, 0), C(5, 3, 1), M(2, 0, 0), R(2, 6, 4), R(5, 0, 3), W(4, 1), W(0, 6)] },
  { name: 'MAGENTA MIRRORWORK', par: 6, tip: 'A splitter at a crossing leaks a copy of both beams. Watch where every copy goes.',
    pieces: [E(0, 2, 1, 1), E(5, 0, 2, 4), S(3, 2, 0), S(5, 4, 1), C(3, 4, 3), M(3, 5, 0), S(5, 2, 1), R(6, 2, 1), R(5, 6, 4), R(0, 5, 5), W(1, 0)] },
  { name: 'TRICHROME PRISM', par: 7, tip: 'Chain two combiners: Red + Green, then + Blue = White.',
    pieces: [E(0, 0, 1, 1), E(0, 2, 1, 2), E(6, 4, 3, 4), M(2, 0, 0), C(2, 2, 0), S(2, 3, 0), C(2, 4, 3), M(2, 5, 0), M(0, 4, 1), R(0, 3, 3), R(6, 5, 7), W(4, 1)] },
  { name: 'DICHROIC LOOM', par: 6, tip: 'Unweave white into three primaries, then weave red and blue into magenta.',
    pieces: [E(0, 1, 1, 7), D(2, 1, 0, 2), D(2, 3, 1, 1), S(4, 3, 0), S(2, 5, 0), C(4, 5, 2), S(4, 1, 0), R(6, 1, 2), R(2, 6, 1), R(6, 3, 4), R(6, 5, 5), W(0, 5)] },
  { name: 'CROSSED CIRCUIT', par: 9, tip: 'Two circuits share one green source and cross twice. Route both.',
    pieces: [E(3, 6, 0, 2), E(1, 6, 0, 1), E(5, 6, 0, 4), S(3, 4, 0), S(3, 2, 1), M(1, 2, 0), M(0, 2, 0), C(0, 4, 3), M(5, 1, 0), M(6, 1, 0), C(6, 2, 0), S(5, 4, 0), R(0, 6, 3), R(6, 6, 6), R(3, 0, 2), W(1, 0), W(5, 0)] },
  { name: 'PRISMATIC LATTICE', par: 8, tip: 'Split yellow into red and green, then dress each with blue.',
    pieces: [E(0, 3, 1, 3), E(4, 6, 0, 4), D(2, 3, 1, 1), M(2, 1, 1), S(4, 4, 1), M(5, 4, 0), C(5, 3, 3), C(4, 1, 1), M(6, 1, 1), R(6, 3, 5), R(4, 0, 6), W(0, 0), W(6, 6)] },
  { name: 'SUBTRACTIVE VAULT', par: 7, tip: 'Cyan + Magenta = White. Filters carve primaries back out of mixed light.',
    pieces: [E(0, 0, 2, 6), M(0, 2, 0), E(4, 6, 0, 5), S(2, 2, 0), C(4, 2, 2), F(2, 4, 2), M(2, 5, 1), S(4, 4, 1), F(5, 4, 1, true), S(1, 2, 0), R(6, 2, 7), R(1, 5, 2), R(6, 4, 1), W(1, 0), W(6, 0)] },
  { name: 'SPECTRAL ORRERY', par: 10, tip: 'Every primary, every pair. Six locks orbit three emitters.',
    pieces: [E(0, 1, 1, 1), E(0, 5, 1, 4), E(6, 3, 3, 2), S(1, 1, 0), S(2, 1, 0), S(1, 5, 0), S(2, 5, 1), S(5, 3, 1), S(4, 3, 0), C(4, 1, 2), C(5, 5, 0), C(1, 3, 0), R(2, 0, 1), R(2, 6, 4), R(3, 3, 2), R(4, 0, 3), R(5, 6, 6), R(0, 3, 5), W(6, 0)] },
  { name: 'GRAND FOUNDRY CORE', par: 12, tip: 'The finale. Forge Yellow, Cyan and Magenta, then all three primaries meet as White Light.',
    pieces: [E(0, 0, 1, 1), E(6, 0, 3, 2), E(3, 6, 0, 4), S(1, 0, 0), S(5, 0, 0), C(3, 0, 0), S(3, 1, 0), S(3, 5, 0), M(1, 5, 0), S(3, 4, 0), C(3, 3, 2), C(5, 4, 1), C(1, 3, 0), R(6, 1, 3), R(6, 3, 7), R(6, 4, 6), R(0, 3, 5), W(2, 2), W(4, 5)] },
];
export const TOTAL_PAR = LEVELS.reduce((a, l) => a + l.par, 0);

// ---------------------------------------------------------------------------
// Additive tracer. Light only ever gains bits, so a monotone worklist reaches a
// fixed point (loops through combiners cannot run forever).
// Returns segments (each with the final OR-ed colour of the light it carries)
// and the exact RGB mask arriving at every receptor.
// ---------------------------------------------------------------------------
export function traceLight(pieces) {
  const at = new Map();
  pieces.forEach((p, i) => at.set(p.x + ',' + p.y, i));
  const inMask = pieces.map(() => [0, 0, 0, 0]);
  const outMask = pieces.map(() => 0);
  const segs = new Map();
  const segList = [];
  const queue = [];

  const emit = (x, y, d, mask, depth) => {
    if (!mask) return;
    const k = x + ',' + y + ',' + d;
    let seg = segs.get(k);
    if (!seg) {
      const [dx, dy] = DIRS[d];
      let hit = -1, ex = x, ey = y;
      for (let s = 1; s <= GRID; s++) {
        const nx = x + dx * s, ny = y + dy * s;
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) { ex = nx - dx * 0.55; ey = ny - dy * 0.55; break; }
        ex = nx; ey = ny;
        const h = at.get(nx + ',' + ny);
        if (h !== undefined) { hit = h; break; }
      }
      seg = { x0: x, y0: y, x1: ex, y1: ey, d, mask: 0, depth, hit };
      segs.set(k, seg); segList.push(seg);
    }
    const nb = mask & ~seg.mask;
    if (!nb) return;
    seg.mask |= nb;
    queue.push([seg, nb]);
  };

  pieces.forEach(p => { if (p.t === 'E') emit(p.x, p.y, p.dir, p.c, 0); });

  let guard = 0;
  while (queue.length && guard++ < 10000) {
    const [seg, bits] = queue.shift();
    if (seg.hit < 0) continue;
    const i = seg.hit, p = pieces[i], d = seg.d;
    const nb = bits & ~inMask[i][d];
    if (!nb) continue;
    inMask[i][d] |= nb;
    const dep = seg.depth + 1;
    switch (p.t) {
      case 'M': emit(p.x, p.y, reflectDir(d, p.rot), nb, dep); break;
      case 'S': emit(p.x, p.y, reflectDir(d, p.rot), nb, dep); emit(p.x, p.y, d, nb, dep); break;
      case 'D': emit(p.x, p.y, d, nb & p.pass, dep); emit(p.x, p.y, reflectDir(d, p.rot), nb & ~p.pass & 7, dep); break;
      case 'F': emit(p.x, p.y, d, nb & p.c, dep); break;
      case 'C': {
        const total = inMask[i][0] | inMask[i][1] | inMask[i][2] | inMask[i][3];
        const fresh = total & ~outMask[i];
        outMask[i] |= fresh;
        emit(p.x, p.y, p.rot, fresh, dep);
        break;
      }
      default: break; // R, W, E absorb
    }
  }

  const receptors = [];
  pieces.forEach((p, i) => {
    if (p.t !== 'R') return;
    const got = inMask[i][0] | inMask[i][1] | inMask[i][2] | inMask[i][3];
    receptors.push({ i, got, want: p.c, lit: got === p.c });
  });
  const litCount = receptors.filter(r => r.lit).length;
  return { segments: segList, receptors, litCount, total: receptors.length, solved: receptors.length > 0 && litCount === receptors.length };
}

// ---------------------------------------------------------------------------
// Compiled solver core. traceLight() above builds segment objects for the
// renderer; the solver only needs "is this state solved?", so it runs the same
// additive rules over typed arrays with no allocation per state (about 15x
// faster). The verifier checks both against each other on every state.
// ---------------------------------------------------------------------------
const REFLECT = [[1, 0, 3, 2], [3, 2, 1, 0]];
const T_MIRROR = 2, T_SPLIT = 3, T_DICHROIC = 4, T_COMBINER = 5, T_FILTER = 6;
const TYPE_CODE = { E: 0, R: 1, M: T_MIRROR, S: T_SPLIT, D: T_DICHROIC, C: T_COMBINER, F: T_FILTER, W: 7 };

export function interactiveIndices(pieces) {
  return pieces.map((p, i) => (ROT_STATES[p.t] ? i : -1)).filter(i => i >= 0);
}

export function compileChamber(pieces) {
  const n = pieces.length;
  const at = new Int16Array(GRID * GRID).fill(-1);
  pieces.forEach((p, i) => { at[p.y * GRID + p.x] = i; });
  // Pieces never move, so "what does light leaving piece i in direction d hit?" is static.
  const next = new Int16Array(n * 4).fill(-1);
  pieces.forEach((p, i) => {
    for (let d = 0; d < 4; d++) {
      const [dx, dy] = DIRS[d];
      for (let s = 1; s <= GRID; s++) {
        const nx = p.x + dx * s, ny = p.y + dy * s;
        if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) break;
        const h = at[ny * GRID + nx];
        if (h >= 0) { next[i * 4 + d] = h; break; }
      }
    }
  });
  const idx = interactiveIndices(pieces);
  const base = idx.map(i => ROT_STATES[pieces[i].t]);
  const stride = []; let total = 1;
  base.forEach((b, k) => { stride[k] = total; total *= b; });
  const emitters = [], receptors = [];
  pieces.forEach((p, i) => { if (p.t === 'E') emitters.push(i, p.dir); else if (p.t === 'R') receptors.push(i); });
  return {
    n, next, idx, base, stride, total, emitters, receptors,
    type: Int8Array.from(pieces, p => TYPE_CODE[p.t]),
    arg: Uint8Array.from(pieces, p => (p.t === 'D' ? p.pass : (p.t === 'E' || p.t === 'R' || p.t === 'F') ? p.c : 0)),
    rot: Uint8Array.from(pieces, p => p.rot || 0),
    inMask: new Uint8Array(n * 4), out: new Uint8Array(n), stack: new Int32Array(n * 16 + 8),
  };
}

// Loads state number k (mixed-radix over the interactive pieces) into c.rot.
export function setState(c, k) {
  for (let b = 0; b < c.idx.length; b++) c.rot[c.idx[b]] = Math.floor(k / c.stride[b]) % c.base[b];
}
export function stateOf(c, pieces) {
  let k = 0;
  for (let b = 0; b < c.idx.length; b++) k += pieces[c.idx[b]].rot * c.stride[b];
  return k;
}

export function isSolvedFast(c) {
  const { next, type, arg, rot, inMask, out, stack } = c;
  inMask.fill(0); out.fill(0);
  let sp = 0;
  const emit = (i, d, m) => {
    if (!m) return;
    const j = next[i * 4 + d];
    if (j < 0) return;
    const k = j * 4 + d, nb = m & ~inMask[k];
    if (!nb) return;
    inMask[k] |= nb; stack[sp++] = (k << 3) | nb;
  };
  for (let e = 0; e < c.emitters.length; e += 2) emit(c.emitters[e], c.emitters[e + 1], arg[c.emitters[e]]);
  while (sp) {
    const v = stack[--sp], nb = v & 7, k = v >> 3, i = k >> 2, d = k & 3;
    switch (type[i]) {
      case T_MIRROR: emit(i, REFLECT[rot[i]][d], nb); break;
      case T_SPLIT: emit(i, REFLECT[rot[i]][d], nb); emit(i, d, nb); break;
      case T_DICHROIC: emit(i, d, nb & arg[i]); emit(i, REFLECT[rot[i]][d], nb & ~arg[i] & 7); break;
      case T_FILTER: emit(i, d, nb & arg[i]); break;
      case T_COMBINER: {
        const b = i * 4, fresh = (inMask[b] | inMask[b + 1] | inMask[b + 2] | inMask[b + 3]) & ~out[i];
        out[i] |= fresh; emit(i, rot[i], fresh);
        break;
      }
      default: break; // R, W, E absorb
    }
  }
  if (!c.receptors.length) return false;
  for (const r of c.receptors) {
    const b = r * 4;
    if ((inMask[b] | inMask[b + 1] | inMask[b + 2] | inMask[b + 3]) !== arg[r]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Forward BFS over every orientation of every interactive piece.
// One move = one click (advance a piece one orientation step).
// Returns the shortest click sequence from `startRots` to any solved state.
// Used by the verifier; the page itself never runs it.
// ---------------------------------------------------------------------------
export function bfsSolve(pieces, startRots) {
  const c = compileChamber(pieces);
  const { idx, base, stride } = c;
  const start = startRots || idx.map(i => pieces[i].rot);
  const startK = start.reduce((a, v, b) => a + v * stride[b], 0);
  const decode = k => idx.map((_, b) => Math.floor(k / stride[b]) % base[b]);
  const solvedAt = k => { setState(c, k); return isSolvedFast(c); };
  const prev = new Map([[startK, null]]);
  let frontier = [startK], goal = solvedAt(startK) ? startK : null, states = 1;
  while (goal === null && frontier.length) {
    const nextFrontier = [];
    for (const k of frontier) {
      for (let b = 0; b < idx.length && goal === null; b++) {
        const digit = Math.floor(k / stride[b]) % base[b];
        const nk = k + (((digit + 1) % base[b]) - digit) * stride[b];
        if (prev.has(nk)) continue;
        prev.set(nk, [k, idx[b]]); states++;
        if (solvedAt(nk)) goal = nk; else nextFrontier.push(nk);
      }
      if (goal !== null) break;
    }
    frontier = nextFrontier;
  }
  if (goal === null) return null;
  const path = [];
  for (let k = goal; prev.get(k); k = prev.get(k)[0]) path.unshift(prev.get(k)[1]);
  return { path, goalRots: decode(goal), explored: states, space: c.total };
}

// Counts every solving configuration (used by the verifier for reporting).
export function countSolutions(pieces) {
  const c = compileChamber(pieces);
  let n = 0;
  for (let k = 0; k < c.total; k++) { setState(c, k); if (isSolvedFast(c)) n++; }
  return { solutions: n, space: c.total };
}

// 3 stars at par, 2 stars within a small margin, 1 star otherwise.
// A chamber solved with any Hint is capped at 2 stars.
export const HINT_PENALTY = 2;   // extra moves charged per Hint, on top of the move it plays
export const HINT_STAR_CAP = 2;
export function starsFor(moves, par, usedHint = false) {
  const stars = moves <= par ? 3 : moves <= par + Math.max(2, Math.ceil(par * 0.5)) ? 2 : 1;
  return usedHint ? Math.min(stars, HINT_STAR_CAP) : stars;
}

// ---------------------------------------------------------------------------
// Exact distance-to-solution table (reverse BFS from every solved state).
// Built lazily, the first time Hint or the Auto-Solver needs a chamber, then
// cached on the level. Afterwards a hint is an O(pieces) lookup that returns an
// optimal move from ANY state the player can reach.
// ---------------------------------------------------------------------------
export function distanceTable(lv) {
  if (lv._dist) return lv._dist;
  const c = compileChamber(lv.pieces);
  const { idx, base, stride, total } = c;
  const dist = new Int16Array(total).fill(-1);
  let frontier = [];
  for (let k = 0; k < total; k++) {
    setState(c, k);
    if (isSolvedFast(c)) { dist[k] = 0; frontier.push(k); }
  }
  for (let d = 1; frontier.length; d++) {
    const nextFrontier = [];
    for (const k of frontier) {
      for (let b = 0; b < idx.length; b++) {
        const digit = Math.floor(k / stride[b]) % base[b];
        const pk = k + (((digit - 1 + base[b]) % base[b]) - digit) * stride[b]; // state one click before
        if (dist[pk] < 0) { dist[pk] = d; nextFrontier.push(pk); }
      }
    }
    frontier = nextFrontier;
  }
  lv._dist = { idx, base, stride, dist };
  return lv._dist;
}

// Returns the piece index of an optimal next click, or -1 if already solved.
export function hintMove(lv, pieces) {
  const { idx, base, stride, dist } = distanceTable(lv);
  let k = 0;
  idx.forEach((pi, b) => { k += pieces[pi].rot * stride[b]; });
  const here = dist[k];
  if (here <= 0) return -1;
  for (let b = 0; b < idx.length; b++) {
    const digit = pieces[idx[b]].rot;
    const nk = k + (((digit + 1) % base[b]) - digit) * stride[b];
    if (dist[nk] === here - 1) return idx[b];
  }
  return -1;
}

export function distanceFrom(lv, pieces) {
  const { idx, stride, dist } = distanceTable(lv);
  let k = 0;
  idx.forEach((pi, b) => { k += pieces[pi].rot * stride[b]; });
  return dist[k];
}
