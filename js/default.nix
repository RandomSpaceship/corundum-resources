# Phase 6: the wrapper library (js/). TypeScript, checked with tsc and
# bundled with esbuild.
#
#   core.cjs   the synchronous engine, scope table and log parsing, for Node
#              (tests and build tools)
#   types/     the TypeScript declarations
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
    cp -r ${./.}/. source
    chmod -R u+w source
    cd source
    tsc --noEmit -p .
    mkdir -p $out
    esbuild src/core.ts --bundle --platform=neutral --format=cjs --target=es2022 --outfile=$out/core.cjs
    tsc -p . --emitDeclarationOnly --outDir $out/types
  ''
