# Phase 3: the TeX package archives that a release publishes on GitHub
# (make_archives.py): the common packages (the listed ones, their
# dependencies, and the packages of the bundle), and the whole medium layer
# as one archive for offline use.
{
  runCommand,
  python3,
  xz,
  index,
  bundle,
  texliveInputs,
}:
runCommand "tex-archives"
  {
    nativeBuildInputs = [
      python3
      xz
    ];
  }
  ''
    PYTHONPATH=${../index} python3 ${./make_archives.py} --index ${index}/index.json \
      --tlpdb ${texliveInputs.tlpdb} --package-sets ${../texlive/package-sets.json} \
      --bundle-stats ${bundle}/stats.json --tree ${texliveInputs.full}/share/texmf --out $out
  ''
