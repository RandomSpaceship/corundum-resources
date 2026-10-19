# The files of a release of the TeX resources, with manifest.json
# (make_release.py). The tests and the browser page use this build, with the
# tag "development", which is never published.
#
# passthru.assemble: the tool of the release workflow (phase 7). It runs
# make_release.py outside the Nix sandbox with the real tag, so that the
# releaseArchive URLs name it, and then check_release.py:
#
#   nix run .#tex-release-assemble -- TAG OUT [OWNER/REPO]
{
  runCommand,
  writeShellApplication,
  python3,
  engine,
  bundle,
  index,
  loads,
  archives,
  js,
  checkRelease,
  schemas,
  release ? "development",
  repository ? "RandomSpaceship/quartz-resources",
}:
let
  inputArguments = "--engine ${engine} --bundle ${bundle} --index ${index} --loads ${loads} --archives ${archives} --js ${js}";
in
runCommand "tex-release"
  {
    nativeBuildInputs = [ python3 ];
    passthru.assemble = writeShellApplication {
      name = "tex-release-assemble";
      runtimeInputs = [ (python3.withPackages (packages: [ packages.jsonschema ])) ];
      text = ''
        if [ $# -lt 2 ] || [ $# -gt 3 ]; then
          echo "usage: tex-release-assemble TAG OUT [OWNER/REPO]" >&2
          exit 2
        fi
        tag=$1 out=$2 repository=''${3:-${repository}}
        if [ -e "$out" ]; then
          echo "$out exists: give a new directory" >&2
          exit 2
        fi
        python3 ${./make_release.py} ${inputArguments} --release "$tag" --repository "$repository" --out "$out"
        python3 ${checkRelease} --release "$out" --schemas ${schemas}
      '';
    };
  }
  ''
    python3 ${./make_release.py} ${inputArguments} --release ${release} --repository ${repository} --out $out
  ''
