# lazytex's published release, the parent of corundum's release: its files
# (release-files.tar.xz) and its package archives, from the GitHub release.
# The pin is the tag and the SHA-512 of release-files.tar.xz. manifest.json
# is a copy of the release's manifest: it gives the SHA-512 of each package
# archive. The build makes sure that the copy and the release agree.
{
  lib,
  runCommand,
  fetchurl,
}:
let
  repository = "RandomSpaceship/lazytex";
  release = "v0.0.1-rc.0";
  releaseFilesSha512 = "a52e64f8a83370eeee6734dbae54776866b9dafccc8d8b9363573853f8c832f73353100324113dcf4ac36e509c5666c944b8944c13127d848f5302c44ac3fda2";

  manifest = lib.importJSON ./manifest.json;
  assetUrl = name: "https://github.com/${repository}/releases/download/${release}/${name}";
  releaseFiles = fetchurl {
    url = assetUrl "release-files.tar.xz";
    sha512 = releaseFilesSha512;
  };
  archives = lib.filterAttrs (path: _: lib.hasPrefix "archives/" path) manifest.files;
  copyArchive = path: entry: ''
    mkdir -p "$out/${dirOf path}"
    cp ${
      fetchurl {
        url = assetUrl (baseNameOf path);
        inherit (entry) sha512;
      }
    } "$out/${path}"
  '';
in
assert manifest.repository == repository && manifest.release == release;
runCommand "lazytex-release-${release}" { } ''
  mkdir $out
  tar -xJf ${releaseFiles} -C $out
  cmp $out/manifest.json ${./manifest.json}
  ${lib.concatStrings (lib.mapAttrsToList copyArchive archives)}
''
