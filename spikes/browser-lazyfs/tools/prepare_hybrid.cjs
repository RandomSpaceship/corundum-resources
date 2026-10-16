// Build the inputs of the hybrid test with the wasm engine, in Node:
//   <out>/fmt/pdflatex.fmt       LaTeX format
//   <out>/fmt/tikz-package.fmt   TikZ format (testdocs/format-contents.json)
//   <out>/files-read.json        for each test document, the files that a
//                                compile with tikz-package.fmt reads
//
// The file lists come from the lazy loader itself (variant B), so they include
// files that kpathsea reads (texmf.cnf, ls-R), which the -recorder .fls omits.
//
//   node tools/prepare_hybrid.cjs <site> <testdocs> <out>
const fs = require('node:fs');
const path = require('node:path');

const [site, documentsDirectory, outputDirectory] = process.argv.slice(2);
const { createEngine, formatSource } = require(path.join(__dirname, '..', 'web', 'engine.js'));
const busytex = require(path.join(site, 'busytex', 'busytex.js'));
const indexFiles = JSON.parse(fs.readFileSync(path.join(site, 'index', 'index.json'))).files;
const DOCUMENTS = ['minimal', 'control-loop', 'motor-circuit', 'fm-plots'];

// TeX's exit() prints this through Emscripten on every run. It is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => {
  if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts);
};

const newEngine = () => createEngine({
  busytex, files: indexFiles, baseUrl: site + '/',
  locateFile: (fileName) => path.join(site, 'busytex', fileName),
  fetchSync: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
});

function check(result, what) {
  if (result.exitCode !== 0 || result.crashed) {
    throw new Error(`${what} failed (exit ${result.exitCode}, ${result.crashed})\n${(result.log || '').slice(-2000)}`);
  }
}

(async () => {
  fs.mkdirSync(path.join(outputDirectory, 'fmt'), { recursive: true });

  const builder = await newEngine();
  const baseBuild = builder.buildFormat();
  check(baseBuild, 'pdflatex.fmt');
  const tikzBuild = builder.buildFormat({
    formatName: 'tikz-package',
    source: formatSource(JSON.parse(fs.readFileSync(path.join(documentsDirectory, 'format-contents.json'))), 'package'),
  });
  check(tikzBuild, 'tikz-package.fmt');
  fs.writeFileSync(path.join(outputDirectory, 'fmt', 'pdflatex.fmt'), baseBuild.fmt);
  fs.writeFileSync(path.join(outputDirectory, 'fmt', 'tikz-package.fmt'), tikzBuild.fmt);

  // A fresh engine for each document, so each list holds every file that
  // document reads, also files that another document read before.
  const filesRead = {};
  for (const documentName of DOCUMENTS) {
    const engine = await newEngine();
    engine.loadFormat(baseBuild.fmt, 'pdflatex');
    engine.loadFormat(tikzBuild.fmt, 'tikz-package');
    const result = engine.compile(fs.readFileSync(path.join(documentsDirectory, documentName + '.tex'), 'utf8'), { formatName: 'tikz-package' });
    check(result, documentName);
    filesRead[documentName] = result.filesLoaded.map(([filePath]) => filePath).sort();
  }
  fs.writeFileSync(path.join(outputDirectory, 'files-read.json'), JSON.stringify(filesRead, null, 1));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
