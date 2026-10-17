# Phase 3: the file index of the TeX resources (make_index.py), for the
# "medium" and "full" scopes of tex/texlive.
{
  runCommand,
  python3,
  texliveInputs,
}:
runCommand "tex-index"
  {
    nativeBuildInputs = [ python3 ];
    passthru = { inherit (texliveInputs) medium full; };
  }
  ''
    python3 ${./make_index.py} \
      --tlpdb ${texliveInputs.tlpdb} \
      --package-sets ${../texlive/package-sets.json} \
      --scope medium=${texliveInputs.medium} \
      --scope full=${texliveInputs.full} \
      --out $out
  ''
