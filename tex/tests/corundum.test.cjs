// Tests of corundum's resources with lazytex's library: corundum's bundle
// documents compile in the medium scope with no installed packages, read only
// generated files through requests, and need nothing in the scan. lazytex's
// own tests (formats.test.cjs runs here too) cover the library itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mediumIndex, bundleDefinition, BUNDLE_FILES, newEngine, outcomeOf, scanOutcomeOf, readDocument, assertCompiled } = require('./helpers.cjs');

const DIST_MOUNT = mediumIndex.trees['texmf-dist'] + '/';

test('bundles: lazytex\'s bundle, then corundum\'s', () => {
  assert.deepEqual(BUNDLE_FILES, ['bundle.tar', 'bundle-corundum.tar']);
});

for (const documentName of bundleDefinition.documents) {
  test(`bundle: ${documentName} compiles with no installed packages, and loads only generated files`, async () => {
    const { engine, packageSource } = await newEngine();
    assert.deepEqual(scanOutcomeOf(engine, packageSource, readDocument(documentName)), { status: 'ok' }, 'the scan needs nothing');
    const result = engine.compile(readDocument(documentName));
    assertCompiled(result, documentName);
    assert.equal(outcomeOf(engine, packageSource, result).status, 'ok');
    assert.deepEqual(packageSource.installs, [], 'no package installs');
    for (const [filePath] of result.filesLoaded) assert.ok(!filePath.startsWith(DIST_MOUNT) || filePath.endsWith('/ls-R'), filePath);
  });
}
