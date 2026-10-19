// The engine's Web Worker. quartz makes it from worker.js (a classic
// worker, because busytex.js loads with importScripts). The client
// (client.ts) sends it the messages of protocol.ts.
//
// The worker loads the engine from the base URL, reads the files of the
// TeX resources with synchronous requests, and never downloads packages.

import { analyzeCompile, type AnalysisContext, type Outcome } from './analysis';
import { createEngine, type BusytexFactory, type CompileOutput, type Engine, type FormatOutput } from './engine';
import { bundlePackagesOf, readTarBundle } from './filesystem';
import { missingFileCandidates } from './log';
import type { InitArguments, InitResult, Progress, WorkerCompileResult, WorkerFormatResult, WorkerMessage, WorkerRequest } from './protocol';
import { buildScopeTable, packagesByFileNameOf, type TexIndex } from './scope';

declare const self: DedicatedWorkerGlobalScope & { busytex?: BusytexFactory };

let engine: Engine | null = null;
let baseUrl = '';
let extraFileNames: Map<string, string[]> | null = null;
// The packages that have files in the bundle (AnalysisContext).
let bundlePackages: ReadonlySet<string> = new Set();

const post = (message: WorkerMessage, transfer: Transferable[] = []) => self.postMessage(message, transfer);
const report = (progress: Progress) => post({ progress });

function fetchSync(url: string): Uint8Array {
  const request = new XMLHttpRequest();
  request.open('GET', url, false);
  request.responseType = 'arraybuffer';
  request.send(null);
  if (request.status !== 200) throw new Error(`GET ${url}: ${request.status}`);
  return new Uint8Array(request.response as ArrayBuffer);
}

// The worker reads only local files (quartz serves them over its scheme), so
// a report at the start and at the end of each file is enough. Real
// downloads happen in quartz's Rust side, which reports their progress.
async function fetchBytes(url: string, stage: Progress['stage']): Promise<Uint8Array> {
  report({ stage, loaded: 0, total: null });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  report({ stage, loaded: bytes.length, total: bytes.length });
  return bytes;
}

// Compile busytex.wasm while it downloads. compileStreaming() needs the
// Content-Type application/wasm. Without it, compile from the bytes, as
// busytex.js would.
async function compileWasm(url: string): Promise<WebAssembly.Module> {
  try {
    return await WebAssembly.compileStreaming(fetch(url));
  } catch {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
    return WebAssembly.compile(await response.arrayBuffer());
  }
}

async function fetchJson<T>(url: string, stage: Progress['stage']): Promise<T> {
  report({ stage, loaded: 0, total: null });
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
  const text = await response.text();
  report({ stage, loaded: text.length, total: text.length });
  return JSON.parse(text) as T;
}

async function init({ baseUrl: newBaseUrl, scope, installedPackages }: InitArguments): Promise<InitResult> {
  if (engine) throw new Error('the worker has an engine already; make a new worker');
  baseUrl = newBaseUrl;
  const startTime = performance.now();
  report({ stage: 'engine', loaded: 0, total: null });
  self.importScripts(baseUrl + 'busytex/busytex.js');
  if (!self.busytex) throw new Error('busytex.js did not define busytex');
  const scriptMs = performance.now() - startTime;

  // The downloads, and the compile of busytex.wasm, run at the same time.
  // Each duration below starts with them.
  const loadStart = performance.now();
  const sinceLoadStart = <T>(promise: Promise<T>): Promise<[T, number]> =>
    promise.then((value) => [value, performance.now() - loadStart]);
  const indexNames = scope === 'medium' ? ['index-medium'] : ['index-medium', 'index-full-extra'];
  const [[wasmModule, wasmMs], [indexes, indexMs], [bundleBytes, bundleMs]] = await Promise.all([
    sinceLoadStart(compileWasm(`${baseUrl}busytex/busytex.wasm`)),
    sinceLoadStart(Promise.all(indexNames.map((indexName) => fetchJson<TexIndex>(`${baseUrl}index/${indexName}.json`, 'index')))),
    sinceLoadStart(fetchBytes(baseUrl + 'bundle.tar', 'bundle')),
  ]);
  const loadMs = performance.now() - loadStart;
  const bundle = readTarBundle(bundleBytes);

  report({ stage: 'files', loaded: 0, total: null });
  const tableStart = performance.now();
  const scopeTable = buildScopeTable(indexes);
  bundlePackages = bundlePackagesOf(bundle, scopeTable);
  const tableMs = performance.now() - tableStart;
  engine = await createEngine({
    busytex: self.busytex,
    locateFile: (fileName) => `${baseUrl}busytex/${fileName}`,
    scope: scopeTable,
    baseUrl,
    fetchSync,
    installedPackages,
    bundle,
    wasmModule,
  });
  return {
    scope,
    files: scopeTable.fileCount,
    timings: {
      scriptMs, wasmMs, indexMs, bundleMs, loadMs, tableMs,
      instantiateMs: engine.timings.instantiateMs,
      preloadMs: engine.files.preload?.ms ?? 0,
      registrationMs: engine.files.registrationMs,
      totalMs: performance.now() - startTime,
    },
  };
}

// The outcome of a run. In the medium scope, a file that no medium package
// has makes the worker load index-full-extra.json once, to check whether
// the full scope has it. The full scope has no other scope to check.
async function outcomeOf(output: CompileOutput | FormatOutput, succeeded: boolean): Promise<Outcome> {
  const current = engine as Engine;
  const run = { succeeded, log: output.log, terminal: output.stdout };
  const context: AnalysisContext = { isInstalled: (name) => current.files.isInstalled(name), bundlePackages };
  let outcome = analyzeCompile(run, current.scope, context);
  if (outcome.status === 'error' && current.scope.scope === 'medium' && !extraFileNames) {
    const unknownInMedium = missingFileCandidates(`${output.log ?? ''}\n${output.stdout}`)
      .some((candidates) => candidates.every((name) => !current.scope.packagesWithFileName(name).length));
    if (unknownInMedium) {
      const extraIndex = await fetchJson<TexIndex>(`${baseUrl}index/index-full-extra.json`, 'extraIndex');
      extraFileNames = packagesByFileNameOf([extraIndex]);
    }
  }
  if (outcome.status === 'error' && extraFileNames) {
    const names = extraFileNames;
    outcome = analyzeCompile(run, current.scope, { ...context, fullScopeHas: (name) => names.has(name) });
  }
  return outcome;
}

function runInfo(output: CompileOutput | FormatOutput) {
  return {
    log: output.log,
    runMs: output.runMs,
    filesLoaded: output.filesLoaded.length,
    bytesLoaded: output.filesLoaded.reduce((total, [, size]) => total + size, 0),
  };
}

class EngineCrash extends Error {}

function requireEngine(): Engine {
  if (!engine) throw new Error('the worker has no engine: send init first');
  return engine;
}

function checkCrash(output: CompileOutput | FormatOutput) {
  if (output.crashed) throw new EngineCrash(output.crashed);
}

const handlers = {
  init,

  async compile({ source, formatName }: { source: string; formatName: string }): Promise<WorkerCompileResult> {
    const current = requireEngine();
    const output = current.compile(source, { formatName });
    checkCrash(output);
    const succeeded = output.exitCode === 0 && output.pdf !== null;
    const outcome = await outcomeOf(output, succeeded);
    return {
      ...outcome,
      ...runInfo(output),
      pdf: outcome.status === 'ok' ? output.pdf : null,
      packagesRead: output.packagesRead,
    };
  },

  async buildFormat({ formatName, source, mylatexformat }: { formatName: string; source: string; mylatexformat: boolean }): Promise<WorkerFormatResult> {
    const current = requireEngine();
    const output = current.buildFormat({ formatName, source, mylatexformat });
    checkCrash(output);
    const outcome = await outcomeOf(output, output.exitCode === 0 && output.fmt !== null);
    return { ...outcome, ...runInfo(output), fmt: outcome.status === 'ok' ? output.fmt : null };
  },

  async loadFormat({ formatName, bytes }: { formatName: string; bytes: Uint8Array }) {
    requireEngine().loadFormat(bytes, formatName);
    return {};
  },

  async installPackages({ names }: { names: string[] }) {
    requireEngine().installPackages(names);
    return {};
  },
};

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  const { id, command, args } = data;
  try {
    const handler = handlers[command] as (handlerArguments: unknown) => Promise<unknown>;
    const result = await handler(args);
    const transfer: Transferable[] = [];
    for (const key of ['pdf', 'fmt'] as const) {
      const bytes = (result as Record<string, unknown>)[key];
      if (bytes instanceof Uint8Array) transfer.push(bytes.buffer);
    }
    post({ id, ok: true, result }, transfer);
  } catch (error) {
    post({ id, ok: false, error: String((error as Error)?.stack ?? error), crashed: error instanceof EngineCrash });
  }
};
