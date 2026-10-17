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
| [`index/`](index/) | `tex-index` | `index.json` and `index-medium.json`: each file with its size and package, each package with its SHA-512 and layer. Also the generated files of each scope (`ls-R`, `texmf-var`). |
| [`bundle/`](bundle/) | `tex-bundle`, `tex-bundle-trace` | The preloaded bundle: the files that the documents of [`bundle-documents.json`](bundle/bundle-documents.json) read, plus `pdflatex.fmt`. |
| [`archives/`](archives/) | `tex-archives` | The package archives of a release: the common packages, and `medium.tar.xz` for offline use. |
| [`tests/`](tests/) | `tex-site`, check `tex-resources` | The site that the tests and the browser page use, and the Node tests. |

## How the pieces fit together

```
nixpkgs TeX Live 2025 ── texlive/ ── medium tree ──┐
(frozen, from the        (package-sets.json)        ├── index/ ── index.json, index-medium.json, generated/
 Nix binary cache)                  full tree ──────┘      │
                                                           ├── bundle/ ── bundle.bin + bundle.json
engine/ ── busytex.js, busytex.wasm ───────────────────────┘    (engine runs the documents in Node)
                                                                 │
index/ + bundle/ + full tree ── archives/ ── common/*.tar.xz, medium.tar.xz, manifest.json
```

## Common tasks

- **Change the scopes or the common packages:** edit
  `texlive/package-sets.json`. `nix flake check` then rebuilds and tests
  everything.
- **Add a document to the bundle:** put it in
  `spikes/browser-lazyfs/testdocs/` and add its name to
  `bundle/bundle-documents.json`.
- **Run the tests by hand:** `TEX_SITE=$(nix build --print-out-paths .#tex-site)
  node --test tex/tests/resources.test.cjs` (needs `pdftoppm`, `tar` and `xz`).
- **Measure in a browser:** `nix run .#tex-browser-test -- --configs scopes --pss`,
  or `nix run .#tex-serve` and open the page.

The engine wrapper is still the spike's
[`web/engine.js`](../spikes/browser-lazyfs/web/engine.js). Phase 6 moves it to
`js/`.
