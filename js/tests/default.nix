# Phase 6: the browser test of the client (run_browser_test.py) in headless
# Chromium, with the real worker and the site of the TeX resources.
{
  runCommand,
  python3,
  chromium,
  fontconfig,
  js,
  site,
  documents,
}:
runCommand "tex-js-browser-test"
  {
    nativeBuildInputs = [ python3 ];
    FONTCONFIG_FILE = "${fontconfig.out}/etc/fonts/fonts.conf";
  }
  ''
    export HOME=$TMPDIR
    mkdir -p $out
    python3 ${./.}/run_browser_test.py --site ${site} --js ${js} --documents ${documents} \
      --chromium ${chromium}/bin/chromium --timeout 300 --report $out/report.json
  ''
