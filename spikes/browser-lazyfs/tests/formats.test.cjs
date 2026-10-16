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
const { engineApi, newEngine, readDocument, tail, assertCompiled, renderFirstPage } = require('./helpers.cjs');

const MAINTAINER_DOCUMENTS = ['control-loop', 'motor-circuit', 'fm-plots'];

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
  buildFormatOrFail({ formatName: 'tikz-package', source: readDocument('format-tikz-package') });
  buildFormatOrFail({ formatName: 'tikz-preamble', source: readDocument('format-tikz-preamble'), mylatexformat: true });
  for (const name of ['minimal', ...MAINTAINER_DOCUMENTS]) {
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

// The maintainer's documents load arrows.meta themselves. minimal.tex does
// not, and arrows.meta changes the default `->` tip. A shared format that
// preloads a library thus changes documents that do not ask for it.
test('a library in a shared format changes documents that do not load it (arrows.meta)', () => {
  const page = compilePage(readDocument('minimal'), 'tikz-package', 'minimal');
  assert.ok(!page.equals(referencePages.minimal), 'expected a different page; the library list may have changed');
});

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
