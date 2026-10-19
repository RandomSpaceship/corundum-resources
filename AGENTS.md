# AGENTS.md

Instructions for AI coding agents and human contributors who work on **quartz-resources**.

## What this repo is

[`docs/overview.md`](docs/overview.md) is the entry point: the parts, how a compile works, and the status of each phase.

quartz-resources ([GitHub](https://github.com/RandomSpaceship/quartz-resources)) builds and publishes the **external resources** of the [quartz](https://github.com/RandomSpaceship/quartz) note-taking app. These are large files with slow builds and heavy toolchains, so quartz does not build them itself. quartz downloads the published files and pins each one by version and hash.

The first resource is the **LaTeX/TikZ engine**: pdfTeX compiled to WebAssembly (with [BusyTeX](https://github.com/busytex/busytex)), a bundle of TeX files, and a precompiled format. quartz uses it to show TikZ diagrams on desktop and on Android. More resources can follow.

The work has phases (see below). Phases 1, 2, 3 and 5 are complete. Phase 6 (the wrapper library) is complete in this repo. quartz's integration is next.

## Environment

- Development happens in a **NixOS WSL** instance (`/home/james/Projects/quartz-resources`). Nix flakes are on.
- **Every build must be easy to replicate and repeat**, on the dev machine and on GitHub Actions.
  - Nix is the default. Pin toolchains (Emscripten, TeX Live, BusyTeX source, …) in `flake.nix`. Give each workflow a `nix develop` shell or a `nix run` app.
  - Byte-identical output (`nix build --rebuild`) is good to have, but it is not required (maintainer, 2026-10-17).
  - Other tools are permitted when they suit the task better, for example `uv` to run Python scripts. Do not depend on tools that are only on one machine.
- The quartz app is developed on Windows. Do not expect access to it from here, except through published files.
- `flake.nix` follows `nixos-26.05`. `flake.lock` pins the same revision as the dev machine, so the TeX Live trees are already in the local store. After a system update, run `nix flake update` here too. Do not use `nixpkgs-unstable` (large downloads) unless an up-to-date program is critical. Ask first.
- Browser tests use the pinned nixpkgs Chromium. Firefox is the dev machine's own install (from unstable, not pinned by this flake). The maintainer accepted that.
- Put scratch work (downloads, experiments, throwaway scripts) in the git-ignored `.scratch/`. Stage new files with `git add`, so that the flake can see them.
- Commit at the end of each stage of work, with one commit for each stage where possible.
  - Start every commit subject and PR title with `[AI] `. Start every GitHub comment with 🤖 (the `ai-contribution-tags` skill, from Actual's rules).
  - Write a body that tells what changed, why, and the results.
  - Do not push. The maintainer pushes.
- GitHub Actions runs `nix flake check` on each push (`.github/workflows/check.yml`).
- Common commands:
  - `nix flake check`: all tests.
  - `nix build .#engine`: the engine (phase 2).
  - `nix build .#tex-release`: all release files with `manifest.json` (phase 3). Also `.#tex-index`, `.#tex-bundle`, `.#tex-archives` and `.#tex-index-loads` (the measured `loads` records).
  - `nix run .#tex-serve` and `nix run .#tex-browser-test -- --configs scopes`: the spike page on the phase 3 resources.
  - `nix run .#browser-lazyfs` and `.#browser-lazyfs-custom`: the spike page with the published engine or our engine. `.#browser-lazyfs-test` and `.#browser-lazyfs-test-custom` run its suite in headless Chromium.
  - `nix build .#tex-reference`: the reference set for quartz's PDF to SVG converter, with `compare_svg.py` (phase 5).
  - `nix build .#tex-js`: the wrapper library (phase 6).
  - `nix run .#tex-screen-libraries`: find TikZ libraries and packages that change documents that do not load them (phase 4).
  - `nix develop`: a shell with Python, Node, Chromium, `pdftoppm` and native TeX Live.

## Principles

1. **Use upstream unforked.** Build upstream projects from their official sources. Change their behaviour only with build settings (for example `make VAR=…` overrides) and our own wrapper code. Keep patches to an absolute minimum, document each one, and send fixes upstream where possible. This repo exists to avoid unmaintained forks.
2. **Release matching pieces together.** Some files must come from the same build: the engine `.wasm`, its JS loader, the TeX bundle and the format that the engine made. Publish them as **one versioned release** with a manifest. Never mix files from different builds.
3. **Manifest and hashes.** Every release has a `manifest.json`. It lists each file with its size and SHA-512, and the upstream versions of the build (BusyTeX commit, TeX Live version, Emscripten version, …). quartz verifies downloads against it. All hashes are SHA-512 (maintainer's decision, 2026-10-17).
4. **Licence compliance.** The release has GPL software (pdfTeX is GPL-2.0-or-later). So every release must make the corresponding source available: exact upstream source references, and source archives attached to the release. Track the licence of everything that a release contains.
5. **Measure, do not guess.** Size, start time, compile time, memory and request counts are the point of this work. Record each number with the conditions of its measurement.
6. **Android is a target.** quartz will run on Android System WebView. Watch memory (no huge fixed allocations), download size, and features that only desktop browsers have. On Android, compiles must work, but they can be slower than on the desktop: few people will write diagrams on a phone (maintainer's decision, 2026-10-17). **macOS and iOS (WebKit) are best effort.** Nobody tests them, so do not spend work on WebKit-specific support.

## Background: decisions and findings so far

The quartz repo's [`AGENTS.md`](https://github.com/RandomSpaceship/quartz/blob/main/AGENTS.md) (LaTeX/TikZ section) has the full reasoning of the early decisions.

**Why BusyTeX:**
- SwiftLaTeX: no work on it since about 2022. AGPL-3.0. Its engine sources are copies of unknown origin, partly from Tectonic's XeTeX.
- TikZJax: unmaintained.
- Tectonic: native only, with heavy C/C++ dependencies. It has no path to mobile.
- BusyTeX compiles upstream TeX Live with Emscripten, and it is in active development. Its scripts are MIT. The binaries have TeX Live's licences.

**BusyTeX facts (checked at commit `7c22598`, 2026-08-29):**
- The published WebAssembly build uses `-sFORCE_FILESYSTEM=1 -sMODULARIZE=1 -sEXPORT_NAME=busytex -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sLZ4=1`. It exports `callMain`, `FS`, `ENV`, `LZ4` and `PATH`.
- The latest published WebAssembly release is `build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1` (February 2024, TeX Live 2023, Emscripten 3.1.43). Its `busytex.wasm` is 29 MB, and it has every engine.
- That build reserves a **fixed 512 MB** of memory and has assertions on. Our own build (phase 2) removes both.
- No published data bundle contains PGF/TikZ. We build our own TeX files.
- `busytex_pipeline.js` is example code. Use it only as a reference. We write our own small wrapper.

**How quartz will use the engine:**
- The engine runs in its own Web Worker. quartz starts the worker at the first compile and keeps it. quartz never loads the engine at app start.
- **TeX files, a hybrid model (maintainer's decision):**
  - quartz ships a **bundle** that the engine preloads. It covers typical diagrams.
  - The engine **loads all other files lazily**, on first read, with sizes from an index. Our own indexed file node does this (not `FS.createLazyFile`). It uses synchronous XHR, so it works only in a worker. quartz serves the files from a Tauri custom URL scheme.
  - The bundle must be small enough to preload quickly. Lazy loading keeps any package possible.
- **Bundle contents (decided):** the bundle holds the files that representative documents read (`tex/bundle/bundle-documents.json`), and `pdflatex.fmt`. The first package list was the LaTeX kernel, PGF/TikZ, `standalone`, `xcolor`, `amsmath`, `mathtools`, `amsfonts` and `fontname`. Phase 1 showed that a bundle of whole packages costs more and saves no requests.
- The maintainer uses `pgfplots` and `circuitikz` a lot. Their first use must feel acceptable. Two of the bundle documents use them, so the bundle has the files that those documents read. Other files of these packages load lazily, from release archives.
- **Formats (decided 2026-10-17):**
  - A release ships only `pdflatex.fmt` (in the bundle). The same engine build makes and loads it.
  - quartz builds the shared TikZ format on the device, as it builds a personal format: in the background after the first compile. It caches the format by engine and bundle version. The bundle has the files that this build reads.
- **Shared format contents (decided 2026-10-17, can change):**
  - TikZ with `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings` and `decorations.pathmorphing`, and `amsmath`, `amssymb` and `mathtools`.
  - Not `arrows.meta` or `bending`. They change the arrow tips of documents that do not load them.
  - quartz owns the list, because it belongs with the `tikz` block's preamble. `tex/testdocs/format-contents.json` is a copy for the tests here. `nix flake check` rejects entries that change other documents, and the bundle trace builds both forms of the format.
- **Personal formats (agreed):** quartz builds a format on the device from a preamble, for example a user's own TikZ preamble, and caches it. The cache is local app data, never in Git or in the synced notes. Its key is a hash of the engine, the bundle, the index files and the preamble (`formatKey()` in the library). quartz clears it regularly.
- **Personal format rules (agreed 2026-10-17):**
  - Build a personal format in the background, after the first compile shows its result. The first diagram never waits for a format build.
  - Build one for each user-defined `tikz` preamble. Still open: one for a full-document preamble that more than one note uses.
  - Cache size, age limits and removal: not decided (quartz's integration).
- **quartz's code blocks (maintainer's plan):**
  - `latex` and `latexsvg` (from the Obsidian plugin; quartz may change them to `latex` and `latexpdf`): a full LaTeX document in the block.
  - `tikz`: only the TikZ code. quartz adds a preamble, a prefix and a suffix around it, and users can define their own. This suits the preamble kind of format and personal formats (one for each user preamble).
- **Output (decided 2026-10-18):**
  - The engine makes a PDF. quartz's Rust side converts the PDF to SVG. All Rust work is in quartz, not here.
  - quartz caches the SVG without changes, and applies the theme when it shows the SVG (for example, black becomes `currentColor` in inline SVG). A theme change needs no new conversion. A note view never needs the engine.
  - Bitmap output is not permitted: it breaks zoom and text.
  - Selectable text in the diagram SVGs is good to have, but not necessary.
  - **Embedded PDFs** (quartz, not this repo) must have selectable text and follow the theme. pdf.js is the first choice (text layer, `pageColors`).
  - The recommended converter is hayro-svg (pure Rust, MIT or Apache-2.0). Phase 5 has the reason.

## Phase 1: browser test of lazy file loading (complete, 2026-10-17)

**Goal:** find out whether BusyTeX can compile TikZ documents in a browser worker while it loads only the TeX files that each document reads, and what that costs. It used the published BusyTeX release, a static server and desktop browsers, without Tauri. Code: `spikes/browser-lazyfs/`. Results: [`docs/findings/phase-1-browser-lazyfs.md`](docs/findings/phase-1-browser-lazyfs.md).

What phase 1 settled:
- **TeX Live 2025 works with the 2023 engine.**
- **Lazy loading uses our own indexed file node** (variant B in `web/engine.js`), not `createLazyFile`. It makes half the requests, and each compile is 190–380 ms faster, also when warm.
- **`ls-R` is necessary.** Without it, kpathsea searches every directory at each compile.
- **One engine instance runs many compiles.** It uses BusyTeX's heap reset and two fixes of ours: restore the wasm stack pointer after each run, and close the files that TeX leaves open.
- **TikZ formats work, and the worker builds them quickly** (0.4–1.1 s on top of `pdflatex.fmt`). A shared TikZ format halves a plain TikZ compile. A format of the document's own preamble gives the largest gain for heavy preambles. A library in a shared format can change documents that do not load it (for example `arrows.meta`). The `mylatexformat` kind skips the document's preamble, so use it only for documents that quartz writes.
- **The hybrid design works.** Build the bundle from the files that representative documents read, not from whole packages.
- Test documents: three of the maintainer's real diagrams (`tex/testdocs/`). `fm-plots` had blank lines inside `\begin{axis}[…]` options, which pdfLaTeX rejects. Check whether the Obsidian plugin removes blank lines (this matters for compatibility).

## Phase 2: custom engine build (complete, 2026-10-17)

`tex/engine/default.nix` builds a pdfTeX-only engine with Nix. Results: [`docs/findings/phase-2-engine.md`](docs/findings/phase-2-engine.md).
- Sources: BusyTeX unforked (flake input), TeX Live 2026.1 source (pdfTeX 1.40.29), nixpkgs Emscripten 5.0.6.
- No patches, only `make` overrides. The findings give the reason for each override.
- `busytex.wasm` is 1.4 MB (503 KB gzipped), instead of 30 MB. Memory starts at 64 MB and grows. Assertions are off.
- Every test document renders pixel-identically to the published build.
- A clean build takes about 4 minutes, because configure runs only in the 5 package directories that pdfTeX needs. A change to the link options rebuilds in 14 s.

## Phase 3: TeX resources (complete, 2026-10-17)

`tex/` builds the TeX resources from the frozen TeX Live 2025 (see "Where the TeX files come from"). `tex/README.md` explains the parts. Results: [`docs/findings/phase-3-tex-resources.md`](docs/findings/phase-3-tex-resources.md). Formats: [`docs/index-format.md`](docs/index-format.md) (agreed with the maintainer), with JSON Schemas in `docs/`.
- Scopes: medium has 27,298 files (`index-medium.json`, 1.8 MB). Full has 161,329 files (with `index-full-extra.json`, 7.9 MB).
- Bundle: `bundle.tar`, 235 files from 32 packages and `pdflatex.fmt`, 10.35 MB (4.9 MB gzipped). The trace also compiles each document with each shared format.
- Archives: 35 hosted packages (5.9 MB), and `medium.tar.xz` (177 MB). They are repacks from the Nix binary cache. Their SHA-512 values are in the index and the release manifest.
- Lazy directory nodes (`lazyDirectories` in the spike's `web/engine.js`): the first PDF comes 0.40 s (medium) and 0.77 s (full) after worker start in Chromium. Without them, it comes 0.70 s and 3.1 s after the start. On the Pixel 9: 1.1 s and 2.0 s.
- The scope switch works in the tests. It finds missing files, fonts and TikZ libraries.
- A real download from a TeX Live mirror passed (`tex/tools/check_mirror_download.py`).

Not done in phase 3: a package stand-in in the browser server. The browser suite serves files from the full tree. The Node tests cover package installs.

## Phase 5: SVG output (complete, 2026-10-18)

quartz converts the PDF to SVG in Rust, so this repo builds no converter. `tex/reference/` has the reference set and the comparison tool. Results: [`docs/findings/phase-5-svg-output.md`](docs/findings/phase-5-svg-output.md).
- `nix build .#tex-reference`: for each test document, the engine's PDF, a 600 dpi page image, the page text, and SVGs from `pdftocairo` and `dvisvgm`.
- `compare_svg.py` (uv or Nix) compares quartz's SVGs with the page images, and reports size, text, how black is written, and shared ids. Use `--renderer chromium` for decisions. The check `tex-reference` makes sure that a correct converter gives 0.0 %.
- **hayro-svg is the recommended converter for quartz.** In the hayro of Typst 0.14.2, 6 of 7 documents match the PDF exactly in Chromium. A hatching pattern has gaps. The other good converters are GPL or AGPL, and quartz is MIT.
- quartz must give each inline SVG its own id prefix, and can change hayro's `#000000` to `currentColor` for the theme.
- **Copied text:** `pdflatex.fmt` already maps glyphs to Unicode. For large math symbols, quartz puts `\input{glyphtounicode-cmex}` in the `tikz` preamble (decided 2026-10-18; quartz's AGENTS.md has it). `pdflatex.fmt` stays LaTeX's standard format.

## Later phases

4. **Format file:** phase 3 did `pdflatex.fmt` (in the bundle). The shared TikZ format belongs to quartz. The screening tool and its check stay here (`tex/formats/`, check `tex-format-contents`), and `tex/tests/formats.test.cjs` tests the formats with the release engine. Still to do: a test that a format built on the device is the same as one built in Node.
6. **JS wrapper library (complete, 2026-10-18):** `js/`, a TypeScript library that quartz imports. It returns a PDF or structured errors. quartz converts the PDF to SVG in Rust.
   - A client on the main thread (async API) and a worker that holds the engine. quartz makes the worker (`createWorker`), because a worker must come from the app's origin. The library keeps it independent of Tauri.
   - quartz passes in the scheme's base URL, because it differs by platform: `http://<scheme>.localhost/` on Windows and Android, `<scheme>://localhost/` on macOS, iOS and Linux.
   - **Downloads happen outside the compile (decided 2026-10-18).** The engine sees only the installed packages. A compile that needs more returns `needs`: packages (with the measured closure, see "Plans"), and files that no loaded index has (quartz then uses `findScope()` and `setScope()`). quartz shows a warning and progress, downloads, and compiles again. The engine never waits for the network.
   - The client starts the worker early (`start()`), keeps it alive, stops it after a timeout (default 60 s) or an abort, and loads the formats again into a new worker. It reports the progress of a start (`onProgress`).
   - It owns the lazy file nodes, the lazy directories, the log parsing (errors, missing files), the closures and the cleanup after each run.
   - It builds the directory table directly from the index's package objects (phase 3 found that the named-key index is slower to turn into a file list).
   - It is part of each release, and `manifest.json` pins it with the engine and the bundle.
   - The spike keeps its own `web/engine.js` for its measurements. `tex/` uses the library.
   - Done (2026-10-18): the core, the client and the worker, in the release with the type declarations. Node tests and a Chromium test (21 checks) pass. The library is as fast as the spike: the worker is ready after 87 ms on the desktop. After the review: start() is an operation in the queue, the downloads of a start run in parallel (no gain on the desktop, not measured on the Pixel 9 yet), and the format key covers the index files. Results: [`docs/findings/phase-6-library.md`](docs/findings/phase-6-library.md). Next: quartz's integration, and measurements on the Pixel 9 (phase 8).
7. **Release pipeline:** GitHub Actions builds everything, attaches the source archives, and publishes a versioned release. `tex/release` already writes the files and `manifest.json`. Still to decide: how the release paths map to GitHub asset names.
8. **Mobile measurements:** memory and compile time in a real Android WebView (Pixel 9). iOS is not planned (best effort). Also measure: the cold compile of a worker with installed packages (`many-packages` makes 84 requests, 3.6 MB), and whether parallel `fetch()` requests overlap over Tauri's Android bridge. If they do, a prefetch can help: quartz keeps the files that a compile read for each note, and the worker fetches them in parallel before the next cold compile. A longer worker timeout on Android is the other choice (maintainer, 2026-10-19: measure first, do not build yet).

## Plans (decided, not built)

`docs/plans/` has designs that are decided in part and not built yet. Read them before work on these subjects.

- **Repo split:** the library, the engine, the full index and the tools will move to a generic repo, **`lazytex`** (under the maintainer's name). quartz-resources keeps the quartz-specific bundle and formats. Some details are decided (below).
- **Hosted list** ([`docs/plans/hosted-packages.md`](docs/plans/hosted-packages.md), decided 2026-10-19, not applied): 38 packages for the generic repo, `lm` included. No count of real package use is planned. The list is easy to change later.
- **Closures, the scan and the `needs` result** ([`docs/plans/dependency-closures.md`](docs/plans/dependency-closures.md), decided 2026-10-19):
  - `depends` stays as the fallback. Measure the hosted list first, and all of medium later (not now, so that development stays fast).
  - Index: `loads` in each measured package (also when empty), and `{ bytes, loads }` in `files` for an entry file that differs. Lookup: the file, then the package, then `depends`.
  - Step 1 is done (2026-10-19): `tex/index/measure_loads.cjs` measures the hosted packages, and the release step writes the records into the index. No top-level `loadsMeasurement`. It uses the current hosted list, which will change. The library reads both forms of a file entry, but it does not use `loads` yet (step 2). quartz's Rust reader must also accept both forms. Results: [`docs/findings/loads-measurement.md`](docs/findings/loads-measurement.md).
  - Step 2 is done (2026-10-19): `needs` replaces `needsPackages` (no download data, a `reason` for each package), and `packagesRead` replaces `mirrorPackages`. The closures leave out the bundle's packages (maintainer, 2026-10-19), and a file name in `tex/latex-dev/` belongs last to its dev package. Step 3 is done (2026-10-19): a scope is a list of index files (`createTexEngine({ scope })` needs one), `needsScope` is gone, and `findScope()` finds the first candidate scope that has the `files` of a `needs` result. `setScope()` keeps the worker: it makes a new engine from the engine file, the bundle and the indexes that the worker has (maintainer, 2026-10-19). The memory peak while the old engine waits for the garbage collector is not measured (phase 8).
  - The library scans the preamble (up to `\begin{document}`) before the compile, with its own aggressive parser (not the normalizer). The client also gets `scan(source)`: the same scan without a compile, with the preamble's list of loads (`operations`), so that quartz can download packages before the first compile (decided 2026-10-19).
  - One status, `needs`, replaces `needsPackages` and `needsScope`. It gives only what is needed: `packages` (each with a `reason` and its `files` or `requiredBy`), `files` that no loaded index has, and TeX's `errors`. No download data: the app reads it from the index. `ok` loses `mirrorPackages`.
  - Scopes belong to the app (a list of index files). The library has no fixed scope names, and a helper (`findScope()`) finds the smallest scope that has the files.
  - A refused download is the app's decision ("compilation cancelled").
  - The library gets a conservative source normalizer for the cache keys (format and SVG), not for the scan. It removes comments, but not in protected text (`\verb`, `\lstinline`, `\mintinline`, `\url`, and environments whose name contains `verbatim`, `listing` or `minted`), and not at all if the source has `\catcode`. The format key stays the normalized text, not a list of operations. The engine always compiles the original source (decided 2026-10-19). Step 4 is done (2026-10-19): `normalizeSource()` (`js/src/normalize.ts`) is in `formatKey()` and exported for the SVG key. It also keeps all comments if the source makes its own verbatim commands (for example `\MakeShortVerb`). Step 5 is done (2026-10-19): `compile()` and `buildFormat()` scan the preamble first (`js/src/scan.ts`, reason `scan`, `scan: false` turns it off), and `scan(source)` gives the result with `operations`. Without the bundle, `motor-circuit` needs 3 compiles, not 7. Step 6 is done (2026-10-19): `tex/tools/measure_rounds.cjs` measures the rounds ([`docs/findings/rounds-measurement.md`](docs/findings/rounds-measurement.md)). `many-packages` needs 12 compiles, not 29. The rounds that stay come from packages that are not measured, options, bundle packages and fonts. One TS1 glyph costs `cm-super` (64.6 MB). Decided after it (maintainer, 2026-10-19): the normalizer stays conservative (also for the xparse commands), measure all of medium later, the closures still leave out all bundle packages, one round for each font package is acceptable, large font packages stay whole (quartz's warning gives the size), and the reference set leaves out `many-packages.tex`.
  - Names for now: `needs`, `packagesRead`, `findScope()`, `packageInfo()`. `requiredBy` is one string.
  - The plan's "Next steps" gives the order of the work. Tell the maintainer before the API changes.
- **Repo split, scopes (decided 2026-10-19):** scopes stay in layers (`extends`). The generic repo gives a full scope (all of TeX Live). quartz-resources gives `medium` (a subset of it) and `full-extra` (the generic full index without `medium`). Generated files (`ls-R`, `pdftex.map`, `language.dat`) belong to a scope: `full-extra` uses the generic ones, and only `medium` needs its own, from the generic repo's tree builder. A check makes sure that `medium` is a subset of the generic full scope.
- **Repo split, other decisions (2026-10-19):** do the plan's next steps 1 to 5 here first, then split. `releaseArchive` points to the parent repo's release where possible (generic first, quartz-resources only for packages that it hosts and the generic repo does not). A child repo does not host the engine or the library again: its manifest refers to the parent release.
- **Repo split, bundles and hosting (decided 2026-10-19):** two bundles in layers, which the library preloads in order (`createTexEngine()` gets a list of bundles at the split). lazytex's bundle has the shared files (parts of the LaTeX kernel, `amsmath`, `standalone`, …) and `pdflatex.fmt`. quartz-resources' bundle has PGF/TikZ, `pgfplots`, `circuitikz` and the shared format's files, and a check makes sure that it repeats no file of lazytex's bundle. `formatKey()` hashes each bundle, and the bundle rule uses all bundles. Each repo hosts repacks of its own list of common packages and of its bundle's packages, so that fewer downloads go to the CTAN mirrors.
- **Repo split, deferred:** the form of a `releaseArchive` that points to another repo's release. The split needs it, because quartz-resources' index refers to lazytex's repacks. The maintainer has a view on it: ask before a design.

## Notes for quartz (app side)

Phase 1 and the review of `obsidian-swiftlatex-render` raised these points for quartz itself. Coordinate them with the maintainer.

- **Synchronous XHR to the Tauri custom URL scheme (critical; works on WebView2 and Android).**
  - The lazy file loader depends on synchronous XHR from a worker. It works, with `arraybuffer` responses and correct content, on WebView2 155 (Windows) and Android System WebView 156 (Pixel 9), with Tauri 2.12.4 (2026-10-17). WKWebView (iOS) will not be tested (best effort). Details: [`docs/findings/quartz-sync-xhr.md`](docs/findings/quartz-sync-xhr.md).
  - Android WebView drops request bodies to custom schemes, so use only `GET` there.
  - If a webview fails, use these fallbacks, in this order:
    1. A `SharedArrayBuffer` and `Atomics.wait` helper: the engine worker waits while a second worker fetches asynchronously. It needs cross-origin isolation, but no engine rebuild. It works on WebView2 with COOP/COEP set, and the scheme's responses then also need `Cross-Origin-Resource-Policy: cross-origin`. **It did not work on Android**: the page was not cross-origin isolated with the headers set (the cause is not known).
    2. JSPI (JavaScript Promise Integration), where the webview has it. WebView2 155 and Android System WebView 156 have it without any setting.
    3. An Asyncify build of the engine. It works everywhere, but it is larger and slower. The plugin's SwiftLaTeX fork uses it.
- **Request cost over the custom scheme.**
  - WebView2: about 1.1 ms for each request (maximum under 2 ms), and 105–117 MB/s for large files.
  - **Android: about 9–15 ms for each request**, and 22–34 MB/s for large files. Optimized Rust and the synchronous handler did not help, so the cost is in the WebView and in Tauri's Android bridge.
  - On both, synchronous XHR and `fetch()` cost the same, and no request has a fixed stall.
  - With the bundle, the test documents make 3 lazy requests (generated files only). So **the number of lazy requests matters on Android**, but the bundle keeps it low. The maintainer accepts slower compiles there. Measure the real engine over the scheme on the phone before any change to the lazy loading.
- **Package downloads and cache (`docs/index-format.md`).**
  - quartz's Rust side serves each file that the engine requests.
  - The engine sees only the installed packages. When a compile needs a package that is not installed, the wrapper library returns `needs`. quartz reads the package's archive from the index, and downloads the whole package archive: from the release for a package with a `releaseArchive`, or else from a TeX Live historic mirror. It shows a warning for mirror packages, and the progress.
  - It verifies the archive's SHA-512, and unpacks it into a package cache in local app data, never in the vault. Follow the safety rules for unpacking in `docs/index-format.md`. Then it compiles again.
  - The engine never waits for the network (decided 2026-10-18).
  - Cache size and cleanup: not decided (quartz's integration).
- **SVG cache cleanup (not decided).** Remove a cached SVG when no note uses it any more, as the plugin does with its PDFs.
- **Where the TeX files come from (decided 2026-10-17).** The pinned TeX files come from one TeX Live year. The engine can be newer: pdfTeX is backward compatible, and the 2026.1 engine gives pixel-identical pages on the 2025 tree. A format must come from the exact engine build that loads it.
  1. **Bundle:** preloaded, shipped with quartz.
  2. **Hosted packages, on GitHub releases:** one archive (`.tar.xz`) for each, and all of `medium` as one archive for offline use. The hosted packages are the "hosted" list of `tex/texlive/package-sets.json` (`pgfplots`, `circuitikz`, `tikz-cd`, `siunitx`), their dependencies, and the packages of the bundle. The archives are repacks from the Nix binary cache, so their own SHA-512 values verify them.
  3. **Mirror packages:** the rest of TeX Live (no docs, no source, no ConTeXt, LuaTeX or XeTeX collections). quartz downloads one package archive at a time from the TeX Live mirrors, and verifies and unpacks it. The engine still reads single files over the custom scheme. Large archives are acceptable: typical diagrams use none, and `cm-super` (65 MB) comes only with `\usepackage[T1]{fontenc}`.

  The engine starts in the medium scope. When a compile fails because a file is only in the full scope, quartz finds it with `findScope()`, changes that device to the full scope, and compiles again, once. Keep traffic to the volunteer-run TeX mirrors small: GitHub carries the common traffic.
  - **Now:** everything is pinned to the frozen TeX Live 2025 (`tlnet-final`). The pinned nixpkgs tree is exactly that release ([`docs/findings/texlive-source.md`](docs/findings/texlive-source.md)).
  - **Target (not scheduled, with quartz's Rust side):** the hosted packages become a dated snapshot of the current year. A new snapshot comes every few months and after each yearly release. Mirror packages come from current TeX Live on the CTAN mirror network. quartz verifies them against the current `texlive.tlpdb`, with checksums over HTTPS from `tug.org` or with TeX Live's GPG signature. quartz shows a warning for a diagram that uses a mirror package, because the result can differ between devices and over time. quartz never replaces a pinned file with a newer one.

## Repo layout

- `flake.nix`, `flake.lock`: pinned toolchains, dev shells, build outputs.
- `README.md`: terms, layout and commands for humans. `docs/overview.md`: how it works (keep it up to date with the phases).
- `.github/workflows/check.yml`: runs `nix flake check` on GitHub Actions.
- `spikes/`: throwaway experiments. Their results go in `docs/findings/`, not only in code.
  - `spikes/browser-lazyfs/`: phase 1. Its `README.md` explains the architecture, and `default.nix` lists its Nix outputs. `web/engine.js` is the spike's engine wrapper, shared by its worker and its Node tests (`tex/` uses the library in `js/`). Also `web/worker.js`, `web/main.js` (measurement suite), `tools/` (index builder, server, headless runner), `tests/` (Node tests) and `results/` (raw JSON behind the findings).
- `tex/`: the release contents. `tex/README.md` explains each part.
  - `tex/engine/`: the pdfTeX-only BusyTeX build (phase 2).
  - `tex/texlive/`, `tex/index/`, `tex/bundle/`, `tex/archives/`, `tex/release/`: the TeX resources and the release files (phase 3). `tex/index/measure_loads.cjs` measures the `loads` records.
  - `tex/formats/`: the screening tool for the shared format's contents (phase 4).
  - `tex/tests/`: the Node tests (resources and formats) and `check_release.py`. `tex/testdocs/`: the test documents. `tex/tools/`: manual tools (`check_mirror_download.py`, `closure_sizes.py` for the hosted list, and `measure_rounds.cjs` for the install rounds).
  - `tex/reference/`: the reference set and the comparison tool for SVG converters (phase 5).
- `docs/plans/`: designs that are decided in part and not built yet.
- `docs/findings.md`: a list of the findings files. `docs/findings/`: measurements and conclusions, one file for each phase or test, with dates, versions and conditions.
- `docs/index-format.md`, `docs/index.schema.json`, `docs/release-manifest.schema.json`: the formats of the release files.
- `docs/quartz-sync-xhr/`: raw JSON from the synchronous XHR test in quartz.
- `.scratch/`: git-ignored scratch space.
- `js/`: the wrapper library (phase 6), in TypeScript. `js/README.md` has the API for quartz. `js/tests/` has the browser test of the client (check `tex-js-browser`). `nix build .#tex-js` checks and bundles it. `core.cjs` (the synchronous engine, scope table and log parsing) is for Node: the tests, the bundle trace and the reference set use it.

## Related repo: quartz

The app is at <https://github.com/RandomSpaceship/quartz> (developed on Windows). Its [`AGENTS.md`](https://github.com/RandomSpaceship/quartz/blob/main/AGENTS.md) has the app-side design: the plugin architecture, the LaTeX/TikZ section with the full reasoning, and Obsidian compatibility. quartz must render the ` ```latex ` and ` ```latexsvg ` blocks of the `obsidian-swiftlatex-render` plugin, and TikZJax's ` ```tikz `. Coordinate interface changes with the maintainer, for example the wrapper API or the release formats, because quartz uses them.
