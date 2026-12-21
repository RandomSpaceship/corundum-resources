# Test documents

| File | Use |
|---|---|
| `minimal.tex` | The smallest TikZ document. It is the baseline for requests and time. |
| `broken.tex` | Fails on purpose (undefined control sequence). Tests that the engine stays usable after an error. |
| `tikz-block.tex` | A `tikz` code block as corundum compiles it: corundum's default `tikz` preamble around a short diagram. corundum owns the preamble; this is a copy. The bundle trace builds a format of this preamble, so the bundle has the files that corundum needs to build it on the device. |
| `control-loop.tex` | The maintainer's diagram: TikZ only. |
| `motor-circuit.tex` | The maintainer's diagram: circuitikz and siunitx. |
| `fm-plots.tex` | The maintainer's diagram: pgfplots. Two blank lines were removed from the axis options (see the comment in the file). |
| `chessboard.tex` | Phase 3: a document whose package and fonts are outside the medium scope (mirror packages). |
| `many-packages.tex` | Step 6: a note that loads 14 packages that are not in the bundle. It measured the install rounds ([`rounds-measurement.md`](../../docs/findings/rounds-measurement.md)). The reference set leaves it out. |
| `copied-text.tex` | Phase 5: text to copy from the PDF, with ligatures, quotes, Greek letters and large math symbols. |


## Formats

corundum builds a format of a document's own preamble on the device, after the
first compile shows its result. The bundle trace and lazytex's
`formats.test.cjs` build a format of each bundle document's own preamble, and
compile the document with it. To keep the files of a preamble in the bundle,
put a document with that preamble in `bundle/bundle-documents.json`.

A format skips the document's preamble line by line, up to
`\begin{document}`. So `\documentclass` and `\begin{document}` must be on
different lines.
