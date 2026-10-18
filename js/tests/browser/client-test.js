// Browser test of the client (client.js) with the real worker (worker.js).
// run_browser_test.py serves the site at /, the library at /js/ and this
// page at /test/. The page posts its results to /report.
//
// The server serves the files of every package (the full tree), so an
// "install" here only tells the client. The Node tests check real installs.
import { createTexEngine, formatSource } from '/js/client.js';

const results = [];
const check = (what, pass, detail = null) => {
  results.push({ what, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${what}`);
  document.getElementById('output').textContent = results.map((result) => `${result.pass ? 'PASS' : 'FAIL'} ${result.what}`).join('\n');
};
const isPdf = (bytes) => bytes && new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
// A result for the report: byte arrays as their lengths, and the end of the log.
const brief = (result) => ({
  ...result,
  ...('pdf' in result ? { pdf: result.pdf ? result.pdf.length : null } : {}),
  ...('fmt' in result ? { fmt: result.fmt ? result.fmt.length : null } : {}),
  log: result.log ? result.log.slice(-400) : null,
});

const MINIMAL = '\\documentclass{standalone}\\usepackage{tikz}\\begin{document}\\tikz\\draw (0,0) -- (1,1);\\end{document}\n';
const TIKZ_CD = '\\documentclass{standalone}\\usepackage{tikz-cd}\\begin{document}\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}\\end{document}\n';
const LOOP = '\\documentclass{article}\\begin{document}\\loop\\iftrue\\repeat\\end{document}\n';
const BROKEN = '\\documentclass{standalone}\n\\usepackage{tikz}\n\\begin{document}\n\\thiscommanddoesnotexist\n\\end{document}\n';

// Compile, and tell the client about the packages that a result needs.
async function compileInRounds(engine, source, options) {
  const rounds = [];
  for (let round = 0; round < 12; round++) {
    const result = await engine.compile(source, options);
    if (result.status !== 'needsPackages') return { result, rounds };
    rounds.push(result.packages.map(({ name }) => name));
    await engine.packagesInstalled(rounds[rounds.length - 1]);
  }
  throw new Error('too many rounds: ' + JSON.stringify(rounds));
}

window.addEventListener('error', (event) => console.log(`page error: ${event.message}`));
window.addEventListener('unhandledrejection', (event) => console.log(`unhandled rejection: ${event.reason}`));

async function run() {
  console.log('test page started');
  const chessboard = await (await fetch('/test/documents/chessboard.tex')).text();
  const formatContents = await (await fetch('/test/documents/format-contents.json')).json();
  const progress = [];
  const engine = createTexEngine({
    baseUrl: new URL('/', location.href).href,
    createWorker: () => new Worker('/js/worker.js'),
    onProgress: (report) => progress.push(report),
  });

  const started = await engine.start();
  const stages = new Set(progress.map(({ stage }) => stage));
  check('start: reports progress for the engine, the index and the bundle', ['engine', 'index', 'bundle', 'files'].every((stage) => stages.has(stage)), [...stages]);
  const bundleReports = progress.filter(({ stage }) => stage === 'bundle');
  const lastBundle = bundleReports[bundleReports.length - 1];
  check('start: the bundle progress ends at its total', lastBundle && lastBundle.total && lastBundle.loaded === lastBundle.total, lastBundle);
  check('start: medium scope', started.scope === 'medium' && engine.scope === 'medium', started);

  const minimal = await engine.compile(MINIMAL);
  check('compile: a bundle document gives a PDF', minimal.status === 'ok' && isPdf(minimal.pdf), brief(minimal));
  check('compile: no long-tail packages', minimal.longTailPackages && minimal.longTailPackages.length === 0, minimal.longTailPackages);

  const needs = await engine.compile(TIKZ_CD);
  check('needsPackages: tikz-cd is not installed', needs.status === 'needsPackages' && needs.packages.some(({ name }) => name === 'tikz-cd'), brief(needs));
  check('needsPackages: tikz-cd comes from the release', needs.packages && needs.packages.find(({ name }) => name === 'tikz-cd')?.releaseArchive?.file?.startsWith('archives/common/'), needs.packages);
  const { result: tikzCd } = await compileInRounds(engine, TIKZ_CD);
  check('needsPackages: after the install, it compiles', tikzCd.status === 'ok' && isPdf(tikzCd.pdf), brief(tikzCd));

  const broken = await engine.compile(BROKEN);
  check('error: message and line', broken.status === 'error' && /Undefined control sequence/.test(broken.errors[0].message) && broken.errors[0].line === 4, broken.errors);

  const format = await engine.buildFormat('tikz', formatSource(formatContents, 'package'));
  check('format: builds', format.status === 'ok' && format.fmt && format.fmt.length > 1e6, brief(format));
  const withFormat = await engine.compile(MINIMAL, { format: 'tikz' });
  check('format: a compile with it gives a PDF', withFormat.status === 'ok' && isPdf(withFormat.pdf), brief(withFormat));
  const key = await engine.formatKey(formatSource(formatContents, 'package'));
  check('format: the cache key is a SHA-512', /^[0-9a-f]{128}$/.test(key), key);

  const timedOut = await engine.compile(LOOP, { timeoutMs: 3000 });
  check('timeout: an endless loop stops after the limit', timedOut.status === 'timeout', timedOut);
  const afterTimeout = await engine.compile(MINIMAL, { format: 'tikz' });
  check('timeout: the next compile starts a new worker, with the format loaded again', afterTimeout.status === 'ok' && isPdf(afterTimeout.pdf), brief(afterTimeout));
  const tikzCdAgain = await engine.compile(TIKZ_CD);
  check('timeout: the new worker has the installed packages', tikzCdAgain.status === 'ok', brief(tikzCdAgain));

  progress.length = 0;
  const scopeNeed = await engine.compile(chessboard);
  check('needsScope: chessboard needs the full scope', scopeNeed.status === 'needsScope' && scopeNeed.scope === 'full' && scopeNeed.missingFiles.includes('chessboard.sty'), brief(scopeNeed));
  check('needsScope: the worker loaded the extra index, with progress', progress.some(({ stage }) => stage === 'extraIndex'), [...new Set(progress.map(({ stage }) => stage))]);
  progress.length = 0;
  const switched = await engine.setScope('full');
  check('setScope: the worker starts again in the full scope, with progress', switched && switched.scope === 'full' && progress.some(({ stage }) => stage === 'index'), switched);
  const { result: chess, rounds } = await compileInRounds(engine, chessboard);
  check('full scope: chessboard compiles after its installs', chess.status === 'ok' && isPdf(chess.pdf), { rounds, result: brief(chess) });
  check('full scope: the long-tail report names chessboard', chess.longTailPackages && chess.longTailPackages.includes('chessboard'), chess.longTailPackages);

  const timings = { start: started.timings, minimalRunMs: minimal.runMs, formatRunMs: format.runMs };
  engine.stop();

  // A scope change right after start(), without a wait: the start and the
  // scope change must not stop each other's worker.
  const second = createTexEngine({ baseUrl: new URL('/', location.href).href, createWorker: () => new Worker('/js/worker.js') });
  const [secondStart, secondScope] = await Promise.all([second.start(), second.setScope('full')]);
  const secondCompile = await second.compile(MINIMAL);
  check('queue: start() and then setScope() at once give the full scope, and a compile works',
    secondStart.scope === 'medium' && secondScope && secondScope.scope === 'full' && secondCompile.status === 'ok',
    { secondStart: secondStart.scope, secondScope: secondScope && secondScope.scope, compile: brief(secondCompile) });
  second.stop();
  return timings;
}

run()
  .then((timings) => ({ timings }), (error) => {
    check('no exception', false, String(error && error.stack || error));
    return {};
  })
  .then((extra) => fetch('/report', { method: 'POST', body: JSON.stringify({ results, ...extra }) }));
