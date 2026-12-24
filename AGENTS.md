# AGENTS.md

Instructions for AI coding agents and human contributors who work on **corundum-resources**.

## What this repo is

corundum-resources ([GitHub](https://github.com/RandomSpaceship/corundum-resources)) builds the TeX resources of the [corundum](https://github.com/RandomSpaceship/corundum) note-taking app: its scopes, its bundle and its release. [`README.md`](README.md) has the parts, the layout and the commands.

It is a child repo of [lazytex](https://github.com/RandomSpaceship/lazytex) (the engine, the library, the full index, the general bundle, the hosted packages and the build tools). This repo builds corundum's release with lazytex's Nix functions ([`tex/default.nix`](tex/default.nix)).

- Work on the engine, the library, the index, the archives or the release tools happens in lazytex. Do not copy lazytex's code or docs into this repo: link to them.
- lazytex's docs link to this repo's [`docs/findings/`](docs/findings/) for the measurements behind its design. Keep the findings here.
- lazytex's [`docs/design.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/design.md) has the general decisions and their reasons: why BusyTeX, the engine, the library, where the TeX files come from, the hosted packages, scopes, bundles, the platform needs and the licences. This file has only the decisions that are specific to corundum.

Status (2026-10-22): the repo split is done ([`docs/plans/repo-split.md`](docs/plans/repo-split.md)). Phases 1 to 3, 5 and 6 are complete. lazytex removed shared formats on 2026-10-22, and this repo follows. Next: corundum's integration, the release workflow and the mobile measurements (see "Phases"). On 2026-12-22, lazytex published `v0.0.1-rc.0`, and this repo published its first release by hand (phase 7). On 2026-12-25, the release workflow made `v0.0.1-rc.1`, and corundum installs it.

## Environment

- Development happens in a **NixOS WSL** instance (`/home/james/Projects/corundum-resources`). Nix flakes are on.
- **Every build must be easy to replicate and repeat**, on the dev machine and on GitHub Actions.
  - Nix is the default. Give each workflow a `nix develop` shell or a `nix run` app.
  - Byte-identical output (`nix build --rebuild`) is good to have, but it is not required (maintainer, 2026-10-17).
  - Other tools are permitted when they suit the task better, for example `uv` to run Python scripts. Do not depend on tools that are only on one machine.
- The corundum app is developed on Windows. Do not expect access to it from here, except through published files.
- `flake.lock` pins lazytex, and nixpkgs follows lazytex's nixpkgs, so the TeX trees come from the same TeX Live as lazytex's index. To use a newer lazytex, run `nix flake update lazytex`.
- The parent is lazytex's published release ([`tex/lazytex-release/`](tex/lazytex-release/default.nix)): its tag, the SHA-512 of `release-files.tar.xz`, and a copy of its `manifest.json`. The `lazytex` flake input names the same tag. To use a newer lazytex release, change all three together.
- Browser tests use the pinned nixpkgs Chromium. Firefox is the dev machine's own install (not pinned). The maintainer accepted that.
- Put scratch work (downloads, experiments, throwaway scripts) in the git-ignored `.scratch/`. Stage new files with `git add`, so that the flake can see them.
- Commit at the end of each stage of work, with one commit for each stage where possible.
  - Start every commit subject and PR title with `[AI] `. Start every GitHub comment with 🤖 (the `ai-contribution-tags` skill, from Actual's rules).
  - Write a body that tells what changed, why, and the results.
  - Do not push. The maintainer pushes.
- GitHub Actions runs `nix flake check` on each push (`.github/workflows/check.yml`, modelled on lazytex's).
- Commands: see [`README.md`](README.md), "Commands".

## Principles

lazytex's `AGENTS.md` has the principles of the engine and the release (upstream unforked, one release of matching pieces, manifest and SHA-512, licence compliance). They apply to this release too. Also:

1. **Measure, do not guess.** Size, start time, compile time, memory and request counts are the point of this work. Record each number with the conditions of its measurement, in `docs/findings/`.
2. **Android is a target.** corundum will run on Android System WebView. Watch memory, download size, and features that only desktop browsers have. On Android, compiles must work, but they can be slower than on the desktop: few people will write diagrams on a phone (maintainer, 2026-10-17). **macOS and iOS (WebKit) are best effort.** Nobody tests them, so do not spend work on WebKit-specific support.

## corundum's decisions

The corundum repo's [`AGENTS.md`](https://github.com/RandomSpaceship/corundum/blob/main/AGENTS.md) (LaTeX/TikZ section) has the full reasoning of the early decisions.

**How corundum uses the engine:**
- The engine runs in its own Web Worker. corundum starts the worker at the first compile and keeps it. corundum never loads the engine at app start.
- corundum serves the release files and the installed packages from a Tauri custom URL scheme. The base URL differs by platform: `http://<scheme>.localhost/` on Windows and Android, `<scheme>://localhost/` on macOS, iOS and Linux.
- The engine starts in the `medium` scope. When a compile needs a file that only the full scope has, corundum changes that device to the full scope, and compiles again, once.

**Scopes and bundle (decided 2026-10-19):**
- `medium` ([`tex/scopes.json`](tex/scopes.json)) has the packages that corundum uses often. `full-extra` is the rest of lazytex's full index.
- corundum's bundle (`bundle-corundum.tar`) has the files that the documents of [`tex/bundle/bundle-documents.json`](tex/bundle/bundle-documents.json) read, without the files of lazytex's bundle. Nobody picks files by hand. To add files, add a document.
- The maintainer uses `pgfplots` and `circuitikz` a lot. Their first use must feel acceptable. Two of the bundle documents use them. lazytex hosts these packages.

**Formats (decided 2026-10-17, changed 2026-10-22):**
- lazytex's bundle has `pdflatex.fmt`. A format must come from the exact engine build that loads it.
- **No shared formats (decided 2026-10-22).** lazytex removed them. A shared format saved only one format build (about 0.25 to 0.4 s) at the first compile of a preamble, and it changed or stopped typical notes. [`docs/findings/format-cost-measurement.md`](docs/findings/format-cost-measurement.md) has the measurement.
- **corundum builds a format of each preamble on the device** (`buildFormat()` with `mylatexformat`). This includes corundum's default `tikz` preamble, which is now an ordinary preamble. The key is `formatKey()` of the library. corundum caches the formats in local app data (never in Git or in the synced notes).
  - Build a format in the background, after the first compile of a new preamble shows its result. The first result never waits for a format build.
  - Build one for each user-defined `tikz` preamble. Still open: one for a full-document preamble that more than one note uses.
  - Each `.fmt` is 3.6 to 8.2 MB, so limit the cache (for example, remove the least recently used). Cache size, age limits and removal: not decided (corundum's integration).
- [`tex/testdocs/tikz-block.tex`](tex/testdocs/tikz-block.tex) is a copy of corundum's default `tikz` preamble, with TikZ with `positioning`, `calc`, `fit`, `shapes.geometric`, `patterns`, `decorations.markings` and `decorations.pathmorphing`, and `amsmath`, `amssymb` and `mathtools`. corundum owns the preamble. It is a bundle document, so the bundle has the files that its format build reads. When corundum changes its default preamble, change this copy.

**corundum's code blocks (maintainer's plan):**
- `latex` and `latexsvg` (from the Obsidian plugin; corundum may change them to `latex` and `latexpdf`): a full LaTeX document in the block.
- `tikz`: only the TikZ code. corundum adds a preamble, a prefix and a suffix around it, and users can define their own. Each preamble (the default or a user's) gets its own format on the device.
- corundum must render the ` ```latex ` and ` ```latexsvg ` blocks of the `obsidian-swiftlatex-render` plugin, and TikZJax's ` ```tikz `. `fm-plots` had blank lines inside `\begin{axis}[…]` options, which pdfLaTeX rejects. Check whether the Obsidian plugin removes blank lines.

**Output (decided 2026-10-18):**
- The engine makes a PDF. corundum's Rust side converts the PDF to SVG. All Rust work is in corundum, not here.
- The recommended converter is hayro-svg (pure Rust, MIT or Apache-2.0). [`docs/findings/phase-5-svg-output.md`](docs/findings/phase-5-svg-output.md) has the reason.
- corundum caches the SVG without changes, and applies the theme when it shows the SVG (for example, black becomes `currentColor` in inline SVG). A theme change needs no new conversion. A note view never needs the engine.
- corundum gives each inline SVG its own id prefix.
- Bitmap output is not permitted: it breaks zoom and text.
- Selectable text in the diagram SVGs is good to have, but not necessary. For large math symbols, corundum puts `\input{glyphtounicode-cmex}` in the `tikz` preamble (decided 2026-10-18).
- **Embedded PDFs** (corundum, not this repo) must have selectable text and follow the theme. pdf.js is the first choice (text layer, `pageColors`).

## Notes for corundum (app side)

Coordinate these points with the maintainer.

- **Synchronous XHR to the Tauri custom URL scheme (critical).**
  - The lazy file loader depends on synchronous XHR from a worker. It works on WebView2 155 (Windows) and Android System WebView 156 (Pixel 9), with Tauri 2.12.4 (2026-10-17). Details: [`docs/findings/corundum-sync-xhr.md`](docs/findings/corundum-sync-xhr.md).
  - Android WebView drops request bodies to custom schemes, so use only `GET` there.
  - If a webview fails, lazytex's `docs/design.md` ("Platform requirements") lists the fallbacks. The `SharedArrayBuffer` helper works on WebView2 with COOP and COEP set, and the scheme's responses then also need `Cross-Origin-Resource-Policy: cross-origin`. **It did not work on Android**: the page was not cross-origin isolated with the headers set (the cause is not known).
- **Request cost over the custom scheme.**
  - WebView2: about 1.1 ms for each request, and 105–117 MB/s for large files.
  - **Android: about 9–15 ms for each request**, and 22–34 MB/s for large files. The cost is in the WebView and in Tauri's Android bridge.
  - With the bundle, the test documents make 3 lazy requests (generated files only). So the number of lazy requests matters on Android, but the bundle keeps it low. Measure the real engine over the scheme on the phone before any change to the lazy loading.
- **Package downloads and cache.** lazytex's [`docs/formats.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/formats.md) ("How an app uses the files") and [`library/README.md`](https://github.com/RandomSpaceship/lazytex/blob/main/library/README.md) describe the loop: a `needs` result, the download, the SHA-512 check, the safety rules for unpacking, and the scope change. For corundum:
  - Unpack into a package cache in local app data, never in the vault.
  - Show a warning with the sizes (for mirror packages, also that the result can change), and the progress. A large font package can come for one glyph: one TS1 symbol needs `cm-super` (64.6 MB).
  - corundum can call `scan(source)` when a note opens, to install its packages before the first compile.
  - Cache size and cleanup: not decided.
- **SVG cache key.** Use `normalizeSource()` of the library on the document, so that a change to a comment keeps the SVG.
- **SVG cache cleanup (not decided).** Remove a cached SVG when no note uses it any more, as the plugin does with its PDFs.

## Phases

| Phase | Status |
|---|---|
| 1. Browser test of lazy file loading | Complete (2026-10-17). Code: `spikes/browser-lazyfs/`. |
| 2. Custom engine build | Complete (2026-10-17). Now in lazytex. |
| 3. TeX resources | Complete (2026-10-17). The tools are in lazytex. This repo has corundum's scopes and bundle. |
| 4. Format file | `pdflatex.fmt` is in lazytex's bundle. lazytex removed shared formats, and corundum builds a format of each preamble on the device. lazytex's `formats.test.cjs` tests each bundle document with a format of its own preamble. The check `tex-format-equality` tests that a format built on the device is the same, byte for byte, as one built in Node (2026-12-24, [findings](docs/findings/format-equality.md)). |
| 5. SVG output | Complete (2026-10-18). This repo has the reference set (`tex/reference/`). |
| 6. Wrapper library | Complete (2026-10-19). Now in lazytex. |
| 7. Release pipeline | `v0.0.1-rc.0` was published by hand (2026-12-22). [`.github/workflows/release.yml`](.github/workflows/release.yml) makes a draft release for a tag (see "How to make a release"). Its first real run made `v0.0.1-rc.1` (2026-12-25), which is published as a prerelease. corundum's `PINNED` names it. Not done yet: the setting for immutable releases. |
| 8. Mobile measurements | Not started. Memory and compile time in a real Android WebView (Pixel 9). iOS is not planned. Also measure the cold compile of a worker with installed packages (`many-packages` makes 84 requests, 3.6 MB), and whether parallel `fetch()` requests overlap over Tauri's Android bridge. If they do, a prefetch can help: corundum keeps the files that a compile read for each note, and the worker fetches them in parallel before the next cold compile. A longer worker timeout on Android is the other choice (maintainer, 2026-10-19: measure first, do not build yet). |

Each phase has a findings file. [`docs/findings.md`](docs/findings.md) lists them, and maps the old paths in them to lazytex.

## How to make a release

The maintainer does steps 1, 2, 4, 5, 6 and 7. The workflow does step 3. Agents do not push, make tags or change releases.

1. Publish lazytex's release first. It is the parent. The workflow stops if the parent release is a draft or has no asset that this release needs.
2. Make sure this repo pins that release: the tag in [`tex/lazytex-release/`](tex/lazytex-release/default.nix), its SHA-512, its `manifest.json` copy, and the `lazytex` input in `flake.lock` must all name the same tag. Commit and push, then make the tag `vX.Y.Z` here and push it. (A run by hand, with the tag as input, also starts the workflow.)
3. The workflow runs `nix flake check` and `tex-release-assemble`, and makes a **draft** release of the tag. It uploads only the files that `manifest.json` does not mark `"parent": true`.
4. Check the draft: the assets, `manifest.json` and the release notes.
5. Publish the draft. A published immutable release cannot change.
6. Once, before the first immutable release: turn on immutable releases in the repo settings.
7. In corundum, change `PINNED` in `src-tauri/src/tex_release.rs` to the new tag.

To check a release before the tag, run `nix run .#tex-release-assemble -- TAG OUT`. For the same tag, the files are the same as the published ones, but `manifest.json` has the git commit of the working tree. A dirty tree has a dirty commit name.

## Plans

[`docs/plans/`](docs/plans/) has the designs and their decisions. All are built, most in lazytex. Read them before work on these subjects. Tell the maintainer before an API change.

## Related repos

- **corundum** (<https://github.com/RandomSpaceship/corundum>, developed on Windows): the app. Its [`AGENTS.md`](https://github.com/RandomSpaceship/corundum/blob/main/AGENTS.md) has the app-side design. Coordinate interface changes with the maintainer, because corundum uses them.
- **lazytex** (<https://github.com/RandomSpaceship/lazytex>): the parent repo. Its `AGENTS.md`, `README.md` and `docs/` describe the engine, the library, the formats and the tools.
