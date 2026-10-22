{
  description = "quartz-resources: the TeX resources of the quartz app, on top of lazytex";

  inputs = {
    # lazytex: the engine, the library, the full index, the hosted packages
    # and the build tools. Its flake.lock pins the commit.
    lazytex.url = "github:RandomSpaceship/lazytex";
    # lazytex's nixpkgs, so that our TeX trees come from the same TeX Live as
    # lazytex's index.
    nixpkgs.follows = "lazytex/nixpkgs";
  };

  # quartz's scopes, bundle and release (tex/), built with lazytex's
  # functions. Also the SVG reference set (phase 5), and the phase 1 spike.
  # See README.md and AGENTS.md.
  outputs =
    { nixpkgs, lazytex, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      inherit (pkgs) lib;
      lt = lazytex.lib.${system};
      # lazytex's release. Until lazytex publishes one, it is built from the
      # flake input. Then: fetch the published release, pinned by its tag and
      # the SHA-512 of its index (docs/plans/repo-split.md).
      parent = lazytex.packages.${system}.release;

      quartz = import ./tex {
        inherit lib lt parent;
      };
      tex-reference = pkgs.callPackage ./tex/reference {
        texliveFull = lt.texlive.full;
        js = lt.library;
        site = quartz.site;
        tests = "${lazytex}/tests";
        documents = ./tex/testdocs;
        bundleDefinition = ./tex/bundle/bundle-documents.json;
      };
      tex-tests = pkgs.callPackage ./tex/tests {
        js = lt.library;
        site = quartz.site;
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
        # quartz's resources (tex/default.nix).
        tex-index = quartz.index;
        tex-bundle-trace = quartz.trace;
        tex-bundle = quartz.bundle;
        tex-archives = quartz.archives;
        tex-loads = quartz.loads;
        tex-release = quartz.release;
        tex-site = quartz.site;
        texlive-medium = quartz.mediumTree;
        # The parent release (built from the flake input), so that CI keeps
        # it in its cache.
        lazytex-release = parent;
        # Phase 5: the reference set for quartz's PDF to SVG converter.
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
        # The release workflow: quartz's release files for a tag, checked.
        tex-release-assemble = {
          type = "app";
          program = "${quartz.release.assemble}/bin/quartz-tex-release-assemble";
          meta.description = "Assemble and check quartz's release files for a tag (TAG OUT [OWNER/REPO])";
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

      # `nix flake check`: quartz's release (with its parent), the Node tests
      # of quartz's bundle and formats, the SVG reference check, and lazytex's engine against the published BusyTeX
      # build (the spike's tests with both engines).
      checks.${system} = {
        tex-release = quartz.check;
        tex-resources = tex-tests.tests;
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
