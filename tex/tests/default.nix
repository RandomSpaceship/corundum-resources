# Phase 3: the site that the tests and the browser page use, and the checks
# of the TeX resources.
#
#   site          the release (tex/release), and the full tree at
#                 texlive/texmf-dist as a stand-in for package downloads
#   tests         node --test on tex/tests/*.test.cjs (the engine with the
#                 resources)
#   release-check check_release.py (formats, hashes, archive contents)
{
  linkFarm,
  runCommand,
  nodejs,
  poppler-utils,
  gnutar,
  xz,
  python3,
  release,
  texliveInputs,
  documents,
}:
let
  site = linkFarm "tex-site" {
    "manifest.json" = "${release}/manifest.json";
    "busytex" = "${release}/busytex";
    "bundle.tar" = "${release}/bundle.tar";
    "index" = "${release}/index";
    "archives" = "${release}/archives";
    "texlive/texmf-dist" = "${texliveInputs.full}/share/texmf";
  };

  tests =
    runCommand "tex-resources-tests"
      {
        nativeBuildInputs = [
          nodejs
          poppler-utils
          gnutar
          xz
        ];
      }
      ''
        export HOME=$TMPDIR TEX_SITE=${site} TEX_DOCUMENTS=${documents} \
          ENGINE_WRAPPER=${../../spikes/browser-lazyfs/web/engine.js} \
          BUNDLE_DOCUMENTS=${../bundle/bundle-documents.json}
        node --test ${./.}/*.test.cjs
        touch $out
      '';

  release-check =
    runCommand "tex-release-check"
      {
        nativeBuildInputs = [ (python3.withPackages (packages: [ packages.jsonschema ])) ];
      }
      ''
        python3 ${./check_release.py} --release ${release} --schemas ${../../docs}
        touch $out
      '';
in
{
  inherit site tests release-check;
}
