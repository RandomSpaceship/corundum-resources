# Plan: the repo split

Status: decided in part (maintainer, 2026-10-19), not started. One point is
deferred (see the end).

The library, the engine, the full index and the tools move to a generic
repo, **`lazytex`**, under the maintainer's name. The name is like
BusyTeX's, and it tells what is new: lazy loading. quartz-resources keeps
what is specific to quartz: its bundle, its formats and its scopes.

## Order

Do steps 1 to 6 of [`dependency-closures.md`](dependency-closures.md) in
this repo first (done, 2026-10-19). Then split.

## Scopes

- **Scopes stay in layers.** An index file holds only the packages that
  the index files under it do not have (`extends`), as now. A scope that
  is one file with all its packages has no clear advantage.
  - lazytex gives a full scope: one index of all of TeX Live (without the
    excluded collections), with its generated files.
  - quartz-resources gives `medium`: a subset of lazytex's full scope,
    with the packages that quartz uses often.
  - quartz-resources also gives `full-extra`: lazytex's full index without
    the packages of `medium`, with `"extends": "medium"`.
- **Generated files belong to a scope, not to a layer.** `ls-R`,
  `pdftex.map` and `language.dat` change with the set of packages.
  - The scope `[medium, full-extra]` has the same packages as lazytex's
    full scope, so `full-extra` uses lazytex's generated files without
    change.
  - Only `medium` needs its own generated files. Its `ls-R` comes from the
    index. Its `pdftex.map` and `language.dat` need a TeX tree with only
    the packages of `medium`. So lazytex must export its tree builder.
  - Do not use the full files in `medium` (measured 2026-10-19): `ls-R` is
    4.0 MB, not 0.57 MB, and kpathsea then finds files that are not in the
    scope; `pdftex.map` is 5.5 MB, not 0.39 MB, and pdfTeX reads it at
    each compile; `language.dat` names hyphenation patterns that
    `pdflatex.fmt` cannot find in `medium`.
- **Check:** `nix flake check` in quartz-resources makes sure that
  `medium` is a subset of lazytex's full scope, from the same TeX Live
  revision.

## Bundles

Two bundles, in layers. The library preloads a list of bundles, lazytex's
first, as a scope is a list of index files.

- **lazytex's bundle** has the files that documents of all kinds share:
  the parts of the LaTeX kernel, `amsmath`, `standalone`, and similar. It
  also has `pdflatex.fmt`, because lazytex builds the engine, and a format
  must come from the engine that loads it.
- **quartz-resources' bundle** has the files of quartz's diagrams: PGF and
  TikZ, `pgfplots`, `circuitikz`, and the files of the shared TikZ format.

How each bundle gets its files is the method of now
([`tex/bundle/`](../../tex/bundle/)):

1. A list of representative documents and format builds
   (`bundle-documents.json`).
2. A trace (`trace_bundle.cjs`): the engine compiles each document, each
   format build, and each document with each format, in Node, with all
   packages of the scope visible. Each run uses a new engine, and records
   each file that it reads.
3. A pack (`make_bundle.py`): the union of the package files that the runs
   read. Not the inputs of `pdflatex.fmt` (the device never builds it),
   and no generated files (they belong to the scope).

After the split, lazytex's list has general documents (for example
`article` and `standalone` with `amsmath`). quartz-resources' bundle is its
own trace without the files of lazytex's bundle. So it has no file that
lazytex's bundle has, and a check makes sure of this.

In the library: `createTexEngine()` gets a list of bundles (an API change,
at the split). `formatKey()` hashes each bundle. The bundle rule of the
closures and the scan uses the files and packages of all bundles.

## Releases and hosting

- **Each repo hosts repacks of its own list of common packages and of its
  bundle's packages**, so that fewer downloads go to the CTAN mirrors.
  - lazytex hosts the list of [`hosted-packages.md`](hosted-packages.md)
    and the packages of its bundle.
  - quartz-resources hosts the packages of its bundle and its own list
    (now `pgfplots`, `circuitikz`, `tikz-cd` and `siunitx`), where lazytex
    does not host them.
- **`releaseArchive` points to the parent repo where possible.** A package
  that lazytex hosts points to lazytex's release. Only a package that
  quartz-resources hosts and lazytex does not points to the
  quartz-resources release. So `full-extra` keeps the entries of
  lazytex's index without change.
- **A child repo does not host the engine or the library again.** Its
  manifest refers to the files of the parent release, with their SHA-512.
  The parent release attaches the GPL source archives.

## Deferred

- **A `releaseArchive` that points to another repo's release** (maintainer,
  2026-10-19: the maintainer has a view on it; ask before a design). Now
  `releaseArchive.file` is a path in the same release. A quartz-resources
  index refers to lazytex's repacks, so the split needs this form. It also
  depends on how release paths map to GitHub asset names (phase 7).
