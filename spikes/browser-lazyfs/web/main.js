// Page side of the spike: runs the measurement suite against engine workers.
//
// URL parameters (used by tools/run_browser.py):
//   suite=1     run on load        configs=quick|all|formats|hybrid|reset|scopes
//   memory=1    measure memory     report=1  POST results to the server
//   browser=…   name for the results file
const params = new URLSearchParams(location.search);
const element = (id) => document.getElementById(id);
const now = () => performance.now();

const DOCUMENTS = ['minimal', 'control-loop', 'motor-circuit', 'fm-plots'];
const CONFIGS = {
  quick: [{ variant: 'B', lsR: true, resetMode: 'dirty' }],
  all: [
    { variant: 'B', lsR: true, resetMode: 'dirty' },
    { variant: 'A', lsR: true, resetMode: 'dirty' },
    { variant: 'B', lsR: false, resetMode: 'dirty' },
    { variant: 'A', lsR: false, resetMode: 'dirty' },
    { variant: 'B', lsR: true, resetMode: 'full' },
  ],
  // The two heap-reset modes only, for resident-memory runs.
  reset: [
    { variant: 'B', lsR: true, resetMode: 'dirty' },
    { variant: 'B', lsR: true, resetMode: 'full' },
  ],
};
const RUNS_PER_DOCUMENT = 3;
const configName = (config) =>
  `${config.variant}${config.lsR ? '+lsR' : '-lsR'}${config.resetMode === 'full' ? '+fullreset' : ''}`;

// Phase marks [Date.now(), label], so that tools/run_browser.py can match its
// memory samples to each worker. Labels come in "start X" / "end X" pairs.
const marks = [];
const mark = (label) => marks.push([Date.now(), label]);

function log(...parts) {
  const line = parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ');
  element('log').textContent += line + '\n';
  console.log(line);
}

class EngineWorker {
  // cacheKey: see worker.js. Without one, the worker's URLs carry no key.
  constructor(cacheKey = null) {
    this.worker = new Worker('worker.js' + (cacheKey ? `?k=${encodeURIComponent(cacheKey)}` : ''));
    this.nextId = 0;
    this.pending = new Map();
    this.worker.onmessage = ({ data }) => {
      const call = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.ok) call.resolve(data.result); else call.reject(new Error(data.error));
    };
    this.worker.onerror = (errorEvent) => {
      for (const call of this.pending.values()) call.reject(new Error('worker error: ' + errorEvent.message));
      this.pending.clear();
    };
  }
  call(command, args, transfer = []) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, command, args }, transfer);
    });
  }
  terminate() { this.worker.terminate(); }
}

// Whole-page memory (all workers included). Chromium only, needs cross-origin
// isolation; it resolves at the next GC unless the eager-measurement flag is set.
async function measureMemory() {
  if (!params.has('memory') && !element('controls').memory.checked) return null;
  if (!self.crossOriginIsolated || !performance.measureUserAgentSpecificMemory) return { unavailable: true };
  const measureStart = now();
  const measurement = await Promise.race([
    performance.measureUserAgentSpecificMemory(),
    new Promise((resolve) => setTimeout(() => resolve(null), 60000)),
  ]);
  return measurement ? { bytes: measurement.bytes, ms: now() - measureStart } : { timedOut: true };
}

async function serverRequests(reset) {
  const response = await fetch('/api/requests' + (reset ? '?reset=1' : ''));
  return response.json();
}

const equalBytes = (a, b) => a && b && a.length === b.length && a.every((byte, i) => byte === b[i]);
const flsInputs = (recorderLog) => [...new Set((recorderLog || '').split('\n')
  .filter((line) => line.startsWith('INPUT '))
  .map((line) => line.slice('INPUT '.length)))];

// Drop bulky fields before results are stored.
function slim(stepResult) {
  const { pdf, fmt, log: texLog, fls, requestLog, ...kept } = stepResult;
  if (pdf) kept.pdfBytes = pdf.length;
  if (fmt) kept.fmtBytes = fmt.length;
  if (kept.exitCode !== 0 && texLog) kept.logTail = texLog.slice(-2000);
  return kept;
}

async function runConfig(config, texSources, checks, pdfs) {
  const name = configName(config);
  const configResult = { name, config, docs: {} };
  const check = (what, pass, detail) => checks.push({ config: name, what, pass: !!pass, detail });

  // 1. Cold worker: register the index and build pdflatex.fmt.
  const initStart = now();
  let engine = new EngineWorker();
  configResult.init = await engine.call('init', config);
  configResult.init.pageMs = now() - initStart;
  log(name, 'init', Math.round(configResult.init.pageMs), 'ms; registered', configResult.init.registration.files,
    'files in', Math.round(configResult.init.registration.ms), 'ms');
  await serverRequests(true);
  const formatBuild = await engine.call('buildFormat');
  const servedForFormat = await serverRequests(true);
  configResult.format = { ...slim(formatBuild), serverRequests: servedForFormat };
  check('format builds', formatBuild.exitCode === 0 && formatBuild.fmt, formatBuild.exitCode);
  check('format: server saw the same requests as the worker',
    (servedForFormat.GET || 0) + (servedForFormat.HEAD || 0) === formatBuild.requests.count,
    { worker: formatBuild.requests, server: servedForFormat });
  log(name, 'format', Math.round(formatBuild.runMs), 'ms,', formatBuild.requests.count, 'requests,',
    Math.round(formatBuild.requests.bytes / 1024), 'KB');
  const formatBytes = formatBuild.fmt;
  configResult.memoryAfterFormat = await measureMemory();

  // Error recovery, on this warm worker.
  if (config.variant === 'B' && config.lsR && config.resetMode === 'dirty') {
    const good = await engine.call('compile', { texSource: texSources.minimal });
    const bad = await engine.call('compile', { texSource: texSources.broken });
    const again = await engine.call('compile', { texSource: texSources.minimal });
    check('error exit, then the engine still works',
      bad.exitCode !== 0 && !bad.crashed && again.exitCode === 0 && equalBytes(good.pdf, again.pdf),
      { bad: bad.exitCode, again: again.exitCode });
  }
  engine.terminate();

  // 2. One fresh worker per document: cold compile, then warm compiles.
  for (const documentName of DOCUMENTS) {
    mark(`start ${name} ${documentName}`);
    engine = new EngineWorker();
    const init = await engine.call('init', config);
    await engine.call('loadFormat', { formatBytes: formatBytes.slice() });
    const runs = [];
    for (let i = 0; i < RUNS_PER_DOCUMENT; i++) {
      await serverRequests(true);
      const compileStart = now();
      const run = await engine.call('compile', { texSource: texSources[documentName] });
      run.pageMs = now() - compileStart;
      run.serverRequests = await serverRequests(true);
      runs.push(run);
    }
    const [coldRun, ...warmRuns] = runs;
    const coldToPdfMs = init.totalMs + coldRun.pageMs;
    const memory = await measureMemory();
    engine.terminate();
    mark(`end ${name} ${documentName}`);

    const allCompiled = runs.every((run) => run.exitCode === 0 && run.pdf);
    check(`${documentName}: compiles`, allCompiled, runs.map((run) => run.exitCode));
    check(`${documentName}: repeat compiles are byte-identical`, runs.every((run) => equalBytes(run.pdf, coldRun.pdf)));
    check(`${documentName}: warm compiles make no requests`,
      warmRuns.every((run) => run.requests.count === 0), runs.map((run) => run.requests.count));
    check(`${documentName}: server saw the same requests as the worker`,
      runs.every((run) => (run.serverRequests.GET || 0) + (run.serverRequests.HEAD || 0) === run.requests.count));
    check(`${documentName}: only the -recorder file is left open (the wrapper closes it)`,
      runs.every((run) => run.leakedStreams.every((path) => path.endsWith('.fls'))), runs.map((run) => run.leakedStreams));
    if (!allCompiled) log(name, documentName, 'FAILED', coldRun.log ? coldRun.log.slice(-1500) : coldRun.crashed);

    configResult.docs[documentName] = {
      init: { registrationMs: init.registration.ms, totalMs: init.totalMs },
      coldToPdfMs,
      runs: runs.map(slim),
      // Capped: A without ls-R makes ~30k requests per compile.
      coldRequestLog: coldRun.requestLog.length <= 2000
        ? coldRun.requestLog
        : { count: coldRun.requestLog.length, first: coldRun.requestLog.slice(0, 200) },
      filesRead: flsInputs(coldRun.fls),
      memory,
    };
    if (coldRun.pdf) pdfs[documentName] = coldRun.pdf;
    log(name, documentName, 'cold', Math.round(coldRun.runMs), 'ms /', coldRun.requests.count, 'req /',
      Math.round(coldRun.requests.bytes / 1024), 'KB; warm', warmRuns.map((run) => Math.round(run.runMs)).join(', '),
      'ms; first PDF after', Math.round(coldToPdfMs), 'ms');
  }
  return configResult;
}

// The format kinds the formats suite compares:
//   pdflatex       the reference: LaTeX only
//   tikz-package   TikZ and libraries loaded before the class (documents unchanged)
//   tikz-preamble  a full preamble made with mylatexformat (documents in the preamble form)
//   document       the document's own preamble, built in the worker before the first compile
const FORMAT_KINDS = ['pdflatex', 'tikz-package', 'tikz-preamble', 'document'];
// A job that only loads the format and stops: its run time is format loading
// plus engine start. The first line is \relax for formats without mylatexformat.
const EMPTY_JOB = '\\csname endofdump\\endcsname\n\\csname @@end\\endcsname\n';

async function gzipBytes(bytes) {
  if (!self.CompressionStream) return null;
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(compressed).arrayBuffer()).byteLength;
}

async function describeFormatBuild(build) {
  return { ...slim(build), gzipBytes: build.fmt ? await gzipBytes(build.fmt) : null };
}

async function runFormats(texSources, formatContents, checks, pdfs) {
  const config = { variant: 'B', lsR: true, resetMode: 'dirty' };
  const check = (what, pass, detail) => checks.push({ config: 'formats', what, pass: !!pass, detail });
  const sharedSources = {
    'tikz-package': { source: BusytexEngine.formatSource(formatContents, 'package'), mylatexformat: false },
    'tikz-preamble': { source: BusytexEngine.formatSource(formatContents, 'preamble'), mylatexformat: true },
  };

  // 1. Build pdflatex.fmt and the shared TikZ formats in one worker.
  let engine = new EngineWorker();
  await engine.call('init', config);
  const baseBuild = await engine.call('buildFormat', {});
  const formatBytes = { pdflatex: baseBuild.fmt };
  const builds = { pdflatex: await describeFormatBuild(baseBuild) };
  for (const [formatName, build] of Object.entries(sharedSources)) {
    const result = await engine.call('buildFormat', { formatName, ...build });
    check(`${formatName}: format builds`, result.exitCode === 0 && result.fmt, result.exitCode);
    formatBytes[formatName] = result.fmt;
    builds[formatName] = await describeFormatBuild(result);
    log('formats', formatName, 'built in', Math.round(result.runMs), 'ms,', result.requests.count, 'requests,',
      Math.round(result.fmt.length / 1024), 'KB (', Math.round(builds[formatName].gzipBytes / 1024), 'KB gzip)');
  }
  engine.terminate();

  // 2. A fresh worker for each document and format kind, so that each first compile is cold.
  const documents = {};
  for (const documentName of DOCUMENTS) {
    documents[documentName] = {};
    for (const kind of FORMAT_KINDS) {
      engine = new EngineWorker();
      const init = await engine.call('init', config);
      await engine.call('loadFormat', { formatBytes: formatBytes.pdflatex.slice(), formatName: 'pdflatex' });
      let ownBuild = null;
      if (kind === 'document') {
        const result = await engine.call('buildFormat', { formatName: 'document', source: texSources[documentName], mylatexformat: true });
        check(`${documentName}: its own format builds`, result.exitCode === 0 && result.fmt, result.exitCode);
        ownBuild = await describeFormatBuild(result);
      } else if (kind !== 'pdflatex') {
        await engine.call('loadFormat', { formatBytes: formatBytes[kind].slice(), formatName: kind });
      }
      const texSource = kind === 'tikz-preamble' ? BusytexEngine.toPreambleForm(texSources[documentName]) : texSources[documentName];
      const runs = [];
      for (let i = 0; i < RUNS_PER_DOCUMENT; i++) runs.push(await engine.call('compile', { texSource, formatName: kind }));
      const emptyJob = await engine.call('compile', { texSource: EMPTY_JOB, formatName: kind });
      engine.terminate();

      const [coldRun, ...warmRuns] = runs;
      check(`${documentName} with ${kind}: compiles`, runs.every((run) => run.exitCode === 0 && run.pdf), runs.map((run) => run.exitCode));
      check(`${documentName} with ${kind}: repeat compiles are byte-identical`, runs.every((run) => equalBytes(run.pdf, coldRun.pdf)));
      check(`${documentName} with ${kind}: warm compiles make no requests`, warmRuns.every((run) => run.requests.count === 0));
      documents[documentName][kind] = {
        init: { registrationMs: init.registration.ms, totalMs: init.totalMs },
        ownBuild,
        runs: runs.map(slim),
        emptyJobMs: emptyJob.runMs,
        filesRead: flsInputs(coldRun.fls),
      };
      if (coldRun.pdf) pdfs[`${documentName} (${kind})`] = coldRun.pdf;
      log('formats', documentName, kind, ownBuild ? `own format built in ${Math.round(ownBuild.runMs)} ms;` : '',
        'cold', Math.round(coldRun.runMs), 'ms /', coldRun.requests.count, 'req /', Math.round(coldRun.requests.bytes / 1024), 'KB; warm',
        warmRuns.map((run) => Math.round(run.runMs)).join(', '), 'ms; empty job', Math.round(emptyJob.runMs), 'ms');
    }
  }
  return { config, builds, documents };
}

// The hybrid suite: a preloaded standard bundle (with pdflatex.fmt and
// tikz-package.fmt), and lazy loading for everything else. For each bundle
// and document, three states:
//   cold        a new worker with a new cache key: nothing is in the HTTP cache
//   warm        the 2nd and 3rd compile in that worker
//   httpCached  a new worker with the same key: the browser cache has the files
// The server must allow caching (run_browser.py does this for "hybrid").
const HYBRID_BUNDLES = ['read', 'full'];

async function runHybrid(texSources, checks, pdfs) {
  const config = { variant: 'B', lsR: true, resetMode: 'dirty' };
  const check = (what, pass, detail) => checks.push({ config: 'hybrid', what, pass: !!pass, detail });
  const results = {};
  for (const bundleName of HYBRID_BUNDLES) {
    results[bundleName] = {};
    for (const documentName of DOCUMENTS) {
      const label = `hybrid ${bundleName} ${documentName}`;
      const cacheKey = `${bundleName}-${documentName}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const texSource = texSources[documentName];

      mark(`start ${label} cold`);
      let engine = new EngineWorker(cacheKey);
      const coldInit = await engine.call('init', { ...config, bundleName });
      const runs = [];
      for (let i = 0; i < RUNS_PER_DOCUMENT; i++) runs.push(await engine.call('compile', { texSource, formatName: 'tikz-package' }));
      engine.terminate();
      mark(`end ${label} cold`);

      mark(`start ${label} httpCached`);
      engine = new EngineWorker(cacheKey);
      const cachedInit = await engine.call('init', { ...config, bundleName });
      const cachedRun = await engine.call('compile', { texSource, formatName: 'tikz-package' });
      engine.terminate();
      mark(`end ${label} httpCached`);

      const [coldRun, ...warmRuns] = runs;
      const allRuns = [...runs, cachedRun];
      check(`${bundleName} ${documentName}: compiles`, allRuns.every((run) => run.exitCode === 0 && run.pdf), allRuns.map((run) => run.exitCode));
      check(`${bundleName} ${documentName}: all compiles give byte-identical PDFs`, allRuns.every((run) => equalBytes(run.pdf, coldRun.pdf)));
      check(`${bundleName} ${documentName}: warm compiles make no requests`, warmRuns.every((run) => run.requests.count === 0));
      check(`${bundleName} ${documentName}: the HTTP-cached worker reads the same files`, cachedRun.requests.count === coldRun.requests.count,
        { cold: coldRun.requests.count, cached: cachedRun.requests.count });
      const describeInit = (init) => ({
        bundleFetch: init.bundleFetch, preload: init.preload, registration: init.registration,
        instantiateMs: init.instantiateMs, heapCheckMs: init.heapCheckMs, totalMs: init.totalMs,
      });
      results[bundleName][documentName] = {
        cold: { init: describeInit(coldInit), run: slim(coldRun), toPdfMs: coldInit.totalMs + coldRun.runMs },
        warm: warmRuns.map(slim),
        httpCached: { init: describeInit(cachedInit), run: slim(cachedRun), toPdfMs: cachedInit.totalMs + cachedRun.runMs },
        lazyFilesRead: coldRun.requestLog.map(([, url]) => url.replace(/\?.*$/, '')),
      };
      if (coldRun.pdf) pdfs[`${documentName} (${bundleName} bundle)`] = coldRun.pdf;
      log(label, `bundle ${Math.round(coldInit.bundleFetch.bytes / 1024)} KB fetched in ${Math.round(coldInit.bundleFetch.ms)} ms,`,
        `preloaded ${coldInit.preload.files} files in ${Math.round(coldInit.preload.ms)} ms;`,
        'cold', Math.round(coldRun.runMs), 'ms /', coldRun.requests.count, 'lazy req; warm', warmRuns.map((run) => Math.round(run.runMs)).join(', '),
        `ms; first PDF after ${Math.round(coldInit.totalMs + coldRun.runMs)} ms cold, ${Math.round(cachedInit.totalMs + cachedRun.runMs)} ms HTTP-cached`);
    }
  }
  return { config, results };
}

function renderHybrid(hybrid) {
  const rows = [];
  for (const [bundleName, documents] of Object.entries(hybrid.results)) {
    for (const [documentName, result] of Object.entries(documents)) {
      const { cold, warm, httpCached } = result;
      rows.push(`<tr><td>${bundleName}</td><td>${documentName}</td>
        <td>${Math.round(cold.init.bundleFetch.bytes / 1024)}</td><td>${Math.round(cold.init.bundleFetch.ms)}</td><td>${Math.round(cold.init.preload.ms)}</td>
        <td>${Math.round(cold.run.runMs)}</td><td>${cold.run.requests.count}</td><td>${Math.round(cold.run.requests.bytes / 1024)}</td>
        <td>${warm.map((run) => Math.round(run.runMs)).join(', ')}</td><td>${Math.round(cold.toPdfMs)}</td><td>${Math.round(httpCached.toPdfMs)}</td></tr>`);
    }
  }
  element('summary').innerHTML = `<table><tr><th>bundle</th><th>doc</th><th>bundle KB</th><th>fetch ms</th><th>preload ms</th>
    <th>cold ms</th><th>lazy req</th><th>lazy KB</th><th>warm ms</th><th>worker → PDF cold</th><th>worker → PDF cached</th></tr>${rows.join('')}</table>`;
}

function renderFormats(formats) {
  const buildRows = Object.entries(formats.builds).map(([formatName, build]) =>
    `<tr><td>${formatName}</td><td>${Math.round(build.runMs)}</td><td>${build.requests.count}</td>
      <td>${Math.round(build.fmtBytes / 1024)}</td><td>${Math.round(build.gzipBytes / 1024)}</td></tr>`);
  const compileRows = [];
  for (const [documentName, kinds] of Object.entries(formats.documents)) {
    for (const [kind, result] of Object.entries(kinds)) {
      const [coldRun, ...warmRuns] = result.runs;
      compileRows.push(`<tr><td>${documentName}</td><td>${kind}</td>
        <td>${result.ownBuild ? Math.round(result.ownBuild.runMs) + ' ms, ' + Math.round(result.ownBuild.fmtBytes / 1024) + ' KB' : ''}</td>
        <td>${Math.round(coldRun.runMs)}</td><td>${coldRun.requests.count}</td><td>${Math.round(coldRun.requests.bytes / 1024)}</td>
        <td>${warmRuns.map((run) => Math.round(run.runMs)).join(', ')}</td><td>${Math.round(result.emptyJobMs)}</td></tr>`);
    }
  }
  element('summary').innerHTML = `<h2>Format builds</h2><table><tr><th>format</th><th>build ms</th><th>req</th><th>KB</th><th>KB gzip</th></tr>${buildRows.join('')}</table>
    <h2>Compiles</h2><table><tr><th>doc</th><th>format</th><th>own format build</th><th>cold ms</th><th>req</th><th>KB</th><th>warm ms</th><th>empty job ms</th></tr>${compileRows.join('')}</table>`;
}

function render(results) {
  if (results.scopes) {
    renderScopes(results.scopes);
    renderChecks(results.checks);
    return;
  }
  if (results.hybrid) {
    renderHybrid(results.hybrid);
    renderChecks(results.checks);
    return;
  }
  if (results.formats) {
    renderFormats(results.formats);
    renderChecks(results.checks);
    return;
  }
  const rows = [];
  for (const configResult of results.configs) {
    const { registration } = configResult.init;
    const formatRequests = configResult.format.requests;
    rows.push(`<tr><th colspan="9">${configResult.name}: register ${registration.files} files in ${Math.round(registration.ms)} ms;
      format ${Math.round(configResult.format.runMs)} ms, ${formatRequests.count} req (${formatRequests.head} HEAD), ${Math.round(formatRequests.bytes / 1024)} KB</th></tr>`);
    for (const [documentName, documentResult] of Object.entries(configResult.docs)) {
      const [coldRun, ...warmRuns] = documentResult.runs;
      rows.push(`<tr><td>${documentName}</td><td>${Math.round(coldRun.runMs)}</td><td>${coldRun.requests.count}</td><td>${coldRun.requests.head}</td>
        <td>${Math.round(coldRun.requests.bytes / 1024)}</td><td>${Math.round(coldRun.requests.ms)}</td>
        <td>${warmRuns.map((run) => Math.round(run.runMs)).join(', ')}</td><td>${Math.round(coldRun.resetMs)}</td><td>${Math.round(documentResult.coldToPdfMs)}</td></tr>`);
    }
  }
  element('summary').innerHTML = `<table><tr><th>doc</th><th>cold ms</th><th>req</th><th>HEAD</th><th>KB</th><th>req ms</th>
    <th>warm ms</th><th>reset ms</th><th>worker start → PDF ms</th></tr>${rows.join('')}</table>`;
  renderChecks(results.checks);
}

// The scopes suite (phase 3, needs the tex/ site: index version 2 and the
// bundle of tex/bundle): for each scope, with and without lazy directories,
// cold workers that preload the bundle and register the scope's files, then
// compile minimal (cold and warm) and chessboard (outside the medium scope).
// Each worker runs between marks, so run_browser.py --pss gives the memory of
// each configuration.
const SCOPE_RUNS = 3;
// The medium scope loads index-medium.json, the full scope index.json.
const SCOPE_CONFIGS = [
  { scope: 'medium', lazyDirectories: false },
  { scope: 'medium', lazyDirectories: true },
  { scope: 'full', lazyDirectories: false },
  { scope: 'full', lazyDirectories: true },
];
async function runScopes(texSources, checks) {
  const results = {};
  for (const { scope, lazyDirectories } of SCOPE_CONFIGS) {
    const name = scope + (lazyDirectories ? '+lazydirs' : '');
    results[name] = [];
    for (let i = 0; i < SCOPE_RUNS; i++) {
      const label = `scope ${name} ${i + 1}`;
      mark(`start ${label}`);
      const initStart = now();
      const engine = new EngineWorker(`${scope}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      const init = await engine.call('init', { variant: 'B', lsR: true, resetMode: 'dirty', bundleName: 'resources', scope, lazyDirectories,
        indexName: scope === 'medium' ? 'index-medium' : 'index' });
      init.pageMs = now() - initStart;
      const cold = await engine.call('compile', { texSource: texSources.minimal });
      const toPdfMs = now() - initStart;
      const warm = await engine.call('compile', { texSource: texSources.minimal });
      const chess = await engine.call('compile', { texSource: texSources.chessboard });
      mark(`end ${label}`);
      engine.terminate();
      checks.push({ config: label, what: 'minimal compiles', pass: cold.exitCode === 0 && warm.exitCode === 0 });
      checks.push({ config: label, what: scope === 'full' ? 'chessboard compiles' : 'chessboard fails (outside the medium scope)',
        pass: (chess.exitCode === 0) === (scope === 'full') });
      results[name].push({ init, cold: slim(cold), warm: slim(warm), chess: slim(chess), toPdfMs });
      log(label, `index ${Math.round(init.indexBytes / 1024)} KB in ${Math.round(init.indexMs)} ms,`,
        `register ${init.registration.files} files / ${init.registration.dirs} dirs in ${Math.round(init.registration.ms)} ms,`,
        `init ${Math.round(init.pageMs)} ms, minimal cold ${Math.round(cold.runMs)} ms (${cold.requests.count} req), warm ${Math.round(warm.runMs)} ms,`,
        `chessboard ${chess.exitCode === 0 ? Math.round(chess.runMs) + ' ms, ' + chess.requests.count + ' req' : 'failed'}`);
    }
  }
  return results;
}

function renderScopes(scopes) {
  const rows = [];
  for (const [scope, runs] of Object.entries(scopes)) {
    for (const run of runs) {
      rows.push(`<tr><td>${scope}</td><td>${Math.round(run.init.indexBytes / 1024)}</td><td>${Math.round(run.init.indexMs)}</td>
        <td>${run.init.registration.files}</td><td>${Math.round(run.init.registration.ms)}</td><td>${Math.round(run.init.pageMs)}</td>
        <td>${Math.round(run.cold.runMs)}</td><td>${Math.round(run.warm.runMs)}</td><td>${Math.round(run.toPdfMs)}</td>
        <td>${run.chess.exitCode === 0 ? Math.round(run.chess.runMs) : 'fails'}</td></tr>`);
    }
  }
  element('summary').innerHTML = `<table><tr><th>scope</th><th>index KB</th><th>index ms</th><th>files</th><th>register ms</th>
    <th>init ms</th><th>minimal cold</th><th>warm</th><th>start → PDF</th><th>chessboard ms</th></tr>${rows.join('')}</table>`;
}

function renderChecks(checks) {
  const failed = checks.filter((check) => !check.pass);
  element('checks').innerHTML = `<p class="${failed.length ? 'fail' : 'pass'}">${checks.length - failed.length}/${checks.length} passed</p>`
    + (failed.length
      ? '<ul>' + failed.map((check) => `<li class="fail">${check.config}: ${check.what} ${JSON.stringify(check.detail ?? '')}</li>`).join('') + '</ul>'
      : '');
}

async function runSuite(configSet) {
  element('log').textContent = '';
  const texSources = {};
  for (const documentName of [...DOCUMENTS, 'broken', ...(configSet === 'scopes' ? ['chessboard'] : [])]) {
    texSources[documentName] = await (await fetch(`testdocs/${documentName}.tex`)).text();
  }
  const results = {
    meta: {
      browser: params.get('browser') || 'manual',
      userAgent: navigator.userAgent,
      date: new Date().toISOString(),
      crossOriginIsolated: self.crossOriginIsolated,
      httpCache: params.has('cache'),
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory,
      configs: configSet,
    },
    configs: [],
    checks: [],
    marks,
  };
  const pdfs = {};
  try {
    // The shared format's contents, the same file the Node tests and Nix use.
    const formatContents = await (await fetch('testdocs/format-contents.json')).json();
    if (configSet === 'formats') results.formats = await runFormats(texSources, formatContents, results.checks, pdfs);
    else if (configSet === 'hybrid') results.hybrid = await runHybrid(texSources, results.checks, pdfs);
    else if (configSet === 'scopes') results.scopes = await runScopes(texSources, results.checks);
    else for (const config of CONFIGS[configSet]) results.configs.push(await runConfig(config, texSources, results.checks, pdfs));
  } catch (error) {
    results.error = String(error.stack || error);
    log('ERROR', results.error);
  }
  render(results);
  element('pdfs').innerHTML = '';
  for (const [documentName, pdf] of Object.entries(pdfs)) {
    const frame = document.createElement('iframe');
    frame.title = documentName;
    frame.src = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    element('pdfs').append(frame);
  }
  if (params.has('report')) {
    await fetch('/api/results', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(results) });
  }
  return results;
}

element('isolated').textContent = String(self.crossOriginIsolated);
element('controls').addEventListener('submit', (submitEvent) => {
  submitEvent.preventDefault();
  runSuite(submitEvent.target.configs.value);
});
if (params.has('suite')) runSuite(params.get('configs') || 'quick');
