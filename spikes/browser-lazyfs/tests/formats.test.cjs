// Tests for TikZ formats made with the wasm engine on top of pdflatex.fmt.
//
// Three kinds of format:
//   package   TikZ and libraries, loaded before the class. Documents compile unchanged.
//   preamble  A full preamble, made with mylatexformat. Documents use the preamble form.
//   document  The preamble of one document, made with mylatexformat. That document
//             compiles unchanged.
//
// A format must give the same page as a compile without it. The PDF bytes can
// differ, so the tests compare rendered pixels (pdftoppm).
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { engineApi, newEngine, readDocument, formatContents, tail, assertCompiled, renderFirstPage } = require('./helpers.cjs');

const MAINTAINER_DOCUMENTS = ['control-loop', 'motor-circuit', 'fm-plots'];
// Pages that load no TikZ libraries or extra packages (see testdocs/README.md).
const PROBE_PAGES = ['minimal', 'probe-tikz', 'probe-math'];

let engine;
const referencePages = {};

function buildFormatOrFail(options) {
  const result = engine.buildFormat(options);
  assert.equal(result.exitCode, 0, `${options.formatName || 'pdflatex'}: format build failed\n${tail(result.log)}`);
  return result;
}

function compilePage(texSource, formatName, what) {
  const result = engine.compile(texSource, { formatName });
  assertCompiled(result, what);
  return renderFirstPage(result.pdf);
}

before(async () => {
  engine = await newEngine();
  buildFormatOrFail({});
  buildFormatOrFail({ formatName: 'tikz-package', source: engineApi.formatSource(formatContents, 'package') });
  buildFormatOrFail({ formatName: 'tikz-preamble', source: engineApi.formatSource(formatContents, 'preamble'), mylatexformat: true });
  for (const name of [...PROBE_PAGES, ...MAINTAINER_DOCUMENTS]) {
    referencePages[name] = compilePage(readDocument(name), 'pdflatex', `${name} (reference)`);
  }
});

for (const name of MAINTAINER_DOCUMENTS) {
  test(`${name}: the package format gives the same page`, () => {
    const page = compilePage(readDocument(name), 'tikz-package', name);
    assert.ok(page.equals(referencePages[name]), 'rendered page differs');
  });

  test(`${name}: the preamble format gives the same page (preamble form)`, () => {
    const page = compilePage(engineApi.toPreambleForm(readDocument(name)), 'tikz-preamble', name);
    assert.ok(page.equals(referencePages[name]), 'rendered page differs');
  });

  test(`${name}: a format of its own preamble gives the same page`, () => {
    buildFormatOrFail({ formatName: 'document', source: readDocument(name), mylatexformat: true });
    const page = compilePage(readDocument(name), 'document', name);
    assert.ok(page.equals(referencePages[name]), 'rendered page differs');
  });
}

// The shared format must not change documents that do not load its libraries
// and packages. format-contents.json leaves out arrows.meta and bending for
// this reason: they change the default arrow tips.
for (const name of PROBE_PAGES) {
  test(`${name}: the shared format does not change a page that loads none of its contents`, () => {
    const page = compilePage(readDocument(name), 'tikz-package', name);
    assert.ok(page.equals(referencePages[name]), 'rendered page differs');
  });
}

test('a format of a document\'s own preamble does not change it', () => {
  buildFormatOrFail({ formatName: 'document', source: readDocument('minimal'), mylatexformat: true });
  const page = compilePage(readDocument('minimal'), 'document', 'minimal');
  assert.ok(page.equals(referencePages.minimal), 'rendered page differs');
});

// A preamble format skips the document's preamble up to \begin{document} when
// there is no \endofdump. Definitions in that preamble are then lost.
test('the preamble format skips a full document\'s own preamble', () => {
  const result = engine.compile(readDocument('control-loop'), { formatName: 'tikz-preamble' });
  assert.notEqual(result.exitCode, 0);
  assert.match(result.log, /Undefined control sequence[\s\S]*\\hborder/);
});
