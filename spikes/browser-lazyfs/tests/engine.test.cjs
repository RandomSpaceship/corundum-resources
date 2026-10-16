// Correctness tests for web/engine.js, run in Node against the built site
// (lazy variant B, files read from disk). Timing is measured in the browser;
// these only check that the engine produces the right output and can be reused.
//
//   BROWSER_LAZYFS_SITE=$(nix build .#site --print-out-paths) node --test spikes/browser-lazyfs/tests/*.test.cjs
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { newEngine, readDocument, tail, assertCompiled } = require('./helpers.cjs');

let engine;
let formatBytes;
const pdfs = {};

before(async () => {
  engine = await newEngine();
  const result = engine.buildFormat();
  assert.equal(result.exitCode, 0, `format build failed\n${tail(result.log)}`);
  formatBytes = result.fmt;
});

test('builds pdflatex.fmt', () => {
  assert.ok(formatBytes.length > 1e6, `format is only ${formatBytes.length} bytes`);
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
  fullResetEngine.loadFormat(formatBytes);
  for (const name of ['minimal', 'control-loop']) {
    for (let i = 0; i < 2; i++) {
      const result = fullResetEngine.compile(readDocument(name));
      assertCompiled(result, `${name} (full reset, run ${i + 1})`);
      assert.deepEqual(result.pdf, pdfs[name]);
    }
  }
});
