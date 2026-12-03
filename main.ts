// Nonogram solver v3, written anew for make.fun nonogram-solver-01-run-20261202.
//
// Approach: exact line solving (block-placement DP, forward/backward), run
// to a fixed point, plus probing (singleton consistency: try each unknown
// cell both ways; a value that contradicts is ruled out), plus depth-first
// search branching on the first unknown cell of the most constrained line.
// Every budget is counted in line solves, never in seconds, and there is no
// randomness, so repeated runs write exactly the same bytes.
//
// Why probing: on the practice set, plain line solving leaves the two
// 40-50-side puzzles almost untouched (about 1,850 of 1,900 cells unknown),
// while one probing pass settles all but ~25 cells, after which a short
// search finishes them. The 60-70-side puzzles resist even probing, so they
// get a modest work budget as a lottery ticket and the output falls back to
// a complete, correctly formatted grid.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Cell values: -1 not yet decided, 0 blank, 1 inked.
const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// Work (line solves) allowed per puzzle, by size. Small puzzles settle for
// a few hundred; the 40-50-side tier needs ~80k in the reference's units, so
// it gets headroom; the 60-70-side tier gets a small lottery budget only,
// because it does not settle even with far more.
const WORK_SMALL = 30_000;
const WORK_MID = 150_000;
const WORK_BIG = 50_000;

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

type Status = 'solved' | 'stuck' | 'contradiction';

// ---------------------------------------------------------------------------
// Exact line solving.
//
// A line's clue is a list of block lengths. The forward table fwd[j][i]
// says whether the first j blocks fit in the first i cells; the backward
// table bwd[j][i] says whether blocks j..k-1 fit in cells i..L-1. A cell can
// be empty when some split of the blocks leaves it out, and it is filled
// when every placement of some block covers it; cells where only one of
// those holds are forced, and a cell where neither holds is a contradiction.
// ---------------------------------------------------------------------------
class LineSolver {
  // Scratch, sized for the longest line / most blocks seen; reused so the
  // hot path does not allocate per call.
  fwd: Uint8Array;
  bwd: Uint8Array;
  emptyBefore: Int32Array;
  filledBefore: Int32Array;
  canEmpty: Uint8Array;
  fillMark: Int32Array;

  constructor(maxLen: number, maxBlocks: number) {
    this.fwd = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxBlocks + 1) * (maxLen + 2));
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
  }

  // Solve `line` against `clue`, writing the cells forced in every
  // completion into `out` (UNKNOWN where completions disagree). False when
  // no completion fits.
  solve(line: Int8Array, clue: number[], out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    const W1 = L + 1;
    const W2 = L + 2;
    const fwd = this.fwd;
    const bwd = this.bwd;
    const emptyBefore = this.emptyBefore;
    const filledBefore = this.filledBefore;
    for (let i = 0; i < L; i++) {
      emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
      filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a: number, b: number): boolean =>
      emptyBefore[b]! - emptyBefore[a]! === 0;
    const noFilled = (a: number, b: number): boolean =>
      filledBefore[b]! - filledBefore[a]! === 0;

    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      const base = j * W1;
      const prevBase = (j - 1) * W1;
      fwd[base] = 0; // j blocks cannot fit in zero cells (scratch is reused)
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        const s = i - len;
        if (!ok && s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prevBase + s - 1] === 1;
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;

    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      const base = j * W2;
      const nextBase = (j + 1) * W2;
      bwd[base + L] = 0; // blocks j.. cannot fit in zero cells (scratch is reused)
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        const e = i + len;
        if (!ok && e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1;
          else ok = e < L && line[e] !== FILLED && bwd[nextBase + e + 1] === 1;
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }

    const canEmpty = this.canEmpty;
    const fillMark = this.fillMark;
    canEmpty.fill(0, 0, L);
    fillMark.fill(0, 0, L + 1);
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left =
          j === 0
            ? fwd[s] === 1
            : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * W2 + e] === 1
            : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]!++;
        fillMark[e]!--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c]!;
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Whole-puzzle solver: propagation, probing, search. Work is counted in
// line solves and shared across the whole puzzle through `spent`.
// ---------------------------------------------------------------------------
class Solver {
  w: number;
  h: number;
  rowHints: number[][];
  colHints: number[][];
  lines: LineSolver;
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;

  constructor(p: Puzzle) {
    this.w = p.width;
    this.h = p.height;
    this.rowHints = p.rows;
    this.colHints = p.cols;
    let maxLen = Math.max(p.width, p.height);
    let maxBlocks = 0;
    for (const c of [...p.rows, ...p.cols]) if (c.length > maxBlocks) maxBlocks = c.length;
    this.lines = new LineSolver(maxLen, maxBlocks);
    this.rowBuf = new Int8Array(p.width);
    this.rowOut = new Int8Array(p.width);
    this.colBuf = new Int8Array(p.height);
    this.colOut = new Int8Array(p.height);
  }

  // Line solving to a fixed point on `grid` (changed in place), starting
  // from the dirty lines given (all of them when null). Counts each line
  // solve into `spent`; stops with 'stuck' when the budget runs out.
  lineSolve(
    grid: Int8Array,
    spent: { count: number },
    limit: number,
    dirtyRows: Uint8Array | null,
    dirtyCols: Uint8Array | null,
  ): { status: Status; work: number } {
    const W = this.w;
    const H = this.h;
    const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
    let work = 0;
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x]!;
          if (this.rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++work > limit - spent.count) {
          spent.count += work;
          return { status: 'stuck', work };
        }
        if (!this.lines.solve(this.rowBuf, this.rowHints[y]!, this.rowOut)) {
          spent.count += work;
          return { status: 'contradiction', work };
        }
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x]!;
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x]!;
          if (this.colBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++work > limit - spent.count) {
          spent.count += work;
          return { status: 'stuck', work };
        }
        if (!this.lines.solve(this.colBuf, this.colHints[x]!, this.colOut)) {
          spent.count += work;
          return { status: 'contradiction', work };
        }
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y]!;
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    spent.count += work;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN) return { status: 'stuck', work };
    }
    return { status: this.verify(grid) ? 'solved' : 'contradiction', work };
  }

  // Whether a full grid satisfies every clue.
  verify(grid: Int8Array): boolean {
    const W = this.w;
    const H = this.h;
    for (let y = 0; y < H; y++) {
      if (!this.lineMatches(grid.subarray(y * W, (y + 1) * W), this.rowHints[y]!)) return false;
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) this.colBuf[y] = grid[y * W + x]!;
      if (!this.lineMatches(this.colBuf, this.colHints[x]!)) return false;
    }
    return true;
  }

  lineMatches(line: Int8Array, clue: number[]): boolean {
    let bi = 0;
    let run = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === FILLED) run++;
      else if (run > 0) {
        if (bi >= clue.length || clue[bi] !== run) return false;
        bi++;
        run = 0;
      }
    }
    if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
    }
    return bi === clue.length;
  }

  // One cell tried with one value, on a copy: the copy and its status.
  // Only the cell's own row and column start dirty, so the trial is cheap.
  trial(
    grid: Int8Array,
    cell: number,
    value: number,
    spent: { count: number },
    limit: number,
  ): { grid: Int8Array; status: Status } {
    const g = grid.slice();
    g[cell] = value;
    const dr = new Uint8Array(this.h);
    const dc = new Uint8Array(this.w);
    dr[Math.floor(cell / this.w)] = 1;
    dc[cell % this.w] = 1;
    const r = this.lineSolve(g, spent, limit, dr, dc);
    return { grid: g, status: r.status };
  }

  // Probing on `grid` (changed in place): line solving, then each unknown
  // cell tried filled and empty; a value that contradicts is ruled out, the
  // cells both trials agree on are set, and it goes on until a full pass
  // moves nothing.
  probe(grid: Int8Array, spent: { count: number }, limit: number): Status {
    let r = this.lineSolve(grid, spent, limit, null, null);
    if (r.status !== 'stuck') return r.status;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (spent.count >= limit) return 'stuck';
        const a = this.trial(grid, cell, FILLED, spent, limit);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        const b = this.trial(grid, cell, EMPTY, spent, limit);
        if (spent.count >= limit) return 'stuck';
        if (b.status === 'solved' && a.status === 'contradiction') {
          grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction') {
          return 'contradiction';
        }
        let changed = false;
        if (a.status === 'contradiction') {
          grid.set(b.grid);
          changed = true;
        } else if (b.status === 'contradiction') {
          grid.set(a.grid);
          changed = true;
        } else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i]!;
              changed = true;
            }
          }
          if (changed) {
            r = this.lineSolve(grid, spent, limit, null, null);
            if (r.status !== 'stuck') return r.status;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // The unknown cell to branch on: the first unknown cell of the line with
  // the fewest unknown cells.
  branchCell(grid: Int8Array): number {
    const W = this.w;
    const H = this.h;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * W + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    return best;
  }

  // Depth-first search for one solution, within the work budget. Returns
  // the solved grid, or null.
  search(grid: Int8Array, spent: { count: number }, limit: number): Int8Array | null {
    if (spent.count >= limit) return null;
    const status = this.probe(grid, spent, limit);
    if (spent.count >= limit) return null;
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
    const cell = this.branchCell(grid);
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const s = this.search(g, spent, limit);
      if (s) return s;
      if (spent.count >= limit) return null;
    }
    return null;
  }

  solve(limit: number): { grid: Int8Array; solved: boolean; work: number } {
    const spent = { count: 0 };
    const grid = new Int8Array(this.w * this.h).fill(UNKNOWN);
    const found = this.search(grid, spent, limit);
    if (found) return { grid: found, solved: true, work: spent.count };
    return { grid, solved: false, work: spent.count };
  }
}

function loadPuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const parseClue = (l: string): number[] =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  return {
    width: width!,
    height: height!,
    rows: lines.slice(1, 1 + height!).map(parseClue),
    cols: lines.slice(1 + height!, 1 + height! + width!).map(parseClue),
  };
}

function main(): void {
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    const puzzle = loadPuzzle(
      readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'),
    );
    const cells = puzzle.width * puzzle.height;
    const limit = cells <= 1000 ? WORK_SMALL : cells <= 2500 ? WORK_MID : WORK_BIG;
    const solver = new Solver(puzzle);
    const { grid, solved } = solver.solve(limit);
    const out: string[] = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) {
        row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
      }
      out.push(row);
    }
    void solved;
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
  }
}

main();
