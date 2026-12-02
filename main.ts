// Nonogram solver, written anew for make.fun nonogram-solver-01-run-20261202.
//
// Idea: a row or column is a tiny machine whose state is how many clue
// blocks are done plus how long the block now open is. Running that machine
// forwards and backwards over a line shows which squares are forced; forced
// squares ripple across the grid through a worklist; and when the ripple
// stops, a depth-first search guesses whole lines (or single squares) until
// a grid fits every clue.
//
// Nothing here depends on timing or chance: no clock reads, no random
// choices, and the search is capped by counting nodes, so a second run
// writes exactly the same bytes as the first.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search effort is measured in nodes, never in seconds.
let usedNodes = 0;
const NODE_BUDGET_TOTAL = 6000;
// A 50-and-under grid is small enough that search can plausibly finish it,
// so it gets a real allowance; the 60-70 grids get only a small allowance
// and are abandoned quickly when they resist.
const NODE_BUDGET_MID = 3000;
const NODE_BUDGET_BIG = 800;

// Square contents: -1 not yet decided, 0 blank, 1 inked.
const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// ---------------------------------------------------------------------------
// One line's forward/backward reachability tables.
//
// A state is (blocks finished, length of the block currently open). A line
// is finished either when all blocks are done and no block is open, or when
// the last block runs right up to the line's final square.
// ---------------------------------------------------------------------------
interface LineModel {
  len: number;
  k: number;
  maxRun: number;
  stride: number;
  states: number;
  clue: number[];
  fwd: Uint8Array;
  bwd: Uint8Array;
}

function stateAt(m: LineModel, b: number, r: number): number {
  return b * m.stride + r;
}

// Where (b, r) goes when the next square is `v`, or -1 if `v` is impossible
// from there.
function advance(m: LineModel, b: number, r: number, v: number): number {
  if (v === EMPTY) {
    if (r > 0) {
      if (b < m.k && r === m.clue[b]) return stateAt(m, b + 1, 0);
      return -1;
    }
    return stateAt(m, b, 0);
  }
  if (b >= m.k) return -1;
  if (r === 0) return stateAt(m, b, 1);
  return r < m.clue[b]! ? stateAt(m, b, r + 1) : -1;
}

function accepts(m: LineModel, b: number, r: number): boolean {
  if (b === m.k && r === 0) return true;
  return m.k > 0 && b === m.k - 1 && r === m.clue[m.k - 1];
}

function makeLineModel(cells: Int8Array, clue: number[]): LineModel | null {
  const len = cells.length;
  const k = clue.length;
  let maxRun = 0;
  for (let i = 0; i < k; i++) if (clue[i]! > maxRun) maxRun = clue[i]!;
  const stride = maxRun + 1;
  const states = (k + 1) * stride;
  const m: LineModel = {
    len,
    k,
    maxRun,
    stride,
    states,
    clue,
    fwd: new Uint8Array((len + 1) * states),
    bwd: new Uint8Array((len + 1) * states),
  };
  m.fwd[stateAt(m, 0, 0)] = 1;
  for (let pos = 0; pos < len; pos++) {
    const known = cells[pos]!;
    const from = pos * states;
    const to = (pos + 1) * states;
    for (let b = 0; b <= k; b++) {
      for (let r = 0; r <= maxRun; r++) {
        if (!m.fwd[from + stateAt(m, b, r)]) continue;
        if (known !== FILLED) {
          const s = advance(m, b, r, EMPTY);
          if (s >= 0) m.fwd[to + s] = 1;
        }
        if (known !== EMPTY) {
          const s = advance(m, b, r, FILLED);
          if (s >= 0) m.fwd[to + s] = 1;
        }
      }
    }
  }
  let winnable = false;
  for (let b = 0; b <= k; b++) {
    for (let r = 0; r <= maxRun; r++) {
      if (m.fwd[len * states + stateAt(m, b, r)] && accepts(m, b, r)) winnable = true;
    }
  }
  if (!winnable) return null;
  for (let b = 0; b <= k; b++) {
    for (let r = 0; r <= maxRun; r++) {
      if (accepts(m, b, r)) m.bwd[len * states + stateAt(m, b, r)] = 1;
    }
  }
  for (let pos = len - 1; pos >= 0; pos--) {
    const known = cells[pos]!;
    const from = pos * states;
    const to = (pos + 1) * states;
    for (let b = 0; b <= k; b++) {
      for (let r = 0; r <= maxRun; r++) {
        const s = stateAt(m, b, r);
        let canFinish = false;
        if (known !== FILLED) {
          const u = advance(m, b, r, EMPTY);
          if (u >= 0 && m.bwd[to + u]) canFinish = true;
        }
        if (!canFinish && known !== EMPTY) {
          const u = advance(m, b, r, FILLED);
          if (u >= 0 && m.bwd[to + u]) canFinish = true;
        }
        if (canFinish) m.bwd[from + s] = 1;
      }
    }
  }
  return m;
}

// Count the line's completions, stopping at cap + 1, so a return of cap + 1
// means "more than cap" rather than an exact count.
function countWays(cells: Int8Array, clue: number[], cap: number): number {
  const len = cells.length;
  const k = clue.length;
  let maxRun = 0;
  for (let i = 0; i < k; i++) if (clue[i]! > maxRun) maxRun = clue[i]!;
  const stride = maxRun + 1;
  const states = (k + 1) * stride;
  const at = (b: number, r: number): number => b * stride + r;
  const ceiling = cap + 1;
  let here = new Float64Array(states);
  let there = new Float64Array(states);
  here[at(0, 0)] = 1;
  for (let pos = 0; pos < len; pos++) {
    const known = cells[pos]!;
    there.fill(0);
    for (let b = 0; b <= k; b++) {
      for (let r = 0; r <= maxRun; r++) {
        const ways = here[at(b, r)];
        if (ways === 0) continue;
        if (known !== FILLED) {
          let s = -1;
          if (r === 0) s = at(b, 0);
          else if (b < k && r === clue[b]) s = at(b + 1, 0);
          if (s >= 0) there[s] = Math.min(ceiling, there[s]! + ways);
        }
        if (known !== EMPTY && b < k) {
          let s = -1;
          if (r === 0) s = at(b, 1);
          else if (r < clue[b]!) s = at(b, r + 1);
          if (s >= 0) there[s] = Math.min(ceiling, there[s]! + ways);
        }
      }
    }
    const swap = here;
    here = there;
    there = swap;
  }
  let total = 0;
  for (let b = 0; b <= k; b++) {
    for (let r = 0; r <= maxRun; r++) {
      const accepting =
        (b === k && r === 0) ||
        (k > 0 && b === k - 1 && r === clue[k - 1]);
      if (accepting) total = Math.min(ceiling, total + here[at(b, r)]!);
    }
  }
  return total;
}

// The squares pinned down by the tables: a square's value when every
// completion agrees on it, UNKNOWN where completions disagree. Decided
// squares are copied through unchanged. (No contradiction can surface here,
// because the caller only calls this with a model that exists.)
function certainCells(m: LineModel, cells: Int8Array): Int8Array {
  const { len, k, maxRun, states } = m;
  const certain = new Int8Array(len).fill(UNKNOWN);
  for (let p = 0; p < len; p++) {
    const known = cells[p]!;
    if (known !== UNKNOWN) {
      certain[p] = known;
      continue;
    }
    let blankWorks = false;
    let inkWorks = false;
    const from = p * states;
    const to = (p + 1) * states;
    for (let b = 0; b <= k && !(blankWorks && inkWorks); b++) {
      for (let r = 0; r <= maxRun; r++) {
        if (!m.fwd[from + stateAt(m, b, r)]) continue;
        if (!blankWorks) {
          const u = advance(m, b, r, EMPTY);
          if (u >= 0 && m.bwd[to + u]) blankWorks = true;
        }
        if (!inkWorks) {
          const u = advance(m, b, r, FILLED);
          if (u >= 0 && m.bwd[to + u]) inkWorks = true;
        }
        if (blankWorks && inkWorks) break;
      }
    }
    if (blankWorks && !inkWorks) certain[p] = EMPTY;
    else if (inkWorks && !blankWorks) certain[p] = FILLED;
  }
  return certain;
}

// Up to `limit` completions of the line as arrays of 0/1, found by walking
// the machine and cutting off any path the backward table rules out. Ink is
// tried before blank, following the planted pictures' lean toward ink.
function listWays(m: LineModel, cells: Int8Array, limit: number): number[][] {
  const results: number[][] = [];
  const trial = new Int8Array(m.len);
  const walk = (i: number, b: number, r: number): void => {
    if (results.length >= limit) return;
    if (i === m.len) {
      if (accepts(m, b, r)) results.push(Array.from(trial));
      return;
    }
    const known = cells[i]!;
    for (const v of [FILLED, EMPTY]) {
      if (known !== UNKNOWN && known !== v) continue;
      const u = advance(m, b, r, v);
      if (u < 0) continue;
      if (!m.bwd[(i + 1) * m.states + u]) continue;
      trial[i] = v;
      walk(i + 1, Math.floor(u / m.stride), u % m.stride);
      if (results.length >= limit) return;
    }
  };
  walk(0, 0, 0);
  return results;
}

// ---------------------------------------------------------------------------
// Whole-puzzle solver.
// ---------------------------------------------------------------------------
interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

class Solver {
  w: number;
  h: number;
  rowHints: number[][];
  colHints: number[][];
  board: Int8Array;
  limit: number;
  blank: number;
  // One line's worth of scratch space, reused everywhere.
  buf: Int8Array;

  constructor(p: Puzzle, limit: number) {
    this.w = p.width;
    this.h = p.height;
    this.rowHints = p.rows;
    this.colHints = p.cols;
    this.board = new Int8Array(p.width * p.height).fill(UNKNOWN);
    this.limit = limit;
    this.blank = p.width * p.height;
    this.buf = new Int8Array(Math.max(p.width, p.height));
  }

  // Read line li (rows 0..h-1, then columns) into buf; return its length.
  fetchLine(li: number): number {
    const w = this.w;
    if (li < this.h) {
      for (let x = 0; x < w; x++) this.buf[x] = this.board[li * w + x]!;
      return w;
    }
    const c = li - this.h;
    for (let y = 0; y < this.h; y++) this.buf[y] = this.board[y * w + c]!;
    return this.h;
  }

  hintOf(li: number): number[] {
    return li < this.h ? this.rowHints[li]! : this.colHints[li - this.h]!;
  }

  // Check a line that is already fully decided against its clue, directly.
  lineChecksOut(li: number): boolean {
    const len = this.fetchLine(li);
    const clue = this.hintOf(li);
    let bi = 0;
    let run = 0;
    for (let i = 0; i < len; i++) {
      if (this.buf[i] === FILLED) run++;
      else {
        if (run > 0) {
          if (bi >= clue.length || clue[bi] !== run) return false;
          bi++;
          run = 0;
        }
      }
    }
    if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
    }
    return bi === clue.length;
  }

  // Run line solving to a fixpoint, starting only from the `seed` lines:
  // after the first pass, only lines that gained a new square need solving
  // again. Answers 'solved', 'stuck', or 'contradiction'.
  propagate(seed: number[]): string {
    const w = this.w;
    const h = this.h;
    const lineCount = w + h;
    const queued = new Uint8Array(lineCount);
    const queue: number[] = [];
    for (const li of seed) {
      if (!queued[li]) {
        queue.push(li);
        queued[li] = 1;
      }
    }
    let head = 0;
    while (head < queue.length) {
      const li = queue[head++]!;
      queued[li] = 0;
      const len = this.fetchLine(li);
      let undecided = false;
      for (let i = 0; i < len; i++) {
        if (this.buf[i] === UNKNOWN) {
          undecided = true;
          break;
        }
      }
      if (!undecided) {
        if (!this.lineChecksOut(li)) return 'contradiction';
        continue;
      }
      const m = makeLineModel(this.buf.subarray(0, len), this.hintOf(li));
      if (m === null) return 'contradiction';
      const certain = certainCells(m, this.buf.subarray(0, len));
      const isRow = li < h;
      for (let i = 0; i < len; i++) {
        const v = certain[i]!;
        if (v === UNKNOWN) continue;
        let pos: number;
        let cross: number;
        if (isRow) {
          pos = li * w + i;
          cross = h + i;
        } else {
          pos = i * w + (li - h);
          cross = i;
        }
        if (this.board[pos] === UNKNOWN) {
          this.board[pos] = v;
          this.blank--;
          if (!queued[cross]) {
            queue.push(cross);
            queued[cross] = 1;
          }
        }
      }
    }
    return this.blank === 0 ? 'solved' : 'stuck';
  }

  // Undecided squares left in line li.
  blankInLine(li: number): number {
    const w = this.w;
    let c = 0;
    if (li < this.h) {
      for (let x = 0; x < w; x++) if (this.board[li * w + x] === UNKNOWN) c++;
    } else {
      const col = li - this.h;
      for (let y = 0; y < this.h; y++) if (this.board[y * w + col] === UNKNOWN) c++;
    }
    return c;
  }

  // Stamp a full line assignment onto the board (a square must be undecided
  // or already equal to the value given); return the crossing lines that
  // gained a square.
  placeLine(li: number, values: number[]): number[] {
    const w = this.w;
    const h = this.h;
    const changed: number[] = [];
    const seen = new Uint8Array(w + h);
    const isRow = li < h;
    for (let i = 0; i < values.length; i++) {
      let pos: number;
      let cross: number;
      if (isRow) {
        pos = li * w + i;
        cross = h + i;
      } else {
        pos = i * w + (li - h);
        cross = i;
      }
      if (this.board[pos] === UNKNOWN) {
        this.board[pos] = values[i]!;
        this.blank--;
        if (!seen[cross]) {
          seen[cross] = 1;
          changed.push(cross);
        }
      }
    }
    return changed;
  }

  // Pick the next guess. Counting completions for every line at every node
  // would be far too slow, so only the single most constrained line — the
  // one with the fewest undecided squares — is ever counted. The result is
  // either a whole-line branch ({line, placements}) or a one-square branch
  // ({cell}).
  nextBranch():
    | { kind: 'line'; line: number; placements: number[][] }
    | { kind: 'cell'; cell: number }
    | null {
    const w = this.w;
    const h = this.h;
    const lineCount = w + h;
    const COUNT_CAP = 12;
    let tightest = -1;
    let fewestBlank = Infinity;
    for (let li = 0; li < lineCount; li++) {
      const u = this.blankInLine(li);
      if (u > 0 && u < fewestBlank) {
        fewestBlank = u;
        tightest = li;
        if (u === 1) break;
      }
    }
    if (tightest < 0) return null;
    if (fewestBlank <= 16) {
      const len = this.fetchLine(tightest);
      const ways = countWays(
        this.buf.subarray(0, len),
        this.hintOf(tightest),
        COUNT_CAP,
      );
      if (ways >= 2 && ways <= COUNT_CAP) {
        const m = makeLineModel(
          this.buf.subarray(0, len),
          this.hintOf(tightest),
        );
        if (m !== null) {
          const placements = listWays(m, this.buf.subarray(0, len), ways);
          if (placements.length >= 2) {
            return { kind: 'line', line: tightest, placements };
          }
        }
      }
    }
    // Otherwise guess one square: the first undecided square of that line.
    if (tightest < h) {
      for (let x = 0; x < w; x++) {
        if (this.board[tightest * w + x] === UNKNOWN) {
          return { kind: 'cell', cell: tightest * w + x };
        }
      }
    } else {
      const col = tightest - h;
      for (let y = 0; y < h; y++) {
        if (this.board[y * w + col] === UNKNOWN) return { kind: 'cell', cell: y * w + col };
      }
    }
    return null;
  }

  // Depth-first search; the `seed` lines are propagated first. True once
  // this.board holds a finished, clue-fitting grid.
  dfs(seed: number[], spent: { count: number }): boolean {
    if (usedNodes >= NODE_BUDGET_TOTAL || spent.count >= this.limit) return false;
    usedNodes++;
    spent.count++;
    const status = this.propagate(seed);
    if (status === 'contradiction') return false;
    if (status === 'solved') return true;
    const branch = this.nextBranch();
    if (branch === null) return true;
    const saved = this.board.slice();
    const savedBlank = this.blank;
    if (branch.kind === 'line') {
      for (const placement of branch.placements) {
        this.board = saved.slice();
        this.blank = savedBlank;
        const changed = this.placeLine(branch.line, placement);
        if (this.dfs(changed, spent)) return true;
        if (usedNodes >= NODE_BUDGET_TOTAL || spent.count >= this.limit) {
          this.board = saved;
          this.blank = savedBlank;
          return false;
        }
      }
    } else {
      const cell = branch.cell;
      const row = Math.floor(cell / this.w);
      const col = cell % this.w;
      for (const v of [FILLED, EMPTY]) {
        this.board = saved.slice();
        this.blank = savedBlank;
        this.board[cell] = v;
        this.blank--;
        if (this.dfs([row, this.h + col], spent)) return true;
        if (usedNodes >= NODE_BUDGET_TOTAL || spent.count >= this.limit) {
          this.board = saved;
          this.blank = savedBlank;
          return false;
        }
      }
    }
    this.board = saved;
    this.blank = savedBlank;
    return false;
  }

  solve(): boolean {
    if (usedNodes >= NODE_BUDGET_TOTAL) return false;
    const all: number[] = [];
    for (let i = 0; i < this.w + this.h; i++) all.push(i);
    const spent = { count: 0 };
    return this.dfs(all, spent);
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
    const cap = cells <= 2500 ? NODE_BUDGET_MID : NODE_BUDGET_BIG;
    const solver = new Solver(puzzle, cap);
    solver.solve();
    const out: string[] = [];
    for (let y = 0; y < puzzle.height; y++) {
      let row = '';
      for (let x = 0; x < puzzle.width; x++) {
        const v = solver.board[y * puzzle.width + x]!;
        row += v === FILLED ? '#' : '.';
      }
      out.push(row);
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
  }
}

main();
