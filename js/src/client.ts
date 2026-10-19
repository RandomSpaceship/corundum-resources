// The library's API for quartz: an async client on the main thread that
// runs the engine in a Web Worker (worker.ts).
//
// - The worker starts at start() or at the first compile, and stays alive.
// - One operation runs at a time (also start()). The others wait in order.
//   Only stop() acts at once.
// - After a timeout or an engine abort, the client stops the worker. The
//   next operation starts a new one, with the same scope, packages and
//   formats.
// - The engine never waits for the network. A compile that needs packages
//   returns needs; quartz installs them, calls packagesInstalled(), and
//   compiles again. A compile that needs the full scope returns
//   needsScope; quartz calls setScope('full') and compiles again.

import type { NeedReason, Outcome, PackageNeed } from './analysis';
import type { InitResult, Progress, WorkerCompileResult, WorkerFormatResult, WorkerMessage, WorkerRequest } from './protocol';
import type { ScopeName } from './scope';

export type { NeedReason, Outcome, PackageNeed, Progress, ScopeName };
export type { TexError } from './log';
export { formatSource, toPreambleForm, type FormatContents } from './formats';

export interface TexEngineOptions {
  // The URL of the TeX resources (ends with '/'): the release files, and the
  // installed packages at texlive/texmf-dist/. On Windows and Android
  // http://<scheme>.localhost/, on macOS, iOS and Linux <scheme>://localhost/.
  baseUrl: string;
  // Makes the engine's worker from worker.js, as a classic worker. A worker
  // must come from the app's origin, so quartz makes it.
  createWorker: () => Worker;
  // The device's scope (quartz saves it). Default: medium.
  scope?: ScopeName;
  // The packages in the package cache.
  installedPackages?: string[];
  // The default time limit of a compile or format build. Default: 60 s.
  timeoutMs?: number;
  // Progress of a worker start (also after setScope).
  onProgress?: (progress: Progress) => void;
}

// 'timeout' and 'crashed' stop the worker; the next operation starts a new one.
type WorkerStoppedResult =
  | { status: 'timeout'; timeoutMs: number }
  | { status: 'crashed'; message: string };

// The result of a compile. 'ok' has the PDF.
export type CompileResult = WorkerCompileResult | WorkerStoppedResult;

// The result of a format build. 'ok' has the format.
export type FormatResult = WorkerFormatResult | WorkerStoppedResult;

class WorkerStopped extends Error {
  constructor(readonly reason: 'timeout' | 'crashed', message: string) {
    super(message);
  }
}

export class TexEngine {
  private worker: Worker | null = null;
  private starting: Promise<InitResult> | null = null;
  private scopeName: ScopeName;
  private readonly installed: Set<string>;
  private readonly formats = new Map<string, Uint8Array>();
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private manifestHashes: Promise<string> | null = null;
  private readonly options: TexEngineOptions;

  constructor(options: TexEngineOptions) {
    if (!options.baseUrl.endsWith('/')) throw new Error('baseUrl must end with /');
    this.options = options;
    this.scopeName = options.scope ?? 'medium';
    this.installed = new Set(options.installedPackages ?? []);
  }

  get scope(): ScopeName {
    return this.scopeName;
  }

  // Start the worker now, so that the first compile does not wait for it.
  // The start is an operation in the queue, so it never overlaps another
  // operation (for example setScope()).
  start(): Promise<InitResult> {
    return this.enqueue(() => this.ensureStarted());
  }

  compile(source: string, { format = 'pdflatex', timeoutMs }: { format?: string; timeoutMs?: number } = {}): Promise<CompileResult> {
    return this.enqueue(async () => {
      await this.ensureStarted();
      return this.runWithLimit<WorkerCompileResult>({ command: 'compile', args: { source, formatName: format } }, timeoutMs);
    });
  }

  // Build a format on top of pdflatex.fmt. With mylatexformat, `source` is a
  // LaTeX document whose preamble goes into the format; without it, `source`
  // must end with \dump. On 'ok', the format is loaded, and the client loads
  // it again into a new worker. quartz caches `fmt` (see formatKey()).
  buildFormat(name: string, source: string, { mylatexformat = false, timeoutMs }: { mylatexformat?: boolean; timeoutMs?: number } = {}): Promise<FormatResult> {
    return this.enqueue(async () => {
      await this.ensureStarted();
      const result = await this.runWithLimit<WorkerFormatResult>({ command: 'buildFormat', args: { formatName: name, source, mylatexformat } }, timeoutMs);
      if (result.status === 'ok' && result.fmt) this.formats.set(name, result.fmt.slice());
      return result;
    });
  }

  // Load a format that quartz cached.
  loadFormat(name: string, bytes: Uint8Array): Promise<void> {
    this.formats.set(name, bytes.slice());
    return this.enqueue(async () => {
      // In the queue, a worker is always started. Without one, the next
      // start loads the format with the others.
      if (this.worker) await this.request({ command: 'loadFormat', args: { formatName: name, bytes: bytes.slice() } });
    });
  }

  // quartz installed these packages in the package cache.
  packagesInstalled(names: string[]): Promise<void> {
    for (const name of names) this.installed.add(name);
    return this.enqueue(async () => {
      // Without a worker, the next start gets the list.
      if (this.worker) await this.request({ command: 'installPackages', args: { names } });
    });
  }

  // Change the scope. The worker starts again in the new scope, with
  // progress reports.
  setScope(scope: ScopeName): Promise<InitResult | null> {
    return this.enqueue(async () => {
      if (scope === this.scopeName && this.worker) return null;
      this.scopeName = scope;
      this.stopWorker();
      return this.ensureStarted();
    });
  }

  // A key for quartz's format cache (SHA-512, hex): the engine, the bundle
  // and the index files of the release, its upstream versions, and the
  // format's source. A format holds files that it read, so a change to any
  // indexed package must give a new key.
  async formatKey(source: string, { mylatexformat = false }: { mylatexformat?: boolean } = {}): Promise<string> {
    if (!this.manifestHashes) {
      this.manifestHashes = fetch(this.options.baseUrl + 'manifest.json')
        .then((response) => {
          if (!response.ok) throw new Error(`GET manifest.json: ${response.status}`);
          return response.json();
        })
        .then((manifest: { upstream: unknown; files: Record<string, { sha512: string }> }) => [
          ...['busytex/busytex.wasm', 'busytex/busytex.js', 'bundle.tar', 'index/index-medium.json', 'index/index-full-extra.json']
            .map((path) => manifest.files[path].sha512),
          JSON.stringify(manifest.upstream),
        ].join('\n'));
      // A failed read must not stay in the cache: the next call tries again.
      this.manifestHashes.catch(() => { this.manifestHashes = null; });
    }
    const text = `${await this.manifestHashes}\n${mylatexformat ? 'mylatexformat' : 'dump'}\n${source}`;
    const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  // Stop the worker now, also during a compile. The next operation starts a
  // new one.
  stop(): void {
    this.stopWorker();
  }

  // Only for operations in the queue (an operation that called start() would
  // wait for itself).
  private ensureStarted(): Promise<InitResult> {
    if (!this.starting) {
      const starting = this.startWorker();
      this.starting = starting;
      // Do not keep a failed start: the next operation tries again.
      starting.catch(() => {
        if (this.starting === starting) this.starting = null;
      });
    }
    return this.starting;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async startWorker(): Promise<InitResult> {
    const worker = this.options.createWorker();
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if ('progress' in data) {
        this.options.onProgress?.(data.progress);
        return;
      }
      const waiting = this.pending.get(data.id);
      if (!waiting) return;
      this.pending.delete(data.id);
      if (data.ok) waiting.resolve(data.result);
      else waiting.reject(data.crashed ? new WorkerStopped('crashed', data.error) : new Error(data.error));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (this.worker === worker) this.failWorker(new WorkerStopped('crashed', event.message || 'the worker stopped with an error'));
    };
    try {
      const result = (await this.request({
        command: 'init',
        args: { baseUrl: this.options.baseUrl, scope: this.scopeName, installedPackages: [...this.installed] },
      })) as InitResult;
      for (const [formatName, bytes] of this.formats) {
        if (this.worker !== worker) throw new WorkerStopped('crashed', 'the worker was stopped');
        await this.request({ command: 'loadFormat', args: { formatName, bytes: bytes.slice() } });
      }
      return result;
    } catch (error) {
      // setScope() or stop() can stop this worker during its start, and a
      // new worker can start after that. Stop only this worker.
      if (this.worker === worker) this.stopWorker();
      throw error;
    }
  }

  private request(message: Omit<WorkerRequest, 'id'>): Promise<unknown> {
    const worker = this.worker;
    if (!worker) return Promise.reject(new Error('no worker'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ ...message, id } as WorkerRequest);
    });
  }

  private async runWithLimit<T>(message: Omit<WorkerRequest, 'id'>, timeoutMs = this.options.timeoutMs ?? 60_000): Promise<T | WorkerStoppedResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      // TeX runs synchronously in the worker, so the only way to stop a run
      // is to stop the worker.
      timer = setTimeout(() => reject(new WorkerStopped('timeout', `no result after ${timeoutMs} ms`)), timeoutMs);
    });
    try {
      return (await Promise.race([this.request(message), limit])) as T;
    } catch (error) {
      if (!(error instanceof WorkerStopped)) throw error;
      this.stopWorker();
      return error.reason === 'timeout' ? { status: 'timeout', timeoutMs } : { status: 'crashed', message: error.message };
    } finally {
      clearTimeout(timer);
    }
  }

  private failWorker(error: Error) {
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
    this.stopWorker();
  }

  private stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.starting = null;
    const stopped = new WorkerStopped('crashed', 'the worker was stopped');
    for (const waiting of this.pending.values()) waiting.reject(stopped);
    this.pending.clear();
  }
}

export function createTexEngine(options: TexEngineOptions): TexEngine {
  return new TexEngine(options);
}
