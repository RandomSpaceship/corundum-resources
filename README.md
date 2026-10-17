# quartz-resources

This repo builds and publishes the external resources that the
[quartz](https://github.com/RandomSpaceship/quartz) note-taking app downloads.
quartz does not build them itself. The first resource is the **LaTeX/TikZ
engine**: pdfTeX compiled to WebAssembly (with
[BusyTeX](https://github.com/busytex/busytex)), a bundle of TeX files, and
precompiled formats. quartz uses them to show TikZ diagrams on desktop and
mobile.

[`AGENTS.md`](AGENTS.md) has the goals, principles, phases and decisions.
[`docs/findings.md`](docs/findings.md) has the measurements.

## Status

Phase 1 (a browser test of lazy file loading, in
[`spikes/browser-lazyfs/`](spikes/browser-lazyfs/)) and phase 2 (our own
pdfTeX-only engine build, in [`tex/engine/`](tex/engine/)) are complete.
Phase 3 (the TeX resources: index, bundle and package archives, in
[`tex/`](tex/)) is built and tested, and waits for review. Nothing is released
yet.

## Terms

| Term | Meaning |
|---|---|
| TeX, LaTeX | The typesetting system that draws the diagrams. LaTeX is a large set of macros on top of TeX. |
| TikZ, PGF | The LaTeX package that draws diagrams. Its optional extensions are TikZ *libraries* (for example `positioning`). |
| Package | A set of TeX files that adds features, for example `pgfplots` or `circuitikz`. A document loads it with `\usepackage`. |
| Preamble | The start of a LaTeX document, before `\begin{document}`. It loads the packages and libraries. |
| pdfTeX | The program (TeX *engine*) that reads a LaTeX document and writes a PDF. |
| Engine | Here: pdfTeX compiled to WebAssembly (wasm), so that it runs in a browser or webview. It comes from BusyTeX, unmodified. |
| Compile | One run of the engine on one document, which gives one PDF. *Cold*: the first compile, which must download files. *Warm*: a later compile, which has the files. |
| Worker | A background thread of a web page. The engine runs in a worker, so the app does not freeze during a compile. |
| TeX Live | The standard distribution of TeX: about 33,000 relevant files (660 MB) in this repo's tree. |
| kpathsea | The part of TeX that finds files by name. It uses a file list called `ls-R`. |
| Index | The list of all TeX files that the engine can ask for, with their sizes. |
| Lazy loading | The engine downloads a file only when it first reads it. A typical diagram reads 100–170 files. |
| Bundle | A set of TeX files that quartz ships with the app and loads before the first compile. All other files load lazily. |
| Scope | The set of TeX files that the engine can see. *medium* (the default) has the common packages; *full* has all of TeX Live that pdfTeX can use. The engine changes to full when a document needs a file outside medium. |
| Package archive | One TeX Live package as a compressed file (`.tar.xz`). quartz downloads a package archive when the engine first reads a file of that package. |
| Format (`.fmt`) | A saved state of TeX after it read LaTeX, and optionally TikZ and other packages. A compile that starts from a format does not read those files again, so it is faster. A format only works with the engine build that made it. |
| Shared format | The format that quartz ships for every user: LaTeX, TikZ, common libraries and math packages. |
| Personal format | A format that quartz builds on the device from one preamble (for example, a user's own TikZ preamble). It is a local cache, not part of the notes. |
| Nix, flake | The build system that makes every build here reproducible. `flake.nix` holds the build definitions, and `flake.lock` pins the versions. |

## Layout

| Path | What |
|---|---|
| [`flake.nix`](flake.nix), `flake.lock` | All toolchains and builds, pinned. nixpkgs follows `nixos-26.05`. The lock pins the exact revision. |
| [`spikes/`](spikes/) | Throwaway experiments. Their results go into `docs/findings.md`. |
| [`spikes/browser-lazyfs/`](spikes/browser-lazyfs/) | Phase 1: the published BusyTeX engine in a browser worker, with TeX files loaded on first read. See its [README](spikes/browser-lazyfs/README.md). |
| [`tex/engine/`](tex/engine/) | Phase 2: the pdfTeX-only engine, built from BusyTeX's scripts and TeX Live source with Nix. |
| [`tex/`](tex/) | Phase 3: the scopes, the file index, the bundle and the package archives. See its [README](tex/README.md). |
| [`docs/findings.md`](docs/findings.md), [`docs/findings/`](docs/findings/) | Measurements and conclusions, one file for each phase, with dates, versions and conditions. `findings.md` lists them. |
| [`docs/index-format.md`](docs/index-format.md) | The formats of the index, bundle and archives, for quartz (a proposal). |
| `AGENTS.md`, `CLAUDE.md` | Instructions for contributors and AI agents. |
| `.scratch/` | Local scratch space, ignored by git (downloads, experiments). |

Later phases add `js/` (the wrapper library that quartz imports) and the
release pipeline. See `AGENTS.md`.

## Use

Everything runs through Nix, with flakes enabled:

```sh
nix flake check                    # tests: both engines (Node), the shared format's contents, the TeX resources
nix build .#engine                 # build our engine (about 4 minutes the first time)
nix build .#tex-index              # the file index (also .#tex-bundle, .#tex-archives)
nix run .#tex-browser-test -- --configs scopes   # measure the scopes in headless Chromium
nix run .#browser-lazyfs-custom    # serve the spike page with our engine
nix run .#browser-lazyfs           # serve the spike page on http://127.0.0.1:8040/
nix run .#browser-lazyfs-test      # run the measurement suite in headless Chromium
nix run .#browser-lazyfs-screen    # find TikZ libraries that change other documents
nix develop                        # shell with Python, Node, Chromium, pdftoppm and native TeX Live
```

The TeX Live trees come from the same nixpkgs revision as the development
machine, so they are usually in the local store already. After a system update,
run `nix flake update` here too.
