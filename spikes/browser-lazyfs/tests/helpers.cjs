// Shared setup for the Node tests: the built site, engine creation, test
// documents and output checks.
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SITE = process.env.BROWSER_LAZYFS_SITE;
if (!SITE) throw new Error('set BROWSER_LAZYFS_SITE to the output of `nix build .#site`');
const DOCUMENTS_DIRECTORY = process.env.BROWSER_LAZYFS_DOCUMENTS || path.join(__dirname, '..', '..', '..', 'tex', 'testdocs');
const engineApi = require(path.join(__dirname, '..', 'web', 'engine.js'));
const busytex = require(path.join(SITE, 'busytex', 'busytex.js'));
const indexFiles = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index.json'))).files;

// TeX's exit() prints this through Emscripten on every run. It is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => {
  if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts);
};

function newEngine(options = {}) {
  return engineApi.createEngine({
    busytex, files: indexFiles, baseUrl: SITE + '/',
    locateFile: (fileName) => path.join(SITE, 'busytex', fileName),
    fetchSync: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
    ...options,
  });
}

const readDocument = (name) => fs.readFileSync(path.join(DOCUMENTS_DIRECTORY, name + '.tex'), 'utf8');
const formatContents = JSON.parse(fs.readFileSync(path.join(DOCUMENTS_DIRECTORY, 'format-contents.json')));

const tail = (text) => (text || '').slice(-1500);
function assertCompiled(result, what) {
  assert.equal(result.crashed, null, `${what}: engine crashed: ${result.crashed}`);
  assert.equal(result.exitCode, 0, `${what}: exit ${result.exitCode}\n${tail(result.log)}`);
  assert.ok(result.pdf && Buffer.from(result.pdf.subarray(0, 5)).toString() === '%PDF-', `${what}: no PDF`);
}

// Render page 1 of a PDF with pdftoppm (150 dpi, PPM). Two PDFs that look the
// same give the same pixels even when their bytes differ.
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

module.exports = { engineApi, newEngine, readDocument, formatContents, tail, assertCompiled, renderFirstPage };
