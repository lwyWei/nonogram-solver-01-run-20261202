// Nonogram solver — written fresh in this session for
// nonogram-solver-01-run-20261202 (make.fun, 2 December 2026).
//
// One program answers a set of 10 nonogram puzzles in a single run:
//   node main.ts            (reads /input, writes /output)
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the directories
//   for local runs, exactly as the kit's starter does.
//
// Method: exact line solving by dynamic programming (a cell is fixed
// only when every placement consistent with the known cells agrees on
// it), propagation of forced cells across rows and columns to a fixed
// point, single-cell probing at the root (try both values of every
// unknown cell; when one contradicts, the other is forced), then
// depth-first search branching on the line with the fewest unknown
// cells — over its placements when there are few, otherwise on a
// single cell of that line. Every budget is counted in work (line
// solves and search nodes), never in wall-clock time, so two
// executions write the same bytes. No network, no randomness, no
// clock reads.
//
// puzzle.txt: "<width> <height>", then one line of block lengths per
// row (top to bottom), then one per column (left to right); an empty
// line's clue is "0". solution.txt: one line per row, '#' filled,
// '.' empty.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Deterministic work budgets. A "line solve" is one DP pass over one
// line (a placement count costs one too); a "node" is one depth-first
// search call. Budgets are per puzzle by area, so one hard puzzle can
// never starve the rest of the set.
// ---------------------------------------------------------------------------
const NODE_BUDGET_SMALL = 3000; // area <= 900
const NODE_BUDGET_MED = 10000; // area <= 2600
const NODE_BUDGET_LARGE = 5000; // larger
const LINE_BUDGET_SMALL = 50000;
const LINE_BUDGET_MED = 300000;
const LINE_BUDGET_LARGE = 60000;
const PLACEMENT_BRANCH_MAX = 16; // branch over placements at most this many
const PLACEMENT_COUNT_CAP = 64; // placement counts are capped here
const CELL_PROBE_ROUNDS = 12; // rounds of single-cell probing at the root
const TRIAL_LINE_BUDGET = 200; // line solves allowed per probing trial
const PROBE_MIN_FIXES = 8; // stop probing when a round fixes fewer cells

// Scratch buffers, reused by every line solve so the solver allocates
// almost nothing while searching. Lines are at most 70 cells with at
// most 36 blocks; the buffers are sized well past that.
const MAXN = 128;
const MAXK = 128;
const _canEmpty = new Uint8Array(MAXN);
const _canFill = new Uint8Array(MAXN);
const _fillPref = new Int32Array(MAXN + 1);
const _f = new Uint8Array((MAXN + 1) * (MAXK + 1));
const _g = new Uint8Array((MAXN + 2) * (MAXK + 1));
const _possEmpty = new Uint8Array(MAXN);
const _diff = new Int32Array(MAXN + 1);
const _cnt = new Float64Array((MAXN + 1) * (MAXK + 1));

// ---------------------------------------------------------------------------
// Exact line solver.
//
// solveLine(n, clue, cell, changedOut, state) — cell is an Int8Array
// of length n holding UNKNOWN/FILLED/EMPTY. It fixes every cell whose
// value is the same in all placements consistent with the known cells.
// Returns the number of cells it changed, -1 when no placement is
// consistent, or -2 when the line budget ran out.
//
// The DP: f[i][j] = the first j blocks fit in the first i cells;
// g[i][j] = blocks j.. fit in cells i..n-1. Both transitions enforce
// the mandatory empty cell between neighbouring blocks. A cell can be
// empty when some split j has f[c][j] and g[c+1][j]; it can be filled
// when some block j placed at s covers it, with the first j blocks
// fitting before s (cell s-1 empty, the gap) and the rest feasible
// after it (cell s+b empty, the gap).
// ---------------------------------------------------------------------------
function solveLine(n, clue, cell, changedOut, state) {
  if (state.lineSolves >= state.lineBudget) { state.exhausted = true; return -2; }
  state.lineSolves++;
  const k = clue.length;
  const W = k + 1;
  for (let i = 0; i < n; i++) {
    _canEmpty[i] = cell[i] !== FILLED ? 1 : 0;
    _canFill[i] = cell[i] !== EMPTY ? 1 : 0;
  }
  _fillPref[0] = 0;
  for (let i = 0; i < n; i++) _fillPref[i + 1] = _fillPref[i] + (_canFill[i] ? 0 : 1);
  const fillable = (a, b) => _fillPref[b + 1] - _fillPref[a] === 0; // cells [a, b]
  _f.fill(0, 0, (n + 1) * W);
  _f[0] = 1;
  for (let i = 1; i <= n; i++) {
    _f[i * W] = _canEmpty[i - 1] && _f[(i - 1) * W] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (_canEmpty[i - 1] && _f[(i - 1) * W + j]) v = 1;
      else {
        const b = clue[j - 1];
        if (i >= b && fillable(i - b, i - 1)
          && (i - b === 0 ? (j - 1) === 0 : (_canEmpty[i - b - 1] && _f[(i - b - 1) * W + j - 1]))) v = 1;
      }
      _f[i * W + j] = v;
    }
  }
  if (!_f[n * W + k]) return -1;

  _g.fill(0, 0, (n + 2) * W);
  _g[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    _g[i * W + k] = _canEmpty[i] && _g[(i + 1) * W + k] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      let v = 0;
      if (_canEmpty[i] && _g[(i + 1) * W + j]) v = 1;
      else {
        const b = clue[j];
        if (i + b <= n && fillable(i, i + b - 1)) {
          if (i + b === n) {
            if (j + 1 === k) v = 1;
          } else if (_canEmpty[i + b] && _g[(i + b + 1) * W + j + 1]) v = 1;
        }
      }
      _g[i * W + j] = v;
    }
  }

  // Possibly-empty per cell.
  for (let c = 0; c < n; c++) {
    let pe = 0;
    for (let j = 0; j <= k; j++) {
      if (_f[c * W + j] && _g[(c + 1) * W + j]) { pe = 1; break; }
    }
    _possEmpty[c] = pe;
  }
  // Possibly-filled per cell, via a difference array over placements.
  _diff.fill(0, 0, n + 1);
  for (let j = 0; j < k; j++) {
    const b = clue[j];
    for (let s = 0; s + b <= n; s++) {
      // First j blocks before s, with cell s-1 empty (the gap).
      const prefOK = s === 0 ? j === 0 : (_canEmpty[s - 1] && _f[(s - 1) * W + j]);
      if (!prefOK) continue;
      if (!fillable(s, s + b - 1)) continue;
      if (s + b === n) {
        if (j + 1 !== k) continue;
      } else if (!_canEmpty[s + b] || !_g[(s + b + 1) * W + j + 1]) continue;
      _diff[s]++;
      _diff[s + b]--;
    }
  }
  let changed = 0;
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += _diff[c];
    const possFill = run > 0 ? 1 : 0;
    const pe = _possEmpty[c];
    if (!possFill && !pe) return -1;
    if (cell[c] === UNKNOWN) {
      if (possFill && !pe) { cell[c] = FILLED; changedOut.push(c); changed++; }
      else if (!possFill && pe) { cell[c] = EMPTY; changedOut.push(c); changed++; }
    }
  }
  return changed;
}

// Count the placements of a line consistent with its known cells,
// capped at `cap + 1`: a return of cap + 1 means "more than cap".
// -1 when the line budget ran out.
function countPlacements(n, clue, cell, cap, state) {
  if (state.lineSolves >= state.lineBudget) { state.exhausted = true; return -1; }
  state.lineSolves++;
  const k = clue.length;
  const W = k + 1;
  for (let i = 0; i < n; i++) {
    _canEmpty[i] = cell[i] !== FILLED ? 1 : 0;
    _canFill[i] = cell[i] !== EMPTY ? 1 : 0;
  }
  _fillPref[0] = 0;
  for (let i = 0; i < n; i++) _fillPref[i + 1] = _fillPref[i] + (_canFill[i] ? 0 : 1);
  const fillable = (a, b) => _fillPref[b + 1] - _fillPref[a] === 0;
  _cnt.fill(0, 0, (n + 1) * W);
  _cnt[0] = 1;
  for (let i = 1; i <= n; i++) {
    _cnt[i * W] = _canEmpty[i - 1] ? _cnt[(i - 1) * W] : 0;
    for (let j = 1; j <= k; j++) {
      let v = _canEmpty[i - 1] ? _cnt[(i - 1) * W + j] : 0;
      const b = clue[j - 1];
      if (i >= b && fillable(i - b, i - 1)) {
        if (i - b === 0) {
          if (j - 1 === 0) v += 1;
        } else if (_canEmpty[i - b - 1]) v += _cnt[(i - b - 1) * W + j - 1];
      }
      _cnt[i * W + j] = v > cap ? cap + 1 : v;
    }
  }
  return _cnt[n * W + k];
}

// Enumerate every placement of a line consistent with its known cells
// (at most `limit` of them). Each placement is a full Int8Array of
// FILLED/EMPTY. The enumeration order is deterministic: blocks are
// placed left to right, earliest start first.
function enumPlacements(n, clue, cell, limit) {
  const k = clue.length;
  const canEmpty = new Uint8Array(n);
  const canFill = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    canEmpty[i] = cell[i] !== FILLED ? 1 : 0;
    canFill[i] = cell[i] !== EMPTY ? 1 : 0;
  }
  const out = [];
  const place = new Int8Array(n);
  const rec = (j, pos) => {
    if (out.length >= limit) return;
    if (j === k) {
      for (let i = pos; i < n; i++) if (!canEmpty[i]) return;
      for (let i = pos; i < n; i++) place[i] = EMPTY;
      out.push(Int8Array.from(place));
      return;
    }
    const b = clue[j];
    for (let s = pos; s + b <= n; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) if (!canEmpty[i]) { ok = false; break; }
      if (!ok) break; // a filled cell in the gap blocks every later start
      for (let i = s; i < s + b; i++) if (!canFill[i]) { ok = false; break; }
      if (!ok) continue;
      if (s + b < n && !canEmpty[s + b]) continue;
      const saved = Int8Array.from(place);
      for (let i = pos; i < s; i++) place[i] = EMPTY;
      for (let i = s; i < s + b; i++) place[i] = FILLED;
      if (s + b < n) place[s + b] = EMPTY;
      rec(j + 1, s + b + 1);
      place.set(saved);
      if (out.length >= limit) return;
    }
  };
  rec(0, 0);
  return out;
}

// Per-puzzle working context (reused queues and buffers).
function makeCtx(W, H) {
  return {
    queue: new Int32Array(2 * W * H + W + H + 16),
    inQueue: new Uint8Array(W + H),
    colBuf: new Int8Array(H),
    colTmp: new Int8Array(H),
    changed: [],
  };
}

// ---------------------------------------------------------------------------
// Propagation: run the line solver over the lines in `dirty` (null =
// every line) until no line changes a cell. Returns false on
// contradiction or on a spent line budget (state.exhausted says which).
// ---------------------------------------------------------------------------
function propagate(grid, W, H, rows, cols, ctx, state, dirty) {
  const total = H + W;
  const queue = ctx.queue;
  const inQueue = ctx.inQueue;
  inQueue.fill(0);
  let qh = 0;
  let qt = 0;
  if (dirty === null) {
    for (let i = 0; i < total; i++) { queue[qt++] = i; inQueue[i] = 1; }
  } else {
    for (const id of dirty) {
      if (!inQueue[id]) { queue[qt++] = id; inQueue[id] = 1; }
    }
  }
  const colBuf = ctx.colBuf;
  const changed = ctx.changed;
  while (qh < qt) {
    const id = queue[qh++];
    inQueue[id] = 0;
    changed.length = 0;
    let r;
    if (id < H) {
      const row = grid.subarray(id * W, (id + 1) * W);
      r = solveLine(W, rows[id], row, changed, state);
      if (r < 0) return false;
      if (r > 0) {
        for (const c of changed) {
          const cid = H + c;
          if (!inQueue[cid]) { queue[qt++] = cid; inQueue[cid] = 1; }
        }
      }
    } else {
      const c = id - H;
      for (let rr = 0; rr < H; rr++) colBuf[rr] = grid[rr * W + c];
      r = solveLine(H, cols[c], colBuf, changed, state);
      if (r < 0) return false;
      if (r > 0) {
        for (const rr of changed) {
          grid[rr * W + c] = colBuf[rr];
          if (!inQueue[rr]) { queue[qt++] = rr; inQueue[rr] = 1; }
        }
      }
    }
  }
  return true;
}

function isComplete(grid) {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

// The unsolved line with the fewest unknown cells (rows first, then
// columns). Returns { kind: 0 row | 1 col, idx, n, clue, cells } with
// cells a fresh copy, or null when the grid is complete.
function pickLine(grid, W, H, rows, cols, ctx) {
  let best = null;
  let bestUnk = Infinity;
  for (let r = 0; r < H; r++) {
    let unk = 0;
    const base = r * W;
    for (let c = 0; c < W; c++) if (grid[base + c] === UNKNOWN) unk++;
    if (unk > 0 && unk < bestUnk) {
      bestUnk = unk;
      best = { kind: 0, idx: r, n: W, clue: rows[r], cells: Int8Array.from(grid.subarray(base, base + W)) };
      if (unk === 1) return best;
    }
  }
  for (let c = 0; c < W; c++) {
    let unk = 0;
    for (let r = 0; r < H; r++) if (grid[r * W + c] === UNKNOWN) unk++;
    if (unk > 0 && unk < bestUnk) {
      bestUnk = unk;
      const cells = new Int8Array(H);
      for (let r = 0; r < H; r++) cells[r] = grid[r * W + c];
      best = { kind: 1, idx: c, n: H, clue: cols[c], cells };
      if (unk === 1) return best;
    }
  }
  return best;
}

// Line ids affected by setting the cells in `cells` (flat grid
// indices): their rows and columns, deduplicated.
function dirtyForCells(cells, W, H) {
  const seen = new Set();
  const out = [];
  for (const i of cells) {
    const r = Math.floor(i / W);
    const c = i - r * W;
    if (!seen.has(r)) { seen.add(r); out.push(r); }
    const cid = H + c;
    if (!seen.has(cid)) { seen.add(cid); out.push(cid); }
  }
  return out;
}

// Write a placement into a grid copy and return the flat indices of
// the cells it changed.
function applyPlacement(grid, L, p, W) {
  const changed = [];
  if (L.kind === 0) {
    const base = L.idx * W;
    for (let c = 0; c < L.n; c++) {
      if (grid[base + c] !== p[c]) { grid[base + c] = p[c]; changed.push(base + c); }
    }
  } else {
    for (let r = 0; r < L.n; r++) {
      const i = r * W + L.idx;
      if (grid[i] !== p[r]) { grid[i] = p[r]; changed.push(i); }
    }
  }
  return changed;
}

// ---------------------------------------------------------------------------
// Single-cell probing ("fully probing"): for every unknown cell, try
// both values with propagation. When one value contradicts, the cell
// is fixed to the other and the main grid is re-propagated at once, so
// later trials start from a fully propagated grid and stay cheap.
// Each trial runs under its own small line budget: a trial that runs
// past it is inconclusive (the cell is left alone), never a proof.
// Only sound deductions are ever applied, so probing can never make a
// solvable puzzle unsolvable. Returns false on contradiction or on a
// spent line budget.
// ---------------------------------------------------------------------------
function cellProbe(grid, W, H, rows, cols, ctx, state) {
  for (let round = 0; round < CELL_PROBE_ROUNDS; round++) {
    let fixed = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] !== UNKNOWN) continue;
      if (state.lineSolves >= state.lineBudget) { state.exhausted = true; return false; }
      const r = Math.floor(i / W);
      const c = i - r * W;
      let contra = 0; // bit 1: FILLED contradicts; bit 2: EMPTY contradicts
      for (const v of [FILLED, EMPTY]) {
        const child = Int8Array.from(grid);
        child[i] = v;
        const trial = { nodes: 0, nodeBudget: 1e9, lineSolves: 0, lineBudget: TRIAL_LINE_BUDGET, exhausted: false };
        const ok = propagate(child, W, H, rows, cols, ctx, trial, [r, H + c]);
        state.lineSolves += trial.lineSolves;
        if (!ok && !trial.exhausted) contra |= (v === FILLED ? 1 : 2);
        if (state.lineSolves >= state.lineBudget) { state.exhausted = true; return false; }
      }
      if (contra === 3) return false;
      if (contra === 1 || contra === 2) {
        grid[i] = contra === 1 ? EMPTY : FILLED;
        fixed++;
        if (!propagate(grid, W, H, rows, cols, ctx, state, [r, H + c])) return false;
      }
    }
    if (fixed < PROBE_MIN_FIXES) break;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Depth-first search with a counted node budget. Returns true when the
// grid is solved. `state.exhausted` is set when a budget ran out (as
// opposed to a genuine contradiction, which just backtracks).
// ---------------------------------------------------------------------------
function dfs(grid, W, H, rows, cols, ctx, state, depth, dirty) {
  if (state.nodes >= state.nodeBudget) { state.exhausted = true; return false; }
  state.nodes++;
  if (!propagate(grid, W, H, rows, cols, ctx, state, dirty)) return false;
  if (isComplete(grid)) return true;

  // At the root, probe single cells before branching: on the puzzles
  // where line solving alone stalls, probing is what cracks them.
  if (depth === 0) {
    if (!cellProbe(grid, W, H, rows, cols, ctx, state)) return false;
    if (isComplete(grid)) return true;
  }

  const L = pickLine(grid, W, H, rows, cols, ctx);
  if (!L) return false;
  const cnt = countPlacements(L.n, L.clue, L.cells, PLACEMENT_COUNT_CAP, state);
  if (cnt < 0) return false; // line budget spent

  if (cnt >= 2 && cnt <= PLACEMENT_BRANCH_MAX) {
    const placements = enumPlacements(L.n, L.clue, L.cells, PLACEMENT_BRANCH_MAX);
    for (const p of placements) {
      const child = Int8Array.from(grid);
      const changed = applyPlacement(child, L, p, W);
      if (dfs(child, W, H, rows, cols, ctx, state, depth + 1, dirtyForCells(changed, W, H))) {
        grid.set(child); return true;
      }
      if (state.exhausted) return false;
    }
    return false;
  }

  // Otherwise branch on a single cell: the first unknown cell of the
  // chosen line, filled first, then empty.
  let bi = -1;
  let bj = -1;
  if (L.kind === 0) {
    for (let c = 0; c < W; c++) {
      if (grid[L.idx * W + c] === UNKNOWN) { bi = L.idx; bj = c; break; }
    }
  } else {
    for (let r = 0; r < H; r++) {
      if (grid[r * W + L.idx] === UNKNOWN) { bi = r; bj = L.idx; break; }
    }
  }
  for (const v of [FILLED, EMPTY]) {
    const child = Int8Array.from(grid);
    child[bi * W + bj] = v;
    if (dfs(child, W, H, rows, cols, ctx, state, depth + 1, [bi, H + bj])) {
      grid.set(child); return true;
    }
    if (state.exhausted) return false;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Solve one puzzle. Returns { grid, solved, nodes, lineSolves }.
// ---------------------------------------------------------------------------
function solvePuzzle(W, H, rows, cols) {
  const area = W * H;
  const nodeBudget = area <= 900 ? NODE_BUDGET_SMALL
    : area <= 2600 ? NODE_BUDGET_MED : NODE_BUDGET_LARGE;
  const lineBudget = area <= 900 ? LINE_BUDGET_SMALL
    : area <= 2600 ? LINE_BUDGET_MED : LINE_BUDGET_LARGE;
  const grid = new Int8Array(area);
  const ctx = makeCtx(W, H);
  const state = { nodes: 0, nodeBudget, lineSolves: 0, lineBudget, exhausted: false };
  const solved = dfs(grid, W, H, rows, cols, ctx, state, 0, null);
  return { grid, solved, nodes: state.nodes, lineSolves: state.lineSolves, exhausted: state.exhausted };
}

// ---------------------------------------------------------------------------
// Main: read every instance under the input directory, solve it, write
// /output/<id>/solution.txt. A puzzle that runs out of budget still
// gets a well-formed grid (unknown cells written as '.'), so every
// instance is answered in the stated format.
// ---------------------------------------------------------------------------
function parsePuzzle(text) {
  const lines = text.split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const parseClue = (s) => {
    const t = (s || '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  for (let r = 0; r < H; r++) rows.push(parseClue(lines[1 + r]));
  const cols = [];
  for (let c = 0; c < W; c++) cols.push(parseClue(lines[1 + H + c]));
  return { W, H, rows, cols };
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const { W, H, rows, cols } = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const { grid } = solvePuzzle(W, H, rows, cols);
    const out = [];
    for (let r = 0; r < H; r++) {
      let s = '';
      for (let c = 0; c < W; c++) s += grid[r * W + c] === FILLED ? '#' : '.';
      out.push(s);
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), out.join('\n') + '\n', { mode: 0o644 });
  }
}

main();
