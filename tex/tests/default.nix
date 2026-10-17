# Phase 3: the site that the tests and the browser page use, and the Node
# tests of the TeX resources (a flake check).
#
#   site   engine, index (with generated files), bundle, archives, and the
#          full tree at texlive/texmf-dist (a stand-in for the downloads)
#   tests  node --test on tex/tests/*.test.cjs
{
  linkFarm,
  runCommand,
  nodejs,
  poppler-utils,
  gnutar,
  xz,
  engine,
  index,
  bundle,
  archives,
  texliveInputs,
  documents,
}:
let
  site = linkFarm "tex-site" {
    "busytex" = engine;
    "index" = index;
    "bundle" = bundle;
    "archives" = archives;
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
in
{
  inherit site tests;
}
