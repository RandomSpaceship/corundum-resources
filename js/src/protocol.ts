// The messages between the client (main thread) and the worker.

import type { Outcome } from './analysis';
import type { ScopeName } from './scope';

export interface Progress {
  // engine: the engine's script and WebAssembly; index: the index files;
  // bundle: bundle.tar; files: the file nodes; extraIndex:
  // index-full-extra.json, to check whether the full scope has a file.
  stage: 'engine' | 'index' | 'bundle' | 'files' | 'extraIndex';
  loaded: number;
  // Bytes, or null if not known.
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
  // Packages that the compile read and that the release does not host.
  longTailPackages: string[];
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
