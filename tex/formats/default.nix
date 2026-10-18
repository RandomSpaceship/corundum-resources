# Phase 4: screening for the shared TikZ format (screen_libraries.py), with
# native pdfLaTeX on the same TeX Live tree as the release.
#
#   screen-libraries       `nix run .#tex-screen-libraries`: which TikZ
#                          libraries and packages change other documents
#   format-contents-check  flake check `tex-format-contents`:
#                          testdocs/format-contents.json holds none of those
{
  runCommand,
  writeShellApplication,
  python3,
  poppler-utils,
  texliveInputs,
  documents,
}:
let
  screen-libraries = writeShellApplication {
    name = "screen-libraries";
    runtimeInputs = [
      python3
      texliveInputs.full
      poppler-utils
    ];
    text = ''
      exec python3 ${./screen_libraries.py} --docs ${documents} "$@"
    '';
  };

  format-contents-check =
    runCommand "tex-format-contents-check"
      {
        nativeBuildInputs = [ screen-libraries ];
      }
      ''
        export HOME=$TMPDIR
        screen-libraries --format-contents
        touch $out
      '';
in
{
  inherit screen-libraries format-contents-check;
}
