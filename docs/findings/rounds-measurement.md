# Rounds and the time to the first PDF (2026-10-19)

Step 6 of [`plans/dependency-closures.md`](../plans/dependency-closures.md):
the rounds of package installs and the time to the first PDF, before and
after the measured closures (steps 1 to 3) and the scan (step 5).

## Conditions

- Tool: `tex/tools/measure_rounds.cjs` (deleted 2026-10-20; git history
  has it). Raw results:
  [`results/rounds/20261019-rounds.json`](results/rounds/20261019-rounds.json).
- The release engine and library in Node 24 (V8), on the desktop (NixOS WSL,
  16 cores). The stand-in for corundum's downloads
  (`tex/tests/package-source.cjs`) installs the packages from the release
  archives, or from the full tree for mirror packages.
- Each case starts with a new engine in the medium scope, with no
  installed packages. Each round does what corundum does with a `needs`
  result: install the packages and compile again, or change to the full
  scope. Each value is the median of 3 runs. The counts are the same in
  each run.
- **The time to the first PDF** is the engine start, the scans, the
  compiles and the scope changes. It does not include the downloads and the
  installs, because these are corundum's work. The table gives the number of
  packages and their archive bytes.
- Configurations:
  - **before:** closures from `depends` only (the index without the
    `loads` records), with the bundle's packages, and the log only. This is
    the library before step 1.
  - **loads:** the measured records, without the bundle's packages, and
    the log only (steps 1 to 3).
  - **now:** the same, with the scan before each compile (step 5).
- Documents:
  - `many-packages` (new, `tex/testdocs/`): a note that loads 14 packages
    of the medium scope that are not in the bundle (`tcolorbox`, `tikz-cd`,
    `hyperref`, `cleveref`, `chemfig`, `mhchem`, …). With the bundle.
  - `chessboard`: mirror packages, and a file that only the full scope has.
    With the bundle.
  - `motor-circuit` and `fm-plots` without the bundle: all their packages
    must install. This shows the closures, but corundum always has the
    bundle.

## Results

| Document | Configuration | Compiles | Install rounds | Packages | Download | First PDF |
|---|---|---|---|---|---|---|
| `many-packages` | before | 29 | 28 | 63 | 71.10 MB | 11.6 s |
| | loads | 30 | 29 | 48 | 70.95 MB | 11.9 s |
| | **now** | **12** | **12** | 48 | 70.95 MB | **7.6 s** |
| `chessboard` | before | 10 | 8 (and 1 scope change) | 8 | 4.08 MB | 2.1 s |
| | loads | 10 | 8 (and 1) | 8 | 4.08 MB | 2.1 s |
| | **now** | **8** | 8 (and 1) | 8 | 4.08 MB | **1.9 s** |
| `motor-circuit`, no bundle | before | 18 | 17 | 30 | 5.10 MB | 6.6 s |
| | loads | 7 | 6 | 27 | 5.08 MB | 2.4 s |
| | **now** | **3** | **3** | 27 | 5.08 MB | **1.8 s** |
| `fm-plots`, no bundle | before | 9 | 8 | 21 | 5.49 MB | 4.3 s |
| | loads | 5 | 4 | 17 | 5.50 MB | 2.2 s |
| | **now** | **2** | **2** | 17 | 5.50 MB | **1.9 s** |

The bundle documents need no install in each configuration.

- **The scan removes most compiles.** With the scan, a round that the scan
  finds costs no compile. `many-packages` needs 12 compiles, not 29, and
  its first PDF comes 4.0 s sooner. On Android, each compile that the scan
  removes saves more.
- **The measured records help where the packages are measured.** For
  `motor-circuit` and `fm-plots`, the records cut the compiles by more than
  half. For `many-packages` and `chessboard`, they change nothing: most of
  their packages are not measured (only the hosted list is measured).
- **The bundle rule saves downloads, but it can add rounds.** In
  `many-packages`, it removes 15 packages from the downloads. But `pgf`,
  `latex` and `amsfonts` then come one at a time from the log, because the
  document reads files of them that the bundle does not have. The
  difference in bytes is 0.15 MB.
- **The scan is fast.** In the medium scope, a scan takes about 1 ms. The
  first scan in the full scope takes about 70 ms, because it makes the
  table of file names (see below). The log path makes the same table at
  its first missing file.

## What stays

The rounds that stay after the scan, for `many-packages` (12 rounds):

1. The scan: the 14 packages, `tools`, and 22 packages from the closures.
2. `simplekv`: `chemfig` loads it, but TeX Live's `depends` does not list it.
3. `tikzfill`, `pdfcol`, `listings`, `listingsutf8`: `tcolorbox` loads them
   only with its option `most`. A record with the default options does not
   show them.
4. `pgf`, `latex`, `amsfonts`: bundle packages (see above).
5. `cm`, `ec`, `cm-super`: fonts. TeX stops at the first missing font, so
   each font package costs one round.

For `chessboard`: the scope change, `chessboard` from the scan, then
`chessfss`, `xifthen`, `ifmtarg` and `iftex` (TeX Live lists no
dependencies for `chessboard`), `latex` and `amsfonts` (bundle packages),
and `skaknew` (a font).

## One symbol costs 65 MB

`many-packages` uses one glyph of the TS1 encoding (`textcomp`). pdfTeX
then reads `tcrm1000.tfm` from `ec`, and the Type 1 font `sfrm1000.pfb`
from `cm-super`. The `cm-super` archive is 64.6 MB, so this one symbol
costs 91 % of the document's downloads. The glyph was not identified. The
document has no TS1 command, so it probably comes from one of the packages.

corundum's warning before a download must give the size. A user can then
refuse the download, or change the document.

## A fault that the measurement found

The scan made the table of file names (`packagesWithFileName()`) at each
first compile, also for documents that need nothing. The table takes 7 to
30 ms to make in the medium scope, and 62 ms in the full scope. Before the
scan, only a compile with a missing file made it. Now the analysis checks
the bundle's file names first. If the bundle has one of the names of a
file, the file is available. So the scan of a bundle document makes no
table, and a Node test checks this. In Chromium, the first compile of
`minimal` took 257 ms after the change (254 ms in phase 6).

## Possible next changes

These would remove more rounds. The maintainer's decisions (2026-10-19)
are after each item, and in the plan (decisions 18 to 23).

1. **Measure all of medium** (planned for later). This gives records for
   `chemfig`, `tcolorbox` and the others, and it finds loads that
   `depends` does not list (`simplekv`). Measuring the full scope too
   would help `chessboard`. A record still does not show loads that depend
   on the options (`tcolorbox` with `most`). **Decided: later, as planned.**
2. **Bundle packages in the closures, by file.** The measurement already
   knows which files each package reads (`loads.json` has the files). A
   closure could list a bundle package only if the record reads a file of
   it that the bundle does not have. This needs the files in the index, or
   a list of them in the release. **Decided: no.**
3. **Fonts.** One round for each font package is the largest remaining
   cost for documents with text fonts. No simple fix is known. **Decided:
   acceptable.**
4. **Large font packages.** `cm-super` (64.6 MB) for one glyph is a lot. A
   download of single files for large font packages would need a change to
   corundum's download model. **Decided: no. corundum's warning gives the
   size.**
5. **A prefetch of installed files** (not part of the rounds). With all
   packages installed, a new engine makes 84 requests (3.6 MB) for
   `many-packages`, and 21 (9.9 MB) for `chessboard`. On the desktop, this
   costs 50 to 80 ms. On Android, at 9 to 15 ms for each request, it can
   cost about 1 s. **Decided: measure on the Pixel 9 first (phase 8).** If
   parallel requests overlap there, corundum can keep the files that a
   compile read for each note, and the worker can fetch them before the
   next cold compile. A longer worker timeout is the other choice.
