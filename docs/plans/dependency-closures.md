# Plan: dependency closures, the scan, and the `needs` result

Status: built (steps 1 to 7, 2026-10-19), and now in lazytex. This file keeps the decisions
and their reasons. The behaviour as built is in
[`library/README.md`](https://github.com/RandomSpaceship/lazytex/blob/main/library/README.md) (lazytex) (the API, the scan, the normalizer,
the `needs` result) and [`docs/formats.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/formats.md) (lazytex) (the
`loads` records). The measurements are in
[`findings/loads-measurement.md`](../findings/loads-measurement.md) and
[`findings/rounds-measurement.md`](../findings/rounds-measurement.md). The
repo split has its own plan: [`repo-split.md`](repo-split.md).

## The problem

TeX stops at the first missing file. So each missing package costs one
round: a compile that fails, a result that names the package, an install,
and a new compile. On Android, each request over the custom scheme costs 9
to 15 ms, and a round costs much more. In the phase 3 test, `chessboard`
needed several rounds, because TeX Live lists no dependencies for it.

Before this plan, the library had only the `depends` closure, a
`needsPackages` result with download data, a `needsScope` result with two
fixed scope names, `mirrorPackages` in `ok`, and no normalizer.

## Who owns what at run time

| Data | Engine | Library | App (corundum) |
|---|---|---|---|
| Index files | Does not see them. It sees only file nodes and `ls-R`. | Reads them in the worker. It finds missing files, closures and needed packages. | Stores and serves them. Reads package entries to download, verify and unpack. |
| Bundle | Sees the preloaded files. | Reads the tar header as the list of preloaded files. | Ships and serves it. |
| Release manifest | Does not see it. | Reads it only for `formatKey()`. | Verifies each download against it, and pins the release. |
| Installed packages | Sees their files. | Gets the list from `packagesInstalled()`. | Owns the package cache. |
| Scopes | | Loads the index files that the app gives. | Decides which scope to use, and when to change it. |

So the library decides **what** a document needs. The app decides **where
it comes from** and **whether to get it**.

## Decisions (maintainer, 2026-10-19)

### Closures

1. **Keep `depends` as the fallback** for each package that has no
   measured record.
2. **Measure the hosted list first.** Measure all of medium later, not now,
   so that development stays fast.
3. **Measured records: one for each package, with a record for a file only
   where the entry files of a package differ** (for example `tools`,
   `oberdiek`, `amscls`, and the libraries of `pgf` and `pgfplots`).
   - The result of a closure is always a set of packages, because the app
     installs whole packages. The key only sets how precise the lookup is.
   - A miss on an internal file, and font packages (`.fd` files and
     `pdftex.map`, not `\usepackage`), use the record of the package.
   - **Lookup order** for a file: its own record, else its package's
     record, else the `depends` closure of its package.
4. **Always write the record of a measured package, also when it is
   empty.** So a missing record always means "not measured". An empty
   record for each of the 2,830 packages of medium adds 31 KB to
   `index-medium.json` (0.9 KB gzipped, 0.2 %).
5. **No top-level `loadsMeasurement`.** The build of the release records
   how to measure again.

### The scan

6. **The library scans the document before the compile.** Its advantages
   are larger than its costs. More tests (two paths that find packages) are
   acceptable.
7. **The scan reads only the preamble** (the text before
   `\begin{document}`).
8. **The scan has its own parser, and it does not use the normalizer.** It
   can be aggressive: it removes all comments, and it ignores what it does
   not understand. A mistake in it costs one download too many or one more
   round, never a wrong page or key.
9. **The client gets `scan(source)`.** It runs the scan of `compile()`
   without a compile. Its result also has `operations`, the list of the
   preamble's loads, for display. So corundum can download the packages of a
   note before the first compile, for example when the note opens, or after
   a sync for offline use. Nothing depends on `operations`.

### The result and the scopes

10. **One status, `needs`, replaces `needsPackages` and `needsScope`.** It
    has the packages to install from the loaded scope, and the files that
    no loaded index has.
11. **The result gives only what is needed, not where it comes from.** No
    `bytes`, `sha512` or `releaseArchive`: the app reads them from the
    index. `ok` gives `packagesRead`, not `mirrorPackages`.
12. **Each package tells why it is there** (`reason`), with the evidence in
    the package entry (`files` or `requiredBy`).
13. **Scopes belong to the app.** A scope is a list of index files that
    the app gives. The library has no fixed scope names. `findScope()`
    finds the smallest candidate scope that has a list of files.
14. **A refused download is the app's decision.** The compile cannot
    continue, and corundum shows its "compilation cancelled" state.

### The normalizer

15. **The library gets a source normalizer** for the cache keys (the format
    key and the SVG key), not for the scan.
16. **The engine compiles the original source**, never the normalized
    source. So a mistake in the normalizer can change a key, but never a
    page.
17. **The normalizer is conservative**: where it is not sure, it changes
    nothing, so that it never breaks a user's document. A mistake that
    gives two sources one key shows a wrong SVG or loads a wrong format. A
    key that is too strict only costs a new build. So it keeps all
    comments for `\catcode` and for commands that make verbatim commands
    (also the xparse commands).
18. **The format key stays the normalized text.** A list of operations
    (class, packages, options) is not a key: a preamble also has
    `\newcommand`, `\tikzset`, colours and lengths, and the order of
    options and packages can matter.

### Names

19. **Names (can change later):** `needs`, `packagesRead`, `findScope()`,
    `normalizeSource()`, `scan()` and `operations`. `packageInfo()` is not
    built: corundum reads the index itself.
20. **`requiredBy` is one string**, the first package that the library
    found. It can become a list later if an app needs more.

### After the measurement

From [`findings/rounds-measurement.md`](../findings/rounds-measurement.md):

21. **Measure all of medium later**, as planned (decision 2).
22. **The closures continue to leave out all bundle packages.** No closure
    by file. The rounds for `pgf`, `latex` and `amsfonts` are acceptable.
23. **One round for each font package is acceptable.**
24. **Large font packages stay whole packages.** corundum's warning before a
    download gives the size (for example `cm-super`, 64.6 MB).
25. **The reference set leaves out `many-packages.tex`.**
26. **A prefetch of installed files waits for the Pixel 9 measurements**
    (phase 8).

## Reasons

### The index records

- **The complete set, not the direct packages.** A measured run gives the
  complete set. To get the direct packages from it loses data, and the
  reader then must compute the closure again. `depends` stays direct,
  because TeX Live gives it that way.
- **Keep everything that the run reads**, also the packages that every
  document needs (`latex`, `l3kernel`). The library removes the installed
  packages and the bundle's packages.
- **Overrides in `files`:** the data of a file stays in one place, and the
  reader finds it with a lookup that it does already. The index can stay
  at `"version": 1`, because readers that do not know `loads` ignore it.
  Each reader (also corundum's Rust reader) must accept both forms of a file
  entry.
- **A record is a lower bound.** Package options and later commands can
  load more (for example `tcolorbox` with `most`). The scan and the log
  find the rest.
- **Cost of the measurement:** about 0.5 s for each compile. The hosted
  list takes 31 s with 16 workers. All of medium takes about 10 to 30
  minutes.

### The bundle rule

Without it, a first miss of `circuitikz`, `pgfplots`, `siunitx` or
`tikz-cd` costs 4 to 5 MB more, because each record lists `latex`,
`amsfonts`, `pgf` and other bundle packages. The index does not change:
the worker knows the bundle's packages from `bundle.tar`. A package that
the scan or the log names is always in the result, also a bundle package,
because the bundle has only some of its files.

### Why only the preamble

- `\documentclass` and `\usepackage` are permitted only in the preamble
  (LaTeX stops with "Can be used only in preamble"). So the main loads are
  all there.
- The body has most of the false positives: `verbatim`, `lstlisting` and
  examples in the text.
- The body can also have `\usetikzlibrary`, `\input` and `\include`. These
  are not frequent. The compile and its log find them.

### The scan: advantages

- **Fewer rounds.** `many-packages` needs 12 compiles, not 29 (step 6).
- **One download step.** The app can download all packages in parallel,
  with one progress display and one warning that names all mirror
  packages.
- **The user sees the cost first**, before any compile.
- **An early scope change.** A file that is not in the loaded scope is in
  the result before the first compile.
- **Low cost.** About 1 ms for each scan in the medium scope.

### The scan: risks

- **False positives cause installs that are not necessary**, for example a
  load in an `\iffalse` block. If the user refuses such a download, corundum
  can compile with `scan: false` (corundum's decision).
- **Two paths that find packages.** The scan and the log parsing must both
  stay correct, so the tests cover both (`tex/tests/scan.test.cjs`).
- **It sees only what the preamble names.** Loads in macros, conditionals,
  options or classes, and loads in the body, need the closures or the log.

### Protected text in the normalizer

In `\verb`, `\lstinline`, `\mintinline`, `\url`, and environments whose name
contains `verbatim`, `listing` or `minted`, `%` is not a comment. If the
normalizer changed them, two different sources could get the same key: for
example, `\verb|50%|abc` and `\verb|50%|xyz`. A name rule covers new
environments of these kinds without a list.

### Scopes

`findScope()` runs in the worker, which reads the indexes already, so a
large index (7.9 MB for `full-extra`) does not load and parse two times.
The number of rounds and downloads is the same as with `needsScope`. The
cost: an app must handle `needs.files`. An app that ignores them shows an
error where the old design changed the scope.

## As built (2026-10-19)

1. **Index:** `tex/index/measure_loads.cjs` measures the hosted list, and
   the release step writes the records. 34 of 35 packages measured.
2. **The result:** `needs` with `reason`, `files` and `requiredBy`;
   `packagesRead` in each result of `compile()`. A file name that is in
   `tex/latex-dev/` and in `tex/latex/` belongs first to the package that
   pdfLaTeX reads (an old fault: a missing `multicol.sty` asked for
   `latex-tools-dev`).
3. **Scopes:** a scope is a list of paths below the base URL, and
   `createTexEngine()` needs one. `setScope()` keeps the worker, and makes
   a new engine from what the worker has (99 ms in Chromium, no download).
   The memory peak while the old engine waits for the garbage collector is
   not measured (phase 8). `formatKey()` hashes each index file of the
   release, so a scope change keeps the key.
4. **The normalizer:** `js/src/normalize.ts`. Six test documents give the
   same page before and after normalization.
5. **The scan:** `js/src/scan.ts` and `analyzeScan()`. `compile()` and
   `buildFormat()` scan first (`scan: false` turns it off). The scan also
   stops at `\dump`, so it reads format sources.
6. **Measurement:** `tex/tools/measure_rounds.cjs`. It found a fault of
   step 5: the scan made the table of file names at each first compile.
   Now the bundle's file names come first.
7. **Docs:** this file, `AGENTS.md`, `docs/overview.md`, the README and
   `docs/index-format.md`.
