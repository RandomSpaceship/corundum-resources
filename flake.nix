{
  description = "corundum-resources: the TeX resources of the corundum app, on top of lazytex";

  inputs = {
    # lazytex: the engine, the library, the full index, the hosted packages
    # and the build tools. The tag of the parent release
    # (tex/lazytex-release/default.nix): change both together.
    lazytex.url = "github:RandomSpaceship/lazytex/v0.0.1-rc.0";
    # lazytex's nixpkgs, so that our TeX trees come from the same TeX Live as
    # lazytex's index.
    nixpkgs.follows = "lazytex/nixpkgs";
  };

  # corundum's scopes, bundle and release (tex/), built with lazytex's
  # functions. Also the SVG reference set (phase 5), and the phase 1 spike.
  # See README.md and AGENTS.md.
  outputs =
    {
      self,
      nixpkgs,
      lazytex,
      ...
    }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      inherit (pkgs) lib;
      lt = lazytex.lib.${system};
      # lazytex's published release, pinned by its tag and SHA-512.
      parent = pkgs.callPackage ./tex/lazytex-release { };

      corundum = import ./tex {
        inherit lib lt parent;
        # Only the release workflow's assemble uses it (lazytex's makeRelease).
        commit = self.rev or self.dirtyRev or null;
      };
      tex-reference = pkgs.callPackage ./tex/reference {
        texliveFull = lt.texlive.full;
        js = lt.library;
        site = corundum.site;
        tests = "${lazytex}/tests";
        documents = ./tex/testdocs;
        bundleDefinition = ./tex/bundle/bundle-documents.json;
      };
      tex-tests = pkgs.callPackage ./tex/tests {
        js = lt.library;
        site = corundum.site;
        lazytexTests = "${lazytex}/tests";
        documents = ./tex/testdocs;
        bundleDefinition = ./tex/bundle/bundle-documents.json;
      };

      browser-lazyfs = pkgs.callPackage ./spikes/browser-lazyfs { };
      browser-lazyfs-custom = pkgs.callPackage ./spikes/browser-lazyfs {
        engine = lt.engine;
        variant = "-custom";
        referenceSite = browser-lazyfs.site;
      };
    in
    {
      packages.${system} = {
        # corundum's resources (tex/default.nix).
        tex-index = corundum.index;
        tex-bundle-trace = corundum.trace;
        tex-bundle = corundum.bundle;
        tex-archives = corundum.archives;
        tex-loads = corundum.loads;
        tex-release = corundum.release;
        tex-site = corundum.site;
        texlive-medium = corundum.mediumTree;
        # The parent release (built from the flake input), so that CI keeps
        # it in its cache.
        lazytex-release = parent;
        # Phase 5: the reference set for corundum's PDF to SVG converter.
        tex-reference = tex-reference.reference;
        # Phase 1: the spike's build inputs, exposed for inspection.
        inherit (browser-lazyfs)
          busytex
          texmf-standard
          texmf-lazy
          index
          hybrid-inputs
          bundles
          site
          ;
        site-custom = browser-lazyfs-custom.site;
      };

      apps.${system} = {
        # The release workflow: corundum's release files for a tag, checked.
        tex-release-assemble = {
          type = "app";
          program = "${corundum.release.assemble}/bin/corundum-tex-release-assemble";
          meta.description = "Assemble and check corundum's release files for a tag (TAG OUT [OWNER/REPO])";
        };
        # Makes tex/tests/format-pin.json again (the format equality test).
        format-pin = {
          type = "app";
          program = "${tex-tests.pin}/bin/format-pin";
          meta.description = "Make the pin of the format equality test again (FOLDER of .fmt files from a self-test run)";
        };
        # Phase 1: the spike page, with the published engine or lazytex's.
        browser-lazyfs = {
          type = "app";
          program = "${browser-lazyfs.serve}/bin/serve-browser-lazyfs";
          meta.description = "Serve the browser-lazyfs spike page";
        };
        browser-lazyfs-custom = {
          type = "app";
          program = "${browser-lazyfs-custom.serve}/bin/serve-browser-lazyfs-custom";
          meta.description = "Serve the browser-lazyfs spike page with lazytex's engine";
        };
        browser-lazyfs-test = {
          type = "app";
          program = "${browser-lazyfs.browser-test}/bin/test-browser-lazyfs";
          meta.description = "Run the browser-lazyfs suite in headless Chromium";
        };
        browser-lazyfs-test-custom = {
          type = "app";
          program = "${browser-lazyfs-custom.browser-test}/bin/test-browser-lazyfs-custom";
          meta.description = "Run the browser-lazyfs suite with lazytex's engine";
        };
      };

      # `nix flake check`: corundum's release (with its parent), the Node tests
      # of corundum's bundle and formats, the SVG reference check, and lazytex's engine against the published BusyTeX
      # build (the spike's tests with both engines).
      checks.${system} = {
        tex-release = corundum.check;
        tex-resources = tex-tests.tests;
        tex-format-equality = tex-tests.formatEquality;
        tex-reference = tex-reference.check;
        browser-lazyfs-engine-custom = browser-lazyfs-custom.engine-tests;
      };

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
