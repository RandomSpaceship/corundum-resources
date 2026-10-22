# The `loads` records of all packages

Date: 2026-10-22. It follows [`loads-measurement.md`](loads-measurement.md),
which measures the hosted packages only. The format is in lazytex's
[`docs/formats.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/formats.md)
("Measured loads").

## Summary

- 3,517 of the 3,996 packages of the full scope have a `loads` record. 740
  entry files have their own record.
- 4,721 of 7,271 runs count.
- 479 packages have no record, because no run of the package counts. The
  library uses `depends` for them.
- The measurement takes 7 min 32 s with 16 workers (100 min of compile time).
  The peak memory is 14.8 GB.
- `loads.json` is 907 KB (82 KB gzipped). This is about 6 % of the gzipped
  `index-full.json` (1.39 MB).
- The two runs of `tugboat-plain` do not stop. The measurement now stops a
  run after 90 s (lazytex commit e15f710).
- The slowest run that ends takes 9.2 s (`homework.cls`).

## Conditions

- The release engine and the frozen TeX Live tree of lazytex at commit
  63ac710, in the full scope with all packages installed. Each run has a new
  engine and `pdflatex.fmt`, and no bundle.
- Node 24.21.0 on the dev machine (NixOS WSL, AMD Ryzen 7 5800X, 16 threads,
  23 GB of memory).
- The script is `index/measure_loads.cjs`, outside Nix, with a list of all
  package names except `tugboat-plain`. This run had the progress log, but
  not the time limit or the shared queue.
- The time is the wall time of GNU time. The memory is its maximum resident
  set size.

## Results

| | Count |
|---|---|
| Packages | 3,996 |
| Packages with a record | 3,517 |
| Packages with no entry files (empty record) | 521 |
| Packages with no record | 479 |
| Entry files (runs) | 7,271 |
| Runs that count | 4,721 |
| Entry files with their own record | 740 |

The runs that do not count, by the first error line:

| Runs | Reason |
|---|---|
| 1,556 | `! Undefined control sequence` (283 packages) |
| 306 | `! LaTeX Error` (for example a missing file) |
| 123 | The run did not read the file. Most are in the `-dev` packages (`latex-base-dev` 44, `latex-tools-dev` 42), which have the same file names as the release packages. |
| 95 | XeTeX or LuaTeX only (`fontspec`, `unicode-math`) |
| 57 | `! Package babel Error` |
| 413 | Other errors |
| 2 | `tugboat-plain`: no end, stopped by hand (separate run) |

## Time

- On 16 threads, 7,271 runs take 451 s of wall time.
- The slowest 20 runs that end take 5.2 s to 9.2 s. Most are document
  classes that load many packages.
- A 4-vCPU GitHub runner has a quarter of the threads. The estimate is 30 to
  45 minutes. A CI run must confirm this number.

## Memory

The peak memory is 14.8 GB for 16 workers, about 0.9 GB for each worker. A
4-vCPU runner has 16 GB. Four workers need about 3.7 GB.

## Hangs

The two entry files of `tugboat-plain` (`tugboat.sty` and `tugproc.sty`) are
plain TeX files. In LaTeX, their runs do not stop. In the first run, they ran
for more than 17 minutes before a stop by hand.

As a result, `measure_loads.cjs` now:

1. Gives the jobs to the workers from one queue.
2. Stops a run after 90 s. The run is a failure, and a new worker continues
   with the next jobs.
3. Writes a progress line every 10 s, and the name of each run that takes
   more than 20 s.

In a test run with `amsmath` and `tugboat-plain`, the two runs stop after
90 s, and `tugboat-plain` stays "not measured".
