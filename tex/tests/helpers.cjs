// Shared setup for the tests of the TeX resources: the site (tex/tests),
// engines from the wrapper library (js/) in a scope, compiles in rounds with
// package installs, and output checks.
//
// Environment: TEX_SITE (nix build .#tex-site), TEX_JS (core.cjs of
// nix build .#tex-js), TEX_DOCUMENTS (the test documents) and
// BUNDLE_DOCUMENTS (tex/bundle/bundle-documents.json). TEX_SITE and TEX_JS
// are necessary.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPackageSource } = require('./package-source.cjs');

const SITE = process.env.TEX_SITE;
if (!SITE) throw new Error('set TEX_SITE to the output of `nix build .#tex-site`');
if (!process.env.TEX_JS) throw new Error('set TEX_JS to core.cjs of `nix build .#tex-js`');
const DOCUMENTS = process.env.TEX_DOCUMENTS || path.join(__dirname, '..', 'testdocs');
const library = require(process.env.TEX_JS);
const busytex = require(path.join(SITE, 'busytex', 'busytex.js'));
const mediumIndex = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index-medium.json')));
const extraIndex = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index-full-extra.json')));
const releaseManifest = JSON.parse(fs.readFileSync(path.join(SITE, 'manifest.json')));
const indexesOf = (scope) => (scope === 'medium' ? [mediumIndex] : [mediumIndex, extraIndex]);
const bundleDefinition = JSON.parse(fs.readFileSync(process.env.BUNDLE_DOCUMENTS || path.join(__dirname, '..', 'bundle', 'bundle-documents.json')));
const scopeTables = { medium: library.buildScopeTable(indexesOf('medium')), full: library.buildScopeTable(indexesOf('full')) };
// The candidate scopes of quartz, smallest first, for findScopeIn().
const candidateScopes = [{ scope: 'medium', indexes: indexesOf('medium') }, { scope: 'full', indexes: indexesOf('full') }];
const findScope = (fileNames) => library.findScopeIn(fileNames, candidateScopes, undefined, library.alternativeFileNames);

// TeX's exit() prints this through Emscripten on every run. It is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => {
  if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts);
};

const readBundle = () => library.readTarBundle(new Uint8Array(fs.readFileSync(path.join(SITE, 'bundle.tar'))));
// The bundle's packages of each engine with the bundle (for the analysis
// context, as the worker has it).
const bundlePackagesOfEngine = new WeakMap();

// An engine in one scope, with no installed packages. With withBundle, the
// bundle is preloaded (it has pdflatex.fmt and texmf.cnf); without it,
// pdflatex.fmt is copied from the bundle, and kpathsea (texmf.cnf) is
// installed, because TeX cannot load a format without texmf.cnf. Returns the
// engine and its package source.
async function newEngine({ scope = 'medium', withBundle = true, installed = [] } = {}) {
  const scopeTable = scopeTables[scope];
  const packageSource = createPackageSource({ site: SITE, scope: scopeTable });
  packageSource.install(withBundle ? installed : ['kpathsea', ...installed]);
  const bundle = readBundle();
  const engine = await library.createEngine({
    busytex,
    scope: scopeTable,
    baseUrl: SITE + '/',
    locateFile: (fileName) => path.join(SITE, 'busytex', fileName),
    fetchSync: packageSource.fetchSync,
    installedPackages: packageSource.installed(),
    bundle: withBundle ? bundle : null,
  });
  bundlePackagesOfEngine.set(engine, withBundle ? library.bundlePackagesOf(bundle, scopeTable) : new Set());
  if (!withBundle) {
    const [, offset, size] = bundle.manifest.find(([filePath]) => filePath.endsWith('/pdflatex.fmt'));
    engine.loadFormat(bundle.bytes.slice(offset, offset + size), 'pdflatex');
  }
  return { engine, packageSource };
}

// What a compile result means (analyzeCompile), as the client gives it.
function outcomeOf(engine, packageSource, result) {
  return library.analyzeCompile(
    { succeeded: result.exitCode === 0 && result.pdf !== null, log: result.log, terminal: result.stdout },
    engine.scope,
    {
      isInstalled: (name) => packageSource.installed().includes(name),
      bundlePackages: bundlePackagesOfEngine.get(engine),
    },
  );
}

// Compile, and install the packages that a result needs, until the compile
// succeeds or needs something else. Returns the last result and outcome,
// and the packages of each round.
function compileInRounds(engine, packageSource, source, { maxRounds = 10 } = {}) {
  const rounds = [];
  for (let round = 0; round < maxRounds; round++) {
    const result = engine.compile(source);
    const outcome = outcomeOf(engine, packageSource, result);
    if (outcome.status !== 'needs') return { result, outcome, rounds };
    const names = outcome.packages.map(({ name }) => name);
    rounds.push(names);
    packageSource.install(names);
    engine.installPackages(names);
  }
  throw new Error(`still needs packages after ${maxRounds} rounds: ${JSON.stringify(rounds)}`);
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
  SITE, library, mediumIndex, extraIndex, findScope, releaseManifest, indexesOf, scopeTables, bundleDefinition,
  newEngine, outcomeOf, compileInRounds, readBundle, readDocument, assertCompiled, renderFirstPage,
};
