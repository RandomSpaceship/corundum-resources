// Phase 5: compile each test document with the release engine, in the full
// scope, and write <name>.pdf into the output directory. broken.tex is left
// out, because it must fail.
//
//   TEX_SITE=... node make_pdfs.cjs OUTPUT_DIRECTORY
//
// Environment: as tex/tests/helpers.cjs.
const fs = require('node:fs');
const path = require('node:path');
const { newEngine, readDocument, assertCompiled } = require('../tests/helpers.cjs');

const DOCUMENTS = process.env.TEX_DOCUMENTS || path.join(__dirname, '..', 'testdocs');
const outputDirectory = process.argv[2];
if (!outputDirectory) throw new Error('usage: node make_pdfs.cjs OUTPUT_DIRECTORY');

(async () => {
  fs.mkdirSync(outputDirectory, { recursive: true });
  const { engine } = await newEngine({ scope: 'full', lazyDirectories: true });
  const documentNames = fs.readdirSync(DOCUMENTS)
    .filter((fileName) => fileName.endsWith('.tex') && fileName !== 'broken.tex')
    .map((fileName) => fileName.slice(0, -'.tex'.length))
    .sort();
  for (const documentName of documentNames) {
    const result = engine.compile(readDocument(documentName));
    assertCompiled(result, documentName);
    fs.writeFileSync(path.join(outputDirectory, documentName + '.pdf'), result.pdf);
    console.log(`${documentName}.pdf: ${result.pdf.length} bytes`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
