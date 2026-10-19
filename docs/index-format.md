# TeX resources: release, index and archive formats

Status: agreed with the maintainer on 2026-10-17 (named keys, two index files,
SHA-512 everywhere, the bundle as a tar). The `loads` records were added on
2026-10-19 ([`plans/dependency-closures.md`](plans/dependency-closures.md)).
On 2026-10-19, `releaseArchive.file` (a path in the release) became
`releaseArchive.url` (an absolute URL, [`plans/repo-split.md`](plans/repo-split.md)). The
format names became `lazytex-index` and `lazytex-release` (they were
`quartz-tex-index` and `quartz-tex-release`), because the formats move to
lazytex. Both changes keep `"version": 1`: nothing was published before them.
quartz reads these files, so changes need agreement. `tex/release` writes them. JSON Schemas:
[`index.schema.json`](index.schema.json) and
[`release-manifest.schema.json`](release-manifest.schema.json). The flake
check `tex-release` checks each build against them.

## Overview

A release of the TeX resources contains these files. They all come from one
build. The TeX files come from the frozen TeX Live 2025 (`tlnet-final`,
database revision 78234).

| Path in the release | Use |
|---|---|
| `manifest.json` | Every other file, with its size and SHA-512, and the upstream versions. |
| `busytex/busytex.js`, `busytex/busytex.wasm` | The engine. |
| `bundle.tar` | The preloaded bundle. It includes `pdflatex.fmt`. |
| `index/index-medium.json` | The index of the medium scope. The engine loads it by default. |
| `index/index-full-extra.json` | The packages that the full scope adds. The library loads it only when quartz asks (`findScope()`, or the full scope). |
| `index/generated/<scope>/<tree>/<path>` | The generated files of each index file (`ls-R`, `pdftex.map`, `language.dat`). |
| `archives/hosted/<package>.r<revision>.tar.xz` | Archives of the hosted packages. |
| `archives/medium.tar.xz` | All files of the medium packages, for offline use. |
| `js/client.js`, `js/worker.js`, `js/types/` | The wrapper library: the API for quartz, the engine's worker, and the TypeScript declarations. See [`js/README.md`](../js/README.md). |

quartz ships (or downloads once) the engine, the bundle, the index files and
the generated files. It downloads a TeX package when a compile result asks
for it (`needs`, see below), never during a compile.

GitHub release assets cannot be in folders. The asset name of a package
archive is its file name, for example `pgf.r78116.tar.xz`, so that the
`releaseArchive` URLs are known before the upload. Phase 7 decides the asset
names of the other files.

The release name in `manifest.json` is the git tag of the GitHub release.
The Nix build (`nix build .#tex-release`) uses the tag `development`, which
is never published. The release workflow assembles the files again with the
real tag: `nix run .#tex-release-assemble -- TAG OUT`. This step also runs the
release check.

## Terms

| Term | Meaning |
|---|---|
| Package | A TeX Live package, for example `pgfplots`. TeX Live distributes each package as one archive (`.tar.xz`). |
| Scope | The set of files that the engine can see. `medium` (the default): the packages of `index-medium.json`. `full`: the packages of both index files. |
| Tree | A folder of TeX files in the engine's file system: `texmf-dist` (the packages) or `texmf-var` (generated files). |
| Generated file | A file that is in no package and that differs between the scopes: `ls-R` (kpathsea's file list), `pdftex.map` and `language.dat`. |
| Hosted package | A package that the release hosts as its own archive: the packages in the "hosted" list of `tex/texlive/package-sets.json` with their dependencies, and every package that has a file in the bundle. |
| Mirror package | A package that the release does not host. quartz downloads TeX Live's archive of it from a TeX Live mirror. |

All hashes are SHA-512, as 128 lowercase hex digits.

## Index files

`index-medium.json`:

```json
{
  "format": "lazytex-index",
  "version": 1,
  "scope": "medium",
  "texlive": { "year": 2025, "revision": 78234, "frozen": true },
  "trees": { "texmf-dist": "/texlive/texmf-dist", "texmf-var": "/texlive/texmf-var" },
  "packages": {
    "pgf": {
      "revision": 78116,
      "archiveBytes": 718196,
      "sha512": "872356a5…",
      "releaseArchive": { "url": "https://github.com/RandomSpaceship/quartz-resources/releases/download/tex-2025.1/pgf.r78116.tar.xz", "bytes": 714116, "sha512": "…" },
      "depends": ["atveryend", "fp", "graphics", "pdftexcmds", "xcolor"],
      "loads": ["amsfonts", "epstopdf-pkg", "graphics", "graphics-cfg", "graphics-def", "kpathsea", "l3backend", "latex", "latexconfig", "xcolor"],
      "files": {
        "tex/latex/pgf/basiclayer/pgf.sty": 1090,
        "tex/latex/pgf/utilities/pgfkeys.sty": { "bytes": 274, "loads": ["amsfonts", "kpathsea", "l3backend", "latex"] },
        "…": 0
      }
    }
  },
  "generated": {
    "texmf-dist": { "ls-R": 572479 },
    "texmf-var": { "ls-R": 259, "fonts/map/pdftex/updmap/pdftex.map": 388789, "tex/generic/config/language.dat": 5052 }
  }
}
```

`index-full-extra.json` has the same form, with `"scope": "full-extra"` and
`"extends": "medium"`, and without `trees`. It has only the packages that are
not in `index-medium.json`.

| Key | Meaning |
|---|---|
| `texlive` | The TeX Live release of the packages: year, revision of `texlive.tlpdb`, and `frozen` for a final release. |
| `trees` | Where each tree is in the engine's file system. Only in `index-medium.json`. |
| `packages.<name>.revision` | The package's TeX Live revision. |
| `packages.<name>.archiveBytes` | The size of TeX Live's archive of the package. |
| `packages.<name>.sha512` | The SHA-512 of TeX Live's archive, from `texlive.tlpdb`. |
| `packages.<name>.releaseArchive` | Only if a release hosts the package: the archive's URL, its size and its SHA-512. The URL is a GitHub release asset, `https://github.com/<owner>/<repo>/releases/download/<tag>/<file name>`. It can be in another repo's release (after the repo split, lazytex's). This archive is not byte-identical to TeX Live's archive. |
| `packages.<name>.depends` | Optional. The packages that this package needs: TeX Live's `depend` entries, without collections and without packages that the index does not have. Only the direct dependencies, so the reader computes the closure. Each name is in the same index file or in `index-medium.json`. |
| `packages.<name>.loads` | Optional. Present only if the package was measured, and then also when it is empty. All the packages that the measured documents of the package read (not only the direct ones), without the package itself, in alphabetical order. See "Measured loads". |
| `packages.<name>.files` | The package's files that pdfTeX can read, by path relative to `texmf-dist`. Each entry is the file's size, or `{ "bytes", "loads" }` for an entry file whose measured set is not the same as the package's `loads`. |
| `generated` | The generated files of this file's scope, by tree and path, with their sizes. Each file is at `index/generated/<scope>/<tree>/<path>` in the release. |

The index has only the files that pdfTeX can read: the `tex`, `fonts` and
`web2c` folders, without the folders of other engines (`excludePaths` in
`package-sets.json`). The ConTeXt, LuaTeX and XeTeX collections are not in
either scope.

A reader must accept both forms of a file entry: a size, or an object with
`bytes` and `loads`. This applies to quartz's Rust reader too.

### Measured loads

`tex/index/measure_loads.cjs` measures the hosted packages (the list of
`archives.json`), and the release step writes the records into the index.
For each entry file of a package, the measurement compiles a small document
in the full scope, and records the packages that the run opened:

| Entry file | Document |
|---|---|
| `<name>.sty` | `\documentclass{article}\usepackage{<name>}` |
| `<name>.cls` | `\documentclass{<name>}`, with an empty body |
| `tikzlibrary<name>.code.tex` | `\usepackage{tikz}\usetikzlibrary{<name>}` (`pgfplots` instead of `tikz` for the libraries of pgfplots) |

- A run counts only if it has no error and reads the entry file itself.
  Obsolete files, LuaTeX-only libraries and files of the same name in another
  package do not count.
- The most frequent set of a package is its `loads`. On a tie, the set of its
  main file (`<name>.sty`, then `<name>.cls`) is used. Each entry file with a
  different set gets its own record in `files`.
- A package with no entry files (for example `cm`) gets an empty `loads`.
- A package whose entry files all fail does not get `loads`. It stays "not
  measured" (for example `atveryend`: LaTeX loads its own file for
  `\usepackage{atveryend}`).
- A record is a lower bound. Package options and later commands can load more
  files. The compile and its log find the rest.
- Lookup for a missing file (the library): the file's record, else its
  package's `loads`, else the `depends` closure.

The hosted list is the current one, and it will change (see
[`plans/hosted-packages.md`](plans/hosted-packages.md)). The measurement
follows it without changes. Results:
[`findings/loads-measurement.md`](findings/loads-measurement.md).

Sizes (2026-10-17):

| File | Packages | Files | Size (gzip) |
|---|---|---|---|
| `index-medium.json` | 2,830 | 27,298 | 1.8 MB (0.49 MB) |
| `index-full-extra.json` | 1,167 | 134,031 | 7.9 MB (0.84 MB) |

## The release manifest

```json
{
  "format": "lazytex-release",
  "version": 1,
  "release": "development",
  "upstream": {
    "busytex": "eb36aae169f7d71e70760a84ef80156b33c0f820",
    "texliveSource": "https://github.com/TeX-Live/texlive-source/archive/refs/heads/tags/texlive-2026.1.tar.gz",
    "emscripten": "5.0.6",
    "texliveData": { "year": 2025, "revision": 78234, "frozen": true }
  },
  "files": {
    "archives/medium.tar.xz": { "bytes": 177125064, "sha512": "…" },
    "bundle.tar": { "bytes": 10352640, "sha512": "…" },
    "…": {}
  }
}
```

`files` lists every file of the release except `manifest.json`. quartz
verifies each file that it downloads from the release against this list.

## Archives

Each archive is a `tar` file, compressed with `xz`. Each entry is a file at
its path relative to `texmf-dist`, for example
`tex/latex/pgfplots/pgfplots.sty`. TeX Live's own archives use the same
paths, and they also have a `tlpkg/` folder.

- A release archive has exactly the files of the package in the index. It is a
  repack of the unpacked package from the Nix binary cache, so it is not
  byte-identical to TeX Live's archive. Verify it with `releaseArchive.sha512`.
- A TeX Live archive can have more files than the index lists, for example
  files for other engines. Verify it with the package's `sha512`.

## The bundle

`bundle.tar` is an uncompressed tar file in the ustar format. Each entry is a
regular file at its path in the engine's file system, without the leading
`/`: for example `texlive/texmf-dist/tex/latex/pgf/basiclayer/pgf.sty`, and
`home/web_user/fmt/pdflatex.fmt`. It has no generated files.

Its files are the files that representative documents read: the build
compiles the documents and format builds of
`tex/bundle/bundle-documents.json`, and records each file that the runs
read. Not the inputs of `pdflatex.fmt`, because the device never builds it
([`tex/README.md`](../tex/README.md)).

The engine reads it with `readTarBundle()` (in `js/src/filesystem.ts`).
Each file stays a view into the tar's bytes, so nothing is copied. The tar is
not compressed, so that the reader stays small. Compression during transport
(HTTP) or in quartz's app package does that work.

## How quartz uses the files

### At engine start

1. Load `index-medium.json`, and give the engine the medium scope and the
   list of the packages in the package cache.
2. Preload `bundle.tar`.
3. The engine sees the files of the bundle, the generated files, and the
   files of the installed packages. It reads each file that is not in the
   bundle with a synchronous request to quartz's custom scheme, at the
   file's path in the engine's file system. The files of other packages are
   not visible to TeX.

### When the engine requests a file

1. A generated file comes from the local copy of `index/generated/`.
2. A package file comes from the local package cache. The engine requests
   only files of installed packages. The request never starts a download.

### When a compile needs packages

The engine never waits for the network (maintainer's decision, 2026-10-18).
Before each run, the wrapper library scans the preamble. It maps each file
that the preamble loads to its package with the index. After a run, it does
the same for the file at which TeX stopped. The result tells quartz what to
do:

- **`needs`:** the file is in a package of the current scope that is not
  installed. The result lists that package, and the packages that it needs
  (from the `loads` records, else from `depends`) that are not installed and
  not in the bundle. Each package has a `reason`. The result has no download
  data: quartz reads it from the index. See [`js/README.md`](../js/README.md).
- **`needs` with `files`:** no loaded index has the file. quartz can look
  for it in a larger scope (see below). If no scope has it (for example a
  wrong package name), quartz shows the errors of the result.

For the packages of `needs`, quartz:

1. Shows the packages, and their sizes and source from the index. A package without a
   `releaseArchive` comes from the TeX Live mirrors (a mirror package). Show a
   warning for it, because the result can differ between devices and over
   time.
2. Downloads each archive asynchronously, with progress, and lets the user
   cancel:
   1. If the package has a `releaseArchive`, download `releaseArchive.url`,
      and verify its SHA-512 against `releaseArchive.sha512`.
   2. If not, download `archive/<name>.r<revision>.tar.xz` from a TeX Live
      historic mirror (`<mirror>/systems/texlive/<year>/tlnet-final/`), and
      verify its SHA-512 against the package's `sha512`.
3. Unpacks each archive into the cache's `texmf-dist/`, with the safety rules
   below.
4. Tells the engine the new packages, and compiles again. One document can
   need more than one round, if it uses unrelated packages that are not
   installed.

### Safety rules for unpacking

Archives from the mirrors come from outside, so treat every archive as
untrusted, also after the hash check:

1. Verify the SHA-512 before you unpack anything.
2. Unpack only regular files. Ignore directories, and reject links, device
   files and other entry types.
3. Reject an entry whose path starts with `/`, or has a `..` part, or has a
   `\` or a drive letter.
4. Write only the entries that the package's `files` lists, and check each
   size against the index (the entry, or its `bytes`). Ignore all other entries (for example `tlpkg/`).
5. Write each file into the cache's `texmf-dist/` folder, at the path from
   `files`, never at a path from the archive.

### Switch to the full scope

A scope is a list of index files that quartz gives, for example
`['index/index-medium.json']` (medium) or
`['index/index-medium.json', 'index/index-full-extra.json']` (full). The
library has no fixed scope names. When the `files` of a `needs` result are
in no package of the current scope, quartz:

1. Calls `findScope(files, [medium, full])`. The library loads
   `index-full-extra.json` and finds the full scope.
2. Shows a warning, and saves the full scope for the device.
3. Calls `setScope(full)`. The worker makes a new engine in the full scope:
   the files of the packages of both index files, and the generated files of
   `index-full-extra.json`. It uses the index that `findScope()` loaded, so
   it downloads and parses nothing again.
4. Compiles again. The result is then usually `needs` with packages.

Keep the full scope for the device from then on. In the full scope, each
compile takes about 100 ms more on a desktop, because pdfTeX and kpathsea read
a larger `ls-R` and `pdftex.map`. See [`findings/phase-3-tex-resources.md`](findings/phase-3-tex-resources.md).

### Offline use

To prepare a device for offline use, download `archives/medium.tar.xz`,
verify it against the manifest, and unpack it into the package cache with the
safety rules. After that, documents in the medium scope do not need the
network.

## Open points

- The package cache: its location, size limit and cleanup (quartz's
  integration).
- Whether quartz ships `index-full-extra.json` or downloads it when it is
  first necessary. The library loads it when quartz calls `findScope()`.
- The mirror list for mirror packages, and the User-Agent text.
- The asset names of the release files other than the package archives
  (phase 7).
- The target design (not scheduled) changes mirror packages to current TeX Live, with
  a dated snapshot for the pinned packages. The index format can stay the
  same. Mirror packages then need the current `texlive.tlpdb` for the SHA-512
  values and revisions, and the engine needs file nodes that work without a
  known size.
