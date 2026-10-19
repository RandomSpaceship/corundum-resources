# Plan: dependency closures, the scan, and the `needs` result

Status: decided (maintainer, 2026-10-19). Steps 1 to 3 (the index records, the `needs` result, the scopes) are done. The other steps are not built yet.
"Not decided here" lists the points for the repo split. This plan is for the generic
repo after the repo split (see [`hosted-packages.md`](hosted-packages.md)).
It changes the library API and the index format, which quartz uses.

## The problem

TeX stops at the first missing file. So each missing package costs one
round: a compile that fails, a result that names the package, an install,
and a new compile. On Android, each request over the custom scheme costs 9
to 15 ms, and a round costs much more. A document that loads some packages
that are not installed can need many rounds. In the phase 3 test,
`chessboard` needed several rounds, because TeX Live lists no dependencies
for it.

## What exists now

- The index has `packages.<name>.depends`: the direct dependencies from the
  `depend` entries of TeX Live, without collections and without packages
  that the index does not have.
- The library computes the closure (`dependencyClosure()` in
  `js/src/scope.ts`). A `needsPackages` result gives the package and all
  packages of its closure that are not installed, with `bytes`, `sha512`
  and `releaseArchive`, and a separate `missingFiles` list.
- `needsScope` tells the app to change from `medium` to `full`. The library
  knows these two scopes by name, and it loads `index-full-extra.json` by
  itself to decide.
- The `ok` result has `mirrorPackages`: the packages that it read and that
  the release does not host.
- The library has no source normalizer. `formatKey()` hashes the source
  without changes.

## Who owns what at run time

| Data | Engine | Library | App (quartz) |
|---|---|---|---|
| Index files | Does not see them. It sees only file nodes and `ls-R`. | Reads them in the worker. It finds missing files, closures and needed packages. | Stores and serves them. Reads package entries to download, verify and unpack. |
| Bundle | Sees the preloaded files. | Reads the tar header as the list of preloaded files. | Ships and serves it. |
| Release manifest | Does not see it. | Reads it only for `formatKey()`. | Verifies each download against it, and pins the release. |
| Installed packages | Sees their files. | Gets the list from `packagesInstalled()`. | Owns the package cache. |
| Scopes | | Loads the index files that the app gives. | Decides which scope to use, and when to change it. |

So the library decides **what** a document needs. The app decides **where
it comes from** and **whether to get it**.

## Decided (maintainer, 2026-10-19)

### Closures

1. **Keep `depends` as the fallback.** It is the source for each package
   that has no measured record.
2. **Measure the hosted list first.** No new list is necessary: the
   "hosted" list in `package-sets.json` is the input. Measure all of medium
   later, but not now, so that development stays fast.
3. **Measured records: one for each package, with a record for a file only
   where the entry files of a package differ.**
   - The result of a closure is always a set of packages, because the app
     installs whole packages. The key only sets how precise the lookup is.
   - **Record for the package (the default):**
     - a package with one entry file (most packages);
     - a package whose entry files all give the same closure;
     - a miss on an internal file (for example a `.code.tex` that no
       document loads directly). No record for a file applies to it;
     - font packages (`lm`, `amsfonts`, `cm-super`). Font selection reads
       them through `.fd` files and `pdftex.map`, not `\usepackage`.
   - **Record for a file (an override):** only where the entry files of a
     package give different closures, for example `tools` (array,
     multicol, bm), `oberdiek`, `amscls`, and the libraries in `pgf` and
     `pgfplots`.
   - **Lookup order** for a file:
     1. the record for the file, if there is one;
     2. else the record for its package;
     3. else the `depends` closure of its package.
4. **Always write the record of a measured package, also when it is
   empty.** So a missing record always means "not measured". An empty
   record for each of the 2,830 packages of medium adds 31 KB to
   `index-medium.json` (0.9 KB gzipped, 0.2 %).
5. **The index format below.**

### The scan

6. **The library scans the document before the compile.** Its advantages
   are larger than its costs. More tests (two paths that find packages) are
   acceptable.
7. **The scan reads only the preamble** (the text before
   `\begin{document}`). See "The scan before the compile".
7a. **The scan has its own parser, and it does not use the normalizer**
    (maintainer, 2026-10-19). It can be aggressive: it removes all comments,
    and it ignores what it does not understand. A mistake in it costs one
    download too many or one more round, never a wrong page or key.
7b. **The client gets `scan(source)`** (maintainer, 2026-10-19). It runs the
    scan of `compile()` without a compile, and gives the same result: `ok`
    or `needs`. Its result also has `operations`, the list of the preamble's
    loads, for display. So quartz can download the packages of a note before
    the first compile, for example when the note opens, or after a sync for
    offline use. Nothing depends on `operations`.

### The result and the scopes

8. **One status, `needs`, replaces `needsPackages` and `needsScope`.** It
   has the packages to install from the loaded scope, and the files that no
   loaded index has.
9. **The result gives only what is needed, not where it comes from.** No
   `bytes`, `sha512` or `releaseArchive` in the result. The app reads them
   from the index. The `ok` result loses `mirrorPackages`, for the same
   reason.
10. **Each package tells why it is there** (`reason`), and the evidence is
    in the package entry (`files` or `requiredBy`). No separate
    `missingFiles` list.
11. **Scopes belong to the app.** A scope is a list of index files that the
    app gives. The library has no fixed scope names. A helper finds the
    smallest scope that has a list of files.
12. **A refused download is the app's decision.** The compile cannot
    continue, and quartz shows its "compilation cancelled" state. The
    library needs no API for it.

### The normalizer

13. **The library gets a source normalizer** for the cache keys (the format
    key and the SVG key), not for the scan (see below).
14. **The engine compiles the original source**, never the normalized
    source. So a mistake in the normalizer can change a key, but never a
    page.
15. **The normalizer is conservative** (maintainer, 2026-10-19): where it is
    not sure, it changes nothing. A mistake that gives two sources one key
    shows a wrong SVG or loads a wrong format. A key that is too strict only
    costs a new build. It removes comments, but not in protected text (see
    below), and not at all if the source has `\catcode`.
15a. **The format key stays the normalized text.** A list of operations
    (class, packages, options) is not a key: a preamble also has
    `\newcommand`, `\tikzset`, colours and lengths, and the order of options
    and packages can matter (maintainer, 2026-10-19).

### Names and details

16. **Names (can change later):** `needs`, `packagesRead` (in `ok`),
    `findScope()`, `packageInfo()` (not built), `normalizeSource()`,
    `scan()` and `operations`.
17. **`requiredBy` is one string**, the first package that the library
    found. It can become a list later if an app needs more.

### After the measurement (maintainer, 2026-10-19)

From [`findings/rounds-measurement.md`](../findings/rounds-measurement.md):

18. **The normalizer stays conservative.** It also keeps all comments for
    the xparse commands (a `v` argument is verbatim), so that it never
    breaks a user's document. A format build after a change to a comment
    is an acceptable cost.
19. **Measure all of medium later**, as planned (decision 2). Not now.
20. **The closures continue to leave out all bundle packages.** No closure
    by file (a bundle package only if its record reads a file that the
    bundle does not have). The rounds for `pgf`, `latex` and `amsfonts`
    are acceptable.
21. **One round for each font package is acceptable.** No change.
22. **Large font packages stay whole packages.** quartz's warning before a
    download gives the size (for example `cm-super`, 64.6 MB). No download
    of single files, and no subset of `cm-super`.
23. **The reference set leaves out `many-packages.tex`.**

## The index format

The new data is optional, and readers that do not know it ignore it. So
the index can stay at `"version": 1` while the format is not settled.

- **Package record:** `packages.<name>.loads`, next to `depends`.
- **File record (an override):** the file's entry in `files` changes from
  a size to an object with `bytes` and `loads`. Only override files change.
  All other files stay a plain size, so the index stays small.

A sample (the sizes and the sets are examples, not measured values):

```json
"tools": {
  "revision": 76708,
  "archiveBytes": 52000,
  "sha512": "…",
  "depends": [],
  "loads": ["l3backend", "l3kernel", "latex"],
  "files": {
    "tex/latex/tools/array.sty": 47390,
    "tex/latex/tools/multicol.sty": 52880,
    "tex/latex/tools/bm.sty": { "bytes": 22340, "loads": ["amsfonts", "l3backend", "l3kernel", "latex"] },
    "tex/latex/tools/tabularx.sty": 9580
  }
},
"cm-super": {
  "revision": 75000,
  "archiveBytes": 65000000,
  "sha512": "…",
  "depends": [],
  "loads": [],
  "files": { "…": 0 }
}
```

| Key | Meaning |
|---|---|
| `packages.<name>.loads` | Optional. Present only if the package was measured, and then also when it is empty. All the packages that the measured documents of the package read (not only the direct ones), without the package itself, in alphabetical order. |
| `packages.<name>.files.<path>` | A size, or `{ "bytes", "loads" }` for an entry file whose set is not the same as the package's `loads`. |

Reasons:

- **The complete set, not the direct packages.** A measured run gives the
  complete set. To get the direct packages from it loses data, and the
  reader then must compute the closure again. `depends` stays direct,
  because TeX Live gives it that way.
- **Keep everything that the run reads**, also the packages that every
  document needs (`latex`, `l3kernel`). The library removes the installed
  packages. The records stay small (estimate: 1 to 2 KB gzipped for the
  hosted list).
- **Overrides in `files`:** the data of a file stays in one place, and the
  reader finds it with a lookup that it does already. The cost is a type
  check for each file entry when the library builds its tables. This is
  small, but measure it on the full index.
- `docs/index.schema.json`, the library's types and quartz's Rust reader
  must accept both forms of a file entry.
- `releaseArchive` can stay in the index as data for the app. The library
  ignores it. Whether hosting data leaves the generic index (for example a
  separate file that each downstream publishes) is a decision for the
  split.

No top-level `loadsMeasurement` object (maintainer, 2026-10-19). The build
of the release records how to measure again.

## How to measure

- At build time, for each entry file, compile a minimal document with the
  full tree. Record the files that the run reads, and map them to packages.
  This is the same method as the bundle trace.
  - For a package: `\documentclass{article}\usepackage{X}\begin{document}x\end{document}`.
  - For a class: `\documentclass{X}` with an empty body.
  - For a TikZ library: `\usepackage{tikz}\usetikzlibrary{X}`. For a
    pgfplots library: `\usepackage{pgfplots}\usepgfplotslibrary{X}`.
- Write the most frequent set of the package's entry files as `loads`, and
  each different set as a file override.
- **Limits:** a measured record is a lower bound. Package options and later
  commands can load more files (for example, `fontenc` with `T1` loads
  `cm-super` fonts). The compile and its log catch the rest.
- **Cost:** about 0.5 s for each compile. The hosted list takes seconds.
  All of medium takes about 10 to 30 minutes, and the compiles can run in
  parallel. All of full (about 4,000 packages) takes about 1 hour of serial
  work.

## The source normalizer

One normalizer in the library, for the cache keys: the format key and the
SVG cache key. The scan does not use it (see "The scan before the
compile"). **The engine compiles the original source**, not the normalized
one, so that a mistake in the normalizer can only change a key, never a
page. It is conservative: where it is not sure, it changes nothing.

- **Safe changes:** CRLF to LF, remove spaces at the end of each line (TeX
  removes them when it reads a line), and remove blank lines at the end of
  the file.
- **Comments:** change `%` and the text after it to `%` only. The `%`
  stays, so the line end still gives no space (this matters in macro
  definitions and TikZ code). `\%` is not a comment.
- **Do not change:** blank lines inside the text (a blank line is `\par`),
  and spaces inside a line.
- **Text that it keeps without change** (protected text). In these, `%` is
  not a comment. If the normalizer changed them, two different sources
  could get the same key, and quartz would show a wrong cached SVG or use a
  wrong format. For example, `\verb|50%|abc` and `\verb|50%|xyz` must keep
  different keys.
  - Inline: `\verb` and `\verb*` (any delimiter), `\lstinline` (a
    delimiter or braces), `\mintinline`, and the argument of `\url`.
  - Environments: each environment whose name contains `verbatim`,
    `listing` or `minted` (for example `verbatim*`, `Verbatim`,
    `lstlisting`, `minted`). A name rule covers new environments of these
    kinds without a list.
  - The `comment` environment needs no protection: TeX ignores its text.
- **`\catcode`:** after a `\catcode` change, `%` can also be a normal
  character. If the source has `\catcode` anywhere, the normalizer removes
  no comments (maintainer, 2026-10-19). This also applies to commands that make
  verbatim commands or environments with other names (for example
  `\MakeShortVerb` or `\DefineVerbatimEnvironment`). Other ways to change catcodes
  (for example a package that does it) are not detected. They are very
  rare.
- It is plain TypeScript, so Node tests can test it with the test
  documents.

## The scan before the compile

### What it does

- It runs in the library, before the library calls the engine. The engine
  does not change.
- It reads the source **up to `\begin{document}`**, with its own parser
  (not the normalizer). It removes all comments, also where the
  normalizer keeps them, and it ignores what it does not understand. If
  the source has no `\begin{document}`, it scans nothing, and the compile
  reports the error.
- It makes a list of operations, for example
  `{ "kind": "package", "names": ["pgfplots"], "options": [] }`. The
  `scan(source)` result has the list as `operations`, for display.
- It scans the document that the engine compiles. For a `tikz` block, that
  is the document that quartz makes: quartz's preamble, the user's
  preamble, and the block.
- It finds `\documentclass`, `\usepackage`, `\RequirePackage`,
  `\usetikzlibrary`, `\usepgfplotslibrary`, and `\input` with literal
  names. It splits lists such as `\usepackage{a,b}`.
- It maps each name to its file (`X.sty`, `X.cls`,
  `tikzlibraryX.code.tex` or `pgflibraryX.code.tex`,
  `tikzlibrarypgfplots.X.code.tex` or `pgflibrarypgfplots.X.code.tex`),
  and each file to its package with the loaded indexes. Then it adds the
  closure (lookup order above) and removes the installed packages and the
  bundle's packages, as for the log.
- If anything is missing, it returns `needs` before the engine runs.

### Why only the preamble

- `\documentclass` and `\usepackage` are permitted only in the preamble
  (LaTeX stops with "Can be used only in preamble"). So the main loads are
  all there.
- The body has most of the false positives: `verbatim`, `lstlisting` and
  examples in the text.
- The body can also have `\usetikzlibrary`, `\input` and `\include`. These
  are not frequent. The compile and its log find them.

### Advantages

- **Fewer rounds.** Each round that it removes saves a failed compile and
  a new start of the compile. On Android, that is hundreds of milliseconds
  or more for each round.
- **One download step.** The app can download all packages in parallel,
  with one progress display and one warning that names all mirror
  packages.
- **The user sees the cost first**, before any compile.
- **An early scope change.** A file that is not in the loaded scope is in
  the result before the first compile.
- **Low cost.** A regular expression pass over the preamble, below 1 ms.
- **Other use.** The same scanner can scan a preamble before a format
  build.

### Disadvantages and risks

- **False positives cause installs that are not necessary**, for example a
  load in an `\iffalse` block of the preamble. The scan removes comments,
  and it does not read the body, so few remain. If the
  user refuses such a download, quartz cancels the compile, also when the
  document does not need the package. The `reason` field lets quartz offer
  a compile without the scan in that case (quartz's decision).
- **Two paths that find packages.** The scan and the log parsing must both
  work and stay correct, so tests must cover both.
- **It sees only what the preamble names.** Loads in macros, conditionals,
  options or classes, loads at run time, and loads in the body need the
  closures or the log.

## The `needs` result

`needs` replaces `needsPackages` and `needsScope`. One result can have
both kinds of need, because the scan can find both at once.

```json
{
  "status": "needs",
  "packages": [
    { "name": "tcolorbox", "reason": "scan", "files": ["tcolorbox.sty"] },
    { "name": "environ", "reason": "loads", "requiredBy": "tcolorbox" },
    { "name": "trimspaces", "reason": "depends", "requiredBy": "environ" }
  ],
  "files": ["chessboard.sty"],
  "errors": []
}
```

| Key | Meaning |
|---|---|
| `packages` | Packages of the loaded indexes that are not installed. The app installs them, calls `packagesInstalled()`, and compiles again. |
| `packages[].reason` | `scan`: the scan found its file in the preamble. `log`: TeX stopped because its file was missing. `loads`: a measured record of another package lists it. `depends`: the `depends` closure of another package lists it. If more than one is true, use the first in this order. |
| `packages[].files` | For `scan` and `log`: the file names that caused it. |
| `packages[].requiredBy` | For `loads` and `depends`: one package that needs it (the first that the library found). The app can follow the chain back to a file. |
| `files` | File names that no loaded index has. The app can use `findScope()`, change the scope, and compile again. If no scope has them, the name is wrong or the package does not exist. |
| `errors` | After a compile: TeX's errors, with line numbers, in the same form as the `error` result. The app shows them if no scope has the `files`. Empty after a scan. |

- The result gives no `bytes`, `sha512` or `releaseArchive`. The app reads
  these from the index (quartz's Rust side does this already to unpack).
- A library helper gives an index entry to an app that does not read the
  index itself, for example `packageInfo(name)`. It is optional, and the
  result does not depend on it.
- The `ok` result gives the packages that the compile read (for example
  `packagesRead`), not `mirrorPackages`. The app decides which of them are
  mirror packages.

## Scopes

- A scope is a list of index files, which the app gives with `setScope()`,
  for example `[medium]` or `[medium, full-extra]`. The `extends` key of
  the index already makes layers possible.
- The library has no fixed scope names. It reports files that no loaded
  index has, in `needs.files`.
- **Helper:** `findScope(files, candidates)` gets the app's candidate
  scopes in order, smallest first. It gives the first scope that has all
  the files, and the files that no candidate has. It runs in the worker,
  which reads the indexes already, so a large index (7.9 MB for
  `full-extra`) does not load and parse two times.
- The app decides: change the scope and compile again, ask the user first
  (for example before a large index download on a phone), or show the
  errors. Which scope to start in, and whether a change stays for the
  device, is also the app's decision.
- The library's README shows the recommended loop, so that an app that is
  new to the library handles `files`.

Comparison with now: `needsScope` loads `index-full-extra.json` by itself
and knows only `medium` and `full`. `findScope()` does the same work when
the app asks, so the number of rounds and downloads is the same. The cost:
an app must handle `files`. An app that ignores them shows an error where
the old design changed the scope.

## Not decided here

Decided for the repo split (maintainer, 2026-10-19):

- **Scopes stay in layers.** An index file holds only the packages that
  the index files under it do not have (`extends`), as now. A scope that
  is one file with all its packages has no clear advantage.
  - The generic repo gives a full scope: one index of all of TeX Live
    (without the excluded collections), with its generated files.
  - quartz-resources gives `medium`: a subset of the generic full scope,
    with the packages that quartz uses often.
  - quartz-resources also gives `full-extra`: the generic full index
    without the packages of `medium`, with `"extends": "medium"`.
- **Generated files belong to a scope, not to a layer.** `ls-R`,
  `pdftex.map` and `language.dat` change with the set of packages.
  - The scope `[medium, full-extra]` has the same packages as the generic
    full scope, so `full-extra` uses the generic generated files without
    change.
  - Only `medium` needs its own generated files. Its `ls-R` comes from the
    index. Its `pdftex.map` and `language.dat` need a TeX tree with only
    the packages of `medium`. So the generic repo must export its tree
    builder.
  - Do not use the full files in `medium` (measured 2026-10-19): `ls-R` is
    4.0 MB, not 0.57 MB, and kpathsea then finds files that are not in the
    scope; `pdftex.map` is 5.5 MB, not 0.39 MB, and pdfTeX reads it at
    each compile; `language.dat` names hyphenation patterns that
    `pdflatex.fmt` cannot find in `medium`.
- **Check:** `nix flake check` in quartz-resources makes sure that
  `medium` is a subset of the generic full scope, from the same TeX Live
  revision.

- **Order:** do the "Next steps" below (at least steps 1 to 5) in this
  repo first. Split the repo after them.
- **`releaseArchive` points to the parent repo where possible.** A
  package that the generic repo hosts points to the generic release. Only
  a package that quartz-resources hosts and the generic repo does not
  points to the quartz-resources release. So `full-extra` keeps the
  entries of the generic index without change.
- **A child repo does not host the engine or the library again.** Its
  manifest refers to the files of the parent release, with their SHA-512.
  The parent release attaches the GPL source archives.

Decided later (maintainer, 2026-10-19):

- **The generic repo is `lazytex`**, under the maintainer's name (the name
  is like BusyTeX's, and it tells what is new: lazy loading).
- **Two bundles, in layers.** The library preloads a list of bundles,
  lazytex's first, as a scope is a list of index files.
  - **lazytex's bundle** has the files that documents of all kinds share:
    the parts of the LaTeX kernel, `amsmath`, `standalone`, and similar.
    It also has `pdflatex.fmt`, because lazytex builds the engine, and a
    format must come from the engine that loads it.
  - **quartz-resources' bundle** has the files of quartz's diagrams: PGF
    and TikZ, `pgfplots`, `circuitikz`, and the files of the shared TikZ
    format. A check makes sure that it has no file that lazytex's bundle
    has.
  - Both come from the files that representative documents read, as now.
  - In the library: `createTexEngine()` gets a list of bundles (an API
    change, at the split). `formatKey()` hashes each bundle. The bundle
    rule of the closures and the scan uses the files and packages of all
    bundles.
- **Each repo hosts repacks of its own list of common packages,** so that
  fewer downloads go to the CTAN mirrors. lazytex hosts the list of
  [`hosted-packages.md`](hosted-packages.md) and the packages of its
  bundle. quartz-resources hosts the packages of its bundle and its own
  list (now `pgfplots`, `circuitikz`, `tikz-cd` and `siunitx`), where
  lazytex does not host them.

Deferred (maintainer, 2026-10-19: the maintainer has a view on it):

- **A `releaseArchive` that points to another repo's release.** Now
  `releaseArchive.file` is a path in the same release. With repacks in
  both repos, a quartz-resources index refers to lazytex's repacks, so
  the split needs this form. It also depends on how release paths map to
  GitHub asset names (phase 7).

## Next steps (in this order)

1. **Index (done, 2026-10-19):** measure the hosted list (`loads`, file
   overrides), write the records in `tex/index`, and update
   `docs/index-format.md`, `docs/index.schema.json` and the check
   `tex-release`. No top-level `loadsMeasurement` (maintainer, 2026-10-19).
   The measurement uses the current hosted list, which will change
   ([`hosted-packages.md`](hosted-packages.md)). Results:
   [`findings/loads-measurement.md`](../findings/loads-measurement.md).
2. **Library, the result (done, 2026-10-19):** `needs` with `reason`,
   `files` and `requiredBy`; no download data; `packagesRead` in `ok`; the
   lookup order for closures. Update `js/README.md`, the Node tests and the
   browser test. As built:
   - The closures leave out the packages that have files in the bundle
     (maintainer, 2026-10-19). A `log` package is always there. Without
     this, a first miss of `circuitikz`, `pgfplots`, `siunitx` or `tikz-cd`
     costs 4 to 5 MB more, because each record lists `latex`, `amsfonts`,
     `pgf` and other bundle packages. The index does not change: the worker
     knows the bundle's packages from `bundle.tar`.
   - `packagesRead` is in each result of `compile()`, not only in `ok`.
   - A file name that is in `tex/latex-dev/` and in `tex/latex/` belongs
     first to the package that pdfLaTeX reads (an old fault: a missing
     `multicol.sty` asked for `latex-tools-dev`).
   - `packageInfo()` is not built. quartz reads the index itself.
   - In the Node test without the bundle, `motor-circuit` needs 6 rounds,
     not 17. Step 6 measures the rounds and the time.
3. **Library, scopes (done, 2026-10-19):** a scope as a list of index files in `setScope()`,
   and `findScope()` in the worker. Remove `needsScope` and the fixed
   names `medium` and `full` from the library. As built:
   - A scope is a list of paths below the base URL. `createTexEngine()`
     needs one: the library has no default (maintainer, 2026-10-19).
   - `setScope()` keeps the worker (maintainer, 2026-10-19). The worker
     drops its engine, and makes a new one from the compiled engine, the
     bundle and the parsed indexes that it has. It keeps the indexes that
     `findScope()` loaded until the next scope change. In Chromium, the
     change to the full scope takes 99 ms, with no download (73 ms is the
     scope table). V8 frees the old engine's memory when its garbage
     collector runs; nobody can start it by hand in a WebView. The peak is
     not measured (phase 8).
   - `findScope()` checks the candidates in order, and loads a candidate's
     index files only when it gets to it. `needs.files` gives the first
     name of each missing file, and `findScope()` also accepts its other
     forms (`alternativeFileNames()`).
   - A file that no scope has gives `needs` with `files` and `errors`, not
     `error`. The app shows the errors if `findScope()` finds no scope.
   - `formatKey()` hashes every index file of the release, so a scope
     change keeps the key.
4. **Library, the normalizer (done, 2026-10-19):** use it in `formatKey()`
   and export it for the SVG cache key. Test it with the test documents,
   and with sources that differ only in protected text. As built:
   - `normalizeSource()` is in `js/src/normalize.ts`. `client.js` exports
     it, and `js/README.md` gives its rules.
   - `\verb` protects the rest of its line. `\lstinline`, `\mintinline`
     and `\url` protect up to the end of the line where their braces close.
     If the braces do not close, the rest of the source stays.
   - The rule for `\catcode` also applies to commands that make verbatim
     commands or environments with other names, for example
     `\MakeShortVerb`, `\DefineVerbatimEnvironment`, `\lstnewenvironment`,
     `\newtcblisting` and the xparse commands (a `v` argument is verbatim).
   - The Node tests (`tex/tests/normalize.test.cjs`) compile six test
     documents before and after normalization, and get the same page.
5. **Library, the scan (done, 2026-10-19):** of the preamble, before each
   compile, with its own parser, and `scan(source)` on the client (with
   `operations`). Test both paths (scan and log) with the documents in
   `tex/testdocs/`. As built:
   - `scanPreamble()` (`js/src/scan.ts`) gives the operations, and
     `analyzeScan()` (`js/src/analysis.ts`) gives the outcome. The reason
     `scan` comes first. The result of a scan has no `errors`.
   - The scan does not ask for a file that the bundle has. So the bundle
     documents need nothing, and a file of a bundle package that is not in
     the bundle (for example a pgfplots library) asks for that package.
   - `compile()` and `buildFormat()` scan by default. With `scan: false`,
     only the log finds needs (for a download that the user refused). The
     scan also stops at `\dump`, so it reads format sources.
   - Without the bundle, `motor-circuit` needs 3 compiles, not 7, and
     `fm-plots` 2, not 5. `chessboard` in the full scope still needs 8
     rounds: the scan finds only `chessboard`, and the log finds the rest.
     The scan takes below 0.1 ms for each test document (after the first
     call). Step 6 measures the time.
6. **Measure (done, 2026-10-19):** the rounds and the time to the first
   PDF, before and after, for `chessboard` and a document with many
   packages that are not installed. Results:
   [`findings/rounds-measurement.md`](../findings/rounds-measurement.md).
   - `many-packages` (new): 12 compiles, not 29, and the first PDF 4.0 s
     sooner. `chessboard`: 8 compiles, not 10.
   - The measurement found a fault of step 5: the scan made the table of
     file names at each first compile. Now the bundle's file names come
     first, so a bundle document makes no table.
   - The findings list the rounds that stay, and possible next changes
     (not decided).
7. **Docs:** `AGENTS.md` ("Notes for quartz" still tells the current
   `needsPackages` flow), `docs/overview.md`, and the findings.

Steps 2 to 5 change the API that quartz uses. Tell the maintainer before
step 2.
