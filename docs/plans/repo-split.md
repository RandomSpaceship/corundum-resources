# Plan: the repo split

Status: done (2026-10-20). lazytex is at
<https://github.com/RandomSpaceship/lazytex>, and this repo builds its
release with lazytex's functions ([`tex/default.nix`](../../tex/default.nix)).
Still open: lazytex publishes no release yet, so this repo's flake builds
lazytex's release from the flake input. When lazytex publishes one, fetch it
instead, pinned by its tag and the SHA-512 of its index (see "How a child
repo gets the parent's entries"). This file keeps the decisions and their
reasons. lazytex's [`docs/child-repos.md`](https://github.com/RandomSpaceship/lazytex/blob/main/docs/child-repos.md)
describes the result.

The library, the engine, the full index and the tools move to a generic
repo, **`lazytex`**, under the maintainer's name. The name is like
BusyTeX's, and it tells what is new: lazy loading. corundum-resources keeps
what is specific to corundum: its bundle, its formats and its scopes.

## Order

Do steps 1 to 6 of [`dependency-closures.md`](dependency-closures.md) in
this repo first (done, 2026-10-19). Then split.

## Scopes

- **Scopes stay in layers.** An index file holds only the packages that
  the index files under it do not have (`extends`), as now. A scope that
  is one file with all its packages has no clear advantage.
  - lazytex gives a full scope: one index of all of TeX Live (without the
    excluded collections), with its generated files.
  - corundum-resources gives `medium`: a subset of lazytex's full scope,
    with the packages that corundum uses often.
  - corundum-resources also gives `full-extra`: lazytex's full index without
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
- **Check:** `nix flake check` in corundum-resources makes sure that
  `medium` is a subset of lazytex's full scope, from the same TeX Live
  revision.

## Bundles

Two bundles, in layers. The library preloads a list of bundles, lazytex's
first, as a scope is a list of index files.

- **lazytex's bundle** has the files that documents of all kinds share:
  the parts of the LaTeX kernel, `amsmath`, `standalone`, and similar. It
  also has `pdflatex.fmt`, because lazytex builds the engine, and a format
  must come from the engine that loads it.
- **corundum-resources' bundle** has the files of corundum's diagrams: PGF and
  TikZ, `pgfplots`, `circuitikz`, and the files of the shared TikZ format.
  (2026-10-22: lazytex removed shared formats. The bundle now has the files
  of a format of each bundle document's own preamble.)

How each bundle gets its files is the method of now
(lazytex's `bundle/`):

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
`article` and `standalone` with `amsmath`). corundum-resources' bundle is its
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
  - corundum-resources hosts the packages of its bundle and its own list
    (now `pgfplots`, `circuitikz`, `tikz-cd` and `siunitx`), where lazytex
    does not host them.
- **`releaseArchive` points to the parent repo where possible.** A package
  that lazytex hosts points to lazytex's release. Only a package that
  corundum-resources hosts and lazytex does not points to the
  corundum-resources release.
- **A child repo does not host the engine or the library again.** Its
  manifest refers to the files of the parent release, with their SHA-512.
  The parent release attaches the GPL source archives.

### The URL of a release archive (built 2026-10-19)

- **`releaseArchive.url` is an absolute URL**, for the repo's own packages
  too, in place of `releaseArchive.file`. So corundum has one rule: download
  the URL and verify the SHA-512.
- **The URL is known before the upload.** A GitHub release asset is at
  `https://github.com/<owner>/<repo>/releases/download/<tag>/<asset name>`.
  The asset name of a package archive is its file name (assets cannot be in
  folders). Only the characters `A-Z a-z 0-9 . _ -` are permitted, because
  GitHub changes other characters.
- **The tag comes into the files after the Nix build.** A flake build does
  not see git tags. `nix build .#tex-release` uses the tag `development`,
  which is never published, so the tests and local builds need no tag. The
  release workflow runs `nix run .#tex-release-assemble -- TAG OUT`: the same
  `make_release.py`, outside the sandbox, with the tag of the workflow. It
  then runs the release check. The pipeline uses tools that Nix builds, but
  it is not a Nix build itself.
- **The release check** makes sure that each URL names the release's tag and
  an archive of the release, and that no two archives have one asset name.

### How a child repo gets the parent's entries

- **A child fetches the parent's full built index from the published
  release, and narrows it for its scopes.** It copies each package entry
  without change, `releaseArchive` included. It does not build the parent's
  archives again. They would probably be byte-identical (`make_archives.py`
  sorts the entries and fixes the times, the owners and the xz settings), but
  only with the same pins: another xz or another TeX Live build gives other
  SHA-512 values, and only a device would see the fault.
- **The child's flake pins the parent release**: its tag, and the SHA-512 of
  the index, in a fixed-output fetch. A change to a new parent release is
  then a deliberate change (maintainer, 2026-10-19: in the flake for now).
- **Checks in the child** (`nix flake check`): the fetched index is from the
  same TeX Live revision as the child's tree, the copied entries are the same
  as the parent's, and the child's own asset names are all different.
- **Immutable releases.** A tag can move, and an asset can be deleted or
  uploaded again. The SHA-512 check finds this, but corundum then fails. So
  turn on GitHub's immutable releases in both repos.
