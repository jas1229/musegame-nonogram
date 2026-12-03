[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jas1229/musegame-nonogram/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jas1229/musegame-nonogram/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver v3

A nonogram solver written from scratch for make.fun
`nonogram-solver-01-run-20261202`. It reads each puzzle from
`/input/<id>/puzzle.txt` (width and height, then the row clues top to
bottom and the column clues left to right) and writes a finished grid to
`/output/<id>/solution.txt`, one row per line, `#` for an inked square
and `.` for a blank one.

## Search strategy

- **Line machine**: every row and column is solved exactly with a
  block-placement DP (forward table: first j blocks in the first i cells;
  backward table: blocks j.. in cells i..). A cell is forced when every
  completion agrees on it. Runs to a fixed point through a worklist, so a
  square fixed in a row immediately re-solves its column, and so on.
- **Probing** (singleton consistency): when line solving stalls, each
  unknown cell is tried both ways on a copy, solving only its own row and
  column first; a value that contradicts is ruled out, and the cells both
  trials agree on are set. This is what cracks the 40–50-side puzzles:
  line solving alone leaves ~1,850 of ~1,900 cells unknown there, while
  one probing pass settles all but ~25.
- **Guessing**: depth-first search branches on the first unknown cell of
  the line with the fewest unknown cells, ink first. The first complete
  grid that fits every clue wins — a puzzle may have several solutions,
  and any of them counts.
- **Budgets**: all effort is counted in line solves, never in seconds, so
  repeated runs produce identical output. Small puzzles (≤1,000 cells)
  get 30,000 line solves, the 40–50-side tier 150,000, and the 60–70-side
  tier 50,000 as a lottery ticket. A puzzle the search cannot close still
  gets a complete, correctly formatted grid as a best effort.

## Results (practice set, grade-local)

| instance | size | result | work |
| --- | --- | --- | --- |
| i001 | 22×17 | solved | 128 |
| i002 | 23×20 | solved | 642 |
| i003 | 30×24 | solved | 265 |
| i004 | 26×21 | solved | 237 |
| i005 | 44×43 | solved | 75,971 |
| i006 | 49×40 | solved | 8,708 |
| i007 | 61×66 | unsolved | 50,001 |
| i008 | 60×67 | unsolved | 50,001 |
| i009 | 65×69 | unsolved | 50,001 |
| i010 | 65×68 | unsolved | 50,001 |

Score **600,000** (6/10), up from v2's 500,000 (5/10). Total bot runtime
~7s locally, ~19s under grade-local including harness overhead — well
inside the 60s wall. Two runs produce byte-identical output.

## Run

```
node main.ts
```

Node 22, standard library only, no network.
