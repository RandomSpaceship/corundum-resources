# Where the time to the first PDF goes (2026-10-18)

The maintainer asked whether the engine would be faster in corundum's Rust
side (for example in wasmtime) than in a Web Worker. This file splits the
time to the first PDF into its steps, and compares the engine with native
pdfTeX.

## Steps to the first PDF

Source: the phase 3 `scopes` suite, `spikes/browser-lazyfs/results/`
`20261017-231722-pixel-9.json` (Pixel 9, Chrome 155, page served from WSL
through `adb reverse`) and `20261017-235451-chromium.json` (desktop
Chromium 155). Medium scope with lazy directories, document `minimal.tex`.
Each value is the median of 3 new workers. No HTTP cache.

| Step | Pixel 9 | Desktop |
|---|---|---|
| Worker scripts (`busytex.js`, `engine.js`) | 66 ms | 6 ms |
| Index: download | 80 ms | 5 ms |
| Index: parse | 42 ms | 17 ms |
| Bundle: download (`bundle.tar`, 10.2 MB) | 312 ms | 14 ms |
| WebAssembly compile and start | 68 ms | 10 ms |
| Bundle: copy into the file system | 24 ms | 10 ms |
| Index: file nodes | 33 ms | 19 ms |
| **Worker ready** | **637 ms** | **83 ms** |
| First compile (3 requests of 56 ms on the phone, 7 ms on the desktop) | 424 ms | 282 ms |
| **First PDF on the page** | **1,121 ms** | **404 ms** |
| A second compile of the same document | 236 ms | 199 ms |

- **TeX itself takes less than half of the time** on the phone. A second
  compile takes 236 ms.
- **The bundle download is the largest step** on the phone (312 ms, about
  33 MB/s). In corundum, the bundle comes over the custom scheme, which gave
  22 to 34 MB/s on the Pixel 9 (`corundum-sync-xhr.md`). So it is likely the
  same there.
- The first compile is 190 ms slower than the second compile. The 3 file
  requests take 56 ms of this. The remainder is probably V8's tiers: V8
  first runs WebAssembly with fast, simple machine code (Liftoff), and
  replaces it with optimized code (TurboFan) during the run. We did not
  measure this directly.

## The engine against native pdfTeX

Warm compiles in Node 24 (V8) with the release engine, medium scope, with
the bundle, against native `pdflatex` (pdfTeX 1.40.27) of the same TeX Live
2025 tree, NixOS WSL. Wasm: the median of 5 compiles after one compile in
the same engine. Native: the median of 5 runs after one run.

| Document | Wasm in Node | Native pdfTeX | Wasm against native |
|---|---|---|---|
| `minimal` | 196 ms | 176 ms | 1.11 × |
| `control-loop` | 229 ms | 203 ms | 1.13 × |
| `motor-circuit` | 689 ms | 572 ms | 1.20 × |
| `fm-plots` | 1,384 ms | 1,085 ms | 1.28 × |

Measured again on 2026-10-19. The first measurement (2026-10-18) gave
almost the same wasm times (199, 236, 697 and 1,344 ms), but native times of
270, 296, 684 and 1,211 ms. So in that run, native pdfTeX was slower than
the engine on short documents. That native run was probably slow for a
cause on the machine: the new native times are 93 to 126 ms shorter for
each document. Use the new values.

- **A warm compile takes 1.1 to 1.3 times as long as native pdfTeX.** The
  difference is larger for documents with more TeX work. Native pdfTeX
  also starts a process and reads the full tree's `ls-R` (4 MB) at each
  run, and the engine does not. So TeX's own work is a little slower than
  the table shows.
- Phase 1 gave 1.15 to 1.25 times native for the published engine. Our
  build did not change this ratio. The gains since phase 1 are in the
  start, not in the compile.
- **The first PDF takes about two times as long as one native run**:
  0.36 s in Chromium (worker ready after 86 ms, then a compile of about
  270 ms) against 0.18 s for `minimal`. A format makes a warm compile
  faster than native pdfTeX without a format: `control-loop` takes about
  120 ms with the shared TikZ format (phase 1).
- A Rust WebAssembly runtime generates code of about the same quality as
  V8. So it cannot make TeX itself much faster.

## What a Rust runtime could remove

On the Pixel 9, these steps would change:

- the bundle download (312 ms) and its copy (24 ms): Rust reads the files
  from disk;
- the index download and parse (122 ms) and the file requests (56 ms);
- the worker scripts (66 ms) and the WebAssembly compile (68 ms): wasmtime
  can load code that it compiled earlier;
- maybe most of the 190 ms between the first and the second compile, if
  the precompiled code is optimized from the start.

That is up to about 0.7 s of the 1.1 s. Each later compile stays at about
0.24 s.

Most of this gain is also possible in the worker:

- Start the worker before the first compile is necessary, for example when
  the user starts to edit a LaTeX block. The 0.64 s of start time is then
  hidden.
- Keep the worker alive. Later compiles do not start it again.

Not measured: the same steps in corundum's WebView with the custom scheme, and
the code cache of V8 for WebAssembly from a custom scheme.
