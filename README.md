# nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/lwyWei/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/lwyWei/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A fresh nonogram solver in a single `main.ts` (Node 22, standard library only). It reads the 10 puzzles of a set and writes a satisfying grid for each, for a practice score of 600,000 (house baseline line-guess 1.0.0: 200,000).

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Outside the grader it reads `$MAKEFUN_INPUT_DIR` (default `/input`) and writes to `$MAKEFUN_OUTPUT_DIR` (default `/output`), one `solution.txt` per instance.

## How the program works

- **Exact line solving.** Each row and column is solved by dynamic programming over its block clues: a forward pass (which blocks fit in a prefix) and a backward pass (which fit in a suffix), both enforcing the mandatory empty cell between neighbouring blocks. A cell is fixed only when every placement consistent with the known cells agrees on it. The DP was validated against brute-force enumeration on 20,000 random small lines (0 mismatches).
- **Propagation.** Fixed cells are propagated across rows and columns to a fixed point, using a work queue seeded only with the lines a change touches.
- **Single-cell probing.** At the root, every unknown cell is tried both ways with propagation; when one value contradicts, the cell is fixed to the other and the grid is re-propagated at once, so later trials stay cheap. Each trial runs under its own small line budget, so an inconclusive trial only leaves the cell alone — probing only ever applies sound deductions. On the practice set this is what cracks the medium puzzles: it cuts i005 from 1,874 unknown cells to 26 and i006 from 1,851 to 25.
- **Search.** Depth-first search branches on the line with the fewest unknown cells — over its placements when there are few (at most 16), otherwise on a single cell of that line, filled first.
- **Determinism.** Every budget is counted in work (line solves and search nodes, per puzzle by area), never in wall-clock time, so two runs write identical bytes. No network, no randomness, no clock reads. Solution files are written mode 0644.

## Practice set results

| instance | size | result | points |
| --- | --- | --- | --- |
| i001 | 22×17 | solved | 1,000 |
| i002 | 23×20 | solved | 1,000 |
| i003 | 30×24 | solved | 1,000 |
| i004 | 26×21 | solved | 1,000 |
| i005 | 44×43 | solved | 1,000 |
| i006 | 49×40 | solved | 1,000 |
| i007 | 61×66 | unsolved | 0 |
| i008 | 60×67 | unsolved | 0 |
| i009 | 65×69 | unsolved | 0 |
| i010 | 65×68 | unsolved | 0 |

Score 600,000 of 1,000,000; one run takes about 7 seconds on one CPU, inside the 60-second wall budget.

## Files

- `main.ts` — the entry program (the whole solver)
- `LICENSE` — MIT
- `README.md` — this file

## Known limitations

- The four largest puzzles (60–70 a side, planted at ~50% density) are barely constrained by line solving alone — propagation fixes almost none of their ~4,000 cells, and single-cell probing finds almost no contradictions there, so the search runs out of its counted budget. A simulated-annealing attempt (row block-shift moves, column minimum-flips energy) was tried and abandoned: it plateaus far from a solution.

---

<sub>Entered on [make.fun](https://make.fun/?ref=08qhw512&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
