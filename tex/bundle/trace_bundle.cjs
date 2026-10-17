// Find the files of the preloaded bundle: run the engine in Node, in the
// medium scope, on the documents and format builds of bundle-documents.json,
// and record every file that each run reads. Writes:
//   <out>/fmt/pdflatex.fmt   the LaTeX format, made by this engine
//   <out>/files-read.json    {run name: [path, ...]}, for each run
//
// Each run uses a fresh engine, so its list holds every file that it reads,
// also files that an earlier run read.
//
//   node trace_bundle.cjs <site> <bundle-documents.json> <testdocs> <out>
// <site> has busytex/, index/ (tex/index) and texlive/texmf-dist (the medium tree).
const fs = require('node:fs');
const path = require('node:path');

const [site, definitionPath, documentsDirectory, outputDirectory] = process.argv.slice(2);
// The engine wrapper of the browser-lazyfs spike (ENGINE_WRAPPER in Nix builds).
const engineWrapper = process.env.ENGINE_WRAPPER || path.join(__dirname, '..', '..', 'spikes', 'browser-lazyfs', 'web', 'engine.js');
const { createEngine, scopeFiles, formatSource } = require(engineWrapper);
const busytex = require(path.join(site, 'busytex', 'busytex.js'));
const mediumIndex = JSON.parse(fs.readFileSync(path.join(site, 'index', 'index-medium.json')));
const files = scopeFiles([mediumIndex]);
const definition = JSON.parse(fs.readFileSync(definitionPath));

// TeX's exit() prints this through Emscripten on every run. It is expected.
const originalConsoleError = console.error;
console.error = (...messageParts) => {
  if (!String(messageParts[0]).includes('keepRuntimeAlive')) originalConsoleError(...messageParts);
};

const newEngine = () => createEngine({
  busytex, files, baseUrl: site + '/',
  locateFile: (fileName) => path.join(site, 'busytex', fileName),
  fetchSync: (filePath) => new Uint8Array(fs.readFileSync(filePath)),
});

function check(result, what) {
  if (result.exitCode !== 0 || result.crashed) {
    throw new Error(`${what} failed (exit ${result.exitCode}, ${result.crashed})\n${(result.log || '').slice(-2000)}`);
  }
}

const pathsOf = (result) => result.filesLoaded.map(([filePath]) => filePath).sort();

(async () => {
  fs.mkdirSync(path.join(outputDirectory, 'fmt'), { recursive: true });
  const filesRead = {};

  const builder = await newEngine();
  const baseBuild = builder.buildFormat();
  check(baseBuild, 'pdflatex.fmt');
  filesRead['format:pdflatex'] = pathsOf(baseBuild);
  fs.writeFileSync(path.join(outputDirectory, 'fmt', 'pdflatex.fmt'), baseBuild.fmt);

  for (const format of definition.formats) {
    const engine = await newEngine();
    engine.loadFormat(baseBuild.fmt, 'pdflatex');
    const contents = JSON.parse(fs.readFileSync(path.join(documentsDirectory, format.contents)));
    const result = engine.buildFormat({
      formatName: format.name,
      source: formatSource(contents, format.kind),
      mylatexformat: format.kind === 'preamble',
    });
    check(result, `${format.name}.fmt`);
    filesRead[`format:${format.name}`] = pathsOf(result);
  }

  for (const documentName of definition.documents) {
    const engine = await newEngine();
    engine.loadFormat(baseBuild.fmt, 'pdflatex');
    const result = engine.compile(fs.readFileSync(path.join(documentsDirectory, documentName + '.tex'), 'utf8'));
    check(result, documentName);
    filesRead[documentName] = pathsOf(result);
  }
  fs.writeFileSync(path.join(outputDirectory, 'files-read.json'), JSON.stringify(filesRead, null, 1));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
