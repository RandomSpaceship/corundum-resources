// Step 6 of docs/plans/dependency-closures.md: the rounds of installs and the
// time to the first PDF, before and after the measured closures and the scan.
// Results: docs/findings/rounds-measurement.md.
//
// Usage (in `nix develop`):
//   TEX_SITE=$(nix build --print-out-paths .#tex-site) \
//   TEX_JS=$(nix build --print-out-paths .#tex-js)/core.cjs \
//   node tex/tools/measure_rounds.cjs [--repeats 3] [--json out.json]
//
// It runs the engine of the release in Node, with the stand-in for quartz's
// package downloads (tex/tests/package-source.cjs). Each case starts with a
// new engine in the medium scope, and with no installed packages. Each round
// is what quartz does with a `needs` result: install the packages and
// compile again, or change to the full scope (findScope()).
//
// Configurations:
//   before  the closures from `depends` only (no `loads` records), no bundle
//           rule, the log only: the library before steps 1 to 5
//   loads   the measured records, and no bundle packages in the closures, the
//           log only: steps 1 to 3
//   now     as loads, with the scan of the preamble before each compile
//
// The time to the first PDF is the engine start, the scans, the compiles and
// the scope changes (a new scope table and engine). It leaves out the
// downloads and the installs, which are quartz's work: the tool gives the
// number of packages and their archive bytes instead.
const fs = require('node:fs');
const path = require('node:path');
const { library, SITE, mediumIndex, extraIndex, readBundle, readDocument } = require('../tests/helpers.cjs');
const { createPackageSource } = require('../tests/package-source.cjs');

const busytex = require(path.join(SITE, 'busytex', 'busytex.js'));
const argumentValue = (name, fallback) => {
  const position = process.argv.indexOf(name);
  return position === -1 ? fallback : process.argv[position + 1];
};
const repeats = Number(argumentValue('--repeats', 3));
const jsonPath = argumentValue('--json', null);

// The index without the measured records: each package gives only `depends`.
function withoutLoads(index) {
  const copy = structuredClone(index);
  for (const packageEntry of Object.values(copy.packages)) {
    delete packageEntry.loads;
    for (const [relativePath, file] of Object.entries(packageEntry.files)) {
      if (typeof file !== 'number') packageEntry.files[relativePath] = file.bytes;
    }
  }
  return copy;
}

const indexSets = {
  measured: { medium: [mediumIndex], full: [mediumIndex, extraIndex] },
  depends: { medium: [withoutLoads(mediumIndex)], full: [withoutLoads(mediumIndex), withoutLoads(extraIndex)] },
};
const CONFIGURATIONS = {
  before: { indexes: 'depends', bundleRule: false, scan: false },
  loads: { indexes: 'measured', bundleRule: true, scan: false },
  now: { indexes: 'measured', bundleRule: true, scan: true },
};
const CASES = [
  { document: 'many-packages', withBundle: true },
  { document: 'chessboard', withBundle: true },
  { document: 'motor-circuit', withBundle: false },
  { document: 'fm-plots', withBundle: false },
];

const bundle = readBundle();
const pdflatexFormat = (() => {
  const [, offset, size] = bundle.manifest.find(([filePath]) => filePath.endsWith('/pdflatex.fmt'));
  return bundle.bytes.slice(offset, offset + size);
})();

const archiveBytesOf = (packageEntry) => packageEntry.releaseArchive?.bytes ?? packageEntry.archiveBytes ?? 0;

async function startEngine(scopeTable, packageSource, withBundle) {
  const engine = await library.createEngine({
    busytex,
    scope: scopeTable,
    baseUrl: SITE + '/',
    locateFile: (fileName) => path.join(SITE, 'busytex', fileName),
    fetchSync: packageSource.fetchSync,
    installedPackages: packageSource.installed(),
    bundle: withBundle ? bundle : null,
  });
  if (!withBundle) engine.loadFormat(pdflatexFormat, 'pdflatex');
  return engine;
}

async function runCase({ document, withBundle }, configuration) {
  const indexes = indexSets[configuration.indexes];
  const source = readDocument(document);
  const startTime = performance.now();
  let scopeName = 'medium';
  let scopeTable = library.buildScopeTable(indexes.medium);
  const packageSource = createPackageSource({ site: SITE, scope: library.buildScopeTable(indexes.full) });
  // Without the bundle, TeX needs texmf.cnf (kpathsea) to load a format.
  if (!withBundle) packageSource.install(['kpathsea']);
  let engine = await startEngine(scopeTable, packageSource, withBundle);
  // As the worker has it: made at each engine start, not at each scan.
  let context;
  const makeContext = () => {
    context = {
      isInstalled: (name) => packageSource.installed().includes(name),
      bundlePackages: withBundle && configuration.bundleRule ? library.bundlePackagesOf(bundle, scopeTable) : new Set(),
      bundleFileNames: withBundle ? library.bundleFileNamesOf(bundle) : new Set(),
    };
  };
  makeContext();
  const timing = { startMs: performance.now() - startTime, scanMs: 0, compileMs: 0, scopeChangeMs: 0, installMs: 0 };
  const counts = { compiles: 0, installRounds: 0, scopeChanges: 0, scanNeeds: 0 };
  const installedPackages = [];
  // The packages of each install round, with their reasons.
  const roundLog = [];
  for (let round = 0; round < 40; round++) {
    let outcome = { status: 'ok' };
    if (configuration.scan) {
      const scanStart = performance.now();
      outcome = library.analyzeScan(library.scanPreamble(source), scopeTable, context);
      timing.scanMs += performance.now() - scanStart;
      if (outcome.status === 'needs') counts.scanNeeds++;
    }
    if (outcome.status !== 'needs') {
      const compileStart = performance.now();
      const result = engine.compile(source);
      outcome = library.analyzeCompile({ succeeded: result.exitCode === 0 && result.pdf !== null, log: result.log, terminal: result.stdout },
        scopeTable, context);
      timing.compileMs += performance.now() - compileStart;
      counts.compiles++;
      if (result.crashed) throw new Error(`${document}: the engine crashed: ${result.crashed}`);
    }
    if (outcome.status === 'ok') {
      packageSource.remove();
      const firstPdfMs = timing.startMs + timing.scanMs + timing.compileMs + timing.scopeChangeMs;
      const fullScope = library.buildScopeTable(indexes.full);
      const downloadBytes = installedPackages.reduce((total, name) => total + archiveBytesOf(fullScope.packages.get(name)), 0);
      return { ...counts, packages: installedPackages.length, downloadBytes, firstPdfMs, ...timing, installed: installedPackages, rounds: roundLog };
    }
    if (outcome.status === 'error') throw new Error(`${document}: ${JSON.stringify(outcome.errors)}`);
    if (outcome.packages.length) {
      const names = outcome.packages.map(({ name }) => name);
      roundLog.push(outcome.packages.map(({ name, reason }) => `${name}:${reason}`));
      const installStart = performance.now();
      packageSource.install(names);
      engine.installPackages(names);
      timing.installMs += performance.now() - installStart;
      installedPackages.push(...names.filter((name) => !installedPackages.includes(name)));
      counts.installRounds++;
      continue;
    }
    // Files that no loaded index has: change to the full scope, as quartz
    // does with findScope() and setScope().
    const found = library.findScopeIn(outcome.files, [{ scope: 'medium', indexes: indexes.medium }, { scope: 'full', indexes: indexes.full }],
      undefined, library.alternativeFileNames);
    if (found.scope !== 'full' || scopeName === 'full') throw new Error(`${document}: no scope has ${outcome.files}`);
    const changeStart = performance.now();
    scopeName = 'full';
    scopeTable = library.buildScopeTable(indexes.full);
    engine = await startEngine(scopeTable, packageSource, withBundle);
    makeContext();
    roundLog.push(['scope:full']);
    timing.scopeChangeMs += performance.now() - changeStart;
    counts.scopeChanges++;
  }
  throw new Error(`${document}: too many rounds`);
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

(async () => {
  const results = [];
  for (const testCase of CASES) {
    for (const [configurationName, configuration] of Object.entries(CONFIGURATIONS)) {
      const runs = [];
      for (let repeat = 0; repeat < repeats; repeat++) runs.push(await runCase(testCase, configuration));
      const timingKeys = ['firstPdfMs', 'startMs', 'scanMs', 'compileMs', 'scopeChangeMs', 'installMs'];
      const summary = { ...runs[0], ...Object.fromEntries(timingKeys.map((key) => [key, median(runs.map((run) => run[key]))])) };
      results.push({ document: testCase.document, withBundle: testCase.withBundle, configuration: configurationName, ...summary });
      console.log(`${testCase.document}${testCase.withBundle ? '' : ' (no bundle)'} ${configurationName}: `
        + `${summary.compiles} compiles, ${summary.installRounds} install rounds, ${summary.scopeChanges} scope changes, `
        + `${summary.packages} packages (${(summary.downloadBytes / 1e6).toFixed(2)} MB), first PDF ${summary.firstPdfMs.toFixed(0)} ms `
        + `(start ${summary.startMs.toFixed(0)}, compiles ${summary.compileMs.toFixed(0)}, scans ${summary.scanMs.toFixed(1)}, `
        + `scope ${summary.scopeChangeMs.toFixed(0)}; installs ${summary.installMs.toFixed(0)} ms not counted)`);
    }
  }
  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify({
      date: new Date().toISOString(), node: process.version, repeats, release: JSON.parse(fs.readFileSync(path.join(SITE, 'manifest.json'))).version ?? null, results,
    }, null, 2) + '\n');
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
