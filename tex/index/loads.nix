# The measured `loads` records of the index (measure_loads.cjs), for the
# packages that the release hosts (archives.json of tex/archives). The
# release step (tex/release) writes them into the index files.
#
#   site   engine, index and the full tree, as the measurement reads them
#   loads  loads.json, stats.json
{
  linkFarm,
  runCommand,
  nodejs,
  engine,
  js,
  index,
  archives,
  texliveInputs,
}:
let
  site = linkFarm "tex-loads-site" {
    "busytex" = engine;
    "index" = index;
    "texlive/texmf-dist" = "${texliveInputs.full}/share/texmf";
  };
in
runCommand "tex-index-loads"
  {
    nativeBuildInputs = [ nodejs ];
    passthru = { inherit site; };
  }
  ''
    export HOME=$TMPDIR TEX_JS=${js}/core.cjs
    node ${./measure_loads.cjs} ${site} ${archives}/archives.json $out
  ''
