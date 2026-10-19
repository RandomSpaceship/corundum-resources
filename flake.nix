{
  description = "quartz-resources: external resources (LaTeX/TikZ engine, …) for the quartz app";

  inputs = {
    # flake.lock pins the revision. Keep it in step with the dev machine's
    # nixos-26.05 so the TeX Live trees are already in the local store.
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
    # BusyTeX build scripts (Makefile, busytex.c), unforked. flake.lock pins the commit.
    busytex = {
      url = "github:busytex/busytex/eb36aae169f7d71e70760a84ef80156b33c0f820";
      flake = false;
    };
  };

  # Phase 1: the browser-lazyfs spike. Phase 2: the custom engine (tex/engine)
  # and the same spike run with it ("-custom" outputs). Phase 3: the TeX
  # resources and the release files. Phase 5: the SVG reference set. Phase 6:
  # the wrapper library (js/). See AGENTS.md and docs/overview.md.
  outputs =
    { nixpkgs, busytex, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      # The engine from TeX Live 2026.1 source (the default in tex/engine).
      engine = pkgs.callPackage ./tex/engine { busytexSrc = busytex; };
      # The same build from BusyTeX's own pin, TeX Live 2023.0 source.
      engine-texlive2023 = pkgs.callPackage ./tex/engine {
        busytexSrc = busytex;
        texliveSource = "2023.0";
      };
      # Phase 3: the TeX resources.
      texliveInputs = pkgs.callPackage ./tex/texlive { };
      tex-js = pkgs.callPackage ./js { };
      tex-index = pkgs.callPackage ./tex/index { inherit texliveInputs; };
      tex-bundle = pkgs.callPackage ./tex/bundle {
        engine = engine.wasm;
        index = tex-index;
        js = tex-js;
        inherit texliveInputs;
        documents = ./tex/testdocs;
      };
      tex-archives = pkgs.callPackage ./tex/archives {
        index = tex-index;
        bundle = tex-bundle.bundle;
        inherit texliveInputs;
      };
      tex-index-loads = pkgs.callPackage ./tex/index/loads.nix {
        engine = engine.wasm;
        js = tex-js;
        index = tex-index;
        archives = tex-archives;
        inherit texliveInputs;
      };
      tex-release = pkgs.callPackage ./tex/release {
        engine = engine.wasm;
        bundle = tex-bundle.bundle;
        index = tex-index;
        loads = tex-index-loads;
        archives = tex-archives;
        js = tex-js;
        checkRelease = ./tex/tests/check_release.py;
        schemas = ./docs;
      };
      tex-tests = pkgs.callPackage ./tex/tests {
        release = tex-release;
        js = tex-js;
        inherit texliveInputs;
        documents = ./tex/testdocs;
      };
      tex-reference = pkgs.callPackage ./tex/reference {
        inherit texliveInputs;
        js = tex-js;
        site = tex-tests.site;
        documents = ./tex/testdocs;
      };
      # Phase 4: screening for the shared TikZ format.
      tex-formats = pkgs.callPackage ./tex/formats {
        inherit texliveInputs;
        documents = ./tex/testdocs;
      };
      browser-lazyfs = pkgs.callPackage ./spikes/browser-lazyfs { };
      # The spike's page and runner, serving the phase 3 site.
      browser-lazyfs-tex = pkgs.callPackage ./spikes/browser-lazyfs {
        engine = engine.wasm;
        variant = "-tex";
        siteOverride = tex-tests.site;
      };
      browser-lazyfs-custom = pkgs.callPackage ./spikes/browser-lazyfs {
        engine = engine.wasm;
        variant = "-custom";
        referenceSite = browser-lazyfs.site;
      };
    in
    {
      # Build inputs of the spike, exposed for inspection (`nix build .#index`, …).
      packages.${system} = {
        inherit (browser-lazyfs)
          busytex
          texmf-standard
          texmf-lazy
          index
          hybrid-inputs
          bundles
          site
          ;
        # Phase 2: the pdfTeX-only engine, and the spike's site built with it.
        engine = engine.wasm;
        engine-native-tools = engine.native-tools;
        site-custom = browser-lazyfs-custom.site;
        engine-texlive2023 = engine-texlive2023.wasm;
        # Phase 3: the TeX trees of the two scopes, and the file index.
        texlive-medium = texliveInputs.medium;
        texlive-full = texliveInputs.full;
        inherit tex-index tex-index-loads;
        tex-bundle-trace = tex-bundle.trace;
        tex-bundle = tex-bundle.bundle;
        inherit tex-archives tex-release;
        tex-site = tex-tests.site;
        # Phase 6: the wrapper library.
        inherit tex-js;
        # Phase 5: the reference set for quartz's PDF to SVG converter.
        tex-reference = tex-reference.reference;
      };

      apps.${system} = {
        # Serve the spike page on http://127.0.0.1:8040/ (arguments go to tools/serve.py).
        browser-lazyfs = {
          type = "app";
          program = "${browser-lazyfs.serve}/bin/serve-browser-lazyfs";
          meta.description = "Serve the browser-lazyfs spike page";
        };
        # Screen TikZ libraries for changes to documents that do not load them.
        tex-screen-libraries = {
          type = "app";
          program = "${tex-formats.screen-libraries}/bin/screen-libraries";
          meta.description = "Screen TikZ libraries for side effects on other documents";
        };
        # The same with the custom engine (tex/engine).
        browser-lazyfs-custom = {
          type = "app";
          program = "${browser-lazyfs-custom.serve}/bin/serve-browser-lazyfs-custom";
          meta.description = "Serve the browser-lazyfs spike page with the custom engine";
        };
        browser-lazyfs-test-custom = {
          type = "app";
          program = "${browser-lazyfs-custom.browser-test}/bin/test-browser-lazyfs-custom";
          meta.description = "Run the browser-lazyfs suite with the custom engine";
        };
        # Phase 3: the spike page on the TeX resources' site (suite "scopes").
        tex-serve = {
          type = "app";
          program = "${browser-lazyfs-tex.serve}/bin/serve-browser-lazyfs-tex";
          meta.description = "Serve the spike page with the phase 3 TeX resources";
        };
        tex-browser-test = {
          type = "app";
          program = "${browser-lazyfs-tex.browser-test}/bin/test-browser-lazyfs-tex";
          meta.description = "Run a spike suite (for example --configs scopes) on the phase 3 TeX resources";
        };
        # Phase 7: assemble a release with its tag in the releaseArchive URLs, and check it.
        tex-release-assemble = {
          type = "app";
          program = "${tex-release.assemble}/bin/tex-release-assemble";
          meta.description = "Assemble and check the release files for a tag (TAG OUT [OWNER/REPO])";
        };
        # Run the measurement suite in headless Chromium (arguments go to tools/run_browser.py).
        browser-lazyfs-test = {
          type = "app";
          program = "${browser-lazyfs.browser-test}/bin/test-browser-lazyfs";
          meta.description = "Run the browser-lazyfs suite in headless Chromium";
        };
      };

      # `nix flake check`: the resource and format tests in Node, the release
      # check, the format contents screening, the SVG reference check, the
      # library's test in Chromium, and our engine against the published
      # BusyTeX build (the spike's tests with both engines).
      checks.${system} = {
        browser-lazyfs-engine-custom = browser-lazyfs-custom.engine-tests;
        tex-format-contents = tex-formats.format-contents-check;
        tex-resources = tex-tests.tests;
        tex-release = tex-tests.release-check;
        tex-reference = tex-reference.check;
        tex-js-browser = pkgs.callPackage ./js/tests {
          js = tex-js;
          site = tex-tests.site;
          documents = ./tex/testdocs;
        };
      };

      # Tools for working on the spike by hand: Node for the tests, Chromium for
      # the browser suite, native TeX Live (same tree) for reference output, and
      # pdftoppm (poppler-utils) to render PDFs for visual comparison.
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.python3
          pkgs.nodejs
          pkgs.chromium
          pkgs.poppler-utils
          browser-lazyfs.texmf-lazy
        ];
      };
    };
}
