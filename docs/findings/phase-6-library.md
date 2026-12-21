# Phase 6: the wrapper library (2026-10-18)

`js/` is the library that corundum imports. [`library/README.md`](https://github.com/RandomSpaceship/lazytex/blob/main/library/README.md) (lazytex)
has its API, and [`docs/design.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/design.md) (lazytex) explains how a compile
works.

The names in this file are those of 2026-10-18. On 2026-10-19, `needs`
replaced `needsPackages` and `needsScope`, and `packagesRead` replaced
`mirrorPackages` ([`plans/dependency-closures.md`](../plans/dependency-closures.md)).
The measurements stay valid.

## Conclusions

- **The library works as planned.** 17 Node tests and 20 browser checks pass,
  also in the Nix sandbox. The browser checks cover the start with progress,
  installs, formats, a timeout with a restart, and the scope change.
- **The engine never waits for the network.** A compile that needs a
  package returns `needsPackages`. Then corundum installs it, and compiles
  again.
- **It is as fast as the spike.** On the desktop, the worker is ready after
  87 ms, and the first compile of `minimal.tex` takes 254 ms. The spike gave
  82 ms and 267 ms in the same conditions.
- **Most documents need no installs.** The bundle documents compile with no
  installed packages.
- **A document can need many rounds.** TeX stops at the first missing file,
  so most rounds install one package (see below).

## Speed (desktop Chromium)

Conditions: NixOS WSL, Chromium 155.0.8059.39 (nixpkgs), headless, the
release site served from a local Python server with keep-alive and
`TCP_NODELAY`, no HTTP cache, medium scope. The library: median of 5 runs
(`results/library/20261018-chromium-library-*.json`). The spike: median of 3
workers, `medium+lazydirs` (`spikes/browser-lazyfs/results/20261018-021034-chromium.json`).
The raw results are from before the rename of 2026-10-19, so they use the old
field name `longTailPackages` (now `mirrorPackages`).

| Step | Library | Spike |
|---|---|---|
| `busytex.js` | 5.2 ms | 5.6 ms |
| Index: download and parse | 21.6 ms | 23.1 ms (with the file list) |
| Bundle: download and read | 17.3 ms | 13.7 ms |
| Scope table | 19.7 ms | in the registration |
| WebAssembly start | 10.8 ms | 9.3 ms |
| Bundle: copy into the file system | 11.1 ms | 10.2 ms |
| File nodes (registration) | 1.5 ms | 17.8 ms |
| **Worker ready** | **86.6 ms** | **82.2 ms** |
| First compile of `minimal.tex` | 254 ms | 267 ms |

We changed three things on the way:

- **The scope table.** The library builds the directory table directly from
  the packages. It makes no URL string for each package file, and finds each
  directory once for a row of files in it. In Node 24, the table takes
  15.0 ms for the medium scope and 56.8 ms for the full scope. The first
  version took 19.6 ms and 97.3 ms.
- **The worker's downloads.** The first version read each file as a stream,
  to report the bytes. The worker reads only local files (corundum serves
  them), and corundum's Rust side reports real downloads. So the worker now
  reports only the start and the end of each stage.
- **The test server.** The first runs gave 133 ms to a ready worker. The
  cause was the test server: HTTP/1.0, with a new connection for each
  request. With keep-alive and `TCP_NODELAY`, as in the spike's server, it
  is 87 ms.

## Rounds of installs

TeX stops at the first missing file. TeX Live lists dependencies only for
some packages, so most rounds install one package.

| Document | Condition | Rounds |
|---|---|---|
| The bundle documents | medium scope, nothing installed | 0 |
| `fm-plots` | no bundle, nothing installed | 2 |
| `motor-circuit` | no bundle, nothing installed | 17 |
| `chessboard` | full scope, nothing installed | 8 (`chessboard`, `chessfss`, `latex`, `xifthen`, `ifmtarg`, `iftex`, `skaknew`, `amsfonts`) |

Each round is one more compile, about 0.3 s on the desktop, plus the
download. The bundle makes rounds rare in practice. corundum must show one
progress view for all rounds of a compile.

## Found on the way

- **A missing font can have an NFSS name** (`LSB/skaknew/m/n/20=SkakNew-Diagram`),
  not only a control sequence. The TFM pattern now accepts both.
- **A missing Type 1 font is a fatal pdfTeX error that is only in the
  terminal output.** The analysis reads the log and the terminal output.
- **TeX cannot load a format without `texmf.cnf`.** Its memory sizes (for
  example `hyph_size`) come from that file. The bundle has it. Without the
  bundle, the `kpathsea` package must be installed first.
- **Nix copies a single file into the store alone.** A script that reads
  files next to it must come from its folder (`${./.}/script.py`). A browser
  test page that was not there gave a 404, and the test waited for its full
  time limit.
- **A document with the shared format can read files that the bundle did not
  have** (found 2026-10-18 by `tex/tests/formats.test.cjs`). With `amsmath`
  in the format before the class, the 12pt class of `control-loop` and
  `fm-plots` reads `cm/cmex10.tfm`. Without the format, it does not. The
  compile then returned `needsPackages`. The bundle trace now also compiles
  each document with each format. The bundle has 235 files (233 before), from
  the same packages. `bundle.tar` has the same size (10,352,640 bytes), and
  its gzip size is 852 bytes larger. With a format, the test documents make
  3 lazy requests (generated files only).

## Parallel start (2026-10-18, after the review)

The worker now downloads the index files, the bundle and `busytex.wasm` at
the same time. It compiles the WebAssembly during the download
(`WebAssembly.compileStreaming`), and gives the compiled module to
`busytex.js`. Conditions as above, median of 5 runs each, the same session
(`results/library/20261018-chromium-start-{before,after}-*.json`):

| Step | Before | Parallel |
|---|---|---|
| `busytex.js` | 5.1 ms | 5.1 ms |
| Downloads (index, bundle, wasm compile) | 21.9 + 15.8 ms, one after the other | 41.8 ms, all together |
| Scope table | 20.5 ms | 18.5 ms |
| WebAssembly start | 10.8 ms | 5.0 ms |
| **Worker ready** | **87.1 ms** | **86.7 ms** |
| First compile of `minimal.tex` | 256 ms | 260 ms |

- **No gain on the desktop.** The downloads overlap, but together they take
  as long as before. The local Python server limits the throughput, not the
  order of the requests.
- The WebAssembly start is 5.8 ms shorter, because the compile now runs
  during the downloads.
- On the Pixel 9, the spike's downloads took 392 ms and the WebAssembly start
  68 ms. Measure there (phase 8) before you count on a gain. Keep the change
  if it does not make the start slower.

## A scope change in the same worker (2026-10-19)

`setScope()` now keeps the worker (step 3 of
[`plans/dependency-closures.md`](../plans/dependency-closures.md)). The
worker makes a new engine from the compiled engine, the bundle and the
indexes that it has. Chromium (headless, the pinned nixpkgs version), the
browser test, desktop, after `findScope()` loaded `index-full-extra.json`.
Raw results: [`results/library/20261019-chromium-scope-change.json`](results/library/20261019-chromium-scope-change.json).

| Step | Start (medium) | Change to full |
|---|---|---|
| Downloads (engine, index, bundle) | 41 ms | 0 ms |
| Scope table | 25 ms | 73 ms |
| WebAssembly start | 7 ms | 4 ms |
| Bundle: copy into the file system | 12 ms | 19 ms |
| **Ready** | **92 ms** | **99 ms** |

Before, a change started a new worker, which downloaded the engine and the
bundle again and parsed both index files again. The memory peak, while the
old engine waits for the garbage collector, is not measured (phase 8).

## Not done

- Measurements on the Pixel 9 with the library (phase 8), and in corundum's
  WebView over the custom scheme.
- The integration in corundum: the package cache, the downloads, the scheme
  handler, and `createWorker` with Vite.
