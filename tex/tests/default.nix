# The Node tests of corundum's resources, with lazytex's library and test
# helpers (lazytex's tests/): corundum.test.cjs (the bundle documents) and
# lazytex's formats.test.cjs (each bundle document with a format of its own
# preamble, as corundum builds on the device), and format-equality.test.cjs
# (the format that corundum built on the device is the same as the format that
# Node builds; the pin is format-pin.json).
{
  writeShellApplication,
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
        cp ${lazytexTests}/helpers.cjs ${lazytexTests}/package-source.cjs ${lazytexTests}/formats.test.cjs ${./corundum.test.cjs} ${./.}/format-pin.cjs ${./.}/format-pin.json ${./.}/format-equality.test.cjs tests/
        node --test tests/*.test.cjs
        touch $out
      '';

  # The format equality test alone (nix build .#checks.x86_64-linux.tex-format-equality).
  formatEquality =
    runCommand "corundum-tex-format-equality"
      {
        nativeBuildInputs = [ nodejs ];
      }
      ''
        export HOME=$TMPDIR TEX_SITE=${site} TEX_DOCUMENTS=${documents} TEX_JS=${js}/core.cjs \
          BUNDLE_DOCUMENTS=${bundleDefinition}
        mkdir tests
        cp ${lazytexTests}/helpers.cjs ${lazytexTests}/package-source.cjs ${./.}/format-pin.cjs ${./.}/format-pin.json ${./.}/format-equality.test.cjs tests/
        node --test tests/format-equality.test.cjs
        touch $out
      '';

  # Makes format-pin.json again: nix run .#format-pin -- FOLDER > tex/tests/format-pin.json
  pin = writeShellApplication {
    name = "format-pin";
    runtimeInputs = [ nodejs ];
    text = ''
      work=$(mktemp -d)
      trap 'rm -rf "$work"' EXIT
      mkdir "$work/tests"
      cp ${lazytexTests}/helpers.cjs ${lazytexTests}/package-source.cjs ${./.}/format-pin.cjs ${./.}/format-pin-make.cjs "$work/tests/"
      export HOME=$work TEX_SITE=${site} TEX_DOCUMENTS=${documents} TEX_JS=${js}/core.cjs \
        BUNDLE_DOCUMENTS=${bundleDefinition}
      node "$work/tests/format-pin-make.cjs" "$@"
    '';
  };
}
