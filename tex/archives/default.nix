# Phase 3: the TeX package archives that a release publishes on GitHub
# (make_archives.py): the common packages, and the whole medium layer as
# one archive for offline use.
{
  runCommand,
  python3,
  xz,
  index,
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
    python3 ${./make_archives.py} --index ${index}/index.json \
      --tree ${texliveInputs.full}/share/texmf --out $out
  ''
