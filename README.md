# Rubik's Cube Solver

An entry for make.fun's "Build the best Rubik's Cube solver" bounty
(29 November 2026): read scrambled cubes, write short solutions.

## Run

The program follows the make.fun program/v1 contract for this
competition. It is a single dependency-free TypeScript file, run with
Node 22's built-in type stripping:

```sh
node main.ts
```

It reads every `<input>/<instance-id>/cube.txt` — a 54-letter facelet
string in Kociemba order (faces U, R, F, D, L, B) — and writes
`<output>/<instance-id>/solution.txt` with space-separated moves in
the half-turn metric (e.g. `R U' F2 ...`). Input and output roots come
from `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` (defaults `/input`
and `/output`).

## How it solves

A Kociemba two-phase search written from scratch (cubie model,
coordinate move tables and BFS pruning tables are all generated in
memory at startup; nothing is read from disk and there is no network
use):

- Every cube is attacked from six views — the three two-phase axis
  choices, each on the cube and on its inverse — with solutions mapped
  back through the matching whole-cube conjugation.
- Search effort is allocated in passes (a guaranteed first pass per
  instance, then improvement passes for the instances still above a
  length threshold) under one global node budget. Budgets are pure
  node counters, never wall-clock reads, so repeated runs produce
  byte-identical output.
- Typical results on 16–18-move scrambles: every cube solved,
  solutions averaging about 18–19 moves, worst case 20, in roughly
  30 seconds for a 10-instance set on one core.

## License

MIT — see `LICENSE`.
