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

  # Everything here is for phase 1 so far: the browser-lazyfs spike. Later
  # phases add the custom engine build, TeX resources and release pipeline
  # (see AGENTS.md and README.md).
  outputs =
    { nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      browser-lazyfs = pkgs.callPackage ./spikes/browser-lazyfs { };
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
      };

      apps.${system} = {
        # Serve the spike page on http://127.0.0.1:8040/ (arguments go to tools/serve.py).
        browser-lazyfs = {
          type = "app";
          program = "${browser-lazyfs.serve}/bin/serve-browser-lazyfs";
          meta.description = "Serve the browser-lazyfs spike page";
        };
        # Screen TikZ libraries for changes to documents that do not load them.
        browser-lazyfs-screen = {
          type = "app";
          program = "${browser-lazyfs.screen-libraries}/bin/screen-libraries";
          meta.description = "Screen TikZ libraries for side effects on other documents";
        };
        # Run the measurement suite in headless Chromium (arguments go to tools/run_browser.py).
        browser-lazyfs-test = {
          type = "app";
          program = "${browser-lazyfs.browser-test}/bin/test-browser-lazyfs";
          meta.description = "Run the browser-lazyfs suite in headless Chromium";
        };
      };

      # `nix flake check`: engine correctness tests in Node.
      checks.${system} = {
        browser-lazyfs-engine = browser-lazyfs.engine-tests;
        browser-lazyfs-format-contents = browser-lazyfs.format-contents-check;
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
