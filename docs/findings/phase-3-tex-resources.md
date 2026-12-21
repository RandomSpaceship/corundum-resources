# Phase 3: TeX resources (2026-10-17)

Phase 3 builds the TeX resources in `tex/` from the frozen TeX Live 2025:
two scopes, the file index, the preloaded bundle and the release archives.
`docs/index-format.md` describes the files for corundum (a proposal).

## Scopes and index

`tex/texlive/package-sets.json` defines the scopes. Both leave out the
ConTeXt, LuaTeX and XeTeX collections, and the index leaves out the trees of
other engines (for example `tex/luatex`, `fonts/opentype`).

| | medium | full |
|---|---|---|
| Collections | scheme-medium, latexextra, pictures, bibtexextra | scheme-full |
| Packages | 2,830 | 3,997 |
| Files (size) | 27,298 (477 MB) | 161,329 (2.95 GB) |
| TeX Live archives | 212 MB | 1.29 GB |
| `ls-R` (gzip) | 572 KB (135 KB) | 4.0 MB (575 KB) |
| Index file (gzip) | `index-medium.json`: 2.7 MB (0.58 MB) | `index.json`: 14 MB (1.3 MB) |

The phase 1 tree had 33,075 files. The difference is mostly ConTeXt and the
LuaTeX and XeTeX trees, which pdfTeX cannot use. Every file in the trees is in
a TeX Live package, so the index can give the package of each file. The
largest archives are font packages: in medium `cm-super` (65 MB),
`libertine` (14 MB) and `lm` (12 MB); in the full scope also `junicode`
(81 MB) and `cbfonts` (66 MB).

The trees come from the Nix binary cache (772 MB to download for the full
tree). TeX Live's archives themselves are not in that cache.

## Bundle

`tex/bundle` runs our engine in Node, in the medium scope, on the documents
and format builds of `bundle-documents.json`, and records each file that they
read. The bundle has those files and `pdflatex.fmt`:

- 233 files from 32 packages: 10.2 MB (4.9 MB gzipped). `pdflatex.fmt` is
  3.4 MB of this. Phase 1's "read" bundle was 10 MB (8.4 MB gzipped), with the
  TikZ format in it.
- The shared TikZ format is not in the bundle. corundum owns its contents and
  builds it on the device. The bundle has the files that its two forms read.
- The inputs of the `pdflatex.fmt` build are not in the bundle. They are
  7.7 MB, mostly hyphenation patterns, and the device does not need them.
- With the bundle, the test documents read only generated files lazily:
  `ls-R` and `pdftex.map`, about 0.96 MB. corundum has these files locally.

## Release archives

Terms (renamed 2026-10-19): "hosted packages" were "common packages", and
"mirror packages" were "the long tail".

`tex/archives` packs the archives that a release publishes:

- 35 hosted packages: 5.9 MB. These are the listed packages (`pgfplots`,
  `circuitikz`, `tikz-cd`, `siunitx`) with their dependencies, and every
  package that has a file in the bundle. `amsfonts` is the largest (3.6 MB).
- `medium.tar.xz`: 177 MB, all 27,298 files of the medium layer.

The archives are repacks of the unpacked packages from the Nix binary cache.
The Nix binary cache does not have TeX Live's own archives. To publish them, a
build with an empty Nix store must download them from the volunteer mirrors:
about 212 MB for the medium layer, which includes all hosted packages (1.3 GB
for all packages). We use the repacks to avoid this. A repack is not
byte-identical to TeX Live's archive. Their own SHA-512 values (in the index
and the release manifest) verify our archives. The SHA-512 values from
`texlive.tlpdb` verify downloads from the mirrors.

The release hosts the bundle's packages for this reason: the device downloads a whole
package on its first miss, also when the bundle has most of its files. In the
first test, `chessboard` needed `ifthen.sty` (package `latex`, 260 KB) and
`cmss10.pfb` (package `amsfonts`, 3.6 MB). Both packages are partly in the
bundle. Now they come from the release, not from the mirrors.

The archive build takes about 30 s. `nix build --rebuild` gives identical
output for the index, the bundle trace, the bundle and the archives.

## Package-based lazy loading (Node tests)

`tex/tests/package-source.cjs` acts as corundum's Rust side. On the first read
of a file, it installs the file's package: from the hosted archive (unpacked
with `tar`), or from the tree as a stand-in for a mirror download. The tests
(`nix flake check`, `tex-resources`) show:

- Each bundle document compiles in the medium scope and installs no package.
- `motor-circuit` and `fm-plots` give the same pages when `pgf`, `pgfplots`,
  `circuitikz` and `siunitx` come from their archives.
- `chessboard.tex` (a new test document, not in the medium scope) fails in the
  medium scope. `missingFilesInFullScope()` finds `chessboard.sty` in package
  `chessboard`. In the full scope the document compiles: `chessboard`,
  `chessfss` and `skaknew` (160 KB, Type 1 fonts) come from the mirror; the
  SkakNew font is in the PDF.

## Lazy directory nodes

Registration of 161,115 files took about 2 s in the browser. A new option of
the engine wrapper (`lazyDirectories`, `registerLazyDirectories()` in
`web/engine.js`) sorts the index into a table of directories. It makes the
entries of a directory only when something first looks into it. With `ls-R`,
kpathsea opens files by their full paths, so only those directories are made:
9 directories for the medium documents, 20 with `chessboard` in the full
scope. The Node tests show the same PDFs and the same loaded files as without
the option.

## Browser measurements

`nix run .#tex-browser-test -- --configs scopes --pss`: three cold workers for
each configuration. Each worker preloads the bundle, registers the scope,
compiles `minimal` (cold and warm) and `chessboard`. The medium scope loads
`index-medium.json`, the full scope `index.json`. Medians:

| Configuration | Browser | Index ms | Register ms | Worker start → PDF ms | `minimal` cold / warm ms | `chessboard` ms |
|---|---|---|---|---|---|---|
| medium | Chromium 155 | 19 | 265 | 636 | 269 / 188 | fails (expected) |
| medium, lazy dirs | Chromium 155 | 15 | 15 | 380 | 263 / 183 | fails (expected) |
| full | Chromium 155 | 70 | 2,014 | 2,548 | 375 / 291 | 449 (18 requests) |
| full, lazy dirs | Chromium 155 | 64 | 79 | 632 | 394 / 278 | 451 (18 requests) |
| medium | Firefox | 26 | 311 | 770 | 244 / 195 | fails (expected) |
| medium, lazy dirs | Firefox | 22 | 23 | 411 | 257 / 185 | fails (expected) |
| full | Firefox | 114 | 2,011 | 2,584 | 347 / 282 | 447 (18 requests) |
| full, lazy dirs | Firefox | 123 | 146 | 758 | 385 / 276 | 436 (18 requests) |

Conditions: the WSL development machine, a local Python server, requests to
`localhost` (`results/20261017-125848-chromium.json`,
`results/20261017-125923-firefox.json`). In phase 2, the first PDF came
0.61 s after worker start (the "read" bundle, no lazy directories).

- With lazy directories, start-up no longer depends on the size of the
  scope. The medium scope gives the first PDF in 0.38–0.41 s.
- Each compile in the full scope costs about 100 ms more, also with lazy
  directories: kpathsea reads the 4 MB `ls-R` at the start of each run.
- Memory (PSS of the engine's process, Chromium): about 258 MB in the medium
  scope with `index-medium.json`, 300 MB with `index.json`, and about 460 MB
  in the full scope. The lazy directories did not change the peaks. In Node,
  after garbage collection, they do: the JavaScript heap grows by 15 MB
  instead of 52 MB (medium), and 42 MB instead of 264 MB (full). So the
  browser peaks are probably temporary objects of the index parse. The
  Firefox PSS values changed by up to 350 MB between equal runs, so they are
  not used.

## Pixel 9 (2026-10-17)

The same suite on the maintainer's Pixel 9, in Chrome 155 (the browser, not
Tauri), against the server on the development machine
(`results/20261017-231722-pixel-9.json`). All 24 checks passed. Medians:

| Configuration | Index ms | Register ms | Worker start → PDF ms | `minimal` cold / warm ms | `chessboard` ms |
|---|---|---|---|---|---|
| medium | 129 | 315 | 1,401 | 419 / 237 | fails (expected) |
| medium, lazy dirs | 122 | 33 | 1,121 | 424 / 236 | fails (expected) |
| full | 540 | 2,740 | 4,598 | 824 / 395 | 1,530 |
| full, lazy dirs | 534 | 132 | 2,047 | 848 / 368 | 1,537 |

- The phone is about 2–3 times slower than the desktop. With lazy
  directories, the first PDF comes 1.1 s after worker start in the medium
  scope, and 2.0 s in the full scope.
- Lazy directories save 0.3 s (medium) and 2.6 s (full) at each start.
- The full index costs about 530 ms to fetch and parse on the phone (65 ms on
  the desktop). This is a reason to keep `index-medium.json` as the default,
  and to make the full index smaller if corundum needs it often.
- The requests went over the network to the development machine (about
  45 ms each for `chessboard`), not over Tauri's custom scheme (9–15 ms
  each). So the request times here are not the times in corundum.
- Bundle fetch (10.2 MB): about 300 ms. In corundum the bundle comes from the
  app's own files.

## Download from a TeX Live mirror (2026-10-17)

`tex/tools/check_mirror_download.py` downloads packages from the frozen
release on a historic mirror, as corundum will do for mirror packages. It checks
the SHA-512 against the index, unpacks the archive, and compares the files
with the index and with our tree. The test used `chessboard`, `chessfss` and
`skaknew` from `ftp.math.utah.edu` (194 KB in total):

- All three SHA-512 values match the index.
- Every indexed file is in the archive, with the same bytes as in our tree.
- `skaknew` also has 5 files that the index leaves out (OpenType fonts).
- Each download took 0.6–1.3 s from the development machine (one connection each).

TeX Live's archives store their files relative to `texmf-dist`, with a
`tlpkg/` folder, as `docs/index-format.md` says.

## Format changes after review (2026-10-17)

After review with the maintainer, the formats changed (`docs/index-format.md`).
The measurements above use the earlier formats.

- **Index:** named keys, files grouped by package, paths relative to
  `texmf-dist`, and one file for each scope: `index-medium.json` (1.8 MB,
  0.49 MB gzipped) and `index-full-extra.json` (7.9 MB, 0.84 MB gzipped). The
  earlier `index.json` was 14 MB. JSON Schemas check both files.
- **Hashes:** SHA-512 everywhere. TeX Live gives only SHA-512, so our files
  use it too.
- **Archives:** no separate archive manifest. Each hosted package has a
  `releaseArchive` entry in the index, and the release manifest
  (`manifest.json`) lists every file of the release.
- **Bundle:** one uncompressed tar file (`bundle.tar`, 10.35 MB, 4.9 MB
  gzipped), instead of a blob and a JSON manifest. The tar headers add 180 KB.
- **Generated files:** only the four files that pdfTeX reads (two `ls-R`,
  `pdftex.map`, `language.dat`).
- **Scope switch:** the check also finds a missing TikZ library, and a
  pgfplots library under its other file name. It joins log lines that TeX
  breaks after 79 characters.

Chromium, after the change (`results/20261017-235451-chromium.json`):
worker start to first PDF 0.40 s (medium, lazy directories) and 0.77 s (full,
lazy directories), against 0.38 s and 0.63 s before. The full index is smaller
but takes longer to use: JavaScript makes the file list from objects with
named keys more slowly than from arrays. Phase 6 can build the directory
table directly from the package objects.

## Recommendations

1. **Phase 6 (wrapper):** use lazy directories and `index-medium.json` by
   default. Load `index-full-extra.json` only at the switch to the full scope.
2. **Index size:** the full index (14 MB) costs 65–125 ms to fetch and parse
   and makes the memory peak. A more compact format (for example paths
   grouped by directory) is possible. Do it only if corundum needs the full scope
   often.
3. **Full scope:** keep it for the device after a switch, but expect about
   100 ms more for each compile.
4. **Phase 8:** measure package downloads and unpacking on phones, and the
   memory peaks with real webviews.
