# TeX Live source of the TeX files (2026-10-17)

The maintainer's proposed design for phase 3 takes all TeX files from one
frozen TeX Live year. The engine can be newer, because pdfTeX stays backward
compatible. There are three layers: the preloaded bundle, a `medium` tree that
corundum-resources hosts file by file, and the rest of TeX Live, which corundum
downloads package by package from the TeX Live historic mirrors. This check
makes sure that the pinned nixpkgs tree is the frozen release.

## Result

The pinned nixpkgs (`nixos-26.05`, `7993f34`) uses the frozen TeX Live 2025
release (`tlnet-final`), not a snapshot taken during the year:

- `pkgs/tools/typesetting/tex/texlive/default.nix` sets `texliveYear = 2025`
  and `final = true`. With `final`, nixpkgs uses only the historic mirrors
  (`mirror://texhistoric/systems/texlive/2025/tlnet-final`).
- The package database (`tlpkg/texlive.tlpdb.xz`, 2,704,836 bytes) from two
  historic mirrors (`ftp.math.utah.edu`, `ftp.tu-chemnitz.de`) has the same
  SHA-256 as the nixpkgs pin (`sha256-Vt8DjpBwo9WH7s613vPxVLLKzM7zbUKVu0ngYYl3w0o=`).
  It contains `frozen = true`, revision 78234. The Nix store name of our tree
  agrees: `texlive-2025-r78234-final-env`.
- `archive/pgf.tar.xz` from the historic mirror has the SHA-512 that the
  database gives for `pgf` (revision 78116). Its 498 files in `tex/` are
  byte-identical to the files in our lazy tree.
- nixpkgs changes some packages after it unpacks them
  (`tlpdb-overrides.nix`). These changes are to scripts and tools (`bin/`,
  `scripts/`, `texdoc`, `tex4ht`, `l3build`, `extractbb`, `texaccents`). None of
  them changes a file in `tex/` that the engine reads.

## What this means for phase 3

1. The `medium` layer can come from nixpkgs, and the downloaded layer from the
   2025 `tlnet-final` mirrors. Both have the same package versions.
2. corundum can verify each downloaded package with the SHA-512 values in
   `texlive.tlpdb`. The index must give the package of each file that is
   outside our layers.
3. The `texmf.cnf` and `ls-R` files are ours (generated for the tree), not
   from TeX Live.
4. There are 7 historic mirrors in nixpkgs' list (`mirrors.nix`,
   `texhistoric`). corundum-resources can host a copy as a fallback.
