# Test documents

| File | Use |
|---|---|
| `minimal.tex` | The smallest TikZ document. It is the baseline for requests and time. |
| `broken.tex` | Fails on purpose (undefined control sequence). Tests that the engine stays usable after an error. |
| `control-loop.tex` | The maintainer's diagram: TikZ only. |
| `motor-circuit.tex` | The maintainer's diagram: circuitikz and siunitx. |
| `fm-plots.tex` | The maintainer's diagram: pgfplots. Two blank lines were removed from the axis options (see the comment in the file). |
| `probe-tikz.tex` | Probe page: ordinary TikZ that loads no TikZ libraries. |
| `probe-math.tex` | Probe page: math that needs no extra package. |
| `chessboard.tex` | Phase 3: a document whose package and fonts are outside the medium scope (mirror packages). |
| `many-packages.tex` | Step 6: a note that loads 14 packages that are not in the bundle. It measures the install rounds (`tex/tools/measure_rounds.cjs`). The reference set leaves it out. |
| `copied-text.tex` | Phase 5: text to copy from the PDF, with ligatures, quotes, Greek letters and large math symbols. |
| `format-contents.json` | The contents of the shared TikZ format: packages and TikZ libraries. quartz owns this list; this file is a copy for the tests here. |

## The shared format's contents

`format-contents.json` is the one place to change what the shared format holds.
`formatSource()` makes the format sources from it: the library's copy
(`js/src/formats.ts`) for the bundle trace and the tests in `tex/` and `js/`,
and the spike's copy (`spikes/browser-lazyfs/web/engine.js`) for the spike's
checks and page. The two copies must give the same sources.

A library or package can go into the shared format only if it does not change
documents that do not load it. To check a list:

1. Edit `format-contents.json`.
2. Run `nix flake check`. The `tex-format-contents` check compiles the probe
   pages and `minimal.tex` with native pdfLaTeX, with and without each entry,
   and fails if a page changes. The Node tests (`tex/tests/formats.test.cjs`)
   build the format with the release engine, and compile the probe pages and
   the maintainer's documents with it.
3. To screen other candidates, run `nix run .#tex-screen-libraries`.

`arrows.meta` and `bending` are left out because they change the default
arrow tips. Documents that use them load them, which takes a few milliseconds.

## Documents for the preamble format

The preamble format holds a complete preamble. When a document is compiled
with it, TeX skips the document's lines up to `\endofdump`. The tests and the
page make this form of a document (`toPreambleForm()`, in both copies):

1. A comment line.
2. The line `\endofdump`.
3. The document without its `\documentclass` line. Its other preamble lines
   still run, so packages that are not in the format still load.

This is the form quartz would make for a `tikz` block, where quartz writes the
preamble.
