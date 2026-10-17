# Findings

Measurements and conclusions, newest phase last. Each section states what was
measured and under which conditions.

## Phase 1: browser test of lazy file loading

Code: [`spikes/browser-lazyfs/`](../spikes/browser-lazyfs/). Raw results:
[`spikes/browser-lazyfs/results/`](../spikes/browser-lazyfs/results/).

### Conclusions and recommendations (2026-10-17)

**Answer to the phase 1 question.** Yes. The published BusyTeX engine compiles
TikZ documents in a browser worker and loads only the TeX files that a document
reads. With a 10 MB preloaded bundle (the formats and the files that typical
documents read), the first PDF comes about 0.85 s after the worker starts. Warm
compiles take 0.1–0.6 s for TikZ and circuitikz, and about 1.2 s for the
pgfplots test document. `pgfplots` and `circuitikz` load lazily on first use
(17–34 requests, 1.6–1.8 MB). All numbers are from desktop Chromium and Firefox
over localhost. The details follow in the sections below.

**Recommendations for phase 2 (custom engine build):**

1. Build pdfTeX only, with a smaller initial memory and `-sALLOW_MEMORY_GROWTH=1`, and without assertions. The engine process now uses 350–500 MB. The fixed 512 MB of wasm memory is most of the problem.
2. Export the allocator's break pointer (for example `emscripten_get_sbrk_ptr`). Then the heap reset can zero the used range exactly, and the 165 ms startup check of the published build is not necessary.
3. Keep `stackSave` and `stackRestore` exported. The wrapper must restore the stack pointer after every run.

**Recommendations for phase 3 (TeX resources):**

1. Serve the lazy tree with its own generated `ls-R`. Without `ls-R`, every compile takes about 4 s more.
2. Use TeX Live's unmodified `texmf.cnf`, and set the paths with environment variables. Leave native format files out of the index.
3. Build the standard bundle from the files that representative documents read, not from whole packages. Record the file lists with the engine, as `hybrid-inputs` does. Put the formats in the bundle. The whole agreed package set (95 MB) costs about 300 ms per start and 90 MB of memory, and saves no requests.
4. Make the lazy-file registration cheaper. It takes 290–410 ms for about 33,000 files and is now the largest part of the engine start. Two options: a smaller lazy index, or directory nodes that look up the index only when TeX opens a directory.

**Recommendations for phase 4 (formats):**

1. Ship `pdflatex.fmt` and the shared TikZ format, built in Nix by the phase 2 engine (in Node, as `hybrid-inputs` does). The build is reproducible.
2. The shared format's contents are decided and checked (see "Decisions on the shared format").
3. Build personal formats on the device, by the agreed rules (`AGENTS.md`).

**Recommendations for phase 6 (wrapper library):**

1. Use the indexed lazy file node (variant B), not `createLazyFile`. It makes half the requests, it does not depend on `HEAD`, `Content-Length` or compression on the server, and it reads 190–380 ms faster per compile.
2. Reuse one engine instance for many compiles: reset the heap (dirty blocks, or the exact used range after phase 2), restore the stack pointer, and close the files that TeX leaves open. Restart the worker if the engine aborts.
3. Check quartz's file handler for per-request stalls. Python's server stalled 43 ms on each request until `TCP_NODELAY`.

**Not measured in phase 1:**

- The cost of lazy requests over quartz's Tauri custom URL scheme (WebView2, and the mobile webviews).
- iOS and WebKit. Desktop WebKitGTK says little about iOS memory limits, so this waits for real devices (phase 8).
- Phone browsers: runs on a Pixel 9 (Firefox Nightly and Chrome) are in `results/`, not analyzed yet.
- SVG output (phase 5).

### Inputs (2026-10-17)

| | |
|---|---|
| Engine | Published BusyTeX release `build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1` (TeX Live 2023, pdfTeX 1.40.25, Emscripten 3.1.43, fixed 512 MB memory, `-sASSERTIONS=1`) |
| TeX tree | TeX Live 2025 (r78234) from nixpkgs `nixos-26.05` @ `7993f34`: `texliveMedium` + `collection-latexextra`, `collection-pictures`, `collection-bibtexextra` |
| Index | 33,075 files, 661 MB (`tex/`, `fonts/`, `web2c/` of `texmf-dist` and `texmf-var`; native `.fmt` files excluded). `index.json` 2.5 MB, 284 KB gzipped. Generated `ls-R` 689 KB |
| Standard bundle (per AGENTS.md) | `texliveBasic` + `pgf`, `standalone`, `xcolor`, `amsmath`, `mathtools`, `amsfonts`, `mylatexformat`: 6,069 of the indexed files, 87 MB |
| Test documents | [`testdocs/`](../tex/testdocs/): `minimal`, and three of the maintainer's diagrams: `control-loop` (TikZ), `motor-circuit` (circuitikz + siunitx), `fm-plots` (pgfplots) |

**The 2023 engine works with the TeX Live 2025 tree.** It builds `pdflatex.fmt`
from it and compiles all test documents; no fallback to a 2023 tree was needed.

### Conditions

- Machine: AMD Ryzen 7 5800X (8 cores / 16 threads), 23 GB RAM, NixOS 26.05 on WSL2 (kernel 6.18.54.1).
- Browsers, headless, driven by `tools/run_browser.py`:
  - Chromium 155.0.8059.39 from the pinned nixpkgs (`--headless=new`);
  - Firefox 157.0.1, the dev machine's install from `nixpkgs-unstable` (not pinned by this flake).
- Server: `tools/serve.py` on `127.0.0.1`: Python `http.server`, HTTP/1.1 keep-alive, `Cache-Control: no-store` (every worker starts cold), no compression, no Range support, COOP/COEP set (page is cross-origin isolated).
- Timings are single runs from `performance.now()` inside the worker unless noted; warm runs repeat the compile in the same worker.

### Setup notes (needed to make it work at all)

- The engine is mounted at `/texlive/texmf-dist` and `/texlive/texmf-var`, with TeX Live's unmodified `texmf-dist/web2c/texmf.cnf` and environment overrides for `TEXMFCNF`, `TEXMFROOT`, `TEXMFDIST`, `TEXMFSYSVAR`, … (the Nix-generated `texmf-var/web2c/texmf.cnf` contains `/nix/store` paths and must not be used).
- kpathsea derives its paths from the program location, so `/bin/busytex` must exist in the virtual filesystem.
- `pdflatex.fmt` is built in the worker as `pdflatex -ini -etex -translate-file=cp227.tcx *pdflatex.ini` (TeX Live's `fmtutil.cnf` line).
- `SOURCE_DATE_EPOCH` + `FORCE_SOURCE_DATE=1` make the PDFs reproducible, so repeated compiles can be compared byte for byte.
- **Test-server pitfall:** Python's `http.server` writes headers and body separately; with Nagle's algorithm and delayed ACKs every keep-alive response stalled ~43 ms (median), making cold compiles 10× slower. `TCP_NODELAY` fixed it (median ~1.9 ms per sync request). Whatever serves files to the engine in quartz should be checked for the same effect.

### Lazy files: stock `createLazyFile` (A) vs. a custom indexed node (B)

From reading Emscripten 3.1.43's `createLazyFile`: the first `stat` of a file
sends a synchronous `HEAD` to learn its size; reads go through
`LazyUint8Array.get()` one byte at a time; ranges of 1 MB are used if the server
advertises them; a gzip-encoded response forces a full download to learn the
length.

Variant B (in [`web/engine.js`](../spikes/browser-lazyfs/web/engine.js)) is a
plain MEMFS file whose size comes from the index; its first read does one
whole-file `GET`. It relies on MEMFS internals (`node.contents`, `usedBytes`,
`stream_ops`), not public API.

Cold compile = first compile in a fresh worker that has only loaded
`pdflatex.fmt`; warm = the 2nd and 3rd compile in the same worker.

| Document | B cold | B req | B KB | B warm | A cold | A req (HEAD) | A warm |
|---|---|---|---|---|---|---|---|
| minimal | 369 ms | 90 | 2,677 | 199 / 193 ms | 682 ms | 182 (92) | 389 / 384 ms |
| control-loop | 420 ms | 100 | 2,829 | 241 / 232 ms | 746 ms | 202 (102) | 444 / 428 ms |
| motor-circuit | 973 ms | 142 | 5,051 | 694 / 676 ms | 1,424 ms | 287 (145) | 1,044 / 1,025 ms |
| fm-plots | 1,670 ms | 164 | 5,348 | 1,364 / 1,342 ms | 2,180 ms | 331 (167) | 1,741 / 1,704 ms |

(Chromium; B and A both with `ls-R`. Native pdfLaTeX 2025 on the same machine: 0.20 s, 0.59 s and 1.09 s for control-loop, motor-circuit, fm-plots.)

Firefox 157 gives the same request counts and similar times:

| Document | B cold | B warm | A cold | A warm |
|---|---|---|---|---|
| minimal | 368 ms | 187 / 194 ms | 661 ms | 357 / 344 ms |
| control-loop | 451 ms | 227 / 221 ms | 755 ms | 405 / 403 ms |
| motor-circuit | 995 ms | 659 / 655 ms | 1,582 ms | 984 / 943 ms |
| fm-plots | 1,634 ms | 1,318 / 1,286 ms | 2,180 ms | 1,630 / 1,691 ms |

Differences from Chromium: wasm instantiation takes 160–200 ms (Chromium: 58 ms), the
dirty-block reset 126–149 ms (Chromium: 80–110 ms), and
`measureUserAgentSpecificMemory()` is not available.

- **A doubles the requests** (one `HEAD` per file read) and **is slower even when warm**, by 190–380 ms per compile with no requests at all: the byte-by-byte read path costs on every read, not just the first.
- **B's warm compiles are ~1.15–1.25× native**; cold compiles add ~1.9 ms per file over localhost.
- Both variants register all 33,075 files in 300–420 ms (B ~300 ms, A ~415 ms).

### `ls-R` is required

| Without `ls-R` | B cold | B warm | A cold | A requests |
|---|---|---|---|---|
| minimal | 5.0 s | 4.3–4.6 s | 30.3 s | 25,316 (all but ~90 are `HEAD`) |
| fm-plots | 7.0 s | 5.9–6.2 s | 35.2 s | 29,816 |

(Chromium. Firefox: B warm 3.1–4.6 s, A cold 40–51 s.)

Without `ls-R`, kpathsea searches the 4,106 directories itself on every
compile (~4 s of CPU even when warm); with A, every file it looks at costs a
`HEAD`. `ls-R` costs one 689 KB download per cold worker (the difference
between 2,677 KB and 2,004 KB above); it should ship with the preloaded bundle,
compressed.

### Reusing one engine instance

The worker runs many compiles on one instance, using BusyTeX's heap-reset
technique from `busytex_pipeline.js`: snapshot the first 64 MB of wasm memory
(static data) at startup, check everything above it is zero, and after each run
zero the heap and restore the snapshot. Checked by the tests
([`tests/engine.test.cjs`](../spikes/browser-lazyfs/tests/engine.test.cjs) in
Node, and the browser suite): repeat compiles give byte-identical PDFs, a
compile that fails with a TeX error leaves the engine usable, and output after
an error is identical to before.

Two gaps beyond what upstream handles, both fixed in the wrapper:

- **Stack pointer leak:** TeX ends with `exit()`, which unwinds out of wasm
  without running function epilogues, so the stack pointer (a wasm global, not
  in memory) is 352 bytes lower after every compile (8.7 KB after an early
  exit). With the 64 KB stack this would overflow after ~180 compiles. The
  wrapper saves and restores it with `stackSave`/`stackRestore`.
- **Leaked file descriptor:** the `-recorder` `.fls` file is never closed
  (process exit would close it). The wrapper closes streams a run left open.

Cost of the reset:

| Reset mode | Time per compile | Notes |
|---|---|---|
| Full fill of 512 MB (upstream) | 350–390 ms (Chromium), ~460 ms first time in Node | Writes every page, so the whole 512 MB becomes resident: Node RSS went 469 → 921 MB on the first reset |
| Zero only non-zero 64 KB blocks (`dirty`) | 80–110 ms (Chromium), ~60 ms (Node) | Same end state; only 28 MB above the header was dirty after a format build (highest at 152 MB) |

The startup check that memory above 64 MB is zero takes ~160 ms in Chromium.

### Format build

`pdflatex.fmt` (3.4 MB): 7.2 s, 162 requests, 8.2 MB fetched (B, Chromium).
Most of the reads are hyphenation patterns: this tree's `language.dat` lists many
languages. Formats will be built ahead of time (phase 4), so this is not on
the user's path.

### Worker start to first PDF

From `new Worker()` to the first PDF with B (index fetched and registered, format loaded): 980 ms for `minimal`, 1.0 s for `control-loop`, 1.6 s for `motor-circuit`, 2.3 s for `fm-plots`. Engine start-up itself is ~550 ms: wasm instantiation 58 ms, heap check 160 ms, index fetch and parse ~15 ms, registration ~300 ms.

### Memory

`performance.measureUserAgentSpecificMemory()` reports ~620 MB (B) to ~650 MB (A) for the page with one engine worker. It counts the full 512 MB wasm reservation, so it cannot show resident memory or the difference between reset modes. See "Resident memory" below for OS-level numbers.

### TikZ formats (2026-10-17)

A format is TeX's own saved state: macro definitions, the command-name table, register values, font metrics and hyphenation patterns. `\dump` writes it. A later run reads it back in about 40–80 ms, instead of reading and running the source files again. A format is not a copy of wasm memory. It only works with the engine build that made it.

We compared four format kinds. All of them are on top of `pdflatex.fmt`, and the wasm engine builds all of them in the worker:

| Kind | Contents | How documents use it |
|---|---|---|
| `pdflatex` | LaTeX only (the reference) | unchanged |
| `tikz-package` | `\RequirePackage{tikz}` and the libraries, before any class | unchanged |
| `tikz-preamble` | a full preamble with the `standalone` class, made with `mylatexformat` | in the preamble form: `\endofdump`, then the document without `\documentclass` |
| `document` | the preamble of one document, made with `mylatexformat` in the worker | unchanged |

The shared formats hold TikZ and the libraries that the maintainer's diagrams use: `arrows.meta`, `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings` and `decorations.pathmorphing`. The sources are in [`testdocs/format-tikz-*.tex`](../tex/testdocs/).

Conditions: as above, variant B with `ls-R`. Each document and format kind has a fresh worker, so the first compile is cold. Raw results: `results/*-formats.json`.

**Format builds** (Chromium; Firefox is within 10%):

| Format | Build | Requests | Size | Gzip |
|---|---|---|---|---|
| `pdflatex` | 7,855 ms | 162 | 3,357 KB | 3,312 KB |
| `tikz-package` | 534 ms | 85 | 4,350 KB | 4,281 KB |
| `tikz-preamble` | 417 ms | 17 | 4,423 KB | 4,353 KB |
| `document` (built for each document) | 580–1,100 ms | | 4,195–7,986 KB | |

pdfTeX compresses a format when it dumps it, so gzip saves almost nothing.

**Compiles** (Chromium). "Cold" is the first compile in the worker. "Warm" is the mean of the second and third compiles.

| Document | Format | Cold | Requests | Fetched | Warm |
|---|---|---|---|---|---|
| minimal | pdflatex | 458 ms | 90 | 2,677 KB | 223 ms |
| | tikz-package | 200 ms | 19 | 1,379 KB | 108 ms |
| | tikz-preamble | 172 ms | 9 | 1,276 KB | 94 ms |
| | document (+581 ms build) | 109 ms | 6 | 561 KB | 80 ms |
| control-loop | pdflatex | 498 ms | 100 | 2,829 KB | 267 ms |
| | tikz-package | 257 ms | 25 | 1,451 KB | 126 ms |
| | tikz-preamble | 213 ms | 15 | 1,347 KB | 119 ms |
| | document (+598 ms build) | 139 ms | 11 | 629 KB | 105 ms |
| motor-circuit | pdflatex | 1,092 ms | 142 | 5,051 KB | 749 ms |
| | tikz-package | 761 ms | 57 | 3,416 KB | 601 ms |
| | tikz-preamble | 765 ms | 47 | 3,313 KB | 584 ms |
| | document (+1,102 ms build) | 371 ms | 15 | 748 KB | 311 ms |
| fm-plots | pdflatex | 1,735 ms | 164 | 5,348 KB | 1,406 ms |
| | tikz-package | 1,583 ms | 81 | 3,721 KB | 1,286 ms |
| | tikz-preamble | 1,525 ms | 71 | 3,618 KB | 1,418 ms |
| | document (+1,040 ms build) | 1,193 ms | 16 | 605 KB | 1,153 ms |

Firefox 157 gives the same requests and times within about 15% (`results/20261017-015913-firefox-formats.json`).

Results:

- **A shared TikZ format halves a plain TikZ compile.** `control-loop` goes from 267 ms to 119–126 ms warm, and from 100 to 15–25 requests cold.
- **The two shared kinds are nearly equal in speed.** The preamble format is about 10–30 ms faster, because the class is in the format too.
- **A format of the document's own preamble gives the largest gain** when the preamble loads heavy packages. `motor-circuit` (circuitikz, siunitx) goes from 749 ms to 311 ms warm. The first compile pays for the build (about 1.1 s), so the gain starts at the second compile.
- **pgfplots time is mostly the plot calculation.** `fm-plots` gains at most about 250 ms (its own format). The shared formats gain 0–120 ms warm, which is near the run-to-run noise.
- **Format loading is cheap:** 40–80 ms for an empty job with any format. A snapshot of wasm memory after the load would save very little.

Correctness, from the Node tests ([`tests/formats.test.cjs`](../spikes/browser-lazyfs/tests/formats.test.cjs)) with pages rendered by `pdftoppm`:

- All three of the maintainer's diagrams give pixel-identical pages with all four format kinds. The PDF bytes differ, but the pages do not.
- **A library in a shared format can change documents that do not load it.** `arrows.meta` changes the default `->` arrow tip. `minimal.tex` does not load `arrows.meta`, so its page changes with both shared formats. The maintainer's diagrams load `arrows.meta` themselves, so they do not change. A document's own format never has this problem.
- **The preamble format skips the document's preamble.** Without `\endofdump`, TeX skips everything up to `\begin{document}`. Definitions there are lost: `control-loop` then fails on its own `\hborder` macro. This kind is only safe when quartz writes the document, as for a `tikz` block.

What this means for quartz:

1. Ship `pdflatex.fmt`, built at release time. Its build takes about 8 s and reads all the hyphenation patterns.
2. A shared TikZ format is a good default. Keep its library list to libraries that do not change the output of other documents, or accept the change. `arrows.meta` is an example that does change output.
3. A format for each preamble, built on the device, is the best case for repeated compiles of heavy preambles (circuitikz, pgfplots). Key the cache on the engine version, the bundle version and a hash of the preamble. Build the format after the first compile shows the result, so the first result does not wait for the build.

### Resident memory (2026-10-17)

`tools/run_browser.py --pss` reads the PSS of every process in the browser's process tree from `/proc/<pid>/smaps_rollup`, every 50 ms. PSS is the resident memory of a process, with each shared page divided between the processes that share it, so the sum counts shared libraries one time. The page marks the start and end of each worker, and the runner reports the peak between the marks. "Engine process" is the largest process: the one that runs the page and its engine worker.

Conditions: as above, headless, variant B with `ls-R`, one fresh worker for each document. Raw results: `results/*-reset-pss.json` and `results/*-hybrid-pss.json`.

| Setup | Chromium engine process | Chromium total | Firefox engine process | Firefox total |
|---|---|---|---|---|
| Lazy only, dirty-block reset | 363–394 MB | 759–780 MB | 391–499 MB | 1,011–1,105 MB |
| Lazy only, full reset (upstream) | 811–829 MB | 1,185–1,203 MB | 844–860 MB | 1,589–1,596 MB |
| "read" bundle preloaded (10 MB) | 344–361 MB | 742–759 MB | 373–506 MB | 967–1,101 MB |
| "full" bundle preloaded (93 MB) | 431–452 MB | 805–833 MB | 435–637 MB | 1,020–1,300 MB |

- **The full reset costs about 440 MB of resident memory.** It writes all 512 MB of wasm memory after each compile, so every page of it becomes resident. The dirty-block reset writes only the blocks that TeX used.
- **About 350 MB of the engine process is the engine itself:** the touched part of wasm memory, the JavaScript heaps, and the 33,075 registered lazy files. The custom build in phase 2 (smaller initial memory with growth, no assertions, pdfTeX only) is where to reduce this further.
- **A preloaded bundle stays in memory.** The full bundle adds about 90 MB to the engine process, the size of the bundle. The "read" bundle adds nothing measurable.
- The browser's other processes (browser, GPU, utility) hold about 400 MB (Chromium) or 600 MB (Firefox) more. That part is the browser's, not ours.

### Hybrid: a preloaded bundle plus lazy loading (2026-10-17)

The worker fetches one bundle (a blob and a manifest of `[path, offset, size]`) and writes its files into MEMFS before the engine starts. Each file is a view into the blob, so nothing is copied (`FS.createDataFile` with `canOwn`). Then it registers every other index entry as a lazy file. Both bundles hold `pdflatex.fmt` and `tikz-package.fmt`. Documents compile unchanged with `tikz-package`.

Nix builds everything (`spikes/browser-lazyfs/default.nix`):

- `hybrid-inputs` runs the wasm engine in Node. It builds the two formats, and it lists the files that each test document reads with the TikZ format. A rebuild gives byte-identical formats.
- `bundles` packs the bundles from those lists (`tools/make_bundle.py`).

| Bundle | Contents | Files | Size | Gzip |
|---|---|---|---|---|
| full | the agreed standard package set (all 6,069 files) and the two formats | 6,071 | 95 MB | 35 MB |
| read | the standard-set files that the test documents read, and the two formats | 70 | 10.2 MB | 8.4 MB |

Of the "read" bundle, 7.8 MB is the two formats and 2.4 MB is TeX files.

The TikZ library list in `tikz-package.fmt` is the spike's list, not the final default. The final default library list, and with it the bundle contents, is still to be decided (phase 4).

Three states for each bundle and document. The server allows HTTP caching, and a cache key on every URL keeps each cold worker cold:

- **cold**: a new worker with a new cache key, so nothing is in the HTTP cache;
- **warm**: the 2nd and 3rd compile in that worker;
- **HTTP-cached**: a new worker with the same key, so the browser cache holds the files.

Results in Chromium. "To PDF" is from worker start to the first PDF. It includes the bundle fetch, the preload, the engine start and the compile.

| Bundle | Document | Bundle fetch | Preload | Cold compile | Lazy requests | Warm | To PDF, cold | To PDF, HTTP-cached |
|---|---|---|---|---|---|---|---|---|
| read | minimal | 34 ms | 6 ms | 170 ms | 0 | 99–102 ms | 918 ms | 814 ms |
| read | control-loop | 31 ms | 5 ms | 197 ms | 1 (3 KB) | 139–152 ms | 872 ms | 877 ms |
| read | motor-circuit | 30 ms | 7 ms | 696 ms | 17 (1,621 KB) | 559–563 ms | 1,447 ms | 1,400 ms |
| read | fm-plots | 34 ms | 6 ms | 1,379 ms | 34 (1,836 KB) | 1,265–1,269 ms | 2,094 ms | 2,003 ms |
| full | minimal | 246 ms | 69 ms | 162 ms | 0 | 99–101 ms | 1,057 ms | 975 ms |
| full | control-loop | 265 ms | 72 ms | 194 ms | 1 (3 KB) | 124–133 ms | 1,115 ms | 1,002 ms |
| full | motor-circuit | 268 ms | 92 ms | 717 ms | 17 (1,621 KB) | 554–577 ms | 1,713 ms | 1,509 ms |
| full | fm-plots | 275 ms | 68 ms | 1,465 ms | 34 (1,836 KB) | 1,232–1,258 ms | 2,396 ms | 2,202 ms |

Firefox 157 gives the same requests. Its times are within about 15%, except the full bundle fetch (326–366 ms).

- **The hybrid design works.** Packages in the bundle need no requests. `pgfplots` and `circuitikz` load lazily on their first use: 17 requests and 1.6 MB for `motor-circuit`, and 34 requests and 1.8 MB for `fm-plots`.
- **The first use of circuitikz or pgfplots is acceptable here.** The first compile of `motor-circuit` is about 140 ms slower than a warm one (696 ms against 561 ms), mostly for its lazy requests, on localhost. Over quartz's Tauri file handler, each request can cost more. Measure that in quartz.
- **The full bundle costs time and memory, and saves no requests** for these documents. It adds about 300 ms to every worker start (fetch and preload of 93 MB) and about 90 MB of memory. The test documents read only 154 of its 6,069 files.
- **Engine start is now the largest fixed cost:** about 700 ms of the 870–920 ms to the first PDF with the "read" bundle. Most of it is the registration of about 33,000 lazy files (290–410 ms), the heap check (about 165 ms) and the wasm start (about 100 ms). Phase 2 and 3 can cut both: a custom build needs no heap check, and a smaller lazy index registers faster.
- **The HTTP cache saves little on localhost** (0–200 ms), because a localhost fetch is already fast. It matters more where requests are slow.

What this means for the standard bundle:

1. Ship a small bundle of the files that typical documents read, not the whole agreed package set. Build its file list the way `hybrid-inputs` does: compile a set of representative documents and record the files that they read.
2. Put the formats in the bundle. They are most of its size (7.8 of 10.2 MB), and they save the most time.
3. Use more representative documents than these four before the final list, and decide the final default library list first (phase 4).

### Decisions on the shared format (2026-10-17)

The maintainer decided the contents of the shared TikZ format for now
([`testdocs/format-contents.json`](../tex/testdocs/format-contents.json)):

- TikZ, with the libraries of the maintainer's diagrams: `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings` and `decorations.pathmorphing`.
- `amsmath`, `amssymb` and `mathtools`.
- Not `arrows.meta` or `bending`: they change other documents.

The evidence, from `nix run .#browser-lazyfs-screen` (native pdfLaTeX, probe pages rendered by `pdftoppm`):

- Of 44 common TikZ libraries, only `arrows.meta` and `bending` change pages that do not load them. Both change the default arrow tips.
- `amsmath`, `amssymb`, `amsfonts`, `mathtools`, `xcolor` and `siunitx` change nothing on the math probe page.
- TikZ itself is the expensive part: about 4.1 MB of format, and about 170 ms for each compile without a format (native). Each library adds 2–5 ms to a compile that loads it, and 20–30 KB to the format. The format's real gain is TikZ itself, so the library list is a small choice.

The probe pages cover ordinary TikZ and math only. A "same" result is evidence, not proof. `nix flake check` now fails if `format-contents.json` holds an entry that changes a probe page.

With this format (Chromium, `results/20261017-023946-chromium-hybrid-decided-format.json`): the format is 4.5 MB, and the "read" bundle is 10.4 MB (8.5 MB gzipped). `minimal` and `control-loop` make no lazy requests, and their first PDF comes 0.84–0.86 s after worker start. For `motor-circuit` and `fm-plots`, the compile times are within 5% of the earlier run, and the first PDF comes 3–11% sooner (run-to-run noise). The standard tree now also holds the `fontname` package: kpathsea reads its `texfonts.map` (3.5 KB) on font lookups, and without it every cold compile made one lazy request.

### Open items

- WebKit runs (Epiphany is not installed).
- The cost of lazy requests over quartz's Tauri custom URL scheme (WebView2 on Windows, and the mobile webviews).
- A larger set of representative documents, to build the standard bundle's file list from and to check the shared format against.

## Phase 2: custom engine build (2026-10-17)

Code: [`tex/engine/default.nix`](../tex/engine/default.nix). The spike now
also builds with this engine: the `-custom` flake outputs and
`nix run .#browser-lazyfs-test-custom`.

### Result

The engine is pdfTeX only, built by Nix from BusyTeX's scripts (pinned flake
input, commit `eb36aae`, unforked) and TeX Live 2026.1 source (pdfTeX 1.40.29),
with nixpkgs' Emscripten 5.0.6. Nothing is patched.

| | Published BusyTeX build | Our build |
|---|---|---|
| Engines | pdfTeX, XeTeX, LuaHBTeX, bibtex8, xdvipdfmx, makeindex, kpathsea tools | pdfTeX |
| `busytex.wasm` | 30 MB | 1.4 MB (503 KB gzipped) |
| `busytex.js` | 296 KB | 186 KB |
| Memory | fixed 512 MB | 64 MB at start, grows as needed (131 MB after the test documents) |
| Assertions | on | off |
| TeX Live source | 2023 (pdfTeX 1.40.25) | 2026.1 (pdfTeX 1.40.29) |

All 41 Node tests pass. A new test ([`tests/compare-engines.test.cjs`](../spikes/browser-lazyfs/tests/compare-engines.test.cjs))
renders every test document with both engines: all pages are pixel-identical.
BusyTeX's own pin (TeX Live 2023.0 source) also builds and passes all tests
(`nix build .#engine-texlive2023`). TeX Live 2026 *data* is not tested: nixpkgs
(also unstable) still has TeX Live 2025.

### Build

A clean build takes about 4 minutes on 15 cores (243 s, measured). The build
has three steps: `native-tools`, `wasm-objects` (configure, libraries and
pdfTeX objects) and `wasm` (the link). A change to the link options rebuilds
only the link: 14 s. `nix build --rebuild` gives byte-identical output, so the
build is reproducible.

Before the configure pruning (last row of the table below), a clean build took
about 20 minutes. TeX Live's `configure` runs one check at a time, and it ran
in about 70 package directories in each of the native and wasm steps. With the
pruning, it runs in 10 directories in total, and the engine is byte-identical.

The build calls BusyTeX's `Makefile` with these overrides. Each one is a `make`
variable or one of its own targets:

| Override | Why |
|---|---|
| Unpack the three source archives into `source/` and touch `source/*.txt` | The Makefile would download them. Nix fetches them with fixed hashes. |
| `LDFLAGS_TEXLIVE_native="-ldl -lm -pthread"` | BusyTeX links native programs statically. NixOS has no static glibc. The native programs are build tools only. |
| Native helper programs built from the same source (`tangle`, `ctangle`, `tie`, `web2c`, …) | BusyTeX's CI downloads them from a 2023 release. Its native build fails in CI since 2026-08-27, but only after the parts we need. |
| Only the `make` targets pdfTeX needs (zlib, libpng, xpdf, kpathsea, `lib.a`, `busytex_libpdftex.a`, web2c's `libmd5.a`) | BusyTeX's `texlivedependencies` and `busytexapplets` steps build every engine. They are fixed command lists in the recipes. |
| `PDFTEX_EXTERN=` (empty) | In BusyTeX's build, pdfTeX declares `nameoffile` and `namelength` `extern`, and XeTeX defines them. Without XeTeX, pdfTeX must define them. |
| `OPTS_PDFTEX_wasm` with `CXX="em++ $(CFLAGS_PDFTEX) …"` | BusyTeX renames pdfTeX's C symbols (for example `pdftex_fail` to `busypdftex_pdftex_fail`), but not in the C++ file `pdftoepdf.cc`. In BusyTeX's build, another engine supplies the plain names. |
| `EMCC_CFLAGS=-sEXECUTABLE=<node>` during configure | `configure` runs its test programs. Emscripten writes them with `#!/usr/bin/env node`, and the Nix sandbox has no `/usr/bin/env`. |
| `OPTS_BUSYTEX_COMPILE_wasm=-DBUSYTEX_PDFTEX`, the `OBJ_*` lists | Link pdfTeX only. |
| `OPTS_BUSYTEX_LINK_wasm` | `-sINITIAL_MEMORY=64MB -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2GB -sASSERTIONS=0`, and exports for `stackSave`, `stackRestore`, `HEAPU8` and `_emscripten_get_sbrk_ptr`. |
| Remove the execute bit from the `configure` scripts of all TeX Live packages except `libs/{zlib,libpng,xpdf}` and `texk/{kpathsea,web2c}` | TeX Live configures every package directory whose `configure` is executable, also disabled ones (`_KPSE_RECURSE` in `m4/kpse-setup.m4`). Its comment says that this works with a cut-down source tree. No source file changes. |

Upstream candidates: the `PDFTEX_EXTERN` and C++ rename issues stop any
single-engine build, and the static native link stops builds on NixOS.

### Engine reuse with growable memory

`web/engine.js` detects the build. With our build, it snapshots the memory
below the allocator's break at startup. After each run, it zeroes the memory
from there to the highest break, and restores the snapshot. This is exactly
the memory that TeX used. The 64 MB startup check of the published build is not
necessary.

In Node, ten warm compiles of each document: our build and the published build
take the same time (±3%), the reset takes 10–11 ms instead of about 60 ms, and
wasm memory peaks at 131 MB instead of a fixed 512 MB.

### Browser measurements

Same conditions as phase 1 (localhost, headless, variant B with `ls-R`). Raw
results: `results/*-phase2-*.json`.

| Chromium 155 | Published build | Our build (TeX Live 2026) |
|---|---|---|
| Worker start to first PDF, `minimal` / `control-loop` | 1,183 / 1,409 ms | 750 / 807 ms |
| Worker start to first PDF, `fm-plots` | 2,584 ms | 2,010 ms |
| Heap reset after each compile | 89–95 ms | 26–36 ms |
| Warm compile, `motor-circuit` / `fm-plots` | 759–779 / 1,440–1,450 ms | 683–685 / 1,328–1,332 ms |
| Peak PSS, engine process / all processes | 396 / 792 MB | 323 / 720 MB |
| With the "read" bundle: worker start to first PDF, `minimal` / `control-loop` | 864 / 838 ms (phase 1) | 614 / 595 ms |

Firefox 157 shows the same pattern: the first PDF for `minimal` after 764 ms
(published build: 1,304 ms), a reset of 31–34 ms (published: 138–157 ms), and
an engine process of 482 MB (published: 511 MB).

Most of the start-up gain comes from the missing 64 MB check and the smaller
engine. Resident memory falls less than wasm memory: the dirty-block reset
from phase 1 already kept the published build's unused memory out of RAM. The
larger gain for phones is that the engine does not reserve 512 MB at start,
which can fail on devices with little memory.

### Recommendations for the next phases

1. Use this engine (`nix build .#engine`) for the formats and the bundles from
   now on. The spike's `-custom` outputs already do.
2. Lazy-file registration (290–460 ms) is now the largest start-up cost. Phase 3
   should make it cheaper.
3. Send the `PDFTEX_EXTERN`, C++ rename and static-native-link issues upstream
   to BusyTeX as reports, with the overrides as the workaround.

## quartz: synchronous XHR over a Tauri custom scheme (2026-10-17)

The maintainer and an agent did this test in the quartz repo, from quartz's
task `docs/tasks/latex-sync-xhr-test.md`. The test code is temporary and is
not committed in quartz yet. Raw results:
[`quartz-sync-xhr/`](quartz-sync-xhr/) (one JSON file for each run).

### Result

**WebView2 (Windows): synchronous XHR from a worker to a Tauri custom URL
scheme works.** `responseType = 'arraybuffer'` works too. All 206 test files
had the correct size and checksum, in every run. The lazy file node from
phase 1 (variant B) can fetch its files over the custom scheme as designed.

**Android System WebView (Pixel 9): it works too, but each request costs about
9–15 ms**, against about 1.1 ms on Windows. All content was correct. See
"Android" below.

WKWebView (iOS) is **not tested yet**. It needs a Mac to build. WebKit is
still the most likely to fail.

### Conditions

- Windows 11 Home 10.0.26200, WebView2 155 (`Edg/155.0.0.0`), Tauri 2.12.4.
- The Rust code was a debug build (no optimization) in every run.
- Two kinds of page: the Vite dev server (`http://127.0.0.1:1420`), and the
  production page from Tauri's own scheme (`http://tauri.localhost`).
- The test scheme `qtex` is at `http://qtex.localhost/`. The page and the
  scheme have different origins, so every request is cross-origin. The scheme
  sends `Access-Control-Allow-Origin: *`.
- The handler is asynchronous
  (`register_asynchronous_uri_scheme_protocol` plus `spawn_blocking`). It reads
  each whole file from disk for each request. It sends `Content-Length`, no
  compression and no `Range` support, as the lazy node expects.
- Files: 1 file of 4 KiB, 200 files of 1–20 KiB, and 5 files of 1, 1, 2, 2
  and 5 MiB. The worker fetches them one after another, as the engine does.
- Times come from `performance.now()`. Without cross-origin isolation,
  WebView2 rounds them to 0.1 ms.

### Numbers

Times are for each request, over the 200 small files. Throughput is for the 5
large files (1 MB = 1,000,000 bytes).

| Run | Sync XHR (worker): median / p90 / max | Sync XHR: large files | `fetch()` (worker): median / p90 / max | `fetch()` (main thread): median / p90 / max |
|---|---|---|---|---|
| dev | 1.10 / 1.40 / 1.80 ms | 104.6 MB/s | 1.10 / 1.30 / 3.60 ms | 1.20 / 1.50 / 5.80 ms |
| dev, isolated | 1.13 / 1.27 / 1.87 ms | 117.5 MB/s | 1.07 / 1.20 / 4.28 ms | 1.08 / 1.27 / 2.21 ms |
| production page | 1.10 / 1.30 / 1.50 ms | 106.7 MB/s | 1.10 / 1.30 / 3.90 ms | 1.10 / 1.20 / 2.50 ms |
| production page, isolated | 1.08 / 1.21 / 1.63 ms | 111.0 MB/s | 1.11 / 1.31 / 3.39 ms | 1.05 / 1.16 / 3.41 ms |

`fetch()` throughput for the large files was 112–123 MB/s in all runs.

- **About 1.1 ms for each request, with or without XHR.** Synchronous XHR,
  `fetch()` in a worker and `fetch()` on the main thread cost the same. So the
  cost comes from the custom scheme (WebView2's request interception and the
  handler), not from synchronous XHR.
- **No fixed stall on each request.** The maximum stays under 2 ms for
  synchronous XHR. The 43 ms Nagle/delayed-ACK stall from phase 1 does not
  occur, because no TCP socket is used.
- **Lazy-loading cost.** With the preloaded "read" bundle from phase 1, the
  test documents fetch 0–34 files, so about 0–40 ms. `pgfplots` and
  `circuitikz` (17–34 requests, 1.6–1.8 MB) cost about 35–55 ms on first use.
  Without a bundle, a typical diagram fetches 100–170 files, so about
  110–190 ms plus the transfer time. Phase 1 measured about 1.9 ms for each
  request against a local HTTP server, so the custom scheme is faster.

### Fallbacks

| Item | Without COOP/COEP | With COOP/COEP |
|---|---|---|
| `crossOriginIsolated` | false | **true** |
| `SharedArrayBuffer` | no | **yes** |
| `Atomics.wait` in a worker | not available | **works** |
| JSPI (`WebAssembly.Suspending`, `WebAssembly.promising`) | **yes** | **yes** |

- Fallback 1 (`SharedArrayBuffer` + `Atomics.wait`) is possible on WebView2.
  The app's pages need `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp`. Tauri's `app.security.headers`
  setting sets them for production pages.
- With COEP, every cross-origin response must allow embedding. The scheme
  sends `Cross-Origin-Resource-Policy: cross-origin`. Synchronous XHR still
  works with isolation on.
- Fallback 2 (JSPI) is available on WebView2 155 without any setting.
- Fallback 3 (Asyncify) needs no webview feature.

### Android (2026-10-17)

Conditions: Pixel 9, Android 17, Android System WebView 156.0.8078.25, Tauri
2.12.4. Production page only (a debug APK). The `tauri android dev` page did
not load, for a cause not examined yet. The same files and handler as on
Windows, except where the table says otherwise.

| Run | Sync XHR (worker): median / p90 / max | Sync XHR: large files | `fetch()` (worker): median / p90 / max | `fetch()` (main thread): median / p90 / max |
|---|---|---|---|---|
| debug Rust | 13.60 / 17.10 / 29.00 ms | 31.1 MB/s | 12.90 / 15.30 / 19.20 ms | 13.80 / 16.30 / 25.50 ms |
| optimized Rust | 12.70 / 18.40 / 41.50 ms | 33.6 MB/s | 8.80 / 10.60 / 28.50 ms | 10.40 / 15.50 / 36.50 ms |
| optimized Rust, synchronous handler | 14.60 / 21.50 / 27.80 ms | 26.9 MB/s | 9.30 / 14.70 / 50.40 ms | 9.90 / 13.80 / 46.80 ms |
| optimized Rust, COOP/COEP set | 13.50 / 19.50 / 31.00 ms | 21.6 MB/s | 9.20 / 14.20 / 51.30 ms | 10.00 / 13.50 / 46.10 ms |

- **About 9–15 ms for each request.** Optimized Rust
  (`CARGO_PROFILE_DEV_OPT_LEVEL=3`) and Tauri's synchronous handler
  (`register_uri_scheme_protocol`) did not change it much. So the cost is in
  Android WebView's request interception and Tauri's Android bridge, not in
  the handler. Synchronous XHR is a little slower than `fetch()` in a worker.
- **Large files: 22–34 MB/s** with synchronous XHR, 27–51 MB/s with `fetch()`.
- **Cross-origin isolation did not work.** With `app.security.headers` set,
  `crossOriginIsolated` stayed false, so fallback 1 is not available on
  Android. The cause is not known: Tauri may not send the headers on Android,
  or Android WebView may not support isolation.
- **JSPI is available** (`WebAssembly.Suspending` and `promising`).
- **Android WebView does not give the handler a request body.** A `POST` to
  the scheme arrived with an empty body. Only use `GET` on the scheme. Send
  data to Rust with Tauri commands.

### What this means for the next phases

1. **Phase 3 (TeX resources):** on Android, the request count is the main
   lazy-loading cost. The test documents' 0–34 lazy requests cost about
   0–0.5 s, and `pgfplots` or `circuitikz` (17–34 requests) about 0.2–0.5 s
   on first use. Without a bundle, a typical diagram (100–170 requests) costs
   about 1.3–2.3 s. On Windows (about 1.1 ms each), the same counts cost little.
   So on Android, fewer and larger requests matter: for example, fetch a
   package's files from the `medium` layer in one request, or preload more.
   Measure the real engine over the scheme on the phone before choosing.
2. **Phase 3:** the custom scheme can serve one whole file for each request,
   with sizes from the index. It does not need `HEAD`, `Range` or compression.
3. **Phase 6 (JS wrapper):** the wrapper gets the scheme's base URL from quartz
   (`convertFileSrc('', '<scheme>')` in quartz). The URL differs by platform:
   `http://<scheme>.localhost/` on Windows and Android, and
   `<scheme>://localhost/` on macOS, iOS and Linux.
4. **Not measured yet:** the real engine and file node over the scheme, and
   WKWebView on iOS (phase 8).

## TeX Live source of the TeX files (2026-10-17)

The maintainer's proposed design for phase 3 takes all TeX files from one
frozen TeX Live year. The engine can be newer, because pdfTeX stays backward
compatible. There are three layers: the preloaded bundle, a `medium` tree that
quartz-resources hosts file by file, and the rest of TeX Live, which quartz
downloads package by package from the TeX Live historic mirrors. This check
makes sure that the pinned nixpkgs tree is the frozen release.

### Result

The pinned nixpkgs (`nixos-26.05`, `7993f34`) uses the frozen TeX Live 2025
release (`tlnet-final`), not a snapshot taken during the year:

- `pkgs/tools/typesetting/tex/texlive/default.nix` sets `texliveYear = 2025`
  and `final = true`. With `final`, nixpkgs uses only the historic mirrors
  (`mirror://texhistoric/systems/texlive/2025/tlnet-final`).
- The package database (`tlpkg/texlive.tlpdb.xz`, 2,704,836 bytes) from two
  historic mirrors (`ftp.math.utah.edu`, `ftp.tu-chemnitz.de`) has the same
  SHA-256 as the nixpkgs pin (`sha256-Vt8DjpBwo9WH7s613vPxVLLKzM7zbUKVu0ngYYl3w0o=`).
  It contains `frozen = true`, revision 78234. The Nix store name of our tree
  agrees: `texlive-2025-r78234-final-env`.
- `archive/pgf.tar.xz` from the historic mirror has the SHA-512 that the
  database gives for `pgf` (revision 78116). Its 498 files in `tex/` are
  byte-identical to the files in our lazy tree.
- nixpkgs changes some packages after it unpacks them
  (`tlpdb-overrides.nix`). These changes are to scripts and tools (`bin/`,
  `scripts/`, `texdoc`, `tex4ht`, `l3build`, `extractbb`, `texaccents`). None of
  them changes a file in `tex/` that the engine reads.

### What this means for phase 3

1. The `medium` layer can come from nixpkgs, and the downloaded layer from the
   2025 `tlnet-final` mirrors. Both have the same package versions.
2. quartz can verify each downloaded package with the SHA-512 values in
   `texlive.tlpdb`. The index must give the package of each file that is
   outside our layers.
3. The `texmf.cnf` and `ls-R` files are ours (generated for the tree), not
   from TeX Live.
4. There are 7 historic mirrors in nixpkgs' list (`mirrors.nix`,
   `texhistoric`). quartz-resources can host a copy as a fallback.

## Phase 3: TeX resources (2026-10-17)

Phase 3 builds the TeX resources in `tex/` from the frozen TeX Live 2025:
two scopes, the file index, the preloaded bundle and the release archives.
`docs/index-format.md` describes the files for quartz (a proposal).

### Scopes and index

`tex/texlive/package-sets.json` defines the scopes. Both leave out the
ConTeXt, LuaTeX and XeTeX collections, and the index leaves out the trees of
other engines (for example `tex/luatex`, `fonts/opentype`).

| | medium | full |
|---|---|---|
| Collections | scheme-medium, latexextra, pictures, bibtexextra | scheme-full |
| Packages | 2,830 | 3,997 |
| Files (size) | 27,298 (477 MB) | 161,329 (2.95 GB) |
| TeX Live archives | 212 MB | 1.29 GB |
| `ls-R` (gzip) | 572 KB (135 KB) | 4.0 MB (575 KB) |
| Index file (gzip) | `index-medium.json`: 2.7 MB (0.58 MB) | `index.json`: 14 MB (1.3 MB) |

The phase 1 tree had 33,075 files. The difference is mostly ConTeXt and the
LuaTeX and XeTeX trees, which pdfTeX cannot use. Every file in the trees is in
a TeX Live package, so the index can give the package of each file. The
largest archives are font packages: in medium `cm-super` (65 MB),
`libertine` (14 MB) and `lm` (12 MB); in the full scope also `junicode`
(81 MB) and `cbfonts` (66 MB).

The trees come from the Nix binary cache (772 MB to download for the full
tree). TeX Live's archives themselves are not in that cache.

### Bundle

`tex/bundle` runs our engine in Node, in the medium scope, on the documents
and format builds of `bundle-documents.json`, and records each file that they
read. The bundle has those files and `pdflatex.fmt`:

- 233 files from 32 packages: 10.2 MB (4.9 MB gzipped). `pdflatex.fmt` is
  3.4 MB of this. Phase 1's "read" bundle was 10 MB (8.4 MB gzipped), with the
  TikZ format in it.
- The shared TikZ format is not in the bundle. quartz owns its contents and
  builds it on the device. The bundle has the files that its two forms read.
- The inputs of the `pdflatex.fmt` build are not in the bundle. They are
  7.7 MB, mostly hyphenation patterns, and the device does not need them.
- With the bundle, the test documents read only generated files lazily:
  `ls-R` and `pdftex.map`, about 0.96 MB. quartz has these files locally.

### Release archives

`tex/archives` packs the archives that a release publishes:

- 35 common packages: 5.9 MB. These are the listed packages (`pgfplots`,
  `circuitikz`, `tikz-cd`, `siunitx`) with their dependencies, and every
  package that has a file in the bundle. `amsfonts` is the largest (3.6 MB).
- `medium.tar.xz`: 177 MB, all 27,298 files of the medium layer.

The archives are repacks of the unpacked packages from the Nix binary cache.
The Nix binary cache does not have TeX Live's own archives. To publish them, a
build with an empty Nix store must download them from the volunteer mirrors:
about 212 MB for the medium layer, which includes all common packages (1.3 GB
for all packages). We use the repacks to avoid this. A repack is not
byte-identical to TeX Live's archive. Their own SHA-512 values (in the index
and the release manifest) verify our archives. The SHA-512 values from
`texlive.tlpdb` verify downloads from the mirrors.

The bundle's packages are common for this reason: the device downloads a whole
package on its first miss, also when the bundle has most of its files. In the
first test, `chessboard` needed `ifthen.sty` (package `latex`, 260 KB) and
`cmss10.pfb` (package `amsfonts`, 3.6 MB). Both packages are partly in the
bundle. Now they come from the release, not from the mirrors.

The archive build takes about 30 s. `nix build --rebuild` gives identical
output for the index, the bundle trace, the bundle and the archives.

### Package-based lazy loading (Node tests)

`tex/tests/package-source.cjs` acts as quartz's Rust side. On the first read
of a file, it installs the file's package: from the common archive (unpacked
with `tar`), or from the tree as a stand-in for a mirror download. The tests
(`nix flake check`, `tex-resources`) show:

- Each bundle document compiles in the medium scope and installs no package.
- `motor-circuit` and `fm-plots` give the same pages when `pgf`, `pgfplots`,
  `circuitikz` and `siunitx` come from their archives.
- `chessboard.tex` (a new test document, not in the medium scope) fails in the
  medium scope. `missingFilesInFullScope()` finds `chessboard.sty` in package
  `chessboard`. In the full scope the document compiles: `chessboard`,
  `chessfss` and `skaknew` (160 KB, Type 1 fonts) come from the mirror; the
  SkakNew font is in the PDF.

### Lazy directory nodes

Registration of 161,115 files took about 2 s in the browser. A new option of
the engine wrapper (`lazyDirectories`, `registerLazyDirectories()` in
`web/engine.js`) sorts the index into a table of directories. It makes the
entries of a directory only when something first looks into it. With `ls-R`,
kpathsea opens files by their full paths, so only those directories are made:
9 directories for the medium documents, 20 with `chessboard` in the full
scope. The Node tests show the same PDFs and the same loaded files as without
the option.

### Browser measurements

`nix run .#tex-browser-test -- --configs scopes --pss`: three cold workers for
each configuration. Each worker preloads the bundle, registers the scope,
compiles `minimal` (cold and warm) and `chessboard`. The medium scope loads
`index-medium.json`, the full scope `index.json`. Medians:

| Configuration | Browser | Index ms | Register ms | Worker start → PDF ms | `minimal` cold / warm ms | `chessboard` ms |
|---|---|---|---|---|---|---|
| medium | Chromium 155 | 19 | 265 | 636 | 269 / 188 | fails (expected) |
| medium, lazy dirs | Chromium 155 | 15 | 15 | 380 | 263 / 183 | fails (expected) |
| full | Chromium 155 | 70 | 2,014 | 2,548 | 375 / 291 | 449 (18 requests) |
| full, lazy dirs | Chromium 155 | 64 | 79 | 632 | 394 / 278 | 451 (18 requests) |
| medium | Firefox | 26 | 311 | 770 | 244 / 195 | fails (expected) |
| medium, lazy dirs | Firefox | 22 | 23 | 411 | 257 / 185 | fails (expected) |
| full | Firefox | 114 | 2,011 | 2,584 | 347 / 282 | 447 (18 requests) |
| full, lazy dirs | Firefox | 123 | 146 | 758 | 385 / 276 | 436 (18 requests) |

Conditions: the WSL development machine, a local Python server, requests to
`localhost` (`results/20261017-125848-chromium.json`,
`results/20261017-125923-firefox.json`). In phase 2, the first PDF came
0.61 s after worker start (the "read" bundle, no lazy directories).

- With lazy directories, start-up no longer depends on the size of the
  scope. The medium scope gives the first PDF in 0.38–0.41 s.
- Each compile in the full scope costs about 100 ms more, also with lazy
  directories: kpathsea reads the 4 MB `ls-R` at the start of each run.
- Memory (PSS of the engine's process, Chromium): about 258 MB in the medium
  scope with `index-medium.json`, 300 MB with `index.json`, and about 460 MB
  in the full scope. The lazy directories did not change the peaks. In Node,
  after garbage collection, they do: the JavaScript heap grows by 15 MB
  instead of 52 MB (medium), and 42 MB instead of 264 MB (full). So the
  browser peaks are probably temporary objects of the index parse. The
  Firefox PSS values changed by up to 350 MB between equal runs, so they are
  not used.

### Pixel 9 (2026-10-17)

The same suite on the maintainer's Pixel 9, in Chrome 155 (the browser, not
Tauri), against the server on the development machine
(`results/20261017-231722-pixel-9.json`). All 24 checks passed. Medians:

| Configuration | Index ms | Register ms | Worker start → PDF ms | `minimal` cold / warm ms | `chessboard` ms |
|---|---|---|---|---|---|
| medium | 129 | 315 | 1,401 | 419 / 237 | fails (expected) |
| medium, lazy dirs | 122 | 33 | 1,121 | 424 / 236 | fails (expected) |
| full | 540 | 2,740 | 4,598 | 824 / 395 | 1,530 |
| full, lazy dirs | 534 | 132 | 2,047 | 848 / 368 | 1,537 |

- The phone is about 2–3 times slower than the desktop. With lazy
  directories, the first PDF comes 1.1 s after worker start in the medium
  scope, and 2.0 s in the full scope.
- Lazy directories save 0.3 s (medium) and 2.6 s (full) at each start.
- The full index costs about 530 ms to fetch and parse on the phone (65 ms on
  the desktop). This is a reason to keep `index-medium.json` as the default,
  and to make the full index smaller if quartz needs it often.
- The requests went over the network to the development machine (about
  45 ms each for `chessboard`), not over Tauri's custom scheme (9–15 ms
  each). So the request times here are not the times in quartz.
- Bundle fetch (10.2 MB): about 300 ms. In quartz the bundle comes from the
  app's own files.

### Download from a TeX Live mirror (2026-10-17)

`tex/tools/check_mirror_download.py` downloads packages from the frozen
release on a historic mirror, as quartz will do for the long tail. It checks
the SHA-512 against the index, unpacks the archive, and compares the files
with the index and with our tree. The test used `chessboard`, `chessfss` and
`skaknew` from `ftp.math.utah.edu` (194 KB in total):

- All three SHA-512 values match the index.
- Every indexed file is in the archive, with the same bytes as in our tree.
- `skaknew` also has 5 files that the index leaves out (OpenType fonts).
- Each download took 0.6–1.3 s from the development machine (one connection each).

TeX Live's archives store their files relative to `texmf-dist`, with a
`tlpkg/` folder, as `docs/index-format.md` says.

### Format changes after review (2026-10-17)

After review with the maintainer, the formats changed (`docs/index-format.md`).
The measurements above use the earlier formats.

- **Index:** named keys, files grouped by package, paths relative to
  `texmf-dist`, and one file for each scope: `index-medium.json` (1.8 MB,
  0.49 MB gzipped) and `index-full-extra.json` (7.9 MB, 0.84 MB gzipped). The
  earlier `index.json` was 14 MB. JSON Schemas check both files.
- **Hashes:** SHA-512 everywhere. TeX Live gives only SHA-512, so our files
  use it too.
- **Archives:** no separate archive manifest. Each hosted package has a
  `releaseArchive` entry in the index, and the release manifest
  (`manifest.json`) lists every file of the release.
- **Bundle:** one uncompressed tar file (`bundle.tar`, 10.35 MB, 4.9 MB
  gzipped), instead of a blob and a JSON manifest. The tar headers add 180 KB.
- **Generated files:** only the four files that pdfTeX reads (two `ls-R`,
  `pdftex.map`, `language.dat`).
- **Scope switch:** the check also finds a missing TikZ library, and a
  pgfplots library under its other file name. It joins log lines that TeX
  breaks after 79 characters.

Chromium, after the change (`results/20261017-235451-chromium.json`):
worker start to first PDF 0.40 s (medium, lazy directories) and 0.77 s (full,
lazy directories), against 0.38 s and 0.63 s before. The full index is smaller
but takes longer to use: JavaScript makes the file list from objects with
named keys more slowly than from arrays. Phase 6 can build the directory
table directly from the package objects.

### Recommendations

1. **Phase 6 (wrapper):** use lazy directories and `index-medium.json` by
   default. Load `index-full-extra.json` only at the switch to the full scope.
2. **Index size:** the full index (14 MB) costs 65–125 ms to fetch and parse
   and makes the memory peak. A more compact format (for example paths
   grouped by directory) is possible. Do it only if quartz needs the full scope
   often.
3. **Full scope:** keep it for the device after a switch, but expect about
   100 ms more for each compile.
4. **Phase 8:** measure package downloads and unpacking on phones, and the
   memory peaks with real webviews.
