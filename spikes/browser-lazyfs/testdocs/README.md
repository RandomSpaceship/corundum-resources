# Test documents

| File | Use |
|---|---|
| `minimal.tex` | The smallest TikZ document. It is the baseline for requests and time. |
| `broken.tex` | Fails on purpose (undefined control sequence). Tests that the engine stays usable after an error. |
| `control-loop.tex` | The maintainer's diagram: TikZ only. |
| `motor-circuit.tex` | The maintainer's diagram: circuitikz and siunitx. |
| `fm-plots.tex` | The maintainer's diagram: pgfplots. Two blank lines were removed from the axis options (see the comment in the file). |
| `format-tikz-package.tex` | Source of the "package" TikZ format. |
| `format-tikz-preamble.tex` | Source of the "preamble" TikZ format (mylatexformat). |

## Documents for the preamble format

The preamble format holds a complete preamble. When a document is compiled
with it, TeX skips the document's lines up to `\endofdump`. The tests and the
page make this form of a document:

1. A comment line.
2. The line `\endofdump`.
3. The document without its `\documentclass` line. Its other preamble lines
   still run, so packages that are not in the format still load.

This is the form quartz would make for a `tikz` block, where quartz writes the
preamble.
