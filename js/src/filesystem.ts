// The engine's view of the TeX files, in Emscripten's MEMFS:
//
// - the bundle: preloaded files, as views into the tar's bytes;
// - lazy files: a MEMFS file whose size comes from the index, so stat needs
//   no request. The first read fetches the whole file once;
// - lazy directories: a directory gets its entries on its first lookup or
//   readdir. With ls-R, kpathsea opens files by their full path, so only the
//   directories on those paths are made.
//
// Only the files of installed packages (and generated files) get a node.
// The files of other packages are not visible to TeX, so a compile that
// needs them stops with a missing file, and the engine never waits for a
// download.
//
// This uses MEMFS internals (node.contents, node.usedBytes, node_ops,
// stream_ops), not Emscripten's public API.

import { urlPathOf, type DirectoryTable, type FileEntry, type ScopeTable } from './scope';

// Emscripten's FS object. Its internals have no types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type EmscriptenFS = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FSNode = any;

const ERRNO_EIO = 29;

export type FetchSync = (url: string) => Uint8Array;

export interface TarBundle {
  // [absolute path, offset, size] of each regular file
  manifest: Array<[string, number, number]>;
  bytes: Uint8Array;
}

// The names (without directories) of the files in the bundle.
export function bundleFileNamesOf(bundle: TarBundle): Set<string> {
  return new Set(bundle.manifest.map(([path]) => path.slice(path.lastIndexOf('/') + 1)));
}

// The packages that have files in the bundle.
export function bundlePackagesOf(bundle: TarBundle, scope: ScopeTable): Set<string> {
  const names = new Set<string>();
  for (const [path] of bundle.manifest) {
    const packageName = scope.fileAt(path)?.packageName;
    if (packageName) names.add(packageName);
  }
  return names;
}

// Read an uncompressed ustar file (bundle.tar) into a manifest. The files stay
// views into the same bytes, so nothing is copied. Paths in the tar are
// relative to the file system root.
export function readTarBundle(bytes: Uint8Array): TarBundle {
  const decoder = new TextDecoder();
  const field = (offset: number, length: number) => {
    const raw = bytes.subarray(offset, offset + length);
    const end = raw.indexOf(0);
    return decoder.decode(end === -1 ? raw : raw.subarray(0, end));
  };
  const manifest: TarBundle['manifest'] = [];
  let offset = 0;
  while (offset + 512 <= bytes.length) {
    if (bytes.subarray(offset, offset + 512).every((byte) => byte === 0)) break;
    if (field(offset + 257, 5) !== 'ustar') throw new Error(`bundle: no ustar header at byte ${offset}`);
    const name = field(offset, 100);
    const prefix = field(offset + 345, 155);
    const size = parseInt(field(offset + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(bytes[offset + 156] || 48);
    const dataOffset = offset + 512;
    if (type === '0') {
      manifest.push(['/' + (prefix ? `${prefix}/${name}` : name), dataOffset, size]);
    } else if (type !== '5') {
      throw new Error(`bundle: tar entry type '${type}' is not supported (${name})`);
    }
    offset = dataOffset + Math.ceil(size / 512) * 512;
  }
  return { manifest, bytes };
}

// A mkdir -p that remembers what it made.
function directoryMaker(FS: EmscriptenFS) {
  const created = new Set<string>(['/']);
  const makeDirectories = (directory: string): void => {
    if (created.has(directory)) return;
    makeDirectories(directory.slice(0, directory.lastIndexOf('/')) || '/');
    // Emscripten makes some directories itself, for example /home/web_user.
    if (!FS.analyzePath(directory).exists) FS.mkdir(directory);
    created.add(directory);
  };
  return { makeDirectories, has: (directory: string) => created.has(directory) };
}

function createLazyFile(FS: EmscriptenFS, directory: string, name: string, url: string, size: number,
  fetchSync: FetchSync, onLoad: (path: string, size: number) => void): FSNode {
  const node = FS.createFile(directory, name, {}, true, false);
  let loaded = false;
  node.contents = null;
  Object.defineProperty(node, 'usedBytes', {
    get() { return loaded ? node.contents.length : size; },
    set() { /* read-only file */ },
    configurable: true,
  });
  const load = () => {
    if (loaded) return;
    let fileBytes: Uint8Array;
    try {
      fileBytes = fetchSync(url);
    } catch {
      throw new FS.ErrnoError(ERRNO_EIO);
    }
    if (fileBytes.length !== size) throw new FS.ErrnoError(ERRNO_EIO);
    node.contents = fileBytes;
    loaded = true;
    onLoad(`${directory}/${name}`, size);
  };
  const memfsStreamOps = node.stream_ops;
  node.stream_ops = Object.assign({}, memfsStreamOps, {
    read(stream: unknown, buffer: unknown, offset: number, length: number, position: number) {
      load();
      return memfsStreamOps.read(stream, buffer, offset, length, position);
    },
    mmap(stream: unknown, length: number, position: number, prot: number, flags: number) {
      load();
      return memfsStreamOps.mmap(stream, length, position, prot, flags);
    },
  });
  return node;
}

export interface FileSystemOptions {
  directories: DirectoryTable;
  baseUrl: string;
  fetchSync: FetchSync;
  installedPackages: Iterable<string>;
  bundle?: TarBundle | null;
}

export interface TexFileSystem {
  preload: { ms: number; files: number; bytes: number } | null;
  registrationMs: number;
  // The files that the current run read through a request: [path, size].
  takeLoadedFiles(): Array<[string, number]>;
  installPackages(names: Iterable<string>): void;
  isInstalled(packageName: string): boolean;
  materializedDirectories(): number;
}

export function mountTexFiles(FS: EmscriptenFS, { directories, baseUrl, fetchSync, installedPackages, bundle }: FileSystemOptions): TexFileSystem {
  const { makeDirectories, has } = directoryMaker(FS);
  let loadedFiles: Array<[string, number]> = [];
  const onLoad = (path: string, size: number) => { loadedFiles.push([path, size]); };
  const installed = new Set(installedPackages);
  const visible = (file: FileEntry) => file.packageName === null || installed.has(file.packageName);

  // The bundle first. Each file is a view into the tar (canOwn), so nothing
  // is copied.
  let preload: TexFileSystem['preload'] = null;
  if (bundle) {
    const startTime = performance.now();
    let totalBytes = 0;
    for (const [path, offset, size] of bundle.manifest) {
      const lastSlash = path.lastIndexOf('/');
      const directory = path.slice(0, lastSlash);
      makeDirectories(directory);
      FS.createDataFile(directory, path.slice(lastSlash + 1), bundle.bytes.subarray(offset, offset + size), true, false, true);
      totalBytes += size;
    }
    preload = { ms: performance.now() - startTime, files: bundle.manifest.length, bytes: totalBytes };
  }

  const registrationStart = performance.now();
  const materialized = new Set<string>();
  const memfsDirectoryOps = FS.lookupPath('/').node.node_ops;
  const lazyDirectoryOps = Object.assign({}, memfsDirectoryOps, {
    lookup(parent: FSNode, name: string) {
      if (parent.lazyDirectory) {
        materialize(parent);
        return FS.lookupNode(parent, name);
      }
      return memfsDirectoryOps.lookup(parent, name);
    },
    readdir(node: FSNode) {
      if (node.lazyDirectory) materialize(node);
      return memfsDirectoryOps.readdir(node);
    },
  });
  const makeLazy = (node: FSNode, directory: string) => {
    node.lazyDirectory = directory;
    node.node_ops = lazyDirectoryOps;
  };
  // Make the entries of one directory. Clear the mark first: creating an
  // entry looks up its name, which must not start this again.
  function materialize(node: FSNode) {
    const directory: string = node.lazyDirectory;
    node.lazyDirectory = null;
    materialized.add(directory);
    for (const [name, file] of directories.get(directory) as Map<string, FileEntry | null>) {
      const existing = node.contents[name];
      if (file) {
        if (!existing && visible(file)) createLazyFile(FS, directory, name, baseUrl + urlPathOf(`${directory}/${name}`, file), file.size, fetchSync, onLoad);
      } else {
        const childPath = `${directory}/${name}`;
        makeLazy(existing || FS.mkdir(childPath), childPath);
      }
    }
  }
  // The top directories of the table, and each directory that the bundle
  // made, become lazy directories. Only existing paths are looked up here, so
  // no lookup reaches a lazy directory.
  for (const directory of directories.keys()) {
    const parent = directory.slice(0, directory.lastIndexOf('/'));
    if (!directories.has(parent)) makeDirectories(directory);
  }
  for (const directory of directories.keys()) {
    if (has(directory)) makeLazy(FS.lookupPath(directory).node, directory);
  }
  const registrationMs = performance.now() - registrationStart;

  return {
    preload,
    registrationMs,
    takeLoadedFiles() {
      const files = loadedFiles;
      loadedFiles = [];
      return files;
    },
    // New packages are visible at once. A directory that is already made gets
    // its new files now; the others get them when they are made.
    installPackages(names) {
      const added = new Set<string>();
      for (const name of names) {
        if (!installed.has(name)) {
          installed.add(name);
          added.add(name);
        }
      }
      if (!added.size) return;
      for (const directory of materialized) {
        for (const [name, file] of directories.get(directory) as Map<string, FileEntry | null>) {
          if (!file || file.packageName === null || !added.has(file.packageName)) continue;
          if (!FS.lookupPath(directory).node.contents[name]) {
            createLazyFile(FS, directory, name, baseUrl + urlPathOf(`${directory}/${name}`, file), file.size, fetchSync, onLoad);
          }
        }
      }
    },
    isInstalled: (packageName) => installed.has(packageName),
    materializedDirectories: () => materialized.size,
  };
}
