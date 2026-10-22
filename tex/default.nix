# quartz's TeX resources, built with lazytex's functions (lazytex's
# docs/child-repos.md). lazytex's release is the parent: it has the engine,
# the library, the general bundle, the full index and most hosted packages.
#
#   index     index-medium.json and index-full-extra.json, narrowed from the
#             full index of lazytex's release (scopes.json)
#   trace     the files that quartz's bundle documents read, also with a
#             format of their own preamble (bundle/bundle-documents.json)
#   bundle    bundle-quartz.tar: those files, without the files of lazytex's
#             bundle
#   archives  the packages of quartz's bundle that lazytex does not host, and
#             medium.tar.xz (the medium layer, for offline use)
#   loads     the measured loads records of those packages
#   release   quartz's release (tag "development"); its manifest also lists
#             the files that quartz uses from lazytex's release
#   check     lazytex's release check, with the parent
#   site      what quartz serves: both releases in one directory, and the
#             full tree as a stand-in for installed packages (for the tests)
{
  lib,
  lt,
  parent,
}:
let
  scopes = lib.importJSON ./scopes.json;
  mediumTree = lt.texlive.treeOf scopes.medium;
  scope = [
    "index-medium.json"
    "index-${scopes.rest}.json"
  ];

  index = lt.narrowIndex {
    name = "quartz-tex-index";
    full = "${parent}/index";
    layers = [
      {
        name = "medium";
        tree = mediumTree;
      }
    ];
    inherit (scopes) rest;
  };

  # The trace runs in the medium scope, the scope that quartz starts in.
  mediumSite = lt.site {
    name = "quartz-tex-site-medium";
    inherit index;
    tree = mediumTree;
  };
  trace = lt.traceBundle {
    name = "quartz-tex-bundle-trace";
    site = mediumSite;
    scope = [ "index/index-medium.json" ];
    definition = ./bundle/bundle-documents.json;
    documents = ./testdocs;
  };
  bundle = lt.packBundle {
    name = "quartz-tex-bundle";
    site = mediumSite;
    scope = [ "index/index-medium.json" ];
    inherit trace;
    excludeBundles = [ "${parent}/bundle.tar" ];
    withFormat = false;
  };

  archives = lt.makeArchives {
    name = "quartz-tex-archives";
    inherit index scope;
    inherit (scopes) hosted;
    bundles = [ bundle ];
    offline = [ "medium" ];
  };
  loads = lt.measureLoads {
    name = "quartz-tex-loads";
    site = lt.site {
      name = "quartz-tex-site-full";
      inherit index;
      tree = lt.texlive.full;
    };
    scope = map (file: "index/${file}") scope;
    packages = "${archives}/archives.json";
  };

  release = lt.makeRelease {
    name = "quartz-tex-release";
    repository = "RandomSpaceship/quartz-resources";
    inherit index archives parent;
    bundles = {
      "bundle-quartz.tar" = bundle;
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
    name = "quartz-tex-release-check";
    inherit release parent;
  };
  site = lt.appSite {
    name = "quartz-tex-site";
    inherit release parent;
    tree = lt.texlive.full;
  };
}
