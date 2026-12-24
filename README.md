# corundum-resources

This repo builds the TeX resources of the
[corundum](https://github.com/RandomSpaceship/corundum) note-taking app: its
scopes, its bundle and its release. corundum uses them to show TikZ diagrams
on desktop and on Android.

It is a **child repo** of [lazytex](https://github.com/RandomSpaceship/lazytex).
lazytex has the engine (pdfLaTeX in WebAssembly), the library, the full
index of TeX Live, a general bundle and most hosted packages. This repo adds
only what is specific to corundum, and builds it with lazytex's Nix functions.
lazytex's docs explain the rest:

- [`README.md`](https://github.com/RandomSpaceship/lazytex/blob/main/README.md): what lazytex is, and the terms.
- [`docs/design.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/design.md): how a compile works, and why.
- [`library/README.md`](https://github.com/RandomSpaceship/lazytex/blob/main/library/README.md): the API that corundum uses.
- [`docs/formats.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/formats.md): the release, index and archive formats, and how an app uses them.
- [`docs/child-repos.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/child-repos.md): how a child repo like this one works.

[`AGENTS.md`](AGENTS.md) has corundum's decisions and the notes for corundum.
[`docs/findings.md`](docs/findings.md) has the measurements behind both
repos.

## What this repo builds

| Part | What it is |
|---|---|
| Scopes | `index-medium.json` (the scope that corundum starts in) and `index-full-extra.json` (the rest of lazytex's full index). [`tex/scopes.json`](tex/scopes.json) defines `medium`. |
| Bundle | `bundle-corundum.tar`: the files that corundum's typical diagrams (TikZ, `pgfplots`, `circuitikz`) read, also with a format of their own preamble, without the files of lazytex's bundle. [`tex/bundle/bundle-documents.json`](tex/bundle/bundle-documents.json) names the documents. |
| Archives | The packages of the bundle that lazytex does not host, and `medium.tar.xz` for offline use. |
| Release | The files above with `manifest.json`. The manifest also lists the files that corundum uses from lazytex's release. |
| SVG reference set | Phase 5: reference output for corundum's PDF to SVG converter ([`tex/reference/`](tex/reference/)). |

## Status (2026-10-22)

- Phases 1 to 3, 5 and 6 are complete. lazytex has the engine (phase 2) and the
  library (phase 6).
- The repo split is done. The parent is lazytex's published release
  (`tex/lazytex-release/`), pinned by its tag and SHA-512.
- Next: corundum's integration, the release workflow (phase 7) and the mobile
  measurements (phase 8). `AGENTS.md` has the list.
- lazytex removed shared formats (2026-10-22). corundum builds a format of each
  preamble on the device, its default `tikz` preamble too.
- `v0.0.1-rc.0` is released. The workflow `release.yml` makes the draft of the next release ([`AGENTS.md`](AGENTS.md), "How to make a release").

## Layout

| Path | What |
|---|---|
| [`flake.nix`](flake.nix), `flake.lock` | The builds. The lock pins lazytex, and nixpkgs follows lazytex's. |
| [`tex/`](tex/) | corundum's scopes, bundle, release, tests and SVG reference set. See its [README](tex/README.md). |
| [`spikes/browser-lazyfs/`](spikes/browser-lazyfs/) | Phase 1: the published BusyTeX engine in a browser worker, with lazy file loading. See its [README](spikes/browser-lazyfs/README.md). |
| [`docs/findings.md`](docs/findings.md), [`docs/findings/`](docs/findings/) | Measurements and conclusions, with dates, versions and conditions. |
| [`docs/plans/`](docs/plans/) | Designs and their decisions. All are built. |
| `AGENTS.md`, `CLAUDE.md` | Instructions for contributors and AI agents. |
| `.scratch/` | Local scratch space, ignored by git. |

## Commands

```sh
nix flake check                    # all tests: corundum's release, bundle and formats, the SVG reference set, the spike's engine tests
nix build .#tex-release            # corundum's release files with manifest.json (tag "development")
nix run .#tex-release-assemble -- TAG OUT   # the same with a real tag, checked (for the release workflow)
nix build .#tex-index              # also .#tex-bundle, .#tex-bundle-trace, .#tex-archives, .#tex-loads, .#tex-site
nix build .#tex-reference          # the reference set for corundum's PDF to SVG converter
nix run .#browser-lazyfs           # the phase 1 spike page on http://127.0.0.1:8040/ (also -custom, -test, -test-custom)
nix develop                        # a shell with Python, Node, Chromium, pdftoppm and native TeX Live
```

The first build also builds lazytex's release, with its engine (about
4 minutes). The TeX trees come from the Nix binary cache.
