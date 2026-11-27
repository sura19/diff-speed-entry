[![diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/sura19/diff-speed-entry/rank.svg)](https://make.fun/leaderboard/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/sura19/diff-speed-entry/reward.svg)](https://make.fun/leaderboard/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Diff two texts faster

A from-scratch, dependency-free drop-in for makefun-diff 1.0.0 that answers
exactly as the reference does on every case — and faster.

## How it works

`solve.js` exports `run(input)`, which returns make.fun's own patch of the
case's input `{ old, new }`. It follows the competition's rule exactly: lines
cut after every `\n`, the common prefix then the common suffix, then Myers's
greedy search between them with make.fun's tie-break (a deletion wins when a
deletion and an insertion reach the same point), no edge diagonal pruned,
every run of equal lines followed as far as it goes; the patch lists
deletions before insertions, shows up to 3 kept lines around a change run,
and merges runs at most 6 kept lines apart into one hunk.

It is faster than the house baseline because the baseline keeps, for every
diagonal of every edit depth, a whole path object with a linked list of
components, allocating a fresh path and component per step, and compares
lines as strings. This module instead interns every distinct line to a small
integer id (so every line comparison in the search is one integer compare)
and runs Myers over a flat `Int32Array` of furthest-x values, one row per
edit depth, rebuilding the script by walking those rows backwards with the
same tie-break. No other part of the rule is changed.

`main.ts` is the program the harness runs as `node main.ts`: it reads every
case from `/input/cases.json`, answers each one alone with `run()`, and
writes `/output/answers.json`.

## Verification (practice set, 4 cases)

- All 4 practice cases produce answers byte-identical to the reference
  (`practice/reference/expected.json`); the kit scorer reports
  `passed: 1, cases_passed: 4/4`.
- Two runs on the same set produce byte-identical `answers.json`.
- Speed on this machine (median of 5 runs of the whole program, practice
  set): ~0.8 s vs ~1.7 s for the house baseline; on solve time alone
  (median of 7 reps): ~0.43 s vs ~1.27 s, about 3x faster.

## Files

- `solve.js` — the fast drop-in (dependency-free ES module).
- `main.ts` — the driver the harness runs.
- `LICENSE` — MIT.
