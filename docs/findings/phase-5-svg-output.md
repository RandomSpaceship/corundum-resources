# Phase 5: SVG output (2026-10-18)

## Conclusions

- **corundum converts the PDF to SVG in Rust** (maintainer's decision,
  2026-10-18). This repo builds no converter. It supplies a reference set
  and a comparison tool (`tex/reference/`).
- **hayro-svg is the recommended converter.** It is pure Rust, MIT or
  Apache-2.0, and it forbids unsafe code. In our test (the hayro of Typst
  0.14.2), 6 of 7 documents match the PDF with 0.0 % different pixels in
  Chromium. One hatching pattern has gaps (1.9 % on `motor-circuit`).
- All good converters except hayro have a GPL-family licence (poppler,
  dvisvgm) or the AGPL (MuPDF). corundum is MIT. The GPL tools are only test
  references here, and corundum does not ship them.
- **Glyphs become paths** with hayro. The text in a diagram SVG is not
  selectable. The maintainer accepts this for diagrams.
- **The theme can change the colours at display time.** hayro writes black as
  `#000000` in each `fill` and `stroke`, and it uses no default fill. corundum
  can change this to `currentColor` in inline SVG.
- **corundum must give each inline SVG its own id prefix.** All converters use
  short ids (`g0`, `c0`, `glyph-0-0`), so SVGs on one page use the same ids.
- **Copied text in the PDF:** `pdflatex.fmt` already maps glyphs to Unicode.
  Only the large math symbols need `\input{glyphtounicode-cmex}` (a corundum
  preamble decision, see below).

## The reference set and the comparison tool

`nix build .#tex-reference` makes:

- the engine's PDF of each test document (full scope);
- a 600 dpi page image and the page text from poppler;
- SVGs from `pdftocairo`, from `dvisvgm --pdf --no-fonts` (glyphs as paths)
  and from `dvisvgm --pdf --font-format=woff2` (fonts, selectable text);
- the comparison results of these SVGs (`baseline/`);
- `compare_svg.py`, the comparison tool.

corundum runs `compare_svg.py` on its own SVGs, with uv on Windows. The tool:

1. draws each SVG at the width of the page image, with resvg or Chromium;
2. reduces both images from 600 dpi to 150 dpi, so that each pixel shows the
   true coverage;
3. counts a pixel as different only if no pixel within 1 pixel of it in the
   other image is near in grey (64 of 255);
4. gives the count as a percentage of the painted pixels of the page image.

We changed the method twice during the work:

- Images at 150 dpi gave large false differences. Poppler makes thin lines
  (0.4 pt) thicker and darker, and resvg draws them light grey. At 600 dpi
  these rules have almost no effect.
- Both images must have the same scale from the top left corner. If the
  page is stretched to a whole number of pixels, resvg keeps the proportions
  and moves the drawing.

The check `tex-reference` makes sure that the tool gives a match for a
correct converter. dvisvgm's SVGs with glyphs as paths give 0.0 % in
Chromium on every document.

resvg cannot draw fonts that an SVG embeds. Use Chromium for those SVGs.
resvg also differs from Chromium by up to 8 % on correct SVGs (for example
`fm-plots`), so Chromium is the better renderer for decisions.

## Results

Conditions: NixOS WSL, Chromium 155.0.8059.39, resvg 0.47.0, poppler 26.06.0,
dvisvgm 3.6 with mutool 1.27.2, and Typst 0.14.2 for hayro. The table gives
the different pixels in Chromium, and the gzipped size. `copied-text` was
added to the test documents after these measurements.

| Document | PDF | pdftocairo | dvisvgm, paths | dvisvgm, fonts | hayro (Typst 0.14.2) |
|---|---|---|---|---|---|
| `chessboard` | 26.9 kB | 1.95 % · 11.6 kB | 0.0 % · 13.9 kB | 0.01 % · 6.7 kB | 0.0 % · 27.9 kB |
| `control-loop` | 28.0 kB | 8.09 % · 3.6 kB | 0.0 % · 3.8 kB | 0.21 % · 3.5 kB | 0.0 % · 7.1 kB |
| `fm-plots` | 37.9 kB | 6.74 % · 23.4 kB | 0.0 % · 21.4 kB | 0.0 % · 21.9 kB | 0.0 % · 26.0 kB |
| `minimal` | 9.4 kB | 7.61 % · 1.0 kB | 0.0 % · 1.0 kB | 0.0 % · 1.3 kB | 0.0 % · 1.0 kB |
| `motor-circuit` | 54.1 kB | 8.21 % · 15.7 kB | 0.0 % · 14.8 kB | 0.68 % · 10.9 kB | 1.89 % · 32.2 kB |
| `probe-math` | 82.0 kB | 1.79 % · 9.4 kB | 0.0 % · 11.6 kB | 9.96 % · 9.2 kB | 0.0 % · 18.6 kB |
| `probe-tikz` | 31.3 kB | 5.7 % · 5.3 kB | 0.0 % · 5.8 kB | 0.17 % · 4.9 kB | 0.0 % · 8.1 kB |
| Total (raw) | 270 kB | 294 kB | 210 kB | 123 kB | 410 kB |
| Total (gzip) | | 70 kB | 72 kB | 58 kB | 121 kB |

Notes:

- **pdftocairo:** small offsets at the edges of lines and glyphs. The
  percentage is high on `minimal` because that page has few painted pixels.
- **dvisvgm with fonts:** the only form with selectable text. Its text is
  0.64 to 1.0 similar to poppler's text (the order of the text is different).
  On `probe-math`, the large cmex symbols (sum, parentheses, integral) are in
  the wrong place.
- **hayro:** the circuitikz hatching (a PDF tiling pattern) has gaps, and
  resvg cannot read one of its clip paths. hayro's SVGs are the largest,
  because it writes a transform on each element and indents the lines.
  hayro-svg 0.8.0 (2026-10-04) is newer than the hayro of Typst 0.14.2, so
  the results can be better. A minifier can make the files smaller.
- Time on the desktop: dvisvgm took 60 to 110 ms for each page. Typst with
  hayro took 11 to 13 ms for each complete run. pdftocairo was not timed.

## Survey of PDF to SVG converters for corundum

| Converter | Licence | Language | Glyphs | Result |
|---|---|---|---|---|
| [hayro-svg](https://github.com/LaurenzV/hayro) 0.8.0 | MIT or Apache-2.0 | Rust, no unsafe code | paths | **Recommended.** Typst 0.14 uses it to convert PDF images in its SVG export. Limitations (from its docs): no encrypted PDFs, no blending and isolation, no knockout groups. pdfTeX's TikZ output does not use these. Performance is not yet a focus of the project. |
| poppler (`pdftocairo`, `poppler-rs`) | GPL-2.0 or GPL-3.0 | C++ with cairo | paths | Copyleft, as for MuPDF. C libraries make the Android build hard. A test reference only. |
| dvisvgm | GPL-3.0 | C++ | paths or fonts | Copyleft. It needs DVI from the engine, or mutool for PDF input. A test reference only. |
| MuPDF | AGPL-3.0 | C | paths or text | Rejected while corundum is MIT. |
| pdfium-render (PDFium) | MIT or Apache-2.0, PDFium BSD | Rust and C++ | none | Bitmaps only, so not for diagrams. |
| pdf.js | Apache-2.0 | JavaScript | none | It no longer has an SVG output. It is the viewer for embedded PDFs. |

Things that corundum must test with its converter:

1. The reference set, with `compare_svg.py --renderer chromium`.
2. The build for Android (hayro is pure Rust, so this is expected to work).
3. The time for each page on the Pixel 9.

## Copied text in the PDF

Copied text matters for PDFs that corundum shows or exports, and for
converters that write text. `tex/testdocs/copied-text.tex` has ligatures,
quotes, a dash, Greek letters, and large math symbols. The engine compiled it
in four forms (warm engine, medium scope, Node 24):

| Form | Compile | PDF | Large math symbols |
|---|---|---|---|
| Nothing added | 208 ms | 58,909 B | not correct: the sum is `Pn`, and the parentheses and the integral are not there |
| `\input{glyphtounicode}` | 211 ms | 58,909 B | the same: the format already has it |
| `+ \input{glyphtounicode-cmex}` | 215 ms | 59,567 B | correct |
| `\DocumentMetadata{}` | 1,127 ms | 106,386 B | correct, but slow and large |

- For pdfTeX 1.40.22 and later, LaTeX reads `glyphtounicode.tex` when it
  makes the format, and sets `\pdfgentounicode=1`. So `pdflatex.fmt` already
  maps the normal glyphs. Ligatures, quotes, dashes, Greek letters and normal
  math are correct with no change.
- `glyphtounicode-cmex.tex` (package `latex-lab`, 6 KB, in the medium scope)
  adds the large symbols. It adds a Unicode variation selector (U+FE01 to
  U+FE04) after each large symbol, to show its size. The copied text then
  has an invisible character after the symbol.
- It does not change the page (the test compares the page images).

**Recommendation for corundum:** put `\input{glyphtounicode-cmex}` in the
`tikz` block's preamble, so that it is also in the shared format and in the
personal formats. Do not change `pdflatex.fmt`: it stays LaTeX's standard
format.

## Not done

- No test of hayro-svg 0.8.0 itself, because Rust work is in corundum. The
  results above come from the older hayro in Typst 0.14.2.
- Embedded PDFs (pdf.js, annotations, page changes) are corundum's work.
