# Phase 3: the pinned TeX Live inputs of the TeX resources.
#
#   tlpdb   texlive.tlpdb.xz of the frozen TeX Live year (the file that
#           nixpkgs' TeX Live is built from)
#   sets    package-sets.json, parsed
#   medium  TeX tree of the "medium" set: the default scope
#   full    TeX tree of the "full" set: everything the engine can load
#
# Both trees come from nixpkgs' TeX Live, so the files come from the Nix
# binary cache and not from the TeX Live mirrors. The pinned nixpkgs has the
# frozen TeX Live 2025 (tlnet-final); docs/findings.md, "TeX Live source of the
# TeX files", has the check.
{ lib, texlive }:
let
  sets = lib.importJSON ./package-sets.json;

  # The collections of a scheme, without the excluded ones, plus extra ones.
  collectionsOf =
    { scheme, addCollections ? [ ] }:
    let
      schemeCollections = map (package: package.pname) texlive.pkgs.${scheme}.tlDeps;
    in
    lib.subtractLists sets.excludeCollections schemeCollections ++ addCollections;

  # withPackages adds the dependencies of each collection.
  treeOf =
    set: texlive.withPackages (packages: map (name: packages.${name}) (collectionsOf set));

  # Fail at evaluation if a common package does not exist.
  common = map (name: assert texlive.pkgs ? ${name}; name) sets.common;
in
{
  tlpdb = texlive.tlpdb.xz;
  inherit sets common;
  medium = treeOf sets.medium;
  full = treeOf sets.full;
  mediumCollections = collectionsOf sets.medium;
  fullCollections = collectionsOf sets.full;
}
