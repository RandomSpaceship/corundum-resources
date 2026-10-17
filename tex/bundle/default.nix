# Phase 3: the preloaded bundle. Our engine compiles the documents of
# bundle-documents.json in the medium scope (trace_bundle.cjs), and the bundle
# holds the package files they read plus pdflatex.fmt (make_bundle.py).
#
#   site-medium  engine, index and the medium tree, as the trace reads them
#   trace        pdflatex.fmt and the files each traced run reads
#   bundle       bundle.bin, bundle.json, stats.json
{
  linkFarm,
  runCommand,
  nodejs,
  python3,
  engine,
  index,
  texliveInputs,
  documents,
}:
let
  site-medium = linkFarm "tex-site-medium" {
    "busytex" = engine;
    "index" = index;
    "texlive/texmf-dist" = "${texliveInputs.medium}/share/texmf";
  };

  trace =
    runCommand "tex-bundle-trace"
      {
        nativeBuildInputs = [ nodejs ];
      }
      ''
        export HOME=$TMPDIR ENGINE_WRAPPER=${../../spikes/browser-lazyfs/web/engine.js}
        node ${./trace_bundle.cjs} ${site-medium} ${./bundle-documents.json} ${documents} $out
      '';

  bundle =
    runCommand "tex-bundle"
      {
        nativeBuildInputs = [ python3 ];
      }
      ''
        python3 ${./make_bundle.py} --site ${site-medium} --trace ${trace} --out $out
      '';
in
{
  inherit site-medium trace bundle;
}
