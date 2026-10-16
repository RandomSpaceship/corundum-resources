# Findings

Measurements and conclusions, newest phase last. Each section states what was
measured and under which conditions.

## Phase 1: browser test of lazy file loading

Code: [`spikes/browser-lazyfs/`](../spikes/browser-lazyfs/). Raw results:
[`spikes/browser-lazyfs/results/`](../spikes/browser-lazyfs/results/).

### Inputs (2026-10-17)

| | |
|---|---|
| Engine | Published BusyTeX release `build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1` (TeX Live 2023, pdfTeX 1.40.25, Emscripten 3.1.43, fixed 512 MB memory, `-sASSERTIONS=1`) |
| TeX tree | TeX Live 2025 (r78234) from nixpkgs `nixos-26.05` @ `7993f34`: `texliveMedium` + `collection-latexextra`, `collection-pictures`, `collection-bibtexextra` |
| Index | 33,075 files, 661 MB (`tex/`, `fonts/`, `web2c/` of `texmf-dist` and `texmf-var`; native `.fmt` files excluded). `index.json` 2.5 MB, 284 KB gzipped. Generated `ls-R` 689 KB |
| Standard bundle (per AGENTS.md) | `texliveBasic` + `pgf`, `standalone`, `xcolor`, `amsmath`, `mathtools`, `amsfonts`, `mylatexformat`: 6,069 of the indexed files, 87 MB |
| Test documents | [`testdocs/`](../spikes/browser-lazyfs/testdocs/): `minimal`, and three of the maintainer's diagrams: `control-loop` (TikZ), `motor-circuit` (circuitikz + siunitx), `fm-plots` (pgfplots) |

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

`performance.measureUserAgentSpecificMemory()` reports ~620 MB (B) to ~650 MB (A) for the page with one engine worker. It counts the full 512 MB wasm reservation, so it cannot show resident memory or the difference between reset modes. Resident memory still needs OS-level measurement (to do).

### TikZ formats (2026-10-17)

A format is TeX's own saved state: macro definitions, the command-name table, register values, font metrics and hyphenation patterns. `\dump` writes it. A later run reads it back in about 40–80 ms, instead of reading and running the source files again. A format is not a copy of wasm memory. It only works with the engine build that made it.

We compared four format kinds. All of them are on top of `pdflatex.fmt`, and the wasm engine builds all of them in the worker:

| Kind | Contents | How documents use it |
|---|---|---|
| `pdflatex` | LaTeX only (the reference) | unchanged |
| `tikz-package` | `\RequirePackage{tikz}` and the libraries, before any class | unchanged |
| `tikz-preamble` | a full preamble with the `standalone` class, made with `mylatexformat` | in the preamble form: `\endofdump`, then the document without `\documentclass` |
| `document` | the preamble of one document, made with `mylatexformat` in the worker | unchanged |

The shared formats hold TikZ and the libraries that the maintainer's diagrams use: `arrows.meta`, `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings` and `decorations.pathmorphing`. The sources are in [`testdocs/format-tikz-*.tex`](../spikes/browser-lazyfs/testdocs/).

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

### Open items

- Resident memory of the browser processes (and the full vs. dirty reset difference there).
- WebKit runs (Epiphany is not installed).
- Step 6: hybrid preload and bundle sizing from the files actually read (the `filesRead` lists are in the results JSON).
