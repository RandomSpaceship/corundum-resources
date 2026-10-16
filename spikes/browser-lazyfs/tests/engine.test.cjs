// Correctness tests for web/engine.js, run in Node against the built site
// (lazy variant B, files read from disk). Timing is measured in the browser;
// these only check that the engine produces the right output and can be reused.
//
//   BROWSER_LAZYFS_SITE=$(nix build .#site --print-out-paths) node --test spikes/browser-lazyfs/tests/*.test.cjs
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SITE = process.env.BROWSER_LAZYFS_SITE;
if (!SITE) throw new Error('set BROWSER_LAZYFS_SITE to the output of `nix build .#site`');
const DOCS = path.join(__dirname, '..', 'testdocs');
const { createEngine } = require(path.join(__dirname, '..', 'web', 'engine.js'));
const busytex = require(path.join(SITE, 'busytex', 'busytex.js'));
const files = JSON.parse(fs.readFileSync(path.join(SITE, 'index', 'index.json'))).files;
const readDocument = (name) => fs.readFileSync(path.join(DOCS, name + '.tex'), 'utf8');

// TeX's exit() prints this through Emscripten on every run; it is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => { if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts); };

function newEngine(opts = {}) {
  return createEngine({
    busytex, files, baseUrl: SITE + '/',
    locateFile: (fileName) => path.join(SITE, 'busytex', fileName),
    fetchSync: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
    ...opts,
  });
}

const tail = (text) => (text || '').slice(-1500);
function assertCompiled(result, what) {
  assert.equal(result.crashed, null, `${what}: engine crashed: ${result.crashed}`);
  assert.equal(result.exitCode, 0, `${what}: exit ${result.exitCode}\n${tail(result.log)}`);
  assert.ok(result.pdf && Buffer.from(result.pdf.subarray(0, 5)).toString() === '%PDF-', `${what}: no PDF`);
}

let engine;
let fmt;
const pdfs = {};

before(async () => {
  engine = await newEngine();
  const result = engine.buildFormat();
  assert.equal(result.exitCode, 0, `format build failed\n${tail(result.log)}`);
  fmt = result.fmt;
});

test('builds pdflatex.fmt', () => {
  assert.ok(fmt.length > 1e6, `format is only ${fmt.length} bytes`);
});

for (const name of ['minimal', 'control-loop', 'motor-circuit', 'fm-plots']) {
  test(`compiles ${name}`, () => {
    const result = engine.compile(readDocument(name));
    assertCompiled(result, name);
    pdfs[name] = result.pdf;
  });

  test(`recompiling ${name} in the same instance gives a byte-identical PDF`, () => {
    const result = engine.compile(readDocument(name));
    assertCompiled(result, name);
    assert.equal(result.filesLoaded.length, 0, 'warm compile fetched files again');
    assert.deepEqual(result.pdf, pdfs[name]);
  });
}

test('an error exit leaves the engine usable', () => {
  const bad = engine.compile(readDocument('broken'));
  assert.equal(bad.crashed, null);
  assert.notEqual(bad.exitCode, 0);
  assert.match(bad.log, /Undefined control sequence/);
  const result = engine.compile(readDocument('minimal'));
  assertCompiled(result, 'minimal after error');
  assert.deepEqual(result.pdf, pdfs.minimal);
});

test('runs leave no open files behind', () => {
  const before = engine.Module.FS.streams.filter(Boolean).length;
  for (let i = 0; i < 3; i++) engine.compile(readDocument('minimal'));
  assert.equal(engine.Module.FS.streams.filter(Boolean).length, before);
});

test('the stack pointer is restored after each run', () => {
  const stackPointer = engine.Module.asm.stackSave();
  const result = engine.compile(readDocument('minimal'));
  // exit() really does leave the stack pointer lowered...
  assert.ok(result.stackLeak > 0, 'expected exit() to leak stack; the restore may be unnecessary');
  // ...and the wrapper puts it back.
  assert.equal(engine.Module.asm.stackSave(), stackPointer);
});

test('full (upstream) and dirty-block heap resets give identical output', async () => {
  const fullResetEngine = await newEngine({ resetMode: 'full' });
  fullResetEngine.loadFormat(fmt);
  for (const name of ['minimal', 'control-loop']) {
    for (let i = 0; i < 2; i++) {
      const result = fullResetEngine.compile(readDocument(name));
      assertCompiled(result, `${name} (full reset, run ${i + 1})`);
      assert.deepEqual(result.pdf, pdfs[name]);
    }
  }
});
