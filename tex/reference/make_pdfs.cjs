// Phase 5: compile each test document with the release engine, in the full
// scope, and write <name>.pdf into the output directory, except the
// documents of LEFT_OUT.
//
//   TEX_SITE=... node make_pdfs.cjs OUTPUT_DIRECTORY
//
// Environment: as lazytex's tests/helpers.cjs (tex/reference/default.nix
// copies it next to this file's folder).
const fs = require('node:fs');
const path = require('node:path');
const { newEngine, compileInRounds, readDocument, assertCompiled } = require('../tests/helpers.cjs');

const DOCUMENTS = process.env.TEX_DOCUMENTS;
// broken.tex fails on purpose. many-packages.tex was for the rounds
// measurement (docs/findings/rounds-measurement.md): it needs 12 rounds and
// cm-super (65 MB), and its page adds nothing for a converter.
const LEFT_OUT = ['broken.tex', 'many-packages.tex'];
const outputDirectory = process.argv[2];
if (!outputDirectory) throw new Error('usage: node make_pdfs.cjs OUTPUT_DIRECTORY');

(async () => {
  fs.mkdirSync(outputDirectory, { recursive: true });
  const { engine, packageSource } = await newEngine({ scope: 'full' });
  const documentNames = fs.readdirSync(DOCUMENTS)
    .filter((fileName) => fileName.endsWith('.tex') && !LEFT_OUT.includes(fileName))
    .map((fileName) => fileName.slice(0, -'.tex'.length))
    .sort();
  for (const documentName of documentNames) {
    const { result } = compileInRounds(engine, packageSource, readDocument(documentName));
    assertCompiled(result, documentName);
    fs.writeFileSync(path.join(outputDirectory, documentName + '.pdf'), result.pdf);
    console.log(`${documentName}.pdf: ${result.pdf.length} bytes`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
