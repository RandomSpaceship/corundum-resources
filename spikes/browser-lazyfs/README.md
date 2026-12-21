# browser-lazyfs (phase 1 spike)

Can the published BusyTeX WebAssembly engine compile TikZ documents in a
browser worker while fetching only the TeX files each document reads, and what
does that cost? Results and conclusions: [`docs/findings/phase-1-browser-lazyfs.md`](../../docs/findings/phase-1-browser-lazyfs.md).

This is throwaway code. What carries forward is what we learn, and probably the
shape of `web/engine.js`.

## How it fits together

```
 Nix (default.nix)                         browser
 ─────────────────                         ───────
 busytex  ─ published busytex.js/.wasm ─┐   index.html + main.js   (page: runs the suite,
 texmf-lazy ─ TeX Live 2025 tree ───────┤        │                  shows tables and PDFs)
 texmf-standard ─ standard-bundle tree ─┤        │ postMessage
 index ─ tools/make_index.py:           │        ▼
         index.json, ls-R  ─────────────┤   worker.js              (logs every sync XHR)
                                        │        │
 site ─ links all of the above ─────────┤        ▼
                                        │   engine.js              (lazy files, env, heap reset,
 tools/serve.py ─ serves site + web/ ◀──┘        │                  format build, compile)
   + tex/testdocs/ over HTTP                     ▼
                                            busytex.js/.wasm       (pdfTeX, kpathsea, MEMFS)
                         sync XHR, one per file on first read
                    ◀──────────────────────────────────────────
```

1. **Nix** builds two TeX Live trees and an index of the lazy tree: path, size,
   and whether the file is in the standard bundle. It also writes our own
   `ls-R`, so kpathsea's file database matches the index exactly.
2. **The server** serves the site from the Nix store, and `web/` and
   `tex/testdocs/` from the working tree, so page edits need no rebuild. It sends
   COOP/COEP headers (cross-origin isolation, for the memory API) and
   `Cache-Control: no-store`, so every worker starts cold.
3. **The worker** loads the engine and registers every indexed file in
   Emscripten's in-memory filesystem (MEMFS) as a lazy file, at
   `/texlive/texmf-dist/…` and `/texlive/texmf-var/…`. Nothing is fetched
   until TeX reads a file.
4. **A compile** writes `main.tex`, runs `pdflatex` with `-recorder`, and
   returns the PDF, the log, the files read (`.fls`) and the requests made.

## Files

| File | What |
|---|---|
| `default.nix` | All Nix outputs of the spike (listed at the top of the file). |
| `tools/make_index.py` | Walks the TeX trees, writes `index.json`, `ls-R` and `stats.json`. |
| `tools/prepare_hybrid.cjs` | Runs the wasm engine in Node: builds the formats and lists the files that each test document reads. |
| `tools/make_bundle.py` | Packs the preloaded bundles "full" and "read" (a blob and a manifest each). |
| `tools/serve.py` | Local HTTP server: routes, headers, request counter, results upload. |
| `tools/run_browser.py` | Starts the server and a headless browser, waits for results, prints a summary. |
| `web/engine.js` | The engine wrapper. A classic script shared by the worker (`importScripts`) and Node tests (`require`). |
| `web/worker.js` | Worker glue: XHR logging, message protocol (`init`, `buildFormat`, `loadFormat`, `compile`). |
| `web/main.js`, `web/index.html` | The page: runs the measurement suite, checks results, renders tables and PDFs, uploads JSON. |
| `tests/engine.test.cjs` | Node tests: format build, compiles, reuse checks. `nix flake check` runs the tests of this folder with our engine only (check `browser-lazyfs-engine-custom`). |
| `tests/compare-engines.test.cjs` | Node tests: our engine must give the same pages as the published BusyTeX build. |
| `tests/formats.test.cjs` | Node tests for TikZ formats: pages rendered with `pdftoppm` must match compiles without a format. |
| `tests/hybrid.test.cjs` | Node tests for the hybrid mode: with a bundle, a document loads only the files outside it. |
| `tests/helpers.cjs` | Shared test setup: engine creation, test documents, page rendering. |
| `../../tex/testdocs/` | Test documents (shared with `tex/`). See its [README](../../tex/testdocs/README.md). |
| `testdocs/` | The spike's own test documents: the probe pages (`probe-tikz`, `probe-math`) and `format-contents.json`, the packages and TikZ libraries of the spike's TikZ format. It was corundum's shared TikZ format until lazytex removed shared formats (2026-10-22). |
| `results/` | Raw results JSON from the runs quoted in `docs/findings.md`. |

## Key mechanisms (in `web/engine.js`)

- **Lazy files, two variants.**
  - **A:** Emscripten's `FS.createLazyFile`. It sends a `HEAD` on the first
    `stat` to learn the size, and copies reads byte by byte.
  - **B:** our own MEMFS node. The size comes from the index, so `stat` costs
    nothing, and the first read fetches the whole file. B relies on MEMFS
    internals (`node.contents`, `usedBytes`, `stream_ops`).
- **Environment.** TeX Live's unmodified `texmf.cnf`, with `TEXMF*` variables
  pointing at the mount points. `/bin/busytex` must exist, because kpathsea
  derives paths from the program location. `SOURCE_DATE_EPOCH` makes PDFs
  reproducible.
- **Reusing one instance.** pdfTeX expects one run per process, so after
  each `callMain` the wrapper:
  1. restores the wasm stack pointer, which `exit()` leaves lowered;
  2. closes files TeX left open;
  3. resets wasm memory: zeroes everything above the 64 MB static-data header
     and restores the header from a snapshot taken at startup. This is
     BusyTeX's technique. `resetMode: 'dirty'` zeroes only non-zero 64 KB
     blocks, and `'full'` zeroes everything, as upstream does.
- **Preloaded bundles.** `preloadBundle()` writes the files of a bundle (one
  blob and a manifest of `[path, offset, size]`) into MEMFS before the engine
  starts. Each file is a view into the blob, so nothing is copied. Then the
  rest of the index is registered as lazy files. The worker puts a cache key
  (`worker.js?k=…`) on every URL, so the suite can make cold and HTTP-cached
  workers.
- **Formats.** `buildFormat()` makes `pdflatex.fmt` with the command from TeX
  Live's `fmtutil.cnf`. With a `source`, it makes a format on top of
  `pdflatex.fmt`: either a plain file that ends with `\dump`, or a document
  through `mylatexformat.ltx`. A format only works with the engine that made
  it. `toPreambleForm()` makes the form of a document that a `mylatexformat`
  format with a full preamble needs.
- **Phase 3 additions.** These served the TeX resources of phase 3. The
  flake outputs that used them (`tex-serve`, `tex-browser-test`) went at the
  repo split (2026-10-20). Git history before that date has them.
  - `scopeFiles()` makes the file list of one scope (medium or full) from the
    index files (lazytex's `docs/formats.md`).
  - `readTarBundle()` reads the bundle (`bundle.tar`) without copying files.
  - `lazyDirectories: true` registers the index as lazy directory nodes
    (`registerLazyDirectories()`). A directory gets its entries only when
    something first looks into it. Registration then takes 15–80 ms instead
    of 0.3–2 s.
  - `missingFilesInFullScope()` reads a failed compile's log and returns the
    missing files that the full scope has, with their packages.

## Running

```sh
nix flake check                                   # Node tests (with our engine)
nix build .#checks.x86_64-linux.browser-lazyfs-engine-custom   # only these tests
nix run .#browser-lazyfs                          # page on http://127.0.0.1:8040/
nix run .#browser-lazyfs-test -- --configs all    # headless Chromium, full matrix
```

The screening tool for TikZ libraries was removed with shared formats
(lazytex, 2026-10-22).

The `run_browser.py` options:

| Option | What |
|---|---|
| `--configs quick` / `all` / `formats` / `hybrid` / `reset` / `scopes` | Run B with `ls-R` only, the full matrix (A/B, with and without `ls-R`, full reset), the TikZ format comparison, the hybrid preload (turns on `--cache`), the two heap-reset modes, or the phase 3 scopes (only with the phase 3 site, which the flake no longer builds). |
| `--pss` | Sample the resident memory (PSS) of the browser's processes every 50 ms. Linux only. |
| `--memory` | Measure memory with `measureUserAgentSpecificMemory`. |
| `--cache` | Allow HTTP caching. |
| `--browser firefox --binary …` | Use another browser. |

Results go to `results/` by default, or `--results DIR`.

To test on a phone, start the server on all interfaces, with caching for the
hybrid suite, and open the short URL on the phone:

```sh
nix run .#browser-lazyfs -- --host 0.0.0.0 --cache
# on the phone: http://<address>:8040/run/<phone-name>         (hybrid suite)
#               http://<address>:8040/run/<phone-name>/formats (another suite)
```

The phone must reach port 8040 of the WSL instance. The easiest way is USB:
on Windows, run `adb reverse tcp:8040 tcp:8040`, and use `localhost` as the
address on the phone. Over Wi-Fi, Windows must forward the port to the WSL
address (`netsh interface portproxy`), and its firewall must allow it.

The results go to `results/`, named after the phone. The page and test
documents are never cached, so a reload always gets the current page.

For page development, serve the working tree's page against the built site:

```sh
python3 tools/serve.py --site $(nix build .#site --print-out-paths)
```
