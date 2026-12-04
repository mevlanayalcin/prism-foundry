// PRISM FOUNDRY — session rules and view geometry.
// Moves, undo, hints, stars, saved records, the Auto-Solver demo and the ending,
// plus the camera fit that keeps the board clear of the HUD.
// Pure logic: no DOM, no three.js. Shared by index.html and the Node verifier.
import { LEVELS, TOTAL_PAR, ROT_STATES, traceLight, starsFor, hintMove, HINT_PENALTY } from './optics.js';

export const SAVE_KEY = 'prismFoundry.v3'; // v3: chambers were re-scrambled, older records do not apply

const better = (a, b) => !a || b.stars > a.stars || (b.stars === a.stars && b.moves < a.moves);
const validRecord = r => r && Number.isInteger(r.moves) && r.moves > 0 && [1, 2, 3].includes(r.stars);

export class Foundry {
  // `storage` is localStorage in the browser, a stub (or null) in tests.
  constructor(storage = null) {
    this.storage = storage;
    this.save = { best: {}, hinted: {}, muted: false };
    try {
      const data = JSON.parse((storage && storage.getItem(SAVE_KEY)) || 'null');
      if (data && typeof data === 'object') {
        for (let i = 0; i < LEVELS.length; i++) {
          if (data.best && validRecord(data.best[i])) this.save.best[i] = { moves: data.best[i].moves, stars: data.best[i].stars };
          if (data.hinted && data.hinted[i]) this.save.hinted[i] = true;
        }
        this.save.muted = !!data.muted;
      }
    } catch (e) { /* private mode or corrupt save: start clean */ }
    this.runBest = {};      // Auto-Solver results for the running demo only. Never the player's.
    this.demo = false;
    this.resumeLevel = 0;   // chamber the player was on when the demo started
    this.lastSolve = null;
    this.load(0);
  }

  persist() {
    try { if (this.storage) this.storage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (e) { /* ignore */ }
  }

  get par() { return LEVELS[this.level].par; }
  // True while the next solve of this chamber is capped at 2 stars.
  get hinted() { return !this.demo && !!this.save.hinted[this.level]; }

  load(idx) {
    const n = LEVELS.length;
    this.level = ((idx % n) + n) % n;
    this.pieces = LEVELS[this.level].pieces.map(p => ({ ...p }));
    this.moves = 0;
    this.hints = 0;
    this.history = [];
    this.solved = false;
    this.lastSolve = null;
    this.trace = traceLight(this.pieces);
    return this.level;
  }

  // One click on piece i. Returns null if the click is not allowed.
  rotate(i) {
    const p = this.pieces[i];
    if (this.solved || !p || !ROT_STATES[p.t]) return null;
    p.rot = (p.rot + 1) % ROT_STATES[p.t];
    this.history.push(i);
    this.moves += 1;
    this.trace = traceLight(this.pieces);
    if (this.trace.solved) { this.solved = true; this.recordSolve(); }
    return { index: i, piece: p, trace: this.trace, solve: this.lastSolve };
  }

  undo() {
    if (this.solved || !this.history.length) return null;
    const i = this.history.pop(), p = this.pieces[i];
    p.rot = (p.rot - 1 + ROT_STATES[p.t]) % ROT_STATES[p.t];
    this.moves = Math.max(0, this.moves - 1); // hint penalties are never refunded
    this.trace = traceLight(this.pieces);
    return { index: i, piece: p, trace: this.trace };
  }

  reset() {
    if (this.solved) return false;
    this.load(this.level); // the hint flag lives in the save, so Reset does not clear it
    return true;
  }

  // Plays one optimal move. For the player it costs the move plus HINT_PENALTY,
  // and caps this chamber's next solve at 2 stars. The Auto-Solver uses it free.
  hint() {
    if (this.solved) return null;
    const i = hintMove(LEVELS[this.level], this.pieces);
    if (i < 0) return null;
    if (!this.demo) {
      this.hints += 1;
      this.moves += HINT_PENALTY;
      if (!this.save.hinted[this.level]) { this.save.hinted[this.level] = true; this.persist(); }
    }
    return this.rotate(i);
  }

  recordSolve() {
    const total = LEVELS.length, hinted = this.hinted;
    const stars = starsFor(this.moves, this.par, hinted);
    const rec = { moves: this.moves, stars };
    const solvedBefore = this.solvedCount();
    let record = false;
    if (this.demo) {
      if (better(this.runBest[this.level], rec)) this.runBest[this.level] = rec;
    } else {
      if (better(this.save.best[this.level], rec)) { this.save.best[this.level] = rec; record = true; }
      delete this.save.hinted[this.level]; // the cap is paid: a clean replay can earn 3 stars
      this.persist();
    }
    const last = this.level === total - 1;
    const completedNow = !this.demo && solvedBefore < total && this.solvedCount() === total;
    this.lastSolve = {
      level: this.level, moves: this.moves, par: this.par, stars, hinted, hints: this.hints, record,
      next: last || completedNow ? 'ending' : 'advance',
    };
    return this.lastSolve;
  }

  bestFor(i) { return this.demo ? this.runBest[i] : this.save.best[i]; }
  solvedCount() { let n = 0; for (let i = 0; i < LEVELS.length; i++) if (this.bestFor(i)) n++; return n; }
  starTotal() { let s = 0; for (let i = 0; i < LEVELS.length; i++) { const b = this.bestFor(i); if (b) s += b.stars; } return s; }
  firstUnsolved() { for (let i = 0; i < LEVELS.length; i++) if (!this.bestFor(i)) return i; return -1; }

  startDemo() {
    if (!this.demo) this.resumeLevel = this.level;
    this.demo = true;
    this.runBest = {};
    this.load(0);
  }

  // Ends the demo, throws its results away and puts the player back on their own
  // chamber with a fresh board. Returns true if a demo was actually running.
  stopDemo() {
    if (!this.demo) return false;
    this.demo = false;
    this.runBest = {};
    this.load(this.resumeLevel);
    return true;
  }

  // What the end screen should say. Only a full set of 18 solved chambers is "complete".
  ending() {
    const total = LEVELS.length;
    let moves = 0, stars = 0, solved = 0;
    for (let i = 0; i < total; i++) { const b = this.bestFor(i); if (b) { moves += b.moves; stars += b.stars; solved++; } }
    const base = { solved, total, moves, stars, maxStars: total * 3, par: TOTAL_PAR, avgStars: solved ? Math.max(1, Math.round(stars / solved)) : 0 };
    if (this.demo) {
      return { ...base, kind: 'demo', kicker: 'AUTO-SOLVER DEMONSTRATION', title: 'DEMO COMPLETE', button: 'ENTER THE FOUNDRY',
        note: 'The solver played every chamber at par. Nothing here is saved: your own progress is untouched.' };
    }
    if (solved === total) {
      return { ...base, kind: 'complete', kicker: `ALL ${total} CHAMBERS ALIGNED`, title: 'FOUNDRY COMPLETE', button: 'REPLAY FROM CHAMBER 1',
        note: stars === total * 3 ? 'Perfect foundry: every chamber at par, no hints. White light forged.'
          : `White light forged. ${total * 3 - stars} stars still to earn: solve at par, without hints.` };
    }
    return { ...base, kind: 'partial', kicker: `CHAMBER ${this.level + 1} ALIGNED · ${solved}/${total} COMPLETE`, title: 'CHAMBERS REMAIN',
      button: 'NEXT UNSOLVED CHAMBER', nextLevel: this.firstUnsolved(),
      note: `${total - solved} chambers are still dark. The foundry is complete when all ${total} are aligned.` };
  }
}

// ---------------------------------------------------------------------------
// View geometry (world units). The renderer builds the board from these, and
// fitBoard() frames it between the HUD bars from the same numbers.
// ---------------------------------------------------------------------------
export const CELL = 1.6;
export const BEAM_Y = 0.58;
export const CAMERA = { pos: [0, 14.5, 11.5], look: [0, 0.2, 0.25], sway: 0.7 };
// Click target of a rotatable piece: a cylinder around its base and plate. It stays
// below the sight line to the base of the piece one row behind.
export const HIT = { radius: 0.78, height: 0.68, y: 0.44 };

// Corners of everything that must stay visible: the slab and brass frame, the
// playable volume above the 7x7 grid, and the tallest label sprite on any cell.
const BOUNDS = [];
for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
  BOUNDS.push([sx * 6.25, 0.1, sz * 6.25], [sx * 6.25, -0.8, sz * 6.25]); // frame top, slab base
  BOUNDS.push([sx * 5.5, 1.3, sz * 5.5]);                                 // piece bodies
  BOUNDS.push([sx * 5.3, 2.1, sz * 4.8]);                                 // receptor label sprites
}
export const BOARD_BOUNDS = BOUNDS;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

// Extent of the board in view-space tangents (x/depth, y/depth), over the whole
// camera sway, so the fit holds on every frame.
let tangentCache = null;
function tangentBounds() {
  if (tangentCache) return tangentCache;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of [-CAMERA.sway, 0, CAMERA.sway]) {
    const pos = [CAMERA.pos[0] + s, CAMERA.pos[1], CAMERA.pos[2]];
    const fwd = unit(sub(CAMERA.look, pos)), right = unit(cross(fwd, [0, 1, 0])), up = cross(right, fwd);
    for (const p of BOUNDS) {
      const d = sub(p, pos), depth = dot(d, fwd), tx = dot(d, right) / depth, ty = dot(d, up) / depth;
      x0 = Math.min(x0, tx); x1 = Math.max(x1, tx); y0 = Math.min(y0, ty); y1 = Math.max(y1, ty);
    }
  }
  tangentCache = { x0, x1, y0, y1 };
  return tangentCache;
}

// Frames the board inside the part of the viewport the HUD leaves free.
// Insets are CSS pixels measured from each edge. Returns the vertical field of
// view (degrees), the view offset to pass to PerspectiveCamera.setViewOffset
// (fullWidth = width, fullHeight = height) and the pixel rectangle the board occupies.
export function fitBoard({ width, height, top = 0, bottom = 0, left = 0, right = 0, pad = 8 }) {
  const { x0, x1, y0, y1 } = tangentBounds();
  const safeW = Math.max(60, width - left - right - 2 * pad);
  const safeH = Math.max(60, height - top - bottom - 2 * pad);
  // ndc.x = f * (height / width) * tx, ndc.y = f * ty, with f = 1 / tan(fov / 2)
  const f = Math.min(2 * safeW / (height * (x1 - x0)), 2 * safeH / (height * (y1 - y0)));
  const fov = Math.min(140, Math.max(6, 2 * Math.atan(1 / f) * 180 / Math.PI));
  const boardW = f * height * (x1 - x0) / 2, boardH = f * height * (y1 - y0) / 2;
  const cx = width / 2 + f * height * (x0 + x1) / 4, cy = height / 2 - f * height * (y0 + y1) / 4;
  const wantX = left + pad + safeW / 2, wantY = top + pad + safeH / 2;
  return {
    fov, offsetX: cx - wantX, offsetY: cy - wantY,
    rect: { left: wantX - boardW / 2, right: wantX + boardW / 2, top: wantY - boardH / 2, bottom: wantY + boardH / 2 },
  };
}
