# AGENTS.md

Instructions for AI coding agents and human contributors working on **quartz-resources**.

## What this repo is

quartz-resources ([GitHub](https://github.com/RandomSpaceship/quartz-resources)) builds and publishes the **external resources** that the [quartz](https://github.com/RandomSpaceship/quartz) note-taking app depends on but shouldn't build itself: large, slow-to-build artifacts with heavy toolchains. quartz downloads the published artifacts and pins each one by version and file hash.

The first resource is the **LaTeX/TikZ engine**: pdfTeX compiled to WebAssembly (via [BusyTeX](https://github.com/busytex/busytex)), plus a TeX file bundle and a precompiled format. It renders TikZ diagrams inside quartz on desktop and mobile. More resources may follow.

Work happens in phases (below). **Phase 1, the browser test, comes first.** Don't start later phases until its results are recorded.

## Environment

- Development happens in a **NixOS WSL** instance (`/home/james/Projects/quartz-resources`). Nix flakes are enabled.
- **Every build must be easy to replicate and repeat**, on the dev machine and on GitHub Actions. Nix is the default: pin toolchains (Emscripten, TeX Live, BusyTeX source, …) in `flake.nix`, and give each workflow a `nix develop` shell or `nix run` app. Byte-identical output (`nix build --rebuild`) is good to have, but not required (maintainer, 2026-10-17). Other tools are acceptable when they suit the task better, for example `uv` to run Python scripts. Do not depend on tools that are only on one machine.
- The quartz app itself is developed on Windows. Don't assume access to it from here except through published artifacts.
- `flake.nix` follows `nixos-26.05`; `flake.lock` pins the same revision as the dev machine, so the TeX Live trees are already in the local store. After a system update, run `nix flake update` here too. Avoid `nixpkgs-unstable` (large downloads) unless an up-to-date program is critical, and ask first.
- Browser tests use the pinned nixpkgs Chromium. Firefox is the dev machine's install (from unstable, not pinned by this flake); the maintainer accepted that.
- Scratch work (downloads, experiments, throwaway scripts) goes in the git-ignored `.scratch/`. Stage new files with `git add` so that the flake can see them.
- Commit at the end of each stage of work, one commit for each stage where that is easy. Start every commit subject and PR title with `[AI] `, and start every GitHub comment with 🤖 (the `ai-contribution-tags` skill, adapted from Actual's rules). Write a body that tells what changed, why, and the results. Do not push: the maintainer pushes.
- Common commands: `nix flake check` (tests), `nix build .#engine` (the phase 2 engine), `nix run .#browser-lazyfs` / `.#browser-lazyfs-custom` (serve the spike page with the published / our engine), `nix run .#browser-lazyfs-test` / `.#browser-lazyfs-test-custom` (headless browser suite), `nix build .#tex-index` / `.#tex-bundle` / `.#tex-archives` (the phase 3 TeX resources), `nix run .#tex-serve` / `.#tex-browser-test -- --configs scopes` (the spike page on the phase 3 resources), `nix develop`.

## Principles

1. **Use upstream unforked.** Build upstream projects from their official sources and change behaviour only through build settings (e.g. `make VAR=…` overrides) and our own wrapper code. Keep patches to an absolute minimum, document each one, and contribute fixes upstream where possible. Avoiding unmaintained forks is the reason this repo exists.
2. **Release matching pieces together.** Things that must come from the same build (the engine `.wasm`, its JS loader, the TeX bundle and the format file built by that engine) are published as **one versioned release** with a manifest. Never mix artifacts from different builds.
3. **Manifest and hashes.** Every release includes a `manifest.json` listing each file with its SHA-512 and size, plus the upstream versions it was built from (BusyTeX commit, TeX Live version, Emscripten version, …). quartz verifies downloads against it.
4. **Licence compliance.** Artifacts include GPL software (pdfTeX is GPL-2.0-or-later), so every release must make the corresponding source available: exact upstream source references, plus source archives attached to the release. Track the licence of everything shipped.
5. **Measure, don't guess.** Size, startup time, compile time, memory use and request counts are the point of this work. Record numbers with the conditions they were measured under.
6. **Android is a target.** quartz will run on Android System WebView. Watch memory (no huge fixed allocations), download size and anything that only works in desktop browsers. On Android, compiles must work, but they may be slower than on desktop: few people will write diagrams on a phone (maintainer's decision, 2026-10-17). **macOS and iOS (WebKit) are best effort**: nobody tests them, so don't spend work on WebKit-specific support.

## Background: decisions and findings so far

These come from the quartz repo's [`AGENTS.md`](https://github.com/RandomSpaceship/quartz/blob/main/AGENTS.md) (LaTeX/TikZ section), where the full reasoning lives.

**Why BusyTeX:**
- SwiftLaTeX: dormant since ~2022; AGPL-3.0; its engine sources are copies of undocumented origin, partly via Tectonic's XeTeX.
- TikZJax: unmaintained.
- Tectonic: native only, with heavy C/C++ dependencies. No mobile path.
- BusyTeX compiles upstream TeX Live with Emscripten and is actively developed. Its scripts are MIT; the binaries carry TeX Live licences.

**BusyTeX facts (checked at commit `7c22598`, 2026-08-29):**
- The WebAssembly build is linked with `-sFORCE_FILESYSTEM=1 -sMODULARIZE=1 -sEXPORT_NAME=busytex -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sLZ4=1` and exports `callMain`, `FS`, `ENV`, `LZ4`, `PATH`. JS can supply files via `FS.writeFile` / `FS.createLazyFile` and run several compiles on one instance.
- The latest published WebAssembly release is `build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1` (Feb 2024): TeX Live 2023, Emscripten 3.1.43. Assets include `busytex.js` (0.3 MB), `busytex.wasm` (29 MB), `texlive-basic.data`/`.js` (~100 MB) and Ubuntu-derived bundles. Release URL prefix: `https://github.com/busytex/busytex/releases/download/<tag>/`.
- That build includes every engine (pdfTeX, XeTeX, LuaHBTeX, bibtex8, xdvipdfmx, makeindex, kpathsea tools), compiled with `-Oz`. Engines are selected by `-DBUSYTEX_*` flags in `OPTS_BUSYTEX_COMPILE_wasm` and the `OBJ_*` link lists in the Makefile. Both can be overridden on the `make` command line, so a pdfTeX-only build likely needs no source changes (untested).
- It reserves a **fixed 512 MB** of memory (`TOTAL_MEMORY`, no `ALLOW_MEMORY_GROWTH`) and has `-sASSERTIONS=1`. Unacceptable for mobile; override `TOTAL_MEMORY` / `OPTS_BUSYTEX_LINK_wasm`.
- **None of the published data bundles contain PGF/TikZ itself** (Ubuntu's `texlive-pictures` isn't packaged), only packages that depend on it. We build our own TeX bundle.
- `busytex_pipeline.js` is example code: at startup it fetches every bundle's index script to resolve packages. Use it as a reference only and write our own small wrapper.

**How quartz will use the engine:**
- The engine runs in a dedicated Web Worker, started lazily on the first compile and kept warm. It is never loaded at app startup.
- **TeX files, a hybrid model (maintainer's decision):** quartz **ships with a fixed "standard" bundle** that is preloaded into the engine's filesystem and covers typical diagrams. **Everything else is lazy-loaded** on first read from a file index (`FS.createLazyFile`, which uses synchronous XHR and therefore only works inside workers), served by quartz from a Tauri custom URL scheme. The standard bundle must be small enough to preload quickly; lazy loading must keep arbitrary packages possible.
- **Standard bundle contents (decided):**
  - the LaTeX base (kernel);
  - PGF/TikZ (`pgf`, including the TikZ libraries it contains);
  - `standalone`;
  - `xcolor`;
  - `amsmath` and `mathtools` (its extensions);
  - `amsfonts`, which provides `amssymb` and Type 1 Computer Modern fonts, so PDF → SVG conversion has real outlines.

  Everything else, including `tikz-cd`, **`pgfplots` and `circuitikz`**, is lazy-loaded. The standard tree also holds `fontname` (kpathsea reads its `texfonts.map`). The maintainer uses `pgfplots` and `circuitikz` heavily but considers them too large for the default, so they're the key real-world test of lazy loading: their first use must still feel acceptable. A possible later option (not decided) is letting users choose extra packages to preload or bake into a personal format.
- **Formats (decided 2026-10-17):** a release ships only `pdflatex.fmt` (in the bundle), made by the same engine build that loads it. quartz builds the shared TikZ format on the device, as it builds a personal format. It does this in the background after the first compile, and caches the format by engine and bundle version. The bundle has the files that this build reads.
- **Shared format contents (decided 2026-10-17, can change):** TikZ with `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings`, `decorations.pathmorphing`, plus `amsmath`, `amssymb`, `mathtools`. Not `arrows.meta` or `bending`: they change the arrow tips of documents that do not load them. quartz owns the list (it belongs with the `tikz` block's preamble). `tex/testdocs/format-contents.json` is a copy for the tests here: `nix flake check` rejects entries that change other documents, and the bundle trace (`tex/bundle/bundle-documents.json`) builds both forms of the format. Keep it easy to change.
- **Personal formats (agreed):** quartz builds a format on the device from a preamble (for example a user's own TikZ preamble) and caches it. The cache is local app data: never in Git or in the synced notes, keyed by engine version, bundle version and a hash of the preamble, and cleared out regularly.
- **quartz's code blocks (maintainer's plan):**
  - `latex` and `latexsvg` (from the Obsidian plugin; quartz may flip them to `latex` and `latexpdf`): a full LaTeX document in the block.
  - `tikz`: only the TikZ code. quartz adds a preamble, a prefix and a suffix around it, and users can define their own. That suits the preamble kind of format (quartz writes the whole document) and personal formats (one per user preamble).
- **Personal format rules (agreed 2026-10-17):**
  - Build a personal format in the background, after the first compile shows its result, so the first diagram never waits for a build.
  - Build one for each user-defined `tikz` preamble. Whether to also build one for a full-document preamble that is used more than once is still open.
  - Cache size, age limits and eviction: deferred to phase 6.
- Output is SVG (initially PDF → `pdftocairo`; `dvisvgm` is an option). quartz caches the final SVG, so viewing notes never needs the engine.

## Phase 1: browser test of lazy file loading (do this first)

**Goal:** find out whether BusyTeX can compile a TikZ document in a browser worker while loading only the TeX files the document actually reads, and what that costs. The intended design is a **preloaded standard bundle plus lazy loading for everything else** (see above), so this test should establish that both parts work together, and give the numbers needed to size the standard bundle.

Use the **published** BusyTeX WebAssembly release (no custom build needed: `FS` is already exported). No Tauri: a plain static server and a browser, to keep variables out.

Put it in `spikes/browser-lazyfs/`, with a `nix run` or `nix develop` entry point that fetches inputs, builds the index and serves the page.

Steps:
1. **TeX tree:** produce a `texmf` tree with the LaTeX base, PGF/TikZ, `standalone`, `xcolor`, `amsmath` and Computer Modern fonts, e.g. with Nix's `texlive.combine` (`scheme-basic` + `pgf` + `standalone` + …). Note its TeX Live version. If a newer tree doesn't work with the 2023 engine, fall back to a 2023 tree and record the problem.
2. **Index:** a script that walks the tree and writes a JSON index of paths and sizes.
3. **Worker:**
   - load `busytex.js`/`busytex.wasm` from the published release;
   - register every indexed file with `FS.createLazyFile` (or a small wrapper, see gotchas), set up `texmf.cnf`/`ENV` so kpathsea finds them;
   - build a format with `\usepackage{tikz}` preloaded (`pdftex -ini` / `pdflatex -ini` with `&`/`%&` dump);
   - compile a few TikZ test documents with and without the format.
4. **Page:** a minimal HTML page that starts the worker, triggers compiles and shows results and measurements. Show the PDF, or convert to SVG if that's cheap. Output correctness matters more than display.
5. **Measure and record** in `docs/findings.md`:
   - time to register the index, and the number of files registered;
   - number of requests and bytes fetched for the format build and for each compile;
   - time to first output, cold and warm, with and without the format;
   - peak memory (note how it was measured);
   - browser and versions used (Chromium-based results matter most, since WebView2 is Chromium; also try Firefox and WebKit/Epiphany if available).
6. **Hybrid:** preload the standard bundle's files with `FS.writeFile` (or a packed `.data` file), register the rest of the tree lazily, and confirm a document using a package outside the standard bundle compiles by lazy-loading it. Record:
   - the standard bundle's total size and preload time;
   - the files actually read by typical TikZ documents. Use this to trim or extend the standard bundle list;
   - lazy-loading cost for out-of-bundle packages. Test **`pgfplots` and `circuitikz`** specifically (cold and warm), since the maintainer uses them heavily.

Expected gotchas:
- **Registering tens of thousands of lazy files may itself be slow.** If so, try registering only the relevant subtrees, or providing an `ls-R` database so kpathsea does fewer lookups.
- **Extra requests per file:** Emscripten's lazy files make a request to learn a file's size on first access, then may fetch in ranges. Sizes from the index plus whole-file fetches should avoid that, possibly by wrapping or replacing `createLazyFile` with a custom lazy node.
- Synchronous XHR only works inside workers. Keep all engine work there.
- The fixed 512 MB of memory in the published build may fail in some browsers or on low-memory devices. Record it if so (later phases fix it with a custom build).

Deliverable: the spike code, `docs/findings.md` with numbers and conclusions, and recommendations for phase 2 onwards: how to build the standard bundle and lazy index, and whether `createLazyFile` needs a custom replacement.

### Phase 1 status: complete (2026-10-17)

Done: TeX tree (step 1), index (step 2), worker with lazy files, `pdflatex.fmt` and TikZ formats (step 3), page and headless runner (step 4), measurements in Chromium and Firefox with resident memory (step 5), and the hybrid preload (step 6). The shared format's contents are decided (see "How quartz will use the engine"). The conclusions and the recommendations for phase 2 onwards are at the top of the phase 1 part of `docs/findings.md`. Phone-browser runs (Pixel 9) are in `spikes/browser-lazyfs/results/` and are not analyzed yet. WebKit/iOS waits for real devices (phase 8). **Next: phase 2.**

What has been settled, with the evidence in `docs/findings.md`:
- **TeX Live 2025 works with the 2023 engine.** The tree is the dev machine's `texliveMedium` + latexextra, pictures, bibtexextra (33,075 indexed files). No 2023 fallback needed.
- **Lazy loading uses our own indexed MEMFS node** (variant B in `web/engine.js`), not `createLazyFile`: half the requests, and 190–380 ms faster per compile even when warm. The maintainer agreed B is the way forward; A stays as the measured baseline.
- **`ls-R` is required.** Without it kpathsea scans every directory on each compile (~4 s CPU, or ~30,000 `HEAD` requests with `createLazyFile`).
- **One engine instance runs many compiles** with BusyTeX's heap reset plus two fixes of ours: restore the wasm stack pointer after each run (`exit()` leaks it), and close files TeX leaves open. Zero only non-zero 64 KB blocks instead of the full 512 MB (80–110 ms instead of 350–390 ms, and the full fill makes all 512 MB resident).
- **TikZ formats work and are fast to build in the worker** (0.4–1.1 s on top of `pdflatex.fmt`). A shared TikZ format halves a plain TikZ compile. A format of the document's own preamble gives the largest gain for heavy preambles (`motor-circuit`: 749 → 311 ms warm). Loading any format takes only 40–80 ms. All outputs are pixel-identical to compiles without a format, with one exception: a library in a shared format can change documents that do not load it (`arrows.meta` changes the default arrow tip). The `mylatexformat` kind skips the document's preamble, so use it only for documents that quartz writes. Details: `docs/findings.md`, "TikZ formats".
- **The hybrid design works** (step 6). A preloaded bundle with the formats and the files that documents read (10 MB, 8.4 MB gzipped) gives the first PDF about 0.9 s after worker start. `pgfplots` and `circuitikz` load lazily on first use (17–34 requests, 1.6–1.8 MB). Preloading the whole agreed package set (95 MB) costs about 300 ms per start and 90 MB of memory, and saves no requests. So build the standard bundle from the files that representative documents read, not from whole packages. The final default library list, and with it the bundle contents, is still open (phase 4).
- **Resident memory:** the engine process uses about 350–500 MB with the dirty-block heap reset. BusyTeX's full reset makes all 512 MB resident and adds about 440 MB. Engine start (about 700 ms: lazy-file registration, heap check, wasm start) is now the largest fixed cost.
- Test documents: three of the maintainer's real diagrams (`tex/testdocs/`). `fm-plots` had blank lines inside `\begin{axis}[…]` options, which pdfLaTeX rejects; check whether the Obsidian plugin strips blank lines (matters for compatibility).

### Phase 2 status: complete (2026-10-17)

`tex/engine/default.nix` builds a pdfTeX-only engine with Nix: BusyTeX unforked (flake input), TeX Live 2026.1 source (pdfTeX 1.40.29), nixpkgs Emscripten 5.0.6, no patches, only `make` overrides (each one is listed with its reason in `docs/findings.md`, phase 2). `busytex.wasm` is 1.4 MB (503 KB gzipped) instead of 30 MB. Memory starts at 64 MB and grows; no assertions. All tests pass, and every test document renders pixel-identically to the published build. A clean build takes about 4 minutes (configure runs only in the 5 package directories pdfTeX needs), and a link-only change rebuilds in 14 s. The build is reproducible (`nix build --rebuild` gives identical output). The spike's `-custom` outputs use this engine.

### Phase 3 status: steps 1–7 done (2026-10-17), waiting for review

`tex/` builds the TeX resources from the frozen TeX Live 2025 (see "Where the TeX files come from"). It has the scopes (`tex/texlive`), the version 2 file index (`tex/index`), the bundle (`tex/bundle`), the release archives (`tex/archives`) and the Node tests (`tex/tests`, a flake check). `docs/index-format.md` describes the files for quartz. It is a proposal, and the maintainer must review it. Results are in `docs/findings.md`, phase 3. The main points:
- medium: 27,298 files, `index-medium.json` 1.8 MB; full: 161,329 files, with `index-full-extra.json` (7.9 MB).
- Bundle: 233 files from 32 packages plus `pdflatex.fmt`, 10.2 MB (4.9 MB gzipped).
- Archives: 35 common packages (5.9 MB), and `medium.tar.xz` (177 MB). They are repacks from the Nix binary cache, verified by their SHA-512 in the index and the release manifest.
- Lazy directory nodes (`lazyDirectories` in the spike's `web/engine.js`): worker start to first PDF 0.38 s (medium) and 0.63 s (full) in Chromium, instead of 0.64 s and 2.5 s.
- The scope switch works in the tests: `chessboard.tex` fails in medium, `missingFilesInFullScope()` names its package, and it compiles in the full scope.

Not done in phase 3: a package stand-in in the browser server, and downloads from the real mirrors. The browser suite serves files from the full tree, and Nix builds have no network. The Node tests cover package installs. Next: review of `docs/index-format.md`, then phase 4 or 5.

## Later phases (outline; refine after phase 1)

2. **Custom BusyTeX build in Nix:** a flake output that builds BusyTeX from a pinned upstream commit (a non-flake flake input, `flake = false`, locked in `flake.lock`; the sources that BusyTeX's Makefile downloads become pinned fetches in Nix) with overrides: pdfTeX only, a smaller initial memory with `-sALLOW_MEMORY_GROWTH=1`, no assertions, current TeX Live. Verify it links with only `make` variable overrides. Record the size against the published build. From phase 1: also export the allocator's break pointer (e.g. `emscripten_get_sbrk_ptr`), so the heap reset can zero exactly the used range, and keep `stackSave`/`stackRestore` exported.
3. **TeX resources:** reproducible generation, from pinned TeX Live, of (a) the **standard bundle** that ships preloaded and (b) the **lazy-load tree and file index** for everything else, including `texmf.cnf`/`ls-R`. Both come from the same TeX Live version as the engine and format.
4. **Format file:** done in phase 3 for `pdflatex.fmt` (in the bundle). The shared TikZ format is quartz's (built on the device); the screening tool and its check stay here. What remains: a test that a format built on the device matches one built in Node, and the final library list (quartz).
5. **SVG output:** choose between PDF → `pdftocairo` (WebAssembly) and DVI → `dvisvgm` (WebAssembly build needed). Compare output quality, size and speed.
6. **JS wrapper library:** the small, typed API quartz will import (load engine, supply files, compile → SVG/errors), designed to run in a worker. Keep it independent of Tauri; quartz provides the file-fetching layer. From phase 1: it owns the lazy file node and the per-run cleanup (stack pointer, open files, heap reset), and must restart the worker if the engine aborts. quartz serves the files from a Tauri custom scheme, which has no per-request stall (measured on WebView2; Nagle/delayed ACK cost 43 ms per request with Python's server). The scheme's base URL differs by platform (`http://<scheme>.localhost/` on Windows and Android, `<scheme>://localhost/` on macOS, iOS and Linux), so quartz passes it in.
7. **Release pipeline:** CI (GitHub Actions, using Nix) that builds everything, writes `manifest.json` with hashes and upstream versions, attaches source archives, and publishes a versioned release.
8. **Mobile measurements:** memory and compile time on a real Android webview (Pixel 9). iOS is not planned (best effort).

## Notes for quartz (app side)

Things phase 1 and the review of `obsidian-swiftlatex-render` raised for quartz itself. Coordinate them with the maintainer.

- **Synchronous XHR to the Tauri custom URL scheme (critical; works on WebView2 and Android).** The lazy file loader depends on synchronous XHR from a worker. It works, with `arraybuffer` responses and correct content, on WebView2 155 (Windows) and Android System WebView 156 (Pixel 9), with Tauri 2.12.4 (2026-10-17). WKWebView (iOS) will not be tested (best effort). Details: `docs/findings.md`, "quartz: synchronous XHR over a Tauri custom scheme". Android WebView drops request bodies to custom schemes, so use only `GET` there. If one webview fails, the fallback order is:
  1. a `SharedArrayBuffer` + `Atomics.wait` helper: the engine worker blocks while a second worker fetches asynchronously (needs cross-origin isolation, no engine rebuild). Works on WebView2 with COOP/COEP set; the scheme's responses then also need `Cross-Origin-Resource-Policy: cross-origin`. **Did not work on Android**: the page was not cross-origin isolated with the headers set (cause not known);
  2. JSPI (JavaScript Promise Integration), where the webview supports it. Available on WebView2 155 and Android System WebView 156 without any setting;
  3. an Asyncify build of the engine (works everywhere, larger and slower; the plugin's SwiftLaTeX fork uses it).
- **Request cost over the custom scheme (measured on WebView2 and Android).** WebView2: about 1.1 ms per request (p90 1.2–1.4 ms, max under 2 ms), large files about 105–117 MB/s. **Android: about 9–15 ms per request**, large files 22–34 MB/s with synchronous XHR; optimized Rust and the synchronous handler did not help, so the cost is in the WebView and Tauri's Android bridge. Both: the same for synchronous XHR and `fetch()`, no per-request stall. With the preloaded bundle, the test documents' lazy loads cost about 0–55 ms on Windows but 0–0.5 s on Android, so **the number of lazy requests matters on Android**. The maintainer accepts slower compiles there. Don't redesign the file-by-file `medium` layer for it now: first measure the real engine over the scheme on the phone, then consider one request for each package if a first compile is too slow in practice. Phase 1 measured about 1.9 ms per request against a local HTTP server.
- **Package downloads and cache (phase 3 proposal, `docs/index-format.md`).** quartz's Rust side serves each file the engine requests. On a package's first use it downloads the whole package archive: from the release for a common package, else from a TeX Live historic mirror. It verifies the archive and unpacks it into a package cache in local app data, never in the vault. The engine waits during the download (synchronous request), so show a message for large packages. Cache size and cleanup: not decided (phase 6).
- **SVG cache cleanup (not decided).** Remove a cached SVG when no note uses it any more, as the plugin does with its PDFs.
- **Where the TeX files come from (decided 2026-10-17).** The pinned TeX files come from one TeX Live year. The engine can be newer: pdfTeX is backward compatible, and the 2026.1 engine gives pixel-identical pages on the 2025 tree. A format must come from the exact engine build that loads it.
  1. **Bundle:** preloaded, shipped with quartz.
  2. **Pinned packages, on GitHub releases:** the common packages, one archive (`.tar.xz`) for each, and all of `medium` as one archive for offline prefetch. The common packages are a listed few (`pgfplots`, `circuitikz`, `tikz-cd`, `siunitx`), their dependencies, and the packages of the bundle. The archives are repacks from the Nix binary cache, so a manifest with SHA-256 values verifies them.
  3. **Long tail:** the rest of TeX Live (no docs, no source, no ConTeXt, LuaTeX or XeTeX collections), one package archive at a time from the TeX Live mirrors. quartz's Rust side downloads, verifies and unpacks each archive. The engine still reads single files over the custom scheme. Large archives are acceptable: typical diagrams use none, and `cm-super` (65 MB) comes only with `\usepackage[T1]{fontenc}`.

  `ls-R` starts with `medium`. On the first "file not found" for a file in the full index, quartz switches that device to the full index and compiles again once. Keep traffic to the volunteer-run TeX mirrors small: GitHub carries the common traffic.
  - **Phase 3 (now):** everything pinned to the frozen TeX Live 2025 (`tlnet-final`, which is exactly the pinned nixpkgs tree; `docs/findings.md`, "TeX Live source of the TeX files"). The long-tail source is one entry in the manifest, so it can change.
  - **Target (phase 6, with quartz's Rust side):** the pinned layer becomes a dated snapshot of the current year, refreshed every few months and after each yearly release. The long tail comes from current TeX Live on the CTAN mirror network. quartz verifies it against the current `texlive.tlpdb`, with checksums over HTTPS from `tug.org` or with TeX Live's GPG signature. quartz shows a warning for a diagram that uses it, because the result can differ between devices and over time. quartz never replaces a pinned file with a newer one.

## Repo layout

- `flake.nix`, `flake.lock`: pinned toolchains, dev shells, build outputs.
- `README.md`: overview, layout and commands for humans.
- `spikes/`: throwaway experiments. Their results go in `docs/findings.md`, not just in code.
  - `spikes/browser-lazyfs/`: phase 1. Its `README.md` explains the architecture; `default.nix` lists its Nix outputs. `web/engine.js` (engine wrapper, shared by the worker and Node tests), `web/worker.js`, `web/main.js` (measurement suite), `tools/` (index builder, server, headless runner), `tests/` (Node tests, run by `nix flake check`), `testdocs/`, `results/` (raw JSON behind the findings).
- `tex/engine/`: the pdfTeX-only BusyTeX build (phase 2): `sources`, `native-tools`, `wasm`.
- `tex/texlive/`, `tex/index/`, `tex/bundle/`, `tex/archives/`, `tex/tests/`: the TeX resources (phase 3). `tex/README.md` explains them.
- `docs/findings.md`: measurements and conclusions, dated, with versions and conditions.
- `docs/index-format.md`: the formats of the index, bundle and archives, for quartz (a proposal).
- `docs/quartz-sync-xhr/`: raw JSON from the synchronous XHR test that ran in quartz.
- `.scratch/`: git-ignored scratch space.
- Planned: `js/` (the wrapper library, phase 6). It takes over the spike's `web/engine.js`.

## Related repo: quartz

The app lives at <https://github.com/RandomSpaceship/quartz> (developed on Windows). Its [`AGENTS.md`](https://github.com/RandomSpaceship/quartz/blob/main/AGENTS.md) has the app-side design: the plugin architecture, the LaTeX/TikZ section with full reasoning, and Obsidian compatibility (quartz must render the ` ```latex ` / ` ```latexsvg ` blocks from the `obsidian-swiftlatex-render` plugin and TikZJax's ` ```tikz `). Coordinate interface changes, such as the wrapper API or manifest format, with the maintainer, since quartz consumes them.
