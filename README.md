# quartz-resources

This repo builds and publishes the external resources that the
[quartz](https://github.com/RandomSpaceship/quartz) note-taking app downloads.
quartz does not build them itself. The first resource is the **LaTeX/TikZ
engine**: pdfTeX compiled to WebAssembly (with
[BusyTeX](https://github.com/busytex/busytex)), a bundle of TeX files with a
precompiled format, and a JavaScript library that runs the engine. quartz uses them to show TikZ diagrams on desktop and
mobile.

**Start with [`docs/overview.md`](docs/overview.md)**: what this repo builds,
how quartz uses it, and how a compile works.
[`AGENTS.md`](AGENTS.md) has the goals, principles, phases and decisions.
[`docs/findings.md`](docs/findings.md) has the measurements.

## Status

Phases 1, 2, 3 and 5 are complete. Phase 6 (the wrapper library, in
[`js/`](js/)) is complete in this repo. Next: the split into a generic repo,
`lazytex` ([`docs/plans/repo-split.md`](docs/plans/repo-split.md)), and
quartz's integration.
Nothing is released yet.
[`docs/overview.md`](docs/overview.md) has the status of each phase.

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
| Scope | The set of TeX files that the engine can see: a list of index files that quartz gives. *medium* has the frequently used parts of TeX Live; *full* (medium and full-extra) has all of TeX Live that pdfTeX can use. quartz changes to full when a document needs a file outside medium. |
| Package archive | One TeX Live package as a compressed file (`.tar.xz`). When a compile needs a package that is not installed, quartz downloads its archive, and compiles again. |
| Scan | Before each compile, the library reads the preamble and finds the packages that it loads, so that most packages install in one round. |
| Closure | The packages that a package loads in turn: measured (`loads` in the index) for the hosted packages, else TeX Live's `depends`. |
| Format (`.fmt`) | A saved state of TeX after it read LaTeX, and optionally TikZ and other packages. A compile that starts from a format does not read those files again, so it is faster. A format only works with the engine build that made it. |
| Shared format | A format with LaTeX, TikZ, common libraries and math packages. quartz builds it on the device. |
| Personal format | A format that quartz builds on the device from one preamble (for example, a user's own TikZ preamble). It is a local cache, not part of the notes. |
| Nix, flake | The build system that makes every build here reproducible. `flake.nix` holds the build definitions, and `flake.lock` pins the versions. |

## Layout

| Path | What |
|---|---|
| [`flake.nix`](flake.nix), `flake.lock` | All toolchains and builds, pinned. nixpkgs follows `nixos-26.05`. The lock pins the exact revision. |
| [`spikes/`](spikes/) | Throwaway experiments. Their results go into `docs/findings.md`. |
| [`spikes/browser-lazyfs/`](spikes/browser-lazyfs/) | Phase 1: the published BusyTeX engine in a browser worker, with TeX files loaded on first read. See its [README](spikes/browser-lazyfs/README.md). |
| [`tex/engine/`](tex/engine/) | Phase 2: the pdfTeX-only engine, built from BusyTeX's scripts and TeX Live source with Nix. |
| [`tex/`](tex/) | Phase 3: the scopes, the file index, the bundle and the package archives. Phase 5: the reference set for SVG converters (`tex/reference/`). See its [README](tex/README.md). |
| [`js/`](js/) | Phase 6: the wrapper library that quartz imports (TypeScript): `client.js`, `worker.js`, and `core.cjs` for Node. |
| [`docs/plans/`](docs/plans/) | Designs and their decisions: the closures and the scan (built), the repo split and the hosted list (not started). |
| [`docs/findings.md`](docs/findings.md), [`docs/findings/`](docs/findings/) | Measurements and conclusions, one file for each phase, with dates, versions and conditions. `findings.md` lists them. |
| [`docs/overview.md`](docs/overview.md) | How it works: the parts, a compile step by step, and the status. |
| [`docs/index-format.md`](docs/index-format.md) | The formats of the index, bundle and archives, and how quartz uses them. |
| `AGENTS.md`, `CLAUDE.md` | Instructions for contributors and AI agents. |
| `.scratch/` | Local scratch space, ignored by git (downloads, experiments). |

A later phase adds the release pipeline. See `AGENTS.md`.

## Use

Everything runs through Nix, with flakes enabled:

```sh
nix flake check                    # all tests: engines, TeX resources, release, SVG reference, the library in Chromium
nix build .#tex-js                 # the wrapper library
nix build .#tex-release            # all release files with manifest.json
nix build .#tex-reference          # the reference set for quartz's PDF to SVG converter
nix build .#engine                 # build our engine (about 4 minutes the first time)
nix build .#tex-index              # the file index (also .#tex-bundle, .#tex-archives, .#tex-index-loads)
nix run .#tex-browser-test -- --configs scopes   # measure the scopes in headless Chromium
nix run .#browser-lazyfs-custom    # serve the spike page with our engine
nix run .#browser-lazyfs           # serve the spike page on http://127.0.0.1:8040/
nix run .#browser-lazyfs-test      # run the measurement suite in headless Chromium
nix run .#tex-screen-libraries     # find TikZ libraries that change other documents
nix develop                        # shell with Python, Node, Chromium, pdftoppm and native TeX Live
```

The TeX Live trees come from the same nixpkgs revision as the development
machine, so they are usually in the local store already. After a system update,
run `nix flake update` here too.
