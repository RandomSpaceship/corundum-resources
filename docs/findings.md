# Findings

This page lists the measurements and conclusions. Each phase or test has its
own file in [`findings/`](findings/). Each file tells what was measured, and
how. Raw results are in
[`spikes/browser-lazyfs/results/`](../spikes/browser-lazyfs/results/) and
[`quartz-sync-xhr/`](quartz-sync-xhr/).

| File | What it covers |
|---|---|
| [Phase 1: browser test of lazy file loading](findings/phase-1-browser-lazyfs.md) | The published BusyTeX engine in a browser worker. The conclusions are at the top. |
| [Phase 2: custom engine build](findings/phase-2-engine.md) | Our pdfTeX-only engine, built with Nix. |
| [quartz: synchronous XHR over a Tauri custom scheme](findings/quartz-sync-xhr.md) | The test in quartz on Windows and Android. |
| [TeX Live source of the TeX files](findings/texlive-source.md) | Our TeX Live tree is the frozen TeX Live 2025. |
| [Phase 3: TeX resources](findings/phase-3-tex-resources.md) | The index, bundle and archives, and their measurements. |
| [Where the time to the first PDF goes](findings/engine-start-time.md) | The steps of the first compile on the Pixel 9 and the desktop, and the engine against native pdfTeX. For the question of a Rust-side runtime. |
| [Phase 6: the wrapper library](findings/phase-6-library.md) | The library's speed against the spike, rounds of installs, and what we found. |
| [Phase 5: SVG output](findings/phase-5-svg-output.md) | The reference set for quartz's converter, the converter survey, and copied text. |
| [The `loads` records](findings/loads-measurement.md) | The measured packages that each hosted package reads, the runs that do not count, and the cost in the index. |
| [Rounds and the time to the first PDF](findings/rounds-measurement.md) | The install rounds before and after the measured closures and the scan, the rounds that stay, and a 65 MB font for one symbol. |

The formats of the release files are in
[`index-format.md`](index-format.md).
