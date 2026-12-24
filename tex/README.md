# tex: corundum's TeX resources

This directory builds corundum's scopes, bundle and release with the functions
of lazytex's flake (`lazytex.lib.<system>`). lazytex's
[`docs/child-repos.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/child-repos.md)
explains each function. [`default.nix`](default.nix) connects the steps, and
`flake.nix` gives them as outputs.

| Path | Flake output | What it is |
|---|---|---|
| [`scopes.json`](scopes.json) | `texlive-medium` | The `medium` scope (a TeX tree of a scheme and some collections), the name of the rest (`full-extra`), and corundum's own hosted packages (none: lazytex hosts corundum's common packages). |
| [`default.nix`](default.nix) | `tex-index`, `tex-bundle-trace`, `tex-bundle`, `tex-archives`, `tex-loads`, `tex-release`, `tex-site`, app `tex-release-assemble`, check `tex-release` | The steps: narrow lazytex's full index, trace and pack the bundle, make the archives, measure their `loads` records, make the release, and check it against lazytex's release. `tex-site` serves both releases in one directory, with the full tree as a stand-in for installed packages. |
| [`bundle/bundle-documents.json`](bundle/bundle-documents.json) | | The documents that define `bundle-corundum.tar`. The trace also builds a format of each document's own preamble. |
| [`tests/`](tests/) | check `tex-resources` | `corundum.test.cjs`: each bundle document compiles in `medium` with no installs. It also runs lazytex's `formats.test.cjs`: each bundle document with a format of its own preamble. `format-equality.test.cjs` (also check `tex-format-equality`): the Node format of corundum's default `tikz` preamble is the same as the format that the app built (`format-pin.json`; `nix run .#format-pin` makes the pin again). |
| [`reference/`](reference/) | `tex-reference`, check `tex-reference` | Phase 5: the engine's PDFs, page images, text, SVGs from `pdftocairo` and `dvisvgm`, and `compare_svg.py`. |
| [`testdocs/`](testdocs/) | | The test documents, shared with the spike. |

## Common tasks

- **Change the medium scope:** edit `scopes.json`. `nix flake check` then
  builds and tests everything again.
- **Add a document to the bundle:** put it in [`testdocs/`](testdocs/), and
  add its name to `bundle/bundle-documents.json`.
- **Change lazytex's version:** `nix flake update lazytex`, then
  `nix flake check`.
- **Check an SVG converter:** `nix build .#tex-reference`, write
  `<document>.svg` for each PDF in `result/pdf/` into a folder, then
  `uv run result/compare_svg.py --reference result --svgs FOLDER --renderer chromium --renderer-path CHROME`.
  Use `--renderer resvg` for SVGs without embedded fonts.
