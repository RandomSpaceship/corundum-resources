// Engine worker: loads BusyTeX, registers the lazy index, runs compiles.
// Every synchronous XHR is logged, so each reply can say exactly which
// requests that step made.
'use strict';

const workerStart = performance.now();
// An optional cache key from the worker's URL (worker.js?k=…) goes on every
// URL this worker loads. A new key defeats the HTTP cache; a reused key lets a
// new worker find the files that an earlier worker put in the cache.
const cacheKey = new URLSearchParams(self.location.search).get('k');
const urlSuffix = cacheKey ? `?k=${encodeURIComponent(cacheKey)}` : '';
importScripts('busytex/busytex.js' + urlSuffix, 'engine.js' + urlSuffix);
const scriptsMs = performance.now() - workerStart;

const requests = [];
{
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._logEntry = { method, url: String(url) };
    return originalOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const sendStart = performance.now();
    try {
      return originalSend.call(this, body);
    } finally {
      const logEntry = this._logEntry;
      logEntry.ms = performance.now() - sendStart;
      logEntry.status = this.status;
      logEntry.bytes = logEntry.method === 'HEAD' ? 0 : (this.response && this.response.byteLength) || 0;
      requests.push(logEntry);
    }
  };
}

function fetchSync(url) {
  const request = new XMLHttpRequest();
  request.open('GET', url, false);
  request.responseType = 'arraybuffer';
  request.send(null);
  if (request.status !== 200) throw new Error(`GET ${url}: ${request.status}`);
  return new Uint8Array(request.response);
}

// Summary of the requests made since index `firstRequest`.
function requestStats(firstRequest) {
  const stats = { count: 0, head: 0, get: 0, bytes: 0, ms: 0 };
  for (const request of requests.slice(firstRequest)) {
    stats.count += 1;
    if (request.method === 'HEAD') stats.head += 1; else stats.get += 1;
    stats.bytes += request.bytes;
    stats.ms += request.ms;
  }
  return stats;
}

let engine = null;

const handlers = {
  // bundleName: a preloaded standard bundle from bundles/ ('full' or 'read'),
  // 'resources' for the phase 3 bundle (bundle/, tex/bundle), or none.
  // scope: for a version 2 index (tex/index), 'medium' or 'full'.
  // lazyDirectories: see registerLazyDirectories in engine.js.
  // indexName: the index file in index/ (tex/index also has index-medium).
  async init({ variant, lsR, resetMode, bundleName, scope = 'medium', lazyDirectories = false, indexName = 'index' }) {
    const indexStart = performance.now();
    const indexResponse = await fetch(`index/${indexName}.json` + urlSuffix);
    const indexText = await indexResponse.text();
    const indexFetchMs = performance.now() - indexStart;
    const index = JSON.parse(indexText);
    const indexFiles = index.version === 2 ? BusytexEngine.scopeFiles(index, scope) : index.files;
    const indexMs = performance.now() - indexStart;
    let bundle = null;
    let bundleFetch = null;
    if (bundleName) {
      const fetchStart = performance.now();
      const bundlePath = bundleName === 'resources' ? 'bundle/bundle' : `bundles/${bundleName}`;
      const [manifestResponse, blobResponse] = await Promise.all([
        fetch(`${bundlePath}.json${urlSuffix}`),
        fetch(`${bundlePath}.bin${urlSuffix}`),
      ]);
      bundle = { manifest: (await manifestResponse.json()).manifest, bytes: new Uint8Array(await blobResponse.arrayBuffer()) };
      bundleFetch = { ms: performance.now() - fetchStart, bytes: bundle.bytes.length };
    }
    engine = await BusytexEngine.createEngine({
      busytex, files: indexFiles, variant, lsR, resetMode, bundle, urlSuffix, lazyDirectories,
      baseUrl: new URL('./', self.location.href).href,
      locateFile: (fileName) => 'busytex/' + fileName + urlSuffix,
      fetchSync,
    });
    return {
      scriptsMs,
      indexMs,
      indexFetchMs,
      indexBytes: indexText.length,
      indexFiles: indexFiles.length,
      bundleFetch,
      preload: engine.preload,
      ...engine.timings,
      registration: engine.registration,
      heapBytes: engine.heapBytes(),
      totalMs: performance.now() - workerStart,
    };
  },

  // No arguments: pdflatex.fmt. With `source`: a format on top of it (see engine.js).
  buildFormat({ formatName, source, mylatexformat }) {
    const firstRequest = requests.length;
    const result = engine.buildFormat({ formatName, source, mylatexformat });
    return { ...summarise(result), requests: requestStats(firstRequest), fmt: result.fmt, log: result.log };
  },

  loadFormat({ formatBytes, formatName }) {
    engine.loadFormat(formatBytes, formatName);
    return {};
  },

  compile({ texSource, formatName }) {
    const firstRequest = requests.length;
    const result = engine.compile(texSource, { formatName });
    return {
      ...summarise(result),
      requests: requestStats(firstRequest),
      // Requests in order, for the per-compile detail view.
      requestLog: requests.slice(firstRequest).map((request) =>
        [request.method, request.url.replace(self.location.origin, ''), request.bytes, +request.ms.toFixed(2)]),
      pdf: result.pdf,
      log: result.log,
      fls: result.fls,
    };
  },
};

function summarise(runResult) {
  return {
    exitCode: runResult.exitCode,
    crashed: runResult.crashed,
    runMs: runResult.runMs,
    resetMs: runResult.resetMs,
    stackLeak: runResult.stackLeak,
    leakedStreams: runResult.leakedStreams,
    filesLoaded: runResult.filesLoaded.length,
    materializedDirectories: runResult.materializedDirectories,
    bytesLoaded: runResult.filesLoaded.reduce((total, [, size]) => total + size, 0),
  };
}

onmessage = async ({ data: { id, command, args } }) => {
  try {
    const result = await handlers[command](args || {});
    const transfer = [result.pdf, result.fmt].filter(Boolean).map((bytes) => bytes.buffer);
    postMessage({ id, ok: true, result }, transfer);
  } catch (error) {
    postMessage({ id, ok: false, error: String((error && error.stack) || error) });
  }
};
