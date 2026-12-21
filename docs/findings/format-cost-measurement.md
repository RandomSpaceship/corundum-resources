# The cost of formats at the first compile of a preamble (2026-10-22)

lazytex has two kinds of format on top of `pdflatex.fmt`:

- a **per-preamble format**: the preamble of one document, built on the
  device (`formatKey()`). It cannot change a document.
- a **shared format**: a preamble of the app. All documents of its
  `\documentclass` line compile with it in preamble form
  (`toPreambleForm()`). It can change a document, so lazytex has a screen
  and a check for it (`formats/`).

A shared format helps only at the first compile of a new preamble. After
that compile, a per-preamble format is available. This measurement gives
the cost at that first compile, to decide if lazytex keeps shared formats.

## Results

- **A per-preamble format costs about 230 to 260 ms at the first compile**
  of a typical article note in desktop Chromium. The build plus the first
  compile take 420 to 450 ms, against 190 to 210 ms without a format.
- **For a TikZ document, the cost is about 280 ms** (600 ms against 330 ms).
  In corundum, all TikZ documents have the same preamble, so this cost occurs
  one time, not one time for each document.
- **A heavy preamble costs about 380 to 460 ms at the first compile**
  (`motor-circuit`: 1,276 ms against 816 ms). After that, its format makes
  each compile 50% faster (407 ms).
- **For a light article note, a format gives almost nothing after the first
  compile.** With a format, the compile takes 170 to 190 ms. Without a
  format, it takes 186 to 207 ms. Most of the 180 ms is the cost of a
  compile in this engine, not the preamble.
- **A shared format saves only the format build** (case D against case B):
  about 230 to 260 ms for an article note, about 380 ms for TikZ. It also
  has the problems of the bogus notes (below).
- **The desktop is fast enough for the limit of about 1 s.** All typical
  documents are at 0.6 s or less in case B. If a phone is at most about 5
  times slower, the phone is in its limit of about 5 s. So we did not
  measure on Android.
- **A per-preamble format is 3.6 MB for an article, and 4.4 to 8.2 MB for
  TikZ.** The `.fmt` files of many different preambles need storage: for
  example, 50 article preambles need about 180 MB.
- Node gives the same results within about 10%. The browser is a little
  slower, because each run sends messages to the worker.

### The bogus notes

The example app's shared article format (`shared-article.tex`: `amsmath`,
`amssymb`, `amsthm`) and three notes with their own preamble lines
(lazytex `example/documents/note-*.tex`). Found with lazytex's
`check_formats_neutral.py` and `screen_preamble.py --compare`:

| Note | Own preamble lines | With the shared format |
|---|---|---|
| `note-lecture` | `geometry`, `amsmath`, macros, `\maketitle` | the same page |
| `note-physics` | `bm`, `booktabs`, `\newtheorem` | a changed page: `amsthm` changes its theorem |
| `note-option-clash` | `\usepackage[intlimits]{amsmath}` | an error: "Option clash for package amsmath" |

So a shared format with only three common packages already changes or stops
typical notes. A shared format cannot hold a package that notes load with
options. A per-preamble format has none of these problems.

## What this means for lazytex

The measurement supports the first row of the plan's decision rules: remove
shared formats, and keep only per-preamble formats. Use the default preamble
of the app (for example, corundum's TikZ preamble) as an ordinary per-preamble
format. Limit the number of `.fmt` files in the cache (for example, remove the
least recently used), because each is 3.6 to 8 MB.

The maintainer decided this on 2026-10-22: lazytex removed shared formats
(`toPreambleForm()`, `formats/`, `lib.checkFormatsNeutral`,
`lib.screenPreamble`). An app builds a format after the first compile of a
new preamble shows its result, so the first result does not wait for the
build.

## Conditions

- Machine: AMD Ryzen 7 5800X (8 cores, 16 threads), 23 GB RAM, Windows with
  WSL2 (Linux 6.18.54.1).
- lazytex at the `dev` branch of 2026-10-22, with uncommitted changes: the
  example site (`nix build .#example-site`) and the library
  (`nix build .#library`).
- Node: v24.21.0, lazytex `tools/measure_formats.cjs`, one engine for each
  document (full scope).
- Browser: headless Chromium 155 (from lazytex's nixpkgs), lazytex
  `tools/measure_formats_browser/` through `tests/run_browser_test.py`, one
  new worker for each document (full scope, both bundles). The times are
  wall times in the page.
- Before the timed runs, each document compiles one time in rounds, so that
  each package that it needs is installed. So no timed run downloads a
  package, and all runs are warm.
- Each value is the median of 5 runs.
- We did not record the memory of the worker.
  `performance.measureUserAgentSpecificMemory()` counts the full wasm
  reservation (phase 1), and this runner has no PSS measurement.
- Raw results: [`results/formats/`](results/formats/)
  (`20261022-node-formats.json`, `20261022-chromium-formats.json`).

## Cases

| Case | What runs |
|---|---|
| A | `compile` with `pdflatex.fmt` |
| B | `buildFormat` of the document's preamble (`mylatexformat`), then the first `compile` with that format |
| C | a later `compile` with the format of B |
| D | `compile` in preamble form with the shared format of the document's class |
| E | `buildFormat` of a shared format |

Desktop Chromium (median ms; the format size in KB):

| Document | A | B (build + compile) | C | D | `.fmt` |
|---|---|---|---|---|---|
| `minimal` (TikZ) | 295 | 572 (382 + 181) | 184 | 186 | 4,398 |
| `probe-tikz` | 331 | 611 (394 + 217) | 210 | 223 | 4,398 |
| `control-loop` | 328 | 602 (404 + 199) | 201 | 222 | 4,467 |
| `probe-article` | 188 | 420 (236 + 184) | 183 | 187 | 3,568 |
| `note-lecture` | 207 | 452 (259 + 186) | 191 | 194 | 3,603 |
| `note-physics` | 189 | 420 (240 + 178) | 181 | 183 | 3,574 |
| `note-option-clash` | 186 | 419 (249 + 170) | 169 | fails | 3,584 |
| `motor-circuit` (circuitikz, siunitx) | 816 | 1,276 (857 + 419) | 407 | 662 | 8,187 |
| `fm-plots` (pgfplots) | 1,479 | 1,859 (688 + 1,185) | 1,171 | 1,349 | 6,784 |

Case E: `shared-tikz` 468 ms (4,718 KB), `shared-article` 261 ms
(3,598 KB).

Node (median ms):

| Document | A | B (build + compile) | C | D |
|---|---|---|---|---|
| `minimal` | 292 | 526 (342 + 184) | 185 | 189 |
| `probe-tikz` | 321 | 563 (344 + 215) | 214 | 222 |
| `probe-math` | 304 | 533 (340 + 192) | 193 | 200 |
| `control-loop` | 330 | 567 (359 + 203) | 205 | 223 |
| `probe-article` | 189 | 392 (200 + 192) | 183 | 185 |
| `note-lecture` | 206 | 420 (228 + 193) | 181 | 191 |
| `note-physics` | 185 | 391 (208 + 186) | 179 | 181 |
| `note-option-clash` | 189 | 395 (214 + 183) | 171 | fails |
| `motor-circuit` | 766 | 1,149 (754 + 393) | 391 | 630 |
| `fm-plots` | 1,422 | 1,747 (610 + 1,130) | 1,129 | 1,301 |

Case E: `shared-tikz` 415 ms, `shared-article` 230 ms.

Phase 1 ([`phase-1-browser-lazyfs.md`](phase-1-browser-lazyfs.md), "TikZ
formats") measured the spike engine with new workers (cold). It found
document format builds of 580 to 1,100 ms. Here the builds are warm, so they
are shorter (200 to 860 ms).
