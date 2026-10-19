# tex: the LaTeX engine and the TeX resources

This directory builds what a release of the LaTeX/TikZ engine contains. Each
subdirectory has a `default.nix`, and `flake.nix` connects them.
[`docs/index-format.md`](../docs/index-format.md) describes the output files
for quartz. [`docs/findings.md`](../docs/findings.md) has the measurements
(phases 2 and 3).

| Directory | Flake output | What it builds |
|---|---|---|
| [`engine/`](engine/) | `engine` | The pdfTeX-only BusyTeX engine (`busytex.js`, `busytex.wasm`), from BusyTeX's scripts and TeX Live 2026.1 source (phase 2). |
| [`texlive/`](texlive/) | `texlive-medium`, `texlive-full` | The two scopes, as TeX trees from nixpkgs' frozen TeX Live 2025. [`package-sets.json`](texlive/package-sets.json) defines them. |
| [`index/`](index/) | `tex-index` | `index-medium.json` and `index-full-extra.json`: each package with its revision, SHA-512 and files. Also the generated files of each scope (`ls-R`, `pdftex.map`, `language.dat`). |
| [`index/`](index/) (`loads.nix`) | `tex-index-loads` | `measure_loads.cjs`: the `loads` records of the hosted packages. It compiles one small document for each entry file in the full scope, and records the packages that the run reads. `stats.json` lists the runs that did not count. |
| [`bundle/`](bundle/) | `tex-bundle`, `tex-bundle-trace` | The preloaded bundle (`bundle.tar`): the files that the documents of [`bundle-documents.json`](bundle/bundle-documents.json) read, plus `pdflatex.fmt`. |
| [`archives/`](archives/) | `tex-archives` | The package archives of a release: the hosted packages, and `medium.tar.xz` for offline use. |
| [`release/`](release/) | `tex-release`, app `tex-release-assemble` | All files of a release, with `manifest.json`. It adds the `releaseArchive` entries (GitHub asset URLs with the release's tag) and the `loads` records to the index files. The app does the same with a real tag, for the release workflow. |
| [`tests/`](tests/) | `tex-site`, checks `tex-resources` and `tex-release` | The site that the tests and the browser page use, the Node tests (resources, installs, formats), and `check_release.py` (schemas, hashes, archive contents). |
| [`formats/`](formats/) | app `tex-screen-libraries`, check `tex-format-contents` | `screen_libraries.py`: finds TikZ libraries and packages that change documents that do not load them, with native pdfLaTeX. The check screens the contents of [`testdocs/format-contents.json`](testdocs/format-contents.json). |
| [`reference/`](reference/) | `tex-reference`, check `tex-reference` | The reference set for quartz's PDF to SVG converter (phase 5): the engine's PDFs, page images, text, SVGs from `pdftocairo` and `dvisvgm`, and `compare_svg.py`. |
| [`testdocs/`](testdocs/) | | The test documents, shared with the spike. |
| [`tools/`](tools/) | | `check_mirror_download.py`: a manual test of real downloads from a TeX Live mirror. `closure_sizes.py`: what candidate packages add to the hosted packages. `measure_rounds.cjs`: the install rounds and the time to the first PDF (results in `tools/results/`). |

## How the pieces fit together

```
nixpkgs TeX Live 2025 ── texlive/ ── medium tree ──┐
(frozen, from the        (package-sets.json)        ├── index/ ── index-medium.json, index-full-extra.json, generated/
 Nix binary cache)                  full tree ──────┘      │
                                                           ├── bundle/ ── bundle.tar
engine/ ── busytex.js, busytex.wasm ───────────────────────┘    (engine runs the documents in Node)
                                                                 │
index/ + bundle/ + full tree ── archives/ ── hosted/*.tar.xz, medium.tar.xz
                                                                 │
engine/ + index/ + archives/ + full tree ── index/loads.nix ── loads.json
                                                                 │
engine/ + bundle/ + index/ + loads + archives/ ── release/ ── all release files + manifest.json
```

## Common tasks

- **Change the scopes or the hosted packages:** edit
  `texlive/package-sets.json`. `nix flake check` then rebuilds and tests
  everything.
- **Add a document to the bundle:** put it in
  [`testdocs/`](testdocs/) and add its name to
  `bundle/bundle-documents.json`.
- **Run the tests by hand:** `TEX_SITE=$(nix build --print-out-paths .#tex-site)
  TEX_JS=$(nix build --print-out-paths .#tex-js)/core.cjs
  node --test tex/tests/resources.test.cjs` (needs `pdftoppm`, `tar` and `xz`).
- **Check an SVG converter:** `nix build .#tex-reference`, write
  `<document>.svg` for each PDF in `result/pdf/` into a folder, then
  `uv run result/compare_svg.py --reference result --svgs FOLDER --renderer chromium --renderer-path CHROME`.
  Use `--renderer resvg` for SVGs without embedded fonts.
- **Measure in a browser:** `nix run .#tex-browser-test -- --configs scopes --pss`,
  or `nix run .#tex-serve` and open the page.

The tests, the bundle trace and the reference set use the wrapper library
([`js/`](../js/)). The spike keeps its own
[`web/engine.js`](../spikes/browser-lazyfs/web/engine.js) for its
measurements.
