# How it works

This page is the entry point. It tells what this repo builds, how quartz
uses it, and how a compile works from start to end. The
[README](../README.md) has the terms, and [`AGENTS.md`](../AGENTS.md) has
the decisions and their reasons.

## The parts

```text
 this repo (Nix)                                   quartz (Tauri app)
 ─────────────────────────────                    ────────────────────────────────────────
 tex/engine    pdfTeX → WebAssembly  ─┐            webview
 tex/index     file index (JSON)      │  release     client.js ── worker.js ── engine (wasm)
 tex/bundle    bundle.tar             ├─────────►       │  ▲            │ synchronous file reads
 tex/archives  package archives      │  manifest       │  │ results     ▼
 js/           client.js, worker.js  ─┘  .json          │  │         custom URL scheme
                                                        ▼  │            │
                                                   Rust side ◄──────────┘
                                                   package cache, downloads,
                                                   PDF → SVG (hayro-svg), SVG cache
```

### Built here

| Part | What it is |
|---|---|
| Engine | Upstream pdfTeX from the TeX Live 2026.1 source, compiled to WebAssembly with BusyTeX's scripts and Emscripten. No patches. `busytex.wasm` is 1.4 MB. |
| TeX files | The frozen TeX Live 2025, from nixpkgs. |
| Index | Each TeX Live package with its files, sizes, SHA-512 and dependencies. `index-medium.json` is the default scope. `index-full-extra.json` adds the rest of TeX Live that pdfTeX can use. |
| Bundle | `bundle.tar`: the files that typical diagrams read (235 files), and `pdflatex.fmt`. quartz ships it. |
| Package archives | The hosted packages (for example `pgfplots`, `circuitikz`), one archive each, and all of `medium` as one archive for offline use. They are on GitHub releases. Mirror packages (all other packages) come from the TeX Live mirrors. |
| Wrapper library | `js/`, in TypeScript. `client.js` is the API for quartz's main thread. `worker.js` holds the engine in a Web Worker. |
| Release | All of the above, with `manifest.json`: the size and SHA-512 of each file, and the upstream versions. |
| Tests | Node tests of the engine, the installs and the formats, a screening of the shared format's contents, a check of the release files, a browser test of the client in Chromium, and a reference set for SVG converters. `nix flake check` runs all of them, also on GitHub Actions. |

### Done in quartz

- **The webview** runs the library. The engine runs in a worker, so the app
  does not freeze during a compile.
- **The Rust side**:
  - serves the TeX files over a custom URL scheme;
  - downloads, verifies and unpacks packages into a package cache;
  - converts each PDF to SVG with hayro-svg, and caches the SVG.
- **pdf.js** shows the PDF files of the vault, with selectable text and the
  theme's colours.

## A compile, step by step

1. **Start.** quartz starts the worker early, for example when the user
   starts to edit a LaTeX block. The worker loads the engine, the index and
   the bundle. This takes about 0.09 s on a desktop (the spike took about 0.6 s on
   a Pixel 9). The worker then stays alive.
2. **Compile.** `compile(source)` runs pdfTeX in the worker. TeX reads each
   file from the bundle, or with a synchronous request to quartz's scheme.
   The engine sees only the files of installed packages, so it never waits
   for a download.
3. **Result.** The result has one of these values:

   | Status | Meaning | What quartz does |
   |---|---|---|
   | `ok` | A PDF, and the packages that the compile read (`packagesRead`). | Convert to SVG, and cache it. |
   | `needs` | Packages that are not installed, each with the reason, and files that no loaded index has. | For packages: read their archives from the index. Show a warning (for mirror packages) and the progress. Download, verify the SHA-512, unpack, call `packagesInstalled()`, and compile again. For files: call `findScope()`, show a warning, call `setScope()`, and compile again. If no scope has the files, show the errors. |
   | `error` | TeX's messages, with line numbers. | Show them in the editor. |
   | `timeout`, `crashed` | The compile did not finish. The client stopped the worker. | Show the error. The next compile starts a new worker, with the same packages and formats. |

   A document can need more than one round of installs, because TeX stops at
   the first missing file. Show one progress view for all rounds of a
   compile.
4. **Display.** quartz caches the SVG without changes. The theme applies when
   quartz shows it: black becomes `currentColor`. A note view never needs the
   engine.

## Formats

A format is a saved state of TeX after it read LaTeX and some packages. A
compile that starts from a format is faster.

- `pdflatex.fmt` is in the bundle.
- quartz builds the shared TikZ format, and one format for each user
  preamble, on the device with `buildFormat()`. It caches each format with the
  key from `formatKey()`: the engine, the bundle, the index files and the
  source.
- A format works only with the engine build that made it.

## How the work is done

- The work has phases. A plan comes first, and the maintainer approves it.
  The results go into [`docs/findings/`](findings/), with dates, versions and
  conditions.
- Every build is in Nix, so it is easy to repeat on any machine and on
  GitHub Actions. `nix flake check` must pass.
- Upstream projects are used without forks. Only build settings and our own
  wrapper code change their behaviour.
- AI contributions have one commit for each step, with `[AI]` at the start of
  the subject. The maintainer pushes.
- Documentation uses Simplified Technical English (ASD-STE100).

## Status (2026-10-18)

| Phase | Status |
|---|---|
| 1. Browser test of lazy file loading | Complete |
| 2. Custom engine build | Complete |
| 3. TeX resources (index, bundle, archives) | Complete |
| 4. Format file | Partly done: `pdflatex.fmt` is in the bundle. quartz owns the shared format. |
| 5. SVG output | Complete: quartz converts in Rust. This repo has the reference set. |
| 6. Wrapper library | Complete in this repo: the library is in the release, with its API in `js/README.md`. quartz's integration is next. |
| 7. Release pipeline | Not started |
| 8. Mobile measurements | Not started |
