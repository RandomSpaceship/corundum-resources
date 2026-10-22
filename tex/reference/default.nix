# Phase 5: the reference set for PDF to SVG converters (make_reference.py),
# and a check that the comparison tool gives a match for a correct converter.
#
#   pdfs       the engine's PDF of each test document (make_pdfs.cjs)
#   reference  PDFs, PNGs, text, reference SVGs and baseline results
#   check      dvisvgm's SVGs with glyphs as paths must match in Chromium
{
  runCommand,
  nodejs,
  python3,
  poppler-utils,
  mupdf,
  resvg,
  chromium,
  fontconfig,
  texliveFull,
  js,
  site,
  # lazytex's tests/: helpers.cjs and package-source.cjs.
  tests,
  documents,
  bundleDefinition,
}:
let
  pdfs = runCommand "tex-reference-pdfs" { nativeBuildInputs = [ nodejs ]; } ''
    export HOME=$TMPDIR TEX_SITE=${site} TEX_DOCUMENTS=${documents} TEX_JS=${js}/core.cjs \
      BUNDLE_DOCUMENTS=${bundleDefinition}
    # helpers.cjs finds package-source.cjs next to it.
    mkdir -p tests reference
    cp ${tests}/helpers.cjs tests/helpers.cjs
    cp ${tests}/package-source.cjs tests/package-source.cjs
    cp ${./make_pdfs.cjs} reference/make_pdfs.cjs
    node reference/make_pdfs.cjs $out
  '';

  reference =
    runCommand "tex-reference"
      {
        nativeBuildInputs = [
          (python3.withPackages (packages: [ packages.pillow ]))
          poppler-utils
          mupdf
          texliveFull
        ];
        # Chromium needs a font configuration and a home directory.
        FONTCONFIG_FILE = "${fontconfig.out}/etc/fonts/fonts.conf";
      }
      ''
        export HOME=$TMPDIR
        python3 ${./.}/make_reference.py --pdfs ${pdfs} --output $out \
          --resvg ${resvg}/bin/resvg --chromium ${chromium}/bin/chromium
        cp ${./.}/compare_svg.py $out/compare_svg.py
      '';

  check = runCommand "tex-reference-check" { nativeBuildInputs = [ python3 ]; } ''
    python3 - ${reference}/baseline/dvisvgm-paths-chromium.json <<'EOF'
    import json, sys
    documents = json.load(open(sys.argv[1]))["documents"]
    worst = max(result["pixels"]["differentPercentOfPainted"] for result in documents.values())
    print(f"dvisvgm with glyphs as paths, in Chromium: worst document {worst} % different")
    sys.exit(0 if worst < 0.5 else 1)
    EOF
    touch $out
  '';
in
{
  inherit pdfs reference check;
}
