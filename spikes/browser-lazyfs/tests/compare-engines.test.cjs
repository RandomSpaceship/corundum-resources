// Compares two engine builds: the test documents must give the same rendered
// pages with the engine under test (BROWSER_LAZYFS_SITE) as with a reference
// engine (BROWSER_LAZYFS_REFERENCE_SITE, for example the published BusyTeX
// build). Each engine builds its own pdflatex.fmt. The tests are skipped when
// no reference site is set.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { engineApi, newEngine, readDocument, assertCompiled, renderFirstPage } = require('./helpers.cjs');

const REFERENCE_SITE = process.env.BROWSER_LAZYFS_REFERENCE_SITE;
const DOCUMENTS = ['minimal', 'probe-tikz', 'probe-math', 'control-loop', 'motor-circuit', 'fm-plots'];

function newReferenceEngine() {
  const busytex = require(path.join(REFERENCE_SITE, 'busytex', 'busytex.js'));
  const indexFiles = JSON.parse(fs.readFileSync(path.join(REFERENCE_SITE, 'index', 'index.json'))).files;
  return engineApi.createEngine({
    busytex, files: indexFiles, baseUrl: REFERENCE_SITE + '/',
    locateFile: (fileName) => path.join(REFERENCE_SITE, 'busytex', fileName),
    fetchSync: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
  });
}

let engine;
let referenceEngine;

before(async () => {
  if (!REFERENCE_SITE) return;
  engine = await newEngine();
  referenceEngine = await newReferenceEngine();
  for (const candidate of [engine, referenceEngine]) {
    const result = candidate.buildFormat();
    assert.equal(result.exitCode, 0, 'pdflatex.fmt build failed');
  }
});

for (const name of DOCUMENTS) {
  test(`${name}: the engine under test gives the same page as the reference engine`, { skip: !REFERENCE_SITE }, () => {
    const result = engine.compile(readDocument(name));
    const reference = referenceEngine.compile(readDocument(name));
    assertCompiled(result, `${name} (engine under test)`);
    assertCompiled(reference, `${name} (reference engine)`);
    assert.ok(renderFirstPage(result.pdf).equals(renderFirstPage(reference.pdf)), 'rendered page differs');
  });
}
