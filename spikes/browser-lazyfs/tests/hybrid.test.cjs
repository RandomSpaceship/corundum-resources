// Tests for the hybrid mode: a preloaded standard bundle (with the formats),
// and lazy loading for all other files.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { newEngine, readDocument, assertCompiled } = require('./helpers.cjs');

const SITE = process.env.BROWSER_LAZYFS_SITE;
const bundleStats = JSON.parse(fs.readFileSync(path.join(SITE, 'bundles', 'stats.json')));

function readBundle(bundleName) {
  return {
    manifest: JSON.parse(fs.readFileSync(path.join(SITE, 'bundles', `${bundleName}.json`))).manifest,
    bytes: new Uint8Array(fs.readFileSync(path.join(SITE, 'bundles', `${bundleName}.bin`))),
  };
}

const lazyEngine = newEngine();
const pdfsWithoutBundle = {};

async function compileWithoutBundle(name) {
  if (!pdfsWithoutBundle[name]) {
    const engine = await lazyEngine;
    if (!pdfsWithoutBundle.formatsLoaded) {
      const bundle = readBundle('read');
      for (const [filePath, offset, size] of bundle.manifest.filter(([filePath]) => filePath.endsWith('.fmt'))) {
        engine.loadFormat(bundle.bytes.slice(offset, offset + size), path.basename(filePath, '.fmt'));
      }
      pdfsWithoutBundle.formatsLoaded = true;
    }
    const result = engine.compile(readDocument(name), { formatName: 'tikz-package' });
    assertCompiled(result, `${name} without a bundle`);
    pdfsWithoutBundle[name] = result.pdf;
  }
  return pdfsWithoutBundle[name];
}

for (const bundleName of ['read', 'full']) {
  for (const name of ['minimal', 'control-loop', 'motor-circuit', 'fm-plots']) {
    test(`${bundleName} bundle: ${name} compiles and only loads files outside the bundle`, async () => {
      const engine = await newEngine({ bundle: readBundle(bundleName) });
      const result = engine.compile(readDocument(name), { formatName: 'tikz-package' });
      assertCompiled(result, name);
      // Same format and same files: the PDF must be byte-identical.
      assert.deepEqual(result.pdf, await compileWithoutBundle(name));
      const outsideStandard = result.filesLoaded.filter(([filePath]) => !filePath.endsWith('/ls-R'));
      if (bundleName === 'read') {
        assert.equal(result.filesLoaded.length, bundleStats.lazyWithReadBundle[name].files,
          `lazily loaded: ${result.filesLoaded.map(([filePath]) => filePath).join(', ')}`);
      } else {
        // The full bundle holds the whole standard set, so it can only load fewer files.
        assert.ok(outsideStandard.length <= bundleStats.lazyWithReadBundle[name].files);
      }
    });
  }
}
