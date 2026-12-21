# The Node tests of corundum's resources, with lazytex's library and test
# helpers (lazytex's tests/): corundum.test.cjs (the bundle documents) and
# lazytex's formats.test.cjs (each bundle document with a format of its own
# preamble, as corundum builds on the device).
{
  runCommand,
  nodejs,
  poppler-utils,
  gnutar,
  xz,
  js,
  site,
  lazytexTests,
  documents,
  bundleDefinition,
}:
{
  tests =
    runCommand "corundum-tex-tests"
      {
        nativeBuildInputs = [
          nodejs
          poppler-utils
          gnutar
          xz
        ];
      }
      ''
        export HOME=$TMPDIR TEX_SITE=${site} TEX_DOCUMENTS=${documents} TEX_JS=${js}/core.cjs \
          BUNDLE_DOCUMENTS=${bundleDefinition}
        mkdir tests
        cp ${lazytexTests}/helpers.cjs ${lazytexTests}/package-source.cjs ${lazytexTests}/formats.test.cjs ${./corundum.test.cjs} tests/
        node --test tests/*.test.cjs
        touch $out
      '';
}
