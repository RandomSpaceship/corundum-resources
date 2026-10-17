// Shared setup for the phase 3 tests: the site (tex/site), engines in a
// scope, with or without the bundle, and output checks.
//
// Environment: TEX_SITE (nix build .#tex-site), TEX_DOCUMENTS (the test
// documents), ENGINE_WRAPPER (the spike's web/engine.js) and BUNDLE_DOCUMENTS
// (tex/bundle/bundle-documents.json). Only TEX_SITE is needed in the repo.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPackageSource } = require('./package-source.cjs');

const SITE = process.env.TEX_SITE;
if (!SITE) throw new Error('set TEX_SITE to the output of `nix build .#tex-site`');
const DOCUMENTS = process.env.TEX_DOCUMENTS || path.join(__dirname, '..', 'testdocs');
const engineApi = require(process.env.ENGINE_WRAPPER || path.join(__dirname, '..', '..', 'spikes', 'browser-lazyfs', 'web', 'engine.js'));
const busytex = require(path.join(SITE, 'busytex', 'busytex.js'));
const mediumIndex = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index-medium.json')));
const extraIndex = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index-full-extra.json')));
const releaseManifest = JSON.parse(fs.readFileSync(path.join(SITE, 'manifest.json')));
const indexesOf = (scope) => (scope === 'medium' ? [mediumIndex] : [mediumIndex, extraIndex]);
const bundleDefinition = JSON.parse(fs.readFileSync(process.env.BUNDLE_DOCUMENTS || path.join(__dirname, '..', 'bundle', 'bundle-documents.json')));

// TeX's exit() prints this through Emscripten on every run. It is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => {
  if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts);
};

const readBundle = () => engineApi.readTarBundle(new Uint8Array(fs.readFileSync(path.join(SITE, 'bundle.tar'))));

// An engine in one scope. With withBundle, the bundle is preloaded (it has
// pdflatex.fmt); without it, pdflatex.fmt is copied from the bundle.
// lazyDirectories: see registerLazyDirectories in engine.js.
// Returns the engine and its package source (installs, requests).
async function newEngine({ scope = 'medium', withBundle = true, lazyDirectories = false } = {}) {
  const packageSource = createPackageSource({ site: SITE, indexes: [mediumIndex, extraIndex] });
  const bundle = readBundle();
  const engine = await engineApi.createEngine({
    busytex,
    files: engineApi.scopeFiles(indexesOf(scope)),
    baseUrl: SITE + '/',
    locateFile: (fileName) => path.join(SITE, 'busytex', fileName),
    fetchSync: packageSource.fetchSync,
    bundle: withBundle ? bundle : null,
    lazyDirectories,
  });
  if (!withBundle) {
    const [, offset, size] = bundle.manifest.find(([filePath]) => filePath.endsWith('/pdflatex.fmt'));
    engine.loadFormat(bundle.bytes.slice(offset, offset + size), 'pdflatex');
  }
  return { engine, packageSource };
}

const readDocument = (name) => fs.readFileSync(path.join(DOCUMENTS, name + '.tex'), 'utf8');

const tail = (text) => (text || '').slice(-1500);
function assertCompiled(result, what) {
  assert.equal(result.crashed, null, `${what}: engine crashed: ${result.crashed}`);
  assert.equal(result.exitCode, 0, `${what}: exit ${result.exitCode}\n${tail(result.log)}`);
  assert.ok(result.pdf && Buffer.from(result.pdf.subarray(0, 5)).toString() === '%PDF-', `${what}: no PDF`);
}

// Render page 1 of a PDF with pdftoppm (150 dpi, PPM).
function renderFirstPage(pdfBytes) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'render-'));
  try {
    fs.writeFileSync(path.join(directory, 'page.pdf'), pdfBytes);
    const result = childProcess.spawnSync('pdftoppm', ['-r', '150', '-singlefile', 'page.pdf', 'page'], { cwd: directory });
    if (result.status !== 0) throw new Error('pdftoppm failed: ' + String(result.stderr) + String(result.error || ''));
    return fs.readFileSync(path.join(directory, 'page.ppm'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

module.exports = {
  SITE, engineApi, mediumIndex, extraIndex, releaseManifest, indexesOf, bundleDefinition, newEngine, readBundle, readDocument,
  assertCompiled, renderFirstPage,
};
