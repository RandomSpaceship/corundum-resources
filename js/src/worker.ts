// The engine's Web Worker. quartz makes it from worker.js (a classic
// worker, because busytex.js loads with importScripts). The client
// (client.ts) sends it the messages of protocol.ts.
//
// The worker loads the engine from the base URL, reads the files of the
// TeX resources with synchronous requests, and never downloads packages.

import { analyzeCompile, longTailPackages, type Outcome } from './analysis';
import { createEngine, type BusytexFactory, type CompileOutput, type Engine, type FormatOutput } from './engine';
import { readTarBundle } from './filesystem';
import { missingFileCandidates } from './log';
import type { InitArguments, InitResult, Progress, WorkerCompileResult, WorkerFormatResult, WorkerMessage, WorkerRequest } from './protocol';
import { buildScopeTable, packagesByFileNameOf, type TexIndex } from './scope';

declare const self: DedicatedWorkerGlobalScope & { busytex?: BusytexFactory };

let engine: Engine | null = null;
let baseUrl = '';
let extraFileNames: Map<string, string[]> | null = null;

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

// fetch() with progress reports for one stage.
async function fetchBytes(url: string, stage: Progress['stage']): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`GET ${url}: ${response.status}`);
  const lengthHeader = response.headers.get('content-length');
  const total = lengthHeader ? Number(lengthHeader) : null;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  const reader = response.body.getReader();
  report({ stage, loaded, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    report({ stage, loaded, total });
  }
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

const fetchJson = async <T>(url: string, stage: Progress['stage']): Promise<T> =>
  JSON.parse(new TextDecoder().decode(await fetchBytes(url, stage))) as T;

async function init({ baseUrl: newBaseUrl, scope, installedPackages }: InitArguments): Promise<InitResult> {
  if (engine) throw new Error('the worker has an engine already; make a new worker');
  baseUrl = newBaseUrl;
  const startTime = performance.now();
  report({ stage: 'engine', loaded: 0, total: null });
  self.importScripts(baseUrl + 'busytex/busytex.js');
  if (!self.busytex) throw new Error('busytex.js did not define busytex');
  const scriptMs = performance.now() - startTime;

  const indexNames = scope === 'medium' ? ['index-medium'] : ['index-medium', 'index-full-extra'];
  const indexes: TexIndex[] = [];
  for (const indexName of indexNames) indexes.push(await fetchJson<TexIndex>(`${baseUrl}index/${indexName}.json`, 'index'));
  const indexMs = performance.now() - startTime - scriptMs;
  const bundle = readTarBundle(await fetchBytes(baseUrl + 'bundle.tar', 'bundle'));
  const bundleMs = performance.now() - startTime - scriptMs - indexMs;

  report({ stage: 'files', loaded: 0, total: null });
  const tableStart = performance.now();
  const scopeTable = buildScopeTable(indexes);
  const tableMs = performance.now() - tableStart;
  engine = await createEngine({
    busytex: self.busytex,
    locateFile: (fileName) => `${baseUrl}busytex/${fileName}`,
    scope: scopeTable,
    baseUrl,
    fetchSync,
    installedPackages,
    bundle,
  });
  if (scope === 'full') extraFileNames = packagesByFileNameOf([indexes[1]]);
  return {
    scope,
    files: scopeTable.fileCount,
    timings: {
      scriptMs, indexMs, bundleMs, tableMs,
      instantiateMs: engine.timings.instantiateMs,
      preloadMs: engine.files.preload?.ms ?? 0,
      registrationMs: engine.files.registrationMs,
      totalMs: performance.now() - startTime,
    },
  };
}

// The outcome of a run. In the medium scope, a file that no medium package
// has makes the worker load index-full-extra.json once, to check whether
// the full scope has it.
async function outcomeOf(output: CompileOutput | FormatOutput, succeeded: boolean): Promise<Outcome> {
  const current = engine as Engine;
  const run = { succeeded, log: output.log, terminal: output.stdout };
  const isInstalled = (name: string) => current.files.isInstalled(name);
  let outcome = analyzeCompile(run, current.scope, isInstalled, null);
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
    outcome = analyzeCompile(run, current.scope, isInstalled, (name) => names.has(name));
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
      longTailPackages: longTailPackages(output.packagesRead, current.scope),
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
