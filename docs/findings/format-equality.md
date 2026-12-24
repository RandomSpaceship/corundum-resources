# Is a format built in the app the same as one built in Node? (2026-12-24)

Phase 4 had one open item: a test that a format built on the device is the
same as one built in Node.

## Results

- **The two formats are the same, byte for byte.** corundum's default `tikz`
  preamble gives a 4,829,618-byte format in both. The SHA-256 is
  `85963cbf55fe19fc599facbaa0c0c15568291760be24e1913ad123b6b7bdfb03`. No field
  needs a mask: the format has no time stamp, no path and no random value.
- **The format name is in the format.** The app names a format with its key
  (`formatKey()`, 128 hexadecimal characters), and that name is the TeX jobname.
  Two names give two different formats of the same preamble (4,829,618 and
  4,829,716 bytes). So the Node build must use the app's name.
- **The comment lines of the preamble are in the format.**
  [`tex/testdocs/tikz-block.tex`](../../tex/testdocs/tikz-block.tex) has 6
  comment lines at its start. Built as it is, its format has 4,829,600 bytes,
  18 fewer than the app's. The format is compressed, so a small change spreads:
  `cmp -l` counts 4,478,877 different bytes before the shorter file ends. The same file without its `%` lines gives the
  app's format exactly. The test removes these lines.
- **The body of the document does not change the format.** `mylatexformat`
  stops at `\begin{document}`. The Node format of the body of the first
  self-test block and of an unrelated body give the same bytes, with the same
  name.
- **The app builds one format for each block, not for each preamble.**
  `formatKey()` uses the whole source after `normalizeSource()`, with the body.
  The two good blocks of the self-test note `tikz.md` have the same preamble,
  and the app made two 4.8 MB formats (keys `91b48080…` and `0d1db1c4…`). The
  third `.fmt` file in the folder (`5f61b59b…`) is a format of another source.
  This is outside the question of this test, but it costs disk and build time:
  see "Decision".

## Conditions

| Item | Value |
|---|---|
| App | corundum commit `3e0ad59b3563a2c609427240d32b9a98873af56e`, Linux (WebKitGTK), `selftest/run.sh release tikz`, exit 0 |
| TeX release | `v0.0.1-rc.0`, installed by the self-test from the release assets |
| Engine, bundles | The same bytes as this repo's Nix build: SHA-512 of `busytex.js`, `busytex.wasm`, `bundle.tar` and `bundle-corundum.tar` are equal. `index-medium.json` and `manifest.json` of the installed release differ from the local build (tag `development`, no commit). The format does not depend on them. |
| Node | `buildFormat()` of lazytex's library, `mylatexformat: true`, a new engine for each build, the `medium` scope, with the helpers of lazytex's `formats.test.cjs` |
| Source of the app format | corundum's default preamble, by the code of the `core-latex` plugin (`tikzDocument()`), around each block of `selftest/vault/tikz.md` |

The app's formats are in `corundum/.scratch/selftest-tex/formats/`.

| Format | App SHA-256 | Node SHA-256 | Same |
|---|---|---|---|
| Block 1, key `91b48080…` | `85963cbf…bdfb03` | `85963cbf…bdfb03` | yes |
| Block 3, key `0d1db1c4…` | `1c237e09…9dbbe` | `1c237e09…9dbbe` | yes |
| `tikz-block.tex` with its `%` lines removed, name of block 1 | `85963cbf…bdfb03` | `85963cbf…bdfb03` | yes |
| `tikz-block.tex` as it is, name of block 1 | | `a8aa9e72…a74f1` | no (comments) |

## Decision

- **The test is added**, as the check `tex-format-equality` (also part of
  `tex-resources`). It builds the Node format of `tikz-block.tex` without its
  `%` lines, with the pinned name, and compares the size and the SHA-256 with
  the pin in [`tex/tests/format-pin.json`](../../tex/tests/format-pin.json).
- **The test says that the app and Node have the same format when the
  engine, the bundles and the preamble are the same.** It does not run the
  app. It fails when the pin is old: a new engine, bundle, index or preamble
  needs a new pin. It does not fail when the app changes how it builds a format
  (for example the name, or the options of `buildFormat()`). A run of the
  self-test and the pin script check that again.
- **Fixed in corundum (commit `8ed4bc6`):** the key of a format used the body
  of the block, so each `tikz` block had its own format. Now the key and the
  build use the preamble with an empty body. The pin was made again after this
  change: name `094ac9a6…`, 4,829,573 bytes, SHA-256
  `896f978fdfc961f7c2e130a6f7a2cd915d0d940f787d93374d51014b792fc3bb`. The
  Node build is the same. The values above are from the run before the fix.

## Make the pin again

Make the pin again after a change to the engine, the bundles, the index, or the
default preamble (`tex/testdocs/tikz-block.tex`).

1. In corundum, run `bash selftest/run.sh release tikz` (on Linux, with the
   release that you test installed by the self-test).
2. In this repo, run
   `nix run .#format-pin -- <corundum>/.scratch/selftest-tex/formats > tex/tests/format-pin.json`.
   The script builds the format in Node under the name of each `.fmt` file, and
   keeps the first file that is the same. It stops with an error if none is the
   same: that is a real difference, so do not pin it.
3. In the `comment` of the new pin, put the corundum commit and the release tag.
