// The messages between the client (main thread) and the worker.

import type { Outcome } from './analysis';
import type { ScopeName } from './scope';

export interface Progress {
  // engine: busytex.js and busytex.wasm; index: the index files; bundle:
  // bundle.tar; files: the WebAssembly instance and the file nodes;
  // extraIndex: index-full-extra.json, to check whether the full scope has a
  // file. Each stage reports its start (loaded 0, total null). The index,
  // bundle and extraIndex downloads also report their end. The downloads of
  // engine, index and bundle run at the same time, so their reports can mix.
  stage: 'engine' | 'index' | 'bundle' | 'files' | 'extraIndex';
  // Bytes (characters for the index files).
  loaded: number;
  // The same unit, or null if not known.
  total: number | null;
}

export interface InitArguments {
  baseUrl: string;
  scope: ScopeName;
  installedPackages: string[];
}

export interface InitResult {
  scope: ScopeName;
  files: number;
  timings: Record<string, number>;
}

export interface RunInfo {
  log: string | null;
  runMs: number;
  // Files that the run read through a request, and their bytes.
  filesLoaded: number;
  bytesLoaded: number;
}

export type WorkerCompileResult = Outcome & RunInfo & {
  pdf: Uint8Array | null;
  // The packages that the compile read. On 'ok', the app can find the
  // mirror packages among them (the ones without a releaseArchive).
  packagesRead: string[];
};

export type WorkerFormatResult = Outcome & RunInfo & { fmt: Uint8Array | null };

export type WorkerRequest =
  | { id: number; command: 'init'; args: InitArguments }
  | { id: number; command: 'compile'; args: { source: string; formatName: string } }
  | { id: number; command: 'buildFormat'; args: { formatName: string; source: string; mylatexformat: boolean } }
  | { id: number; command: 'loadFormat'; args: { formatName: string; bytes: Uint8Array } }
  | { id: number; command: 'installPackages'; args: { names: string[] } };

export type WorkerMessage =
  | { id: number; ok: true; result: unknown }
  // crashed: the engine aborted, and the worker cannot run again.
  | { id: number; ok: false; error: string; crashed: boolean }
  | { progress: Progress };
