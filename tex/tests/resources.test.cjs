// Tests for the TeX resources of phase 3: the index, the bundle, the release
// archives, and package-based lazy loading with the switch from the medium
// scope to the full scope.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SITE, engineApi, index, archivesManifest, bundleDefinition, newEngine, readBundle, readDocument, assertCompiled, renderFirstPage,
} = require('./helpers.cjs');

const DIST_MOUNT = '/texlive/texmf-dist/';

test('index: every package has a SHA-512 and a layer, and every generated file exists', () => {
  assert.equal(index.version, 2);
  assert.equal(index.texlive.year, 2025);
  assert.equal(index.texlive.frozen, true);
  for (const [name, revision, archiveBytes, sha512, layer] of index.packages) {
    assert.match(sha512, /^[0-9a-f]{128}$/, `${name}: SHA-512`);
    assert.ok(revision > 0 && archiveBytes > 0, `${name}: revision and size`);
    assert.ok(layer === 'medium' || layer === 'full', `${name}: layer ${layer}`);
  }
  for (const [scope, entries] of Object.entries(index.generated)) {
    for (const [filePath, size, url] of entries) {
      assert.equal(fs.statSync(path.join(SITE, 'index', url)).size, size, `${scope}: ${filePath}`);
    }
  }
});

test('index: the medium scope is a subset of the full scope', () => {
  const medium = engineApi.scopeFiles(index, 'medium');
  const full = engineApi.scopeFiles(index, 'full');
  assert.ok(medium.length > 20000 && full.length > medium.length * 4, `${medium.length} medium, ${full.length} full`);
  const fullPaths = new Set(full.map(([filePath]) => filePath));
  assert.deepEqual(medium.filter(([filePath]) => !fullPaths.has(filePath)), []);
});

test('archives: the bundle and listed packages have archives, each with exactly the files of its package', () => {
  const bundleFiles = new Set(readBundle().manifest.map(([filePath]) => filePath));
  const filesOfPackage = new Map();
  for (const [filePath, size, packageNumber] of index.files) {
    const name = index.packages[packageNumber][0];
    if (!filesOfPackage.has(name)) filesOfPackage.set(name, []);
    filesOfPackage.get(name).push(`${filePath.slice(DIST_MOUNT.length)} ${size}`);
  }
  const bundlePackages = new Set(index.files.filter(([filePath]) => bundleFiles.has(filePath)).map(([, , packageNumber]) => index.packages[packageNumber][0]));
  for (const name of bundlePackages) assert.ok(archivesManifest.common[name], `bundle package ${name} has an archive`);
  for (const name of ['pgfplots', 'circuitikz', 'tikz-cd', 'siunitx']) assert.ok(archivesManifest.common[name], `${name} has an archive`);
  for (const [name, archive] of Object.entries(archivesManifest.common)) {
    const listing = childProcess.execFileSync('tar', ['-tvJf', path.join(SITE, 'archives', archive.path)], { encoding: 'utf8' });
    const entries = listing.trim().split('\n').map((line) => {
      const fields = line.trim().split(/\s+/);
      return `${fields[5]} ${fields[2]}`;
    });
    assert.deepEqual(entries.sort(), filesOfPackage.get(name).sort(), name);
  }
});

test('archives: the medium archive holds the whole medium layer', () => {
  const mediumFiles = index.files.filter(([, , packageNumber]) => index.packages[packageNumber][4] === 'medium');
  assert.equal(archivesManifest.medium.files, mediumFiles.length);
  assert.equal(archivesManifest.medium.fileBytes, mediumFiles.reduce((total, [, size]) => total + size, 0));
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

test('common archives: motor-circuit and fm-plots give the same pages from the archives as from the tree', async () => {
  const { engine, packageSource } = await newEngine({ withBundle: false });
  const { engine: bundleEngine } = await newEngine();
  for (const documentName of ['motor-circuit', 'fm-plots']) {
    const result = engine.compile(readDocument(documentName));
    assertCompiled(result, documentName);
    const reference = bundleEngine.compile(readDocument(documentName));
    assertCompiled(reference, `${documentName} with the bundle`);
    assert.ok(renderFirstPage(result.pdf).equals(renderFirstPage(reference.pdf)), `${documentName}: rendered page differs`);
  }
  const fromCommon = packageSource.installs.filter((install) => install.source === 'common').map((install) => install.name);
  for (const name of ['pgf', 'pgfplots', 'circuitikz', 'siunitx']) assert.ok(fromCommon.includes(name), `${name} from its archive`);
  packageSource.remove();
});

test('long tail: chessboard fails in the medium scope, names its package, and compiles in the full scope', async () => {
  const { engine: mediumEngine } = await newEngine();
  const failed = mediumEngine.compile(readDocument('chessboard'));
  assert.notEqual(failed.exitCode, 0);
  const missing = engineApi.missingFilesInFullScope(failed.log, index);
  assert.deepEqual(missing.map(({ name, packageName }) => [name, packageName]), [['chessboard.sty', 'chessboard']]);

  const { engine, packageSource } = await newEngine({ scope: 'full' });
  const result = engine.compile(readDocument('chessboard'));
  assertCompiled(result, 'chessboard');
  // Long-tail packages come from the mirrors; the bundle's packages (latex
  // for ifthen.sty, amsfonts for cmss10.pfb) from their release archives.
  const sourceOf = Object.fromEntries(packageSource.installs.map((install) => [install.name, `${install.layer}/${install.source}`]));
  for (const name of ['chessboard', 'chessfss', 'skaknew']) assert.equal(sourceOf[name], 'full/mirror', name);
  for (const name of ['latex', 'amsfonts']) assert.equal(sourceOf[name], 'medium/common', name);
  // The SkakNew Type 1 font is embedded: the full scope's pdftex.map has it.
  const pdfPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chess-')), 'chessboard.pdf');
  fs.writeFileSync(pdfPath, result.pdf);
  const fonts = childProcess.execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' });
  assert.match(fonts, /\+SkakNew-Diagram\s+Type 1\s+Builtin\s+yes/, fonts);
  fs.rmSync(path.dirname(pdfPath), { recursive: true, force: true });
  packageSource.remove();
});

test('scope switch: the missing-file check ignores errors that the full scope cannot fix', () => {
  const log = "! LaTeX Error: File `no-such-package.sty' not found.\n! Undefined control sequence.\n";
  assert.deepEqual(engineApi.missingFilesInFullScope(log, index), []);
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
