[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jas1229/musegame-nonogram/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jas1229/musegame-nonogram/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram solver

A nonogram solver written from scratch for make.fun
`nonogram-solver-01-run-20261202`.

## What it does

It reads each puzzle from `/input/<id>/puzzle.txt` (width and height, then
the row clues top to bottom and the column clues left to right) and writes
a finished grid to `/output/<id>/solution.txt`, one row per line, `#` for
an inked square and `.` for a blank one.

## Search strategy

- **Line machine**: every row and column is run through a small automaton
  whose state is (blocks finished, length of the block now open). A forward
  pass plus a backward pass over that automaton finds the squares that are
  identical in every completion of the line.
- **Propagation**: forced squares are applied through a worklist, so a
  square fixed in a row immediately re-solves its column, and so on until
  nothing new is forced.
- **Guessing**: when propagation stalls, depth-first search picks the line
  with the fewest undecided squares. If that line has 2 to 12 completions,
  the search tries each whole-line placement (ink first); otherwise it
  guesses a single square of that line, ink first. The first complete grid
  that fits every clue wins — a puzzle may have several solutions, and any
  of them counts.
- **Budgets**: search is capped by counted nodes — 6,000 for the whole set,
  3,000 per grid of 50 a side or smaller, 800 per larger grid — never by
  the clock, so repeated runs produce identical output. A puzzle the
  search cannot close still gets a complete, correctly formatted grid as
  a best effort.

## Run

```
node main.ts
```

Node 22, standard library only, no network.
