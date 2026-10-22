# The `loads` records of the hosted packages

Date: 2026-10-19. Step 1 of
[`plans/dependency-closures.md`](../plans/dependency-closures.md). The
format is in [`docs/formats.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/formats.md) (lazytex) ("Measured loads").

## Summary

- 34 of the 35 hosted packages have a `loads` record. 43 entry files have
  their own record.
- 293 of 314 runs count. The other 21 runs are obsolete files, LuaTeX-only
  libraries, and files that need other files first.
- `atveryend` has no record. LaTeX loads its own file for
  `\usepackage{atveryend}`, so no run reads the package's file. The library
  uses `depends` for it.
- The records add 7.4 KB to `index-medium.json` (1.8 KB gzipped, 0.4 %).
  `index-full-extra.json` does not change, because all hosted packages are
  in medium.
- The measurement takes 31 s with 16 workers (240 s of compile time).
- The scope table reads both forms of a file entry with no measurable cost.

## Conditions

- The release engine (pdfTeX 1.40.29, from TeX Live 2026.1 source) and the
  frozen TeX Live 2025 tree, in the full scope with all packages installed.
  Each run has a new engine and `pdflatex.fmt`, and no bundle, so each run
  reads all its files.
- Node 24.21.0 on the dev machine (NixOS WSL, 16 threads).
- The packages are the hosted packages of `archives.json`: the "hosted" list
  of `tex/texlive/package-sets.json` (`pgfplots`, `circuitikz`, `tikz-cd`,
  `siunitx`), their dependencies, and the packages of the bundle. **This list
  will change** ([`plans/hosted-packages.md`](../plans/hosted-packages.md)).
  The measurement follows it without changes.
- `stats.json` of `nix build .#tex-index-loads` has the counts and each run
  that did not count, with its reason.

## Results

| | Count |
|---|---|
| Hosted packages | 35 |
| Packages with a record | 34 |
| Packages with no entry files (empty record) | 8: `cm`, `fontname`, `graphics-cfg`, `graphics-def`, `kpathsea`, `l3backend`, `latexconfig`, `mylatexformat` |
| Entry files (runs) | 314 |
| Runs that count | 293 |
| Entry files with their own record | 43 (16 in `latex`, 10 in `pgf`, 5 in `pgfplots`) |

The runs that do not count:

| Files | Reason |
|---|---|
| `article.sty`, `book.sty`, `letter.sty`, `report.sty`, `slides.sty` (`latex`) | LaTeX 2.09 stubs: "Two \LoadClass commands". |
| `amstex.sty` (`amsmath`) | Obsolete. It stops with an error. |
| 2 `graphdrawing` libraries (`pgf`) | Need LuaTeX. |
| 9 files in `pgf/compatibility`, `pgf/doc`, `pgfsys.sty`, `xxcolor.sty` (`pgf`) | Old interfaces or internal files. They need other files first. |
| 2 `clickable` libraries (`pgfplots`) | Need `insdljs.sty` (Acrobat JavaScript). |
| `pgfregressiontest.sty` (`pgfplots`) | Needs `\tikzexternalize`. |
| `atveryend.sty` (`atveryend`) | The run did not read the file (see above). |

A file that does not count gets no record of its own. A miss on it uses its
package's record.

### What the records show

- Most records include `amsfonts` and `kpathsea`. The test document typesets
  one character (`cmr10.pfb` is in `amsfonts`), and kpathsea reads
  `texmf.cnf`. The plan keeps such packages in the records. The library
  removes the installed packages.
- The entry files of a package can differ by a lot. For example, `pgfplots`'s
  `bugtracker.sty` reads 32 packages (with `hyperref` and `listings`), and
  `pgfplots.sty` reads 11.
- Two packages have a tie between their entry files: `siunitx`
  (`siunitx.sty` and `siunitx-v2.sty`), and `standalone` (`.cls` and
  `.sty`). On a tie, the set of the main file (`<name>.sty`) is the
  package's record.

## The cost of the two forms of a file entry

`buildScopeTable()` checks the type of each file entry. Time in Node for the
full scope (161,329 files), median of 15 runs, two rounds:

| Library | Index | Median |
|---|---|---|
| Before | without records | 74 ms, 52 ms |
| After | with records | 50 ms, 47 ms |

The difference is in the noise. Not measured in a browser or on the Pixel 9.
