# corundum's TeX resources, built with lazytex's functions (lazytex's
# docs/child-repos.md). lazytex's release is the parent: it has the engine,
# the library, the general bundle, the full index and most hosted packages.
#
#   index     index-medium.json and index-full-extra.json, narrowed from the
#             full index of lazytex's release (scopes.json)
#   trace     the files that corundum's bundle documents read, also with a
#             format of their own preamble (bundle/bundle-documents.json)
#   bundle    bundle-corundum.tar: those files, without the files of lazytex's
#             bundle
#   archives  the packages of corundum's bundle that lazytex does not host, and
#             medium.tar.xz (the medium layer, for offline use)
#   loads     the measured loads records of those packages
#   release   corundum's release (tag "development"); its manifest also lists
#             the files that corundum uses from lazytex's release
#   check     lazytex's release check, with the parent
#   site      what corundum serves: both releases in one directory, and the
#             full tree as a stand-in for installed packages (for the tests)
{
  lib,
  lt,
  parent,
  commit ? null,
}:
let
  scopes = lib.importJSON ./scopes.json;
  mediumTree = lt.texlive.treeOf scopes.medium;
  scope = [
    "index-medium.json"
    "index-${scopes.rest}.json"
  ];

  index = lt.narrowIndex {
    name = "corundum-tex-index";
    full = "${parent}/index";
    layers = [
      {
        name = "medium";
        tree = mediumTree;
      }
    ];
    inherit (scopes) rest;
  };

  # The trace runs in the medium scope, the scope that corundum starts in.
  mediumSite = lt.site {
    name = "corundum-tex-site-medium";
    inherit index;
    tree = mediumTree;
  };
  trace = lt.traceBundle {
    name = "corundum-tex-bundle-trace";
    site = mediumSite;
    scope = [ "index/index-medium.json" ];
    definition = ./bundle/bundle-documents.json;
    documents = ./testdocs;
  };
  bundle = lt.packBundle {
    name = "corundum-tex-bundle";
    site = mediumSite;
    scope = [ "index/index-medium.json" ];
    inherit trace;
    excludeBundles = [ "${parent}/bundle.tar" ];
    withFormat = false;
  };

  archives = lt.makeArchives {
    name = "corundum-tex-archives";
    inherit index scope;
    inherit (scopes) hosted;
    bundles = [ bundle ];
    offline = [ "medium" ];
  };
  loads = lt.measureLoads {
    name = "corundum-tex-loads";
    site = lt.site {
      name = "corundum-tex-site-full";
      inherit index;
      tree = lt.texlive.full;
    };
    scope = map (file: "index/${file}") scope;
    packages = "${archives}/archives.json";
  };

  release = lt.makeRelease {
    name = "corundum-tex-release";
    repository = "RandomSpaceship/corundum-resources";
    inherit index archives parent commit;
    bundles = {
      "bundle-corundum.tar" = bundle;
    };
    loads = [ loads ];
  };
in
{
  inherit
    mediumTree
    index
    trace
    bundle
    archives
    loads
    release
    ;
  check = lt.checkRelease {
    name = "corundum-tex-release-check";
    inherit release parent;
  };
  site = lt.appSite {
    name = "corundum-tex-site";
    inherit release parent;
    tree = lt.texlive.full;
  };
}
