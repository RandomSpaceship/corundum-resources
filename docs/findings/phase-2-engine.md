# Phase 2: custom engine build (2026-10-17)

Code: [`engine/default.nix`](https://github.com/RandomSpaceship/lazytex/blob/main/engine/default.nix) (lazytex). The spike now
also builds with this engine: the `-custom` flake outputs and
`nix run .#browser-lazyfs-test-custom`.

## Result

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

All 41 Node tests pass. A new test ([`tests/compare-engines.test.cjs`](../../spikes/browser-lazyfs/tests/compare-engines.test.cjs))
renders every test document with both engines: all pages are pixel-identical.
BusyTeX's own pin (TeX Live 2023.0 source) also builds and passes all tests
(`nix build .#engine-texlive2023`). TeX Live 2026 *data* is not tested: nixpkgs
(also unstable) still has TeX Live 2025.

## Build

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

## Engine reuse with growable memory

`web/engine.js` detects the build. With our build, it snapshots the memory
below the allocator's break at startup. After each run, it zeroes the memory
from there to the highest break, and restores the snapshot. This is exactly
the memory that TeX used. The 64 MB startup check of the published build is not
necessary.

In Node, ten warm compiles of each document: our build and the published build
take the same time (±3%), the reset takes 10–11 ms instead of about 60 ms, and
wasm memory peaks at 131 MB instead of a fixed 512 MB.

## Browser measurements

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

## Recommendations for the next phases

1. Use this engine (`nix build .#engine`) for the formats and the bundles from
   now on. The spike's `-custom` outputs already do.
2. Lazy-file registration (290–460 ms) is now the largest start-up cost. Phase 3
   should make it cheaper.
3. Send the `PDFTEX_EXTERN`, C++ rename and static-native-link issues upstream
   to BusyTeX as reports, with the overrides as the workaround.
