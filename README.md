# quartz-resources

Builds and publishes the external resources that the
[quartz](https://github.com/RandomSpaceship/quartz) note-taking app downloads
instead of building itself. The first is the **LaTeX/TikZ engine**: pdfTeX
compiled to WebAssembly (via [BusyTeX](https://github.com/busytex/busytex)), a
TeX file bundle and a precompiled format, used to render TikZ diagrams in quartz
on desktop and mobile.

[`AGENTS.md`](AGENTS.md) has the goals, principles, phases and the decisions
taken so far; [`docs/findings.md`](docs/findings.md) has the measurements.

## Status

Phase 1 (browser test of lazy file loading) is in progress in
[`spikes/browser-lazyfs/`](spikes/browser-lazyfs/). Nothing is released yet.

## Layout

| Path | What |
|---|---|
| [`flake.nix`](flake.nix), `flake.lock` | All toolchains and builds, pinned. nixpkgs follows `nixos-26.05`; the lock pins the exact revision. |
| [`spikes/`](spikes/) | Throwaway experiments. Their results go into `docs/findings.md`. |
| [`spikes/browser-lazyfs/`](spikes/browser-lazyfs/) | Phase 1: the published BusyTeX engine in a browser worker, TeX files loaded on first read. See its [README](spikes/browser-lazyfs/README.md). |
| [`docs/findings.md`](docs/findings.md) | Measurements and conclusions, dated, with versions and conditions. |
| `AGENTS.md`, `CLAUDE.md` | Instructions for contributors and AI agents. |
| `.scratch/` | Git-ignored local scratch space (downloads, experiments). |

Planned for later phases (see `AGENTS.md`): `tex/` (engine, bundle and format
builds) and `js/` (the wrapper library quartz imports).

## Using it

Everything runs through Nix (flakes enabled):

```sh
nix flake check                    # engine correctness tests (Node)
nix run .#browser-lazyfs           # serve the spike page on http://127.0.0.1:8040/
nix run .#browser-lazyfs-test      # run the measurement suite in headless Chromium
nix develop                        # shell with Python, Node, Chromium and native TeX Live
```

The TeX Live trees come from the same nixpkgs revision as the development
machine, so they are normally already in the local store. After updating the
system, run `nix flake update` here too.
