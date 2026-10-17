# Phase 1 spike: BusyTeX in a browser worker with lazily loaded TeX files.
#
# Builds everything the spike serves and tests:
#   busytex         the published engine (busytex.js + busytex.wasm), unmodified
#   texmf-standard  TeX Live tree of the planned preloaded "standard bundle"
#   texmf-lazy      TeX Live tree that is served for lazy loading
#   index           index.json + ls-R for texmf-lazy (tools/make_index.py)
#   site-base       engine, index and trees, served from the store
#   hybrid-inputs   formats and files-read lists, made by the wasm engine in Node
#   bundles         the preloaded standard bundles "full" and "read"
#   site            site-base plus the bundles: what the server serves
#   engine-tests    Node correctness tests (tests/), used as a flake check
#   screen-libraries      `nix run .#browser-lazyfs-screen`: which libraries change other documents
#   format-contents-check flake check: format-contents.json holds none of those
#   serve           `nix run .#browser-lazyfs`: the page and site on a local server
#   browser-test    `nix run .#browser-lazyfs-test`: the suite in headless Chromium
# See README.md in this directory for how the pieces fit together.
{
  # The engine to test: null for the published BusyTeX release, or a
  # derivation with busytex.js and busytex.wasm (tex/engine).
  engine ? null,
  # A suffix for derivation names, to tell the engine variants apart.
  variant ? "",
  # A site to compare the engine with (tests/compare-engines.test.cjs), or null.
  referenceSite ? null,
  # A complete site to serve instead of this spike's own, or null. Phase 3
  # serves the TeX resources' site (tex/tests) with it.
  siteOverride ? null,
  fetchurl,
  linkFarm,
  runCommand,
  writeShellApplication,
  python3,
  nodejs,
  chromium,
  poppler-utils,
  texliveBasic,
  texliveMedium,
}:
let
  # The test documents (shared with the TeX resources of tex/).
  testdocs = ../../tex/testdocs;

  # Latest published BusyTeX WebAssembly release (TeX Live 2023, Emscripten 3.1.43).
  # Its texmf.cnf is not used: the engine reads TeX Live 2025's own from the tree.
  busytexTag = "build_wasm_4499aa69fd3cf77ad86a47287d9a5193cf5ad993_7936974349_1";
  busytexAsset =
    name: hash:
    fetchurl {
      url = "https://github.com/busytex/busytex/releases/download/${busytexTag}/${name}";
      inherit hash;
    };

  published = linkFarm "busytex-${builtins.substring 11 8 busytexTag}" {
    "busytex.js" = busytexAsset "busytex.js" "sha256-84HZuoFtmkOJ1Cn1T+hfEzlqovgilz2bZuH1J87TQ0s=";
    "busytex.wasm" = busytexAsset "busytex.wasm" "sha256-p3hbWb/duGZ+dzhEPxEUMOPuK9PsDBwmYpJnhJ4JFBU=";
  };
  busytex = if engine == null then published else engine;

  # The standard bundle quartz would ship preloaded (see AGENTS.md).
  # mylatexformat is only needed to dump the TikZ format. fontname holds
  # texfonts.map, which kpathsea reads on font lookups.
  texmf-standard = texliveBasic.withPackages (
    ps: with ps; [
      pgf
      standalone
      xcolor
      amsmath
      mathtools
      amsfonts
      mylatexformat
      fontname
    ]
  );

  # The lazy-load tree: same set as the dev machine's TeX install, so it is
  # already in the store. Superset of texmf-standard.
  texmf-lazy = texliveMedium.withPackages (
    ps: with ps; [
      collection-latexextra
      collection-pictures
      collection-bibtexextra
    ]
  );

  # Index of the files the engine may read, with paths as mounted in the
  # worker's filesystem (/texlive/texmf-dist, /texlive/texmf-var).
  index =
    runCommand "browser-lazyfs-index"
      {
        nativeBuildInputs = [ python3 ];
      }
      ''
        mkdir -p $out
        python3 ${./tools/make_index.py} \
          --root texlive/texmf-dist=${texmf-lazy}/share/texmf \
          --root texlive/texmf-var=${texmf-lazy}/share/texmf-var \
          --standard texlive/texmf-dist=${texmf-standard}/share/texmf \
          --standard texlive/texmf-var=${texmf-standard}/share/texmf-var \
          --out $out
      '';

  # Everything the engine needs, served from the store: engine, index, trees.
  # The server follows symlinks.
  site-base = linkFarm "browser-lazyfs-site-base${variant}" {
    "busytex" = busytex;
    "index" = index;
    "texlive/texmf-dist" = "${texmf-lazy}/share/texmf";
    "texlive/texmf-var" = "${texmf-lazy}/share/texmf-var";
  };

  # Hybrid test inputs, made with the wasm engine in Node
  # (tools/prepare_hybrid.cjs): pdflatex.fmt, tikz-package.fmt, and the
  # files each test document reads with the TikZ format.
  hybrid-inputs =
    runCommand "browser-lazyfs-hybrid-inputs${variant}"
      {
        nativeBuildInputs = [ nodejs ];
      }
      ''
        export HOME=$TMPDIR
        node ${./.}/tools/prepare_hybrid.cjs ${site-base} ${testdocs} $out
      '';

  # The preloaded standard bundles, "full" and "read" (tools/make_bundle.py).
  bundles =
    runCommand "browser-lazyfs-bundles${variant}"
      {
        nativeBuildInputs = [ python3 ];
      }
      ''
        python3 ${./tools/make_bundle.py} --site ${site-base} --hybrid ${hybrid-inputs} --out $out
      '';

  # Everything the page serves.
  ownSite = linkFarm "browser-lazyfs-site${variant}" {
    "busytex" = busytex;
    "index" = index;
    "bundles" = bundles;
    "texlive/texmf-dist" = "${texmf-lazy}/share/texmf";
    "texlive/texmf-var" = "${texmf-lazy}/share/texmf-var";
  };
  site = if siteOverride == null then ownSite else siteOverride;

  # Correctness tests for web/engine.js in Node (lazy variant B).
  engine-tests =
    runCommand "browser-lazyfs-engine-tests${variant}"
      {
        # pdftoppm renders pages, to compare output made with and without a format.
        nativeBuildInputs = [
          nodejs
          poppler-utils
        ];
      }
      ''
        export HOME=$TMPDIR BROWSER_LAZYFS_SITE=${site} BROWSER_LAZYFS_DOCUMENTS=${testdocs}
        ${if referenceSite == null then "" else "export BROWSER_LAZYFS_REFERENCE_SITE=${referenceSite}"}
        node --test ${./.}/tests/*.test.cjs
        touch $out
      '';

  serve = writeShellApplication {
    name = "serve-browser-lazyfs${variant}";
    runtimeInputs = [ python3 ];
    text = ''
      # Results go to the spike's results/ when run from the repo root, else ./results.
      results=results
      if [ -d spikes/browser-lazyfs/results ]; then results=spikes/browser-lazyfs/results; fi
      exec python3 ${./.}/tools/serve.py --site ${site} --testdocs ${testdocs} --results "$results" "$@"
    '';
  };
  # Screen TikZ libraries and packages for changes to documents that do not
  # load them (tools/screen_libraries.py), with native pdfLaTeX.
  screen-libraries = writeShellApplication {
    name = "screen-libraries";
    runtimeInputs = [
      python3
      texmf-lazy
      poppler-utils
    ];
    text = ''
      exec python3 ${./tools/screen_libraries.py} --docs ${testdocs} "$@"
    '';
  };

  # Check: nothing in tex/testdocs/format-contents.json changes the probe pages.
  format-contents-check =
    runCommand "browser-lazyfs-format-contents-check"
      {
        nativeBuildInputs = [ screen-libraries ];
      }
      ''
        export HOME=$TMPDIR
        screen-libraries --format-contents
        touch $out
      '';

  browser-test = writeShellApplication {
    name = "test-browser-lazyfs${variant}";
    runtimeInputs = [ python3 ];
    text = ''
      # Results go to the spike's results/ when run from the repo root, else ./results.
      results=results
      if [ -d spikes/browser-lazyfs/results ]; then results=spikes/browser-lazyfs/results; fi
      exec python3 ${./.}/tools/run_browser.py --site ${site} --testdocs ${testdocs} --binary ${chromium}/bin/chromium \
        --results "$results" "$@"
    '';
  };
in
{
  inherit
    busytex
    texmf-standard
    texmf-lazy
    index
    site-base
    hybrid-inputs
    bundles
    site
    engine-tests
    format-contents-check
    screen-libraries
    serve
    browser-test
    ;
}
