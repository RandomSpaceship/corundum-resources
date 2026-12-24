# Findings

This page lists the measurements and conclusions. Each phase or test has its
own file in [`findings/`](findings/). Each file tells what was measured, and
how. Raw results are in
[`spikes/browser-lazyfs/results/`](../spikes/browser-lazyfs/results/),
[`findings/results/`](findings/results/) and
[`corundum-sync-xhr/`](corundum-sync-xhr/).

lazytex's docs link to these files for the reasons of its design. Do not move
them.

| File | What it covers |
|---|---|
| [Phase 1: browser test of lazy file loading](findings/phase-1-browser-lazyfs.md) | The published BusyTeX engine in a browser worker. The conclusions are at the top. |
| [Phase 2: custom engine build](findings/phase-2-engine.md) | Our pdfTeX-only engine, built with Nix. |
| [corundum: synchronous XHR over a Tauri custom scheme](findings/corundum-sync-xhr.md) | The test in corundum on Windows and Android. |
| [TeX Live source of the TeX files](findings/texlive-source.md) | Our TeX Live tree is the frozen TeX Live 2025. |
| [Phase 3: TeX resources](findings/phase-3-tex-resources.md) | The index, bundle and archives, and their measurements. |
| [Where the time to the first PDF goes](findings/engine-start-time.md) | The steps of the first compile on the Pixel 9 and the desktop, and the engine against native pdfTeX. For the question of a Rust-side runtime. |
| [Phase 6: the wrapper library](findings/phase-6-library.md) | The library's speed against the spike, rounds of installs, and what we found. |
| [Phase 5: SVG output](findings/phase-5-svg-output.md) | The reference set for corundum's converter, the converter survey, and copied text. |
| [The `loads` records](findings/loads-measurement.md) | The measured packages that each hosted package reads, the runs that do not count, and the cost in the index. |
| [The `loads` records of all packages](findings/loads-full-measurement.md) | The measurement of all 3,996 packages: the records, the runs that do not count, the time and memory, and a package whose runs do not stop. |
| [Rounds and the time to the first PDF](findings/rounds-measurement.md) | The install rounds before and after the measured closures and the scan, the rounds that stay, and a 65 MB font for one symbol. |
| [The cost of formats at the first compile](findings/format-cost-measurement.md) | Per-preamble formats against shared formats, in Node and desktop Chromium, and bogus notes that a shared format changes. |
| [Format built in the app against Node](findings/format-equality.md) | The format of the default `tikz` preamble that the app builds is the same, byte for byte, as the Node format. The test and how to make its pin again. |

## Paths in older findings

The files keep the paths of their date. On 2026-10-20 the code moved to
[lazytex](https://github.com/RandomSpaceship/lazytex):

| Old path | Now |
|---|---|
| `js/` | lazytex `library/` |
| `js/tests/results/` | [`findings/results/library/`](findings/results/library/) |
| `tex/formats/screen_libraries.py` | deleted: lazytex removed shared formats on 2026-10-22 ([findings](findings/format-cost-measurement.md)) |
| `tex/testdocs/format-contents.json` | [`spikes/browser-lazyfs/testdocs/`](../spikes/browser-lazyfs/testdocs/) (the spike's TikZ format) |
| `tex/testdocs/probe-tikz.tex`, `probe-math.tex` | [`spikes/browser-lazyfs/testdocs/`](../spikes/browser-lazyfs/testdocs/) (the spike's tests use them) |
| `tex/tools/measure_rounds.cjs` | deleted (git history has it) |
| `tex/tools/results/` | [`findings/results/rounds/`](findings/results/rounds/) |
| `tex/engine/` | lazytex `engine/` |
| `tex/texlive/` | lazytex `texlive/` |
| `tex/index/` | lazytex `index/` |
| `tex/bundle/` (the tools) | lazytex `bundle/` |
| `tex/archives/` | lazytex `archives/` |
| `tex/release/`, `tex/tests/check_release.py` | lazytex `release/` |
| `tex/tests/` (except `corundum.test.cjs`) | lazytex `tests/` |
| `tex/tools/check_mirror_download.py`, `closure_sizes.py` | lazytex `tools/` |
| `docs/index-format.md`, `docs/*.schema.json` | lazytex `docs/formats.md`, `docs/*.schema.json` |
| `docs/overview.md` | lazytex `docs/design.md`, and this repo's README |
