# The files of a release of the TeX resources, with manifest.json
# (make_release.py). Phase 7 publishes them; for now the tests and the browser
# page use them.
{
  runCommand,
  python3,
  engine,
  bundle,
  index,
  loads,
  archives,
  js,
  release ? "development",
}:
runCommand "tex-release"
  {
    nativeBuildInputs = [ python3 ];
  }
  ''
    python3 ${./make_release.py} --engine ${engine} --bundle ${bundle} --index ${index} --loads ${loads} \
      --archives ${archives} --js ${js} --release ${release} --out $out
  ''
