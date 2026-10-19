# Plan: the hosted package list

Status: decided (maintainer, 2026-10-19), not applied yet.
`tex/texlive/package-sets.json` still has the old list of 4 packages.

A repo split is planned: the library, the engine, the full index and the
tools move to a generic repo, `lazytex`, and quartz-resources keeps the
quartz-specific bundle and formats
([`dependency-closures.md`](dependency-closures.md), "Not decided here").
The list below is for lazytex. Apply it there, or here before the split.
lazytex also hosts the packages of its own bundle. quartz-resources hosts
the packages of its bundle and its own list, where lazytex does not host
them.

Packages can come into the list or go out of it later. That is a small
change, so no count of real package use is planned.

## Criteria

- Full documents and figures use the package often.
- pdfTeX can use it (no LuaTeX or XeTeX).
- Its archive is small. Big packages stay mirror packages.

## The list

The "hosted" list in `tex/texlive/package-sets.json`. The build adds the
dependencies and the packages of the bundle.

```json
"hosted": [
  "geometry", "hyperref", "graphics", "tools", "booktabs", "multirow",
  "enumitem", "caption", "float", "fancyhdr", "titlesec", "parskip", "url",
  "microtype",
  "amsmath", "amsfonts", "amscls", "mathtools", "physics", "cancel",
  "braket", "siunitx", "mhchem", "chemfig",
  "lm", "babel", "babel-english",
  "listings", "algorithmicx", "algorithms", "algorithm2e",
  "pgf", "pgfplots", "circuitikz", "tikz-cd", "tikz-3dplot", "forest",
  "tcolorbox"
]
```

The release already hosts `pgfplots`, `circuitikz`, `tikz-cd` and
`siunitx` (the list). It also hosts `pgf`, `graphics`, `tools`, `amsmath`,
`amsfonts` and `mathtools` (bundle packages or dependencies). Keep them in
the list, so that the list does not depend on the bundle.

## Sizes

Measured 2026-10-19 with `tex/tools/closure_sizes.py` (its docstring has the
command), on the index of TeX Live 2025 (r78234). "Adds" is the size of the TeX Live
archives of the packages that the closure adds to the 35 packages that the
release hosts now. A repack is the same size or smaller.

| Package | Adds (MB) |
|---|---|
| `lm` | 11.94 (9.48 as a repack) |
| `mhchem` | 0.40 |
| `forest` | 0.27 |
| `babel` | 0.24 |
| `tcolorbox` | 0.24 |
| `hyperref` | 0.21 |
| `listings` | 0.15 |
| `babel-english` | 0.08 |
| `caption`, `microtype` | 0.06 each |
| `amscls`, `chemfig`, `algorithm2e`, `titlesec`, `geometry`, `enumitem`, `fancyhdr`, `url`, `physics`, `tikz-3dplot`, `algorithmicx` | 0.01 to 0.03 each |
| All other packages of the list | 0.00 (hosted now, or very small) |

Totals:

- Now: 35 hosted packages, 6.0 MB of archives.
- With the list: 89 packages, 19.7 MB of archives.
- Without `lm`, the list adds 1.7 MB. With `lm`, it adds 13.6 MB.

The closures use the `depend` entries of TeX Live. These entries are not
complete, so the real loads can be larger. A measured closure (compile
`\usepackage{X}` and record the files that it reads) gives better data.

## `lm`

`lm` (Latin Modern) is the only large package (9.48 MB as a repack). The
list includes it all the same, because full documents often use
`\usepackage[T1]{fontenc}` with `lmodern`. Without `lm`, these documents
need a mirror download.

## Not in the list, and why

| Package | Reason |
|---|---|
| `fontspec`, `unicode-math`, `tikz-feynman` | They need LuaTeX or XeTeX. |
| `biblatex` | It needs biber. The engine does not have biber. |
| `natbib` | Small, but it is not useful without a BibTeX binary. Add it when the engine has BibTeX. |
| `cm-super` | 65 MB. Documents that use T1 without `lmodern` load it. |
| `minted` | It needs shell escape and Python. |

## Related

[`dependency-closures.md`](dependency-closures.md): measured closures for
the packages of this list, and the scan before a compile.
