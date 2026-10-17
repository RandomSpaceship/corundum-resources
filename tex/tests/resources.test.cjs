// Tests for the TeX resources: the engine with the release (tex/release),
// package-based lazy loading, and the switch from the medium scope to the
// full scope. check_release.py checks the formats and hashes of the release.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  engineApi, mediumIndex, extraIndex, indexesOf, bundleDefinition, newEngine, readDocument, assertCompiled, renderFirstPage,
} = require('./helpers.cjs');

const DIST_MOUNT = mediumIndex.trees['texmf-dist'] + '/';

test('scopes: the medium scope is a subset of the full scope', () => {
  const medium = engineApi.scopeFiles(indexesOf('medium'));
  const full = engineApi.scopeFiles(indexesOf('full'));
  assert.ok(medium.length > 20000 && full.length > medium.length * 4, `${medium.length} medium, ${full.length} full`);
  const fullPaths = new Set(full.map(([filePath]) => filePath));
  assert.deepEqual(medium.filter(([filePath]) => !fullPaths.has(filePath)), []);
});

test('bundle: the tar reader finds every file, as views into the tar', () => {
  const tarBytes = new Uint8Array(fs.readFileSync(path.join(require('./helpers.cjs').SITE, 'bundle.tar')));
  const bundle = engineApi.readTarBundle(tarBytes);
  assert.equal(bundle.bytes, tarBytes);
  assert.ok(bundle.manifest.length > 200, `${bundle.manifest.length} files`);
  assert.ok(bundle.manifest.some(([filePath]) => filePath === '/home/web_user/fmt/pdflatex.fmt'));
  for (const [filePath, offset, size] of bundle.manifest) {
    assert.ok(filePath.startsWith('/') && offset % 512 === 0 && offset + size <= tarBytes.length, filePath);
  }
});

for (const documentName of bundleDefinition.documents) {
  test(`bundle: ${documentName} compiles in the medium scope and loads only generated files`, async () => {
    const { engine, packageSource } = await newEngine();
    const result = engine.compile(readDocument(documentName));
    assertCompiled(result, documentName);
    assert.deepEqual(packageSource.installs, [], 'no package installs');
    for (const [filePath] of result.filesLoaded) assert.ok(!filePath.startsWith(DIST_MOUNT) || filePath.endsWith('/ls-R'), filePath);
  });
}

test('release archives: motor-circuit and fm-plots give the same pages from the archives as from the tree', async () => {
  const { engine, packageSource } = await newEngine({ withBundle: false });
  const { engine: bundleEngine } = await newEngine();
  for (const documentName of ['motor-circuit', 'fm-plots']) {
    const result = engine.compile(readDocument(documentName));
    assertCompiled(result, documentName);
    const reference = bundleEngine.compile(readDocument(documentName));
    assertCompiled(reference, `${documentName} with the bundle`);
    assert.ok(renderFirstPage(result.pdf).equals(renderFirstPage(reference.pdf)), `${documentName}: rendered page differs`);
  }
  const fromRelease = packageSource.installs.filter((install) => install.source === 'release').map((install) => install.name);
  for (const name of ['pgf', 'pgfplots', 'circuitikz', 'siunitx']) assert.ok(fromRelease.includes(name), `${name} from its archive`);
  packageSource.remove();
});

test('long tail: chessboard fails in the medium scope, names its package, and compiles in the full scope', async () => {
  const { engine: mediumEngine } = await newEngine();
  const failed = mediumEngine.compile(readDocument('chessboard'));
  assert.notEqual(failed.exitCode, 0);
  const missing = engineApi.missingFilesInFullScope(failed.log, extraIndex);
  assert.deepEqual(missing.map(({ name, packageName }) => [name, packageName]), [['chessboard.sty', 'chessboard']]);

  const { engine, packageSource } = await newEngine({ scope: 'full' });
  const result = engine.compile(readDocument('chessboard'));
  assertCompiled(result, 'chessboard');
  // Long-tail packages come from the mirrors; the bundle's packages (latex
  // for ifthen.sty, amsfonts for cmss10.pfb) from their release archives.
  const sourceOf = Object.fromEntries(packageSource.installs.map((install) => [install.name, `${install.scope}/${install.source}`]));
  for (const name of ['chessboard', 'chessfss', 'skaknew']) assert.equal(sourceOf[name], 'full-extra/mirror', name);
  for (const name of ['latex', 'amsfonts']) assert.equal(sourceOf[name], 'medium/release', name);
  // The SkakNew Type 1 font is embedded: the full scope's pdftex.map has it.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-'));
  fs.writeFileSync(path.join(directory, 'chessboard.pdf'), result.pdf);
  const fonts = childProcess.execFileSync('pdffonts', [path.join(directory, 'chessboard.pdf')], { encoding: 'utf8' });
  assert.match(fonts, /\+SkakNew-Diagram\s+Type 1\s+Builtin\s+yes/, fonts);
  fs.rmSync(directory, { recursive: true, force: true });
  packageSource.remove();
});

test('long tail: a TikZ library outside the medium scope names its package, and compiles in the full scope', async () => {
  const { engine: mediumEngine } = await newEngine();
  const failed = mediumEngine.compile(readDocument('tikz-library-long-tail'));
  assert.notEqual(failed.exitCode, 0);
  const missing = engineApi.missingFilesInFullScope(failed.log, extraIndex);
  assert.deepEqual(missing.map(({ name, packageName }) => [name, packageName]), [['tikzlibrarywargame.hex.code.tex', 'wargame']]);
  const { engine } = await newEngine({ scope: 'full' });
  assertCompiled(engine.compile(readDocument('tikz-library-long-tail')), 'tikz-library-long-tail');
});

test('scope switch: the check reads wrapped logs, pgfplots libraries, and ignores what the full scope cannot fix', () => {
  // A TikZ error as TeX writes it: broken after every 79 characters.
  const message = "! Package tikz Error: I did not find the tikz library 'wargame.chit'. I looked "
    + 'for files named tikzlibrarywargame.chit.code.tex and pgflibrarywargame.chit.code.tex.';
  const wrapped = message.match(/.{1,79}/g).join('\n') + '\n';
  assert.equal(wrapped.split('\n')[0].length, 79);
  assert.deepEqual(engineApi.missingFilesInFullScope(wrapped, extraIndex).map(({ name }) => name), ['tikzlibrarywargame.chit.code.tex']);
  // pgfplots inputs pgflibrarypgfplots.<name>.code.tex last; the full scope may
  // have tikzlibrarypgfplots.<name>.code.tex instead.
  const pgfplotsLog = "! I can't find file `pgflibrarypgfplots.nosuchlibrary.code.tex'.\n";
  assert.deepEqual(engineApi.missingFilesInFullScope(pgfplotsLog, extraIndex), []);
  const unfixable = "! LaTeX Error: File `no-such-package.sty' not found.\n! Undefined control sequence.\n";
  assert.deepEqual(engineApi.missingFilesInFullScope(unfixable, extraIndex), []);
  assert.equal(engineApi.unwrapTexLog('a'.repeat(79) + '\nb\nc'), 'a'.repeat(79) + 'b\nc');
});

// The text of page 1, as a reader copies it (pdftotext).
function copiedText(pdfBytes) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'text-'));
  try {
    fs.writeFileSync(path.join(directory, 'page.pdf'), pdfBytes);
    return childProcess.execFileSync('pdftotext', [path.join(directory, 'page.pdf'), '-'], { encoding: 'utf8' });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('copied text: pdflatex.fmt maps glyphs to Unicode, and glyphtounicode-cmex adds the large math symbols', async () => {
  const { engine } = await newEngine({ scope: 'medium' });
  const document = readDocument('copied-text');
  const plain = engine.compile(document);
  assertCompiled(plain, 'copied-text');
  const plainText = copiedText(plain.pdf);
  // LaTeX reads glyphtounicode.tex into the format, so these need nothing.
  for (const expected of ['office', 'efficient', 'fluff', '\u2014', '\u201Cquotes\u201D', '\u03B1', '\u03B2', '\u2264', '\u2192', '\u221E']) {
    assert.ok(plainText.includes(expected), `copied text has ${expected}: ${plainText}`);
  }
  assert.ok(!plainText.includes('\u2211'), 'without glyphtounicode-cmex, the large sum is not a sum sign');
  const withCmex = engine.compile(document.replace('\\begin{document}', '\\input{glyphtounicode-cmex}\n\\begin{document}'));
  assertCompiled(withCmex, 'copied-text with glyphtounicode-cmex');
  const cmexText = copiedText(withCmex.pdf);
  // Each size of a large symbol has its own variation selector (U+FE01 to U+FE04).
  for (const expected of ['\u2211', '(', ')', '\u222B']) {
    assert.ok(cmexText.includes(expected), `copied text with glyphtounicode-cmex has ${expected}: ${cmexText}`);
  }
  assert.ok(renderFirstPage(withCmex.pdf).equals(renderFirstPage(plain.pdf)), 'glyphtounicode-cmex does not change the page');
});

test('lazy directories: the documents give the same PDFs, and only a few directories are made', async () => {
  for (const scope of ['medium', 'full']) {
    const { engine: eager } = await newEngine({ scope });
    const { engine: lazy } = await newEngine({ scope, lazyDirectories: true });
    assert.ok(lazy.registration.ms < eager.registration.ms, `${scope}: lazy registration is faster`);
    for (const documentName of ['minimal', 'fm-plots', ...(scope === 'full' ? ['chessboard'] : [])]) {
      const reference = eager.compile(readDocument(documentName));
      const result = lazy.compile(readDocument(documentName));
      assertCompiled(reference, `${scope} ${documentName}`);
      assertCompiled(result, `${scope} ${documentName} with lazy directories`);
      assert.deepEqual(result.pdf, reference.pdf, `${scope} ${documentName}: same PDF`);
      assert.deepEqual(result.filesLoaded, reference.filesLoaded, `${scope} ${documentName}: same files loaded`);
    }
    const made = lazy.registration.materializedDirectories;
    assert.ok(made > 0 && made < lazy.registration.dirs / 10, `${scope}: made ${made} of ${lazy.registration.dirs} directories`);
  }
});
