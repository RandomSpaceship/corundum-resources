# js: the wrapper library

The library that quartz imports to run the LaTeX engine. It is TypeScript,
and each release has it in `js/` ([`docs/index-format.md`](../docs/index-format.md)).
[`docs/overview.md`](../docs/overview.md) explains how a compile works.

| File | What it is |
|---|---|
| `client.js` | The API for quartz, as an ES module. It runs on the main thread. |
| `worker.js` | The engine's Web Worker, as a classic script (it loads `busytex.js` with `importScripts`). |
| `types/client.d.ts` | The TypeScript declarations of the API. |
| `core.cjs` | Not in the release. The synchronous engine, the scope table and the log parsing, for Node: the tests, the bundle trace and the reference set use it. |

`nix build .#tex-js` checks the types with `tsc` and makes the files with
esbuild.

## Use in quartz

```ts
import { createTexEngine } from './vendor/quartz-tex/js/client.js';

const tex = createTexEngine({
  baseUrl: 'http://quartz-tex.localhost/',   // the custom scheme; ends with '/'
  createWorker: () => new Worker(new URL('./vendor/quartz-tex/js/worker.js', import.meta.url)),
  scope: savedScope,                          // 'medium' (default) or 'full'
  installedPackages: await listPackageCache(),
  onProgress: ({ stage, loaded, total }) => showStartProgress(stage, loaded, total),
});

await tex.start();   // optional: start early, for example when the user edits a LaTeX block

for (;;) {
  const result = await tex.compile(source, { format: 'pdflatex' });
  if (result.status === 'ok') { await convertAndCache(result.pdf); break; }
  if (result.status === 'needsPackages') {
    // Warn for packages without releaseArchive (mirror packages). Show progress.
    await downloadVerifyUnpack(result.packages);
    await tex.packagesInstalled(result.packages.map((packageNeed) => packageNeed.name));
    continue;
  }
  if (result.status === 'needsScope') {
    // Warn, and save the scope for the device.
    await tex.setScope('full');
    continue;
  }
  showErrors(result);  // 'error' (with line numbers), 'timeout' or 'crashed'
  break;
}
```

quartz makes the worker, because a worker must come from the app's own
origin. The worker loads the engine, the index and the bundle from
`baseUrl`.

## What `baseUrl` must serve

The release files at their release paths, and the installed packages:

| Path | Contents |
|---|---|
| `busytex/busytex.js`, `busytex/busytex.wasm` | The engine. Serve `busytex.wasm` with `Content-Type: application/wasm`, so that the worker can compile it during the download. |
| `bundle.tar`, `manifest.json` | The bundle, and the manifest (for `formatKey()`). |
| `index/index-medium.json`, `index/index-full-extra.json`, `index/generated/…` | The index and the generated files. |
| `texlive/texmf-dist/<path>` | The files of the installed packages, from the package cache. |

The worker reads TeX files with synchronous `GET` requests (`responseType`
`arraybuffer`). Responses to another origin need
`Access-Control-Allow-Origin`.

## The API

| Method | What it does |
|---|---|
| `start()` | Starts the worker, if it is not running. Reports progress with `onProgress`. |
| `compile(source, { format, timeoutMs })` | Compiles a document. `format` is `'pdflatex'` (default) or a format that `buildFormat()` or `loadFormat()` gave. |
| `buildFormat(name, source, { mylatexformat, timeoutMs })` | Builds a format on top of `pdflatex.fmt`. With `mylatexformat`, `source` is a document whose preamble goes into the format. Without it, `source` must end with `\dump`. |
| `loadFormat(name, bytes)` | Loads a format from quartz's cache. |
| `formatKey(source, { mylatexformat })` | The cache key of a format: a SHA-512 of the engine, the bundle, the index files, the upstream versions and the source. A new release with a changed package gives a new key. |
| `packagesInstalled(names)` | Tells the engine about new packages in the package cache. |
| `setScope(scope)` | Starts the worker again in another scope. |
| `scope` | The current scope. |
| `stop()` | Stops the worker. The next operation starts a new one. |

One operation runs at a time, also `start()`. The others wait in order.
Only `stop()` acts at once, also during a compile.

## Results

`compile()` and `buildFormat()` give an object with a `status`:

| Status | Fields |
|---|---|
| `ok` | `pdf` (or `fmt` for `buildFormat()`). `compile()` also gives `mirrorPackages`: the packages that it read and that the release does not host. |
| `needsPackages` | `packages`: `{ name, revision, bytes, sha512, releaseArchive }` for each package, with its dependencies. `releaseArchive` is `null` for a package from the TeX Live mirrors. Also `missingFiles`. |
| `needsScope` | `scope: 'full'`, `missingFiles` |
| `error` | `errors`: `{ message, line, context }`. `line` is the line of the document, or `null`. |
| `timeout` | `timeoutMs`. The worker was stopped. |
| `crashed` | `message`. The engine aborted, and the worker was stopped. |

The results of a run (all except `timeout` and `crashed`) also have `log`,
`runMs`, and `filesLoaded` and `bytesLoaded` (the files that the run read
with a request).

After `timeout` or `crashed`, the next operation starts a new worker with
the same scope, packages and formats.

An operation rejects its promise if the worker cannot start (for example, a
file at `baseUrl` is missing). The next operation tries the start again.

TeX stops at the first missing file, so a document can need more than one
round of `needsPackages`. Show one progress view for all rounds of a compile.

## Tests

- `tex/tests/` (Node): the engine with the release, installs in rounds,
  scopes, errors and copied text. Check `tex-resources`.
- `js/tests/` (headless Chromium): the client with the real worker: start
  and progress, installs, formats, timeout and restart, scope change. Check
  `tex-js-browser`.
