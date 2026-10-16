// Page side of the spike: runs the measurement suite against engine workers.
//
// URL parameters (used by tools/run_browser.py):
//   suite=1     run on load        configs=quick|all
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
};
const RUNS_PER_DOCUMENT = 3;
const configName = (config) =>
  `${config.variant}${config.lsR ? '+lsR' : '-lsR'}${config.resetMode === 'full' ? '+fullreset' : ''}`;

function log(...parts) {
  const line = parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ');
  element('log').textContent += line + '\n';
  console.log(line);
}

class EngineWorker {
  constructor() {
    this.worker = new Worker('worker.js');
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

function render(results) {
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
  const failed = results.checks.filter((check) => !check.pass);
  element('checks').innerHTML = `<p class="${failed.length ? 'fail' : 'pass'}">${results.checks.length - failed.length}/${results.checks.length} passed</p>`
    + (failed.length
      ? '<ul>' + failed.map((check) => `<li class="fail">${check.config}: ${check.what} ${JSON.stringify(check.detail ?? '')}</li>`).join('') + '</ul>'
      : '');
}

async function runSuite(configSet) {
  element('log').textContent = '';
  const texSources = {};
  for (const documentName of [...DOCUMENTS, 'broken']) {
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
  };
  const pdfs = {};
  try {
    for (const config of CONFIGS[configSet]) results.configs.push(await runConfig(config, texSources, results.checks, pdfs));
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
