# corundum: synchronous XHR over a Tauri custom scheme (2026-10-17)

The maintainer and an agent did this test in the corundum repo, from corundum's
task `docs/tasks/latex-sync-xhr-test.md`. The test code is temporary and is
not committed in corundum yet. Raw results:
[`corundum-sync-xhr/`](../corundum-sync-xhr/) (one JSON file for each run).

## Result

**WebView2 (Windows): synchronous XHR from a worker to a Tauri custom URL
scheme works.** `responseType = 'arraybuffer'` works too. All 206 test files
had the correct size and checksum, in every run. The lazy file node from
phase 1 (variant B) can fetch its files over the custom scheme as designed.

**Android System WebView (Pixel 9): it works too, but each request costs about
9–15 ms**, against about 1.1 ms on Windows. All content was correct. See
"Android" below.

WKWebView (iOS) is **not tested yet**. It needs a Mac to build. WebKit is
still the most likely to fail.

## Conditions

- Windows 11 Home 10.0.26200, WebView2 155 (`Edg/155.0.0.0`), Tauri 2.12.4.
- The Rust code was a debug build (no optimization) in every run.
- Two kinds of page: the Vite dev server (`http://127.0.0.1:1420`), and the
  production page from Tauri's own scheme (`http://tauri.localhost`).
- The test scheme `qtex` is at `http://qtex.localhost/`. The page and the
  scheme have different origins, so every request is cross-origin. The scheme
  sends `Access-Control-Allow-Origin: *`.
- The handler is asynchronous
  (`register_asynchronous_uri_scheme_protocol` plus `spawn_blocking`). It reads
  each whole file from disk for each request. It sends `Content-Length`, no
  compression and no `Range` support, as the lazy node expects.
- Files: 1 file of 4 KiB, 200 files of 1–20 KiB, and 5 files of 1, 1, 2, 2
  and 5 MiB. The worker fetches them one after another, as the engine does.
- Times come from `performance.now()`. Without cross-origin isolation,
  WebView2 rounds them to 0.1 ms.

## Numbers

Times are for each request, over the 200 small files. Throughput is for the 5
large files (1 MB = 1,000,000 bytes).

| Run | Sync XHR (worker): median / p90 / max | Sync XHR: large files | `fetch()` (worker): median / p90 / max | `fetch()` (main thread): median / p90 / max |
|---|---|---|---|---|
| dev | 1.10 / 1.40 / 1.80 ms | 104.6 MB/s | 1.10 / 1.30 / 3.60 ms | 1.20 / 1.50 / 5.80 ms |
| dev, isolated | 1.13 / 1.27 / 1.87 ms | 117.5 MB/s | 1.07 / 1.20 / 4.28 ms | 1.08 / 1.27 / 2.21 ms |
| production page | 1.10 / 1.30 / 1.50 ms | 106.7 MB/s | 1.10 / 1.30 / 3.90 ms | 1.10 / 1.20 / 2.50 ms |
| production page, isolated | 1.08 / 1.21 / 1.63 ms | 111.0 MB/s | 1.11 / 1.31 / 3.39 ms | 1.05 / 1.16 / 3.41 ms |

`fetch()` throughput for the large files was 112–123 MB/s in all runs.

- **About 1.1 ms for each request, with or without XHR.** Synchronous XHR,
  `fetch()` in a worker and `fetch()` on the main thread cost the same. So the
  cost comes from the custom scheme (WebView2's request interception and the
  handler), not from synchronous XHR.
- **No fixed stall on each request.** The maximum stays under 2 ms for
  synchronous XHR. The 43 ms Nagle/delayed-ACK stall from phase 1 does not
  occur, because no TCP socket is used.
- **Lazy-loading cost.** With the preloaded "read" bundle from phase 1, the
  test documents fetch 0–34 files, so about 0–40 ms. `pgfplots` and
  `circuitikz` (17–34 requests, 1.6–1.8 MB) cost about 35–55 ms on first use.
  Without a bundle, a typical diagram fetches 100–170 files, so about
  110–190 ms plus the transfer time. Phase 1 measured about 1.9 ms for each
  request against a local HTTP server, so the custom scheme is faster.

## Fallbacks

| Item | Without COOP/COEP | With COOP/COEP |
|---|---|---|
| `crossOriginIsolated` | false | **true** |
| `SharedArrayBuffer` | no | **yes** |
| `Atomics.wait` in a worker | not available | **works** |
| JSPI (`WebAssembly.Suspending`, `WebAssembly.promising`) | **yes** | **yes** |

- Fallback 1 (`SharedArrayBuffer` + `Atomics.wait`) is possible on WebView2.
  The app's pages need `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp`. Tauri's `app.security.headers`
  setting sets them for production pages.
- With COEP, every cross-origin response must allow embedding. The scheme
  sends `Cross-Origin-Resource-Policy: cross-origin`. Synchronous XHR still
  works with isolation on.
- Fallback 2 (JSPI) is available on WebView2 155 without any setting.
- Fallback 3 (Asyncify) needs no webview feature.

## Android (2026-10-17)

Conditions: Pixel 9, Android 17, Android System WebView 156.0.8078.25, Tauri
2.12.4. Production page only (a debug APK). The `tauri android dev` page did
not load, for a cause not examined yet. The same files and handler as on
Windows, except where the table says otherwise.

| Run | Sync XHR (worker): median / p90 / max | Sync XHR: large files | `fetch()` (worker): median / p90 / max | `fetch()` (main thread): median / p90 / max |
|---|---|---|---|---|
| debug Rust | 13.60 / 17.10 / 29.00 ms | 31.1 MB/s | 12.90 / 15.30 / 19.20 ms | 13.80 / 16.30 / 25.50 ms |
| optimized Rust | 12.70 / 18.40 / 41.50 ms | 33.6 MB/s | 8.80 / 10.60 / 28.50 ms | 10.40 / 15.50 / 36.50 ms |
| optimized Rust, synchronous handler | 14.60 / 21.50 / 27.80 ms | 26.9 MB/s | 9.30 / 14.70 / 50.40 ms | 9.90 / 13.80 / 46.80 ms |
| optimized Rust, COOP/COEP set | 13.50 / 19.50 / 31.00 ms | 21.6 MB/s | 9.20 / 14.20 / 51.30 ms | 10.00 / 13.50 / 46.10 ms |

- **About 9–15 ms for each request.** Optimized Rust
  (`CARGO_PROFILE_DEV_OPT_LEVEL=3`) and Tauri's synchronous handler
  (`register_uri_scheme_protocol`) did not change it much. So the cost is in
  Android WebView's request interception and Tauri's Android bridge, not in
  the handler. Synchronous XHR is a little slower than `fetch()` in a worker.
- **Large files: 22–34 MB/s** with synchronous XHR, 27–51 MB/s with `fetch()`.
- **Cross-origin isolation did not work.** With `app.security.headers` set,
  `crossOriginIsolated` stayed false, so fallback 1 is not available on
  Android. The cause is not known: Tauri may not send the headers on Android,
  or Android WebView may not support isolation.
- **JSPI is available** (`WebAssembly.Suspending` and `promising`).
- **Android WebView does not give the handler a request body.** A `POST` to
  the scheme arrived with an empty body. Only use `GET` on the scheme. Send
  data to Rust with Tauri commands.

## What this means for the next phases

1. **Phase 3 (TeX resources):** on Android, the request count is the main
   lazy-loading cost. The test documents' 0–34 lazy requests cost about
   0–0.5 s, and `pgfplots` or `circuitikz` (17–34 requests) about 0.2–0.5 s
   on first use. Without a bundle, a typical diagram (100–170 requests) costs
   about 1.3–2.3 s. On Windows (about 1.1 ms each), the same counts cost little.
   So on Android, fewer and larger requests matter: for example, fetch a
   package's files from the `medium` layer in one request, or preload more.
   Measure the real engine over the scheme on the phone before choosing.
2. **Phase 3:** the custom scheme can serve one whole file for each request,
   with sizes from the index. It does not need `HEAD`, `Range` or compression.
3. **Phase 6 (JS wrapper):** the wrapper gets the scheme's base URL from corundum
   (`convertFileSrc('', '<scheme>')` in corundum). The URL differs by platform:
   `http://<scheme>.localhost/` on Windows and Android, and
   `<scheme>://localhost/` on macOS, iOS and Linux.
4. **Not measured yet:** the real engine and file node over the scheme, and
   WKWebView on iOS (phase 8).
