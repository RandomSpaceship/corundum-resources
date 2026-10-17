# Phase 6: the wrapper library (js/). TypeScript, checked with tsc and
# bundled with esbuild.
#
#   client.js  the API for quartz (ES module)
#   worker.js  the engine's worker (classic script, for importScripts)
#   core.cjs   the synchronous engine, scope table and log parsing, for Node
#              (tests and build tools)
#   types/     the TypeScript declarations (client.d.ts for quartz)
{
  runCommand,
  typescript,
  esbuild,
}:
runCommand "tex-js"
  {
    nativeBuildInputs = [
      typescript
      esbuild
    ];
  }
  ''
    # Only the sources: a change to the tests must not build the library
    # (and so the bundle and the archives) again.
    mkdir source
    cp -r ${./src} source/src
    cp ${./tsconfig.json} source/tsconfig.json
    chmod -R u+w source
    cd source
    tsc --noEmit -p .
    mkdir -p $out
    esbuild src/client.ts --bundle --format=esm --target=es2022 --outfile=$out/client.js
    esbuild src/worker.ts --bundle --format=iife --target=es2022 --outfile=$out/worker.js
    esbuild src/core.ts --bundle --platform=neutral --format=cjs --target=es2022 --outfile=$out/core.cjs
    tsc -p . --emitDeclarationOnly --outDir $out/types
  ''
