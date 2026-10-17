# TeX resources: index and archive formats (proposal)

Status: proposal for review by the maintainer, 2026-10-17. quartz reads these
files, so changes need agreement. The phase 3 builds in `tex/` write them.
Version: index version 2.

## Overview

A release of the TeX resources contains these files. They all come from one
build, and from the frozen TeX Live 2025 (`tlnet-final`, database revision
78234).

| File | Built by | Use |
|---|---|---|
| `busytex.js`, `busytex.wasm` | `tex/engine` | The engine. |
| `bundle/bundle.bin`, `bundle/bundle.json` | `tex/bundle` | The preloaded bundle. It includes `pdflatex.fmt`. |
| `index/index-medium.json` | `tex/index` | The index of the medium scope. The engine loads it by default. |
| `index/index.json` | `tex/index` | The index of the full scope. The engine loads it only after a switch to the full scope. |
| `index/generated/<scope>/...` | `tex/index` | The generated files of each scope (`ls-R`, `pdftex.map`, ...). |
| `archives/common/<package>.r<revision>.tar.xz` | `tex/archives` | Archives of the common packages. |
| `archives/medium.tar.xz` | `tex/archives` | All files of the medium layer, for offline use. |
| `archives/manifest.json` | `tex/archives` | SHA-256 and size of each archive. |

quartz ships (or downloads once) the engine, the bundle, both index files and
the generated files. It downloads TeX packages when the engine reads a file
for the first time.

## Terms

| Term | Meaning |
|---|---|
| Package | A TeX Live package, for example `pgfplots`. TeX Live distributes each package as one archive (`.tar.xz`). |
| Layer | `medium`: the package is in the medium scope. `full`: the package is only in the full scope (the "long tail"). |
| Scope | The set of files that the engine can see. `medium` (default): the medium layer. `full`: all packages. |
| Generated file | A file that is in no package, and that differs between the scopes: `ls-R` (kpathsea's file list) and the files in `texmf-var` (for example `pdftex.map`). |
| Common package | A package that quartz-resources hosts as its own archive: the packages in `tex/texlive/package-sets.json` ("common") with their dependencies, and every package that has a file in the bundle. |

## `index.json` and `index-medium.json`

One JSON object. The two files have the same format. `index-medium.json` has
only the files of the medium layer and only the medium generated files.

```json
{
  "version": 2,
  "texlive": { "year": 2025, "revision": 78234, "frozen": true },
  "packages": [["pgf", 78116, 718196, "8723...", "medium"], ...],
  "files": [["/texlive/texmf-dist/tex/latex/pgf/basiclayer/pgf.sty", 1090, 2673], ...],
  "generated": {
    "medium": [["/texlive/texmf-dist/ls-R", 572479, "generated/medium/ls-R/texmf-dist"], ...],
    "full": [...]
  }
}
```

- `packages`: one row for each package that has a file in the index, sorted
  by name. The columns are:
  1. name;
  2. TeX Live revision;
  3. size of TeX Live's archive in bytes (`containersize` in `texlive.tlpdb`);
  4. SHA-512 of TeX Live's archive (`containerchecksum`), as 128 hex digits;
  5. layer: `"medium"` or `"full"`.
- `files`: one row for each file that the engine can read. The columns are:
  1. the path in the engine's file system (under `/texlive/texmf-dist/`);
  2. size in bytes;
  3. the row number of the file's package in `packages`, from 0.
- `generated`: for each scope, one row for each generated file. The columns
  are the path in the engine's file system, the size in bytes, and the URL of
  the file relative to the index file.

The index has only the files that pdfTeX can read: the `tex`, `fonts` and
`web2c` trees, without the files of other engines (`package-sets.json`,
`excludePaths`). The ConTeXt, LuaTeX and XeTeX collections are not in either
scope.

Sizes, measured 2026-10-17:

| | Files | Index file | gzip | `ls-R` |
|---|---|---|---|---|
| medium | 27,298 | 2.7 MB | 0.58 MB | 0.57 MB |
| full | 161,329 | 14 MB | 1.3 MB | 4.0 MB |

## `archives/manifest.json`

```json
{
  "texlive": { "year": 2025, "revision": 78234, "frozen": true },
  "common": {
    "pgf": { "path": "common/pgf.r78116.tar.xz", "revision": 78116, "sha256": "...",
             "bytes": 714176, "files": 481, "fileBytes": 4983201, "listed": true, "inBundle": true }
  },
  "medium": { "path": "medium.tar.xz", "sha256": "...", "bytes": 177117892,
              "files": 27298, "fileBytes": 477432197, "packages": 2830 }
}
```

Each archive is a `tar` file, compressed with `xz`. Each entry is a file at
its path relative to `texmf-dist/`, for example
`tex/latex/pgfplots/pgfplots.sty`, as in TeX Live's own archives. An archive
has exactly the files of the index, not TeX Live's documentation or source
files.

The archives of quartz-resources are not byte-identical to TeX Live's
archives. Verify them with the SHA-256 values in this manifest. Verify a
download from a TeX Live mirror with the SHA-512 value in the index.

## `bundle/bundle.json` and `bundle/bundle.bin`

`bundle.bin` is the bundle's files, one after another. `bundle.json` is
`{"manifest": [[path, offset, size], ...]}`. The last file is
`/home/web_user/fmt/pdflatex.fmt`. The engine preloads every file before it
registers the index. The bundle has no generated files.

## How quartz uses the files

### At engine start

1. Load `index-medium.json` and give the engine the medium scope: the files
   of `files`, and the rows of `generated.medium`.
2. Preload the bundle.
3. The engine reads each other file with a synchronous request to quartz's
   custom scheme, at the file's path.

### When the engine requests a file

1. A generated file comes from the local copy of `generated/<scope>/`.
2. A package file comes from the local package cache. If the package is not
   in the cache, quartz installs the package first:
   1. If `manifest.json` has the package in `common`, download the archive
      from the release, and verify its SHA-256.
   2. If not, download `archive/<name>.r<revision>.tar.xz` from a TeX Live
      historic mirror (`<mirror>/systems/texlive/2025/tlnet-final/`), and
      verify its SHA-512 from the index.
   3. Unpack the archive into the cache's `texmf-dist/`. A TeX Live archive
      also has a `tlpkg/` directory, and files that the index does not list
      (for example files of other engines). Keep only the files of the index.
3. Return the file.

The download of a package blocks the engine until it is complete, because the
request is synchronous. A large package (for example `cm-super`, 65 MB) can
cause a long wait. quartz can show a message during the download.

### Switch to the full scope

When a compile in the medium scope fails, give the log to the check for
missing files (`missingFilesInFullScope` in the spike's `web/engine.js`). It
reads TeX's "file not found" errors, and looks for each name in the full
scope. If it finds a name:

1. Load `index.json`.
2. Start a new engine in the full scope (the files of all packages, and
   `generated.full`).
3. Compile again, once.

Keep the full scope for the device from then on. The full scope costs about
0.2 s more at engine start with lazy directory nodes, and about 100 ms more
for each compile (kpathsea reads a larger `ls-R`). See `docs/findings.md`,
phase 3.

### Offline use

To prepare a device for offline use, download `medium.tar.xz`, verify it, and
unpack it into the package cache. After that, documents in the medium scope do
not need the network.

## Open points

- The package cache: its location, size limit and cleanup (phase 6, with
  quartz).
- Whether quartz ships the full index, or downloads it at the first switch.
- The mirror list for the long tail, and the User-Agent text.
- The target design (phase 6) changes the long tail to current TeX Live, with
  a dated snapshot for the pinned layers. The index format can stay the same.
  The long tail then needs the current `texlive.tlpdb` for SHA-512 values and
  revisions, and the engine needs file nodes that work without a known size.
