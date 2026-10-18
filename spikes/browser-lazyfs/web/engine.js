// BusyTeX engine wrapper for the browser-lazyfs spike.
//
// A classic script so the same code runs in the browser worker (importScripts)
// and in Node tests (require). It knows nothing about XHR or the DOM: the
// caller passes the busytex factory and a synchronous fetch function.
(function (globalScope) {
  'use strict';

  const now = () => performance.now();

  const WORK_DIRECTORY = '/home/web_user/project';
  const FORMAT_DIRECTORY = '/home/web_user/fmt';
  // The first 64 MB of wasm memory hold the engine's static data. Same value
  // and technique as upstream busytex_pipeline.js: snapshot it, and after every
  // run zero the whole heap and restore the snapshot, because pdfTeX does not
  // reset its globals or the allocator between runs.
  const HEAP_HEADER_BYTES = 2 ** 26;
  const RESET_BLOCK_BYTES = 2 ** 16;
  const ERRNO_EIO = 29;

  // Zero wasm memory above the header after a run.
  //   'full':  fill everything, as upstream does. This writes every page, so
  //            the whole fixed 512 MB becomes resident even if TeX used little.
  //   'dirty': scan in 64 KB blocks and zero only blocks that are not zero.
  //            Same end state; reads untouched pages instead of writing them.
  function resetHeap(heap, headerSnapshot, mode) {
    if (mode === 'full') {
      heap.fill(0);
    } else {
      const heapWords = new Int32Array(heap.buffer);
      const wordsPerBlock = RESET_BLOCK_BYTES / 4;
      for (let blockStart = HEAP_HEADER_BYTES / 4; blockStart < heapWords.length; blockStart += wordsPerBlock) {
        const blockEnd = blockStart + wordsPerBlock;
        for (let i = blockStart; i < blockEnd; i++) {
          if (heapWords[i] !== 0) {
            heapWords.fill(0, blockStart, blockEnd);
            break;
          }
        }
      }
    }
    heap.set(headerSnapshot);
  }

  function engineEnvironment({ lsR }) {
    const environment = {
      // TeX Live's own texmf.cnf (unmodified upstream); the variables below
      // replace the paths it would derive from the program location.
      TEXMFCNF: '/texlive/texmf-dist/web2c',
      TEXMFROOT: '/texlive',
      TEXMFDIST: '/texlive/texmf-dist',
      TEXMFSYSVAR: '/texlive/texmf-var',
      TEXMFSYSCONFIG: '/texlive/texmf-config',
      TEXMFLOCAL: '/texlive/texmf-local',
      TEXMFHOME: '/home/web_user/texmf',
      TEXMFVAR: '/home/web_user/.texlive/texmf-var',
      TEXMFCONFIG: '/home/web_user/.texlive/texmf-config',
      // Fixed timestamps and /ID, so repeated compiles are byte-identical.
      SOURCE_DATE_EPOCH: '1700000000',
      FORCE_SOURCE_DATE: '1',
    };
    if (!lsR) {
      // texmf.cnf marks the system trees `!!` (search ls-R only). Without ls-R,
      // drop the marks so kpathsea searches the directories themselves.
      environment.TEXMF = '{$TEXMFCONFIG,$TEXMFVAR,$TEXMFHOME,$TEXMFSYSCONFIG,$TEXMFSYSVAR,$TEXMFDIST}';
    }
    return environment;
  }

  // Variant B: a MEMFS file whose size comes from the index, so stat needs no
  // request; the first read fetches the whole file once. MEMFS keeps file data
  // in node.contents (Uint8Array) and its length in node.usedBytes, which is
  // what stat reports. These are Emscripten internals, not public API.
  function createIndexedLazyFile(FS, directory, name, url, size, fetchSync, onLoad) {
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
      let fileBytes;
      try {
        fileBytes = fetchSync(url);
      } catch (error) {
        throw new FS.ErrnoError(ERRNO_EIO);
      }
      if (fileBytes.length !== size) throw new FS.ErrnoError(ERRNO_EIO);
      node.contents = fileBytes;
      loaded = true;
      if (onLoad) onLoad(directory + '/' + name, size);
    };
    const memfsStreamOps = node.stream_ops;
    node.stream_ops = Object.assign({}, memfsStreamOps, {
      read(stream, buffer, offset, length, position) {
        load();
        return memfsStreamOps.read(stream, buffer, offset, length, position);
      },
      mmap(stream, length, position, prot, flags) {
        load();
        return memfsStreamOps.mmap(stream, length, position, prot, flags);
      },
    });
    return node;
  }

  // A mkdir -p that remembers what it made, shared by preloading and registration.
  function directoryMaker(FS) {
    const createdDirectories = new Set(['/']);
    const makeDirectories = (directory) => {
      if (createdDirectories.has(directory)) return;
      makeDirectories(directory.slice(0, directory.lastIndexOf('/')) || '/');
      // Emscripten makes some directories itself, for example /home/web_user.
      if (!FS.analyzePath(directory).exists) FS.mkdir(directory);
      createdDirectories.add(directory);
    };
    makeDirectories.count = () => createdDirectories.size - 1;
    makeDirectories.has = (directory) => createdDirectories.has(directory);
    return makeDirectories;
  }

  // Write the files of a preloaded bundle into MEMFS. The bundle is one blob
  // plus a manifest of [path, offset, size]. Each file keeps a view into the
  // blob (createDataFile with canOwn), so nothing is copied.
  function preloadBundle(FS, bundle, makeDirectories) {
    const startTime = now();
    let totalBytes = 0;
    for (const [path, offset, size] of bundle.manifest) {
      const lastSlash = path.lastIndexOf('/');
      const directory = path.slice(0, lastSlash);
      makeDirectories(directory);
      FS.createDataFile(directory, path.slice(lastSlash + 1), bundle.bytes.subarray(offset, offset + size), true, false, true);
      totalBytes += size;
    }
    return { ms: now() - startTime, files: bundle.manifest.length, bytes: totalBytes };
  }

  // Register every index entry as a lazy file, except paths in `skip` (the
  // preloaded ones).
  //   variant 'A': Emscripten's FS.createLazyFile (HEAD for the size on first
  //                stat, then GET; browser workers only)
  //   variant 'B': createIndexedLazyFile
  // urlSuffix goes after every file URL, for example a cache key.
  //   lazyDirectories: with variant 'B', make the entries of a directory only
  //                when something first looks into it (registerLazyDirectories)
  function registerIndex(FS, indexFiles, { variant, lsR, baseUrl, urlSuffix = '', fetchSync, onLoad, makeDirectories, skip = new Set(), lazyDirectories = false }) {
    if (lazyDirectories && variant !== 'A') {
      return registerLazyDirectories(FS, indexFiles, { lsR, baseUrl, urlSuffix, fetchSync, onLoad, makeDirectories, skip });
    }
    const startTime = now();
    const directoriesBefore = makeDirectories.count();
    let fileCount = 0;
    let totalBytes = 0;
    for (const [path, size, , urlOverride] of indexFiles) {
      if (!lsR && path.endsWith('/ls-R')) continue;
      if (skip.has(path)) continue;
      const lastSlash = path.lastIndexOf('/');
      const directory = path.slice(0, lastSlash);
      const name = path.slice(lastSlash + 1);
      const fileUrl = baseUrl + (urlOverride || path.slice(1)) + urlSuffix;
      makeDirectories(directory);
      if (variant === 'A') FS.createLazyFile(directory, name, fileUrl, true, false);
      else createIndexedLazyFile(FS, directory, name, fileUrl, size, fetchSync, onLoad);
      fileCount += 1;
      totalBytes += size;
    }
    return { ms: now() - startTime, files: fileCount, dirs: makeDirectories.count() - directoriesBefore, bytes: totalBytes };
  }

  // Lazy directory nodes. Registration only sorts the index into a table of
  // directory entries; no file node exists yet. A directory node gets its
  // entries (indexed lazy files and more lazy directories) on the first
  // lookup of a name in it, or on the first readdir. With ls-R, kpathsea opens
  // files by their full path, so only the directories on those paths are
  // made. The directory nodes use a copy of MEMFS's directory operations
  // with lookup and readdir replaced (Emscripten internals, not public API).
  function registerLazyDirectories(FS, indexFiles, { lsR, baseUrl, urlSuffix, fetchSync, onLoad, makeDirectories, skip }) {
    const startTime = now();
    // directory path -> Map(name -> [size, url] for a file, or null for a directory)
    const entriesOf = new Map();
    const entriesFor = (directory) => {
      let entries = entriesOf.get(directory);
      if (!entries) {
        entries = new Map();
        entriesOf.set(directory, entries);
        const lastSlash = directory.lastIndexOf('/');
        if (lastSlash > 0) entriesFor(directory.slice(0, lastSlash)).set(directory.slice(lastSlash + 1), null);
      }
      return entries;
    };
    let fileCount = 0;
    let totalBytes = 0;
    for (const [path, size, , urlOverride] of indexFiles) {
      if (!lsR && path.endsWith('/ls-R')) continue;
      if (skip.has(path)) continue;
      const lastSlash = path.lastIndexOf('/');
      entriesFor(path.slice(0, lastSlash)).set(path.slice(lastSlash + 1), [size, baseUrl + (urlOverride || path.slice(1)) + urlSuffix]);
      fileCount += 1;
      totalBytes += size;
    }

    let materializedDirectories = 0;
    const memfsDirectoryOps = FS.lookupPath('/').node.node_ops;
    const lazyDirectoryOps = Object.assign({}, memfsDirectoryOps, {
      lookup(parent, name) {
        if (parent.lazyDirectory) {
          materialize(parent);
          return FS.lookupNode(parent, name);
        }
        return memfsDirectoryOps.lookup(parent, name);
      },
      readdir(node) {
        if (node.lazyDirectory) materialize(node);
        return memfsDirectoryOps.readdir(node);
      },
    });
    const makeLazy = (node, directory) => {
      node.lazyDirectory = directory;
      node.node_ops = lazyDirectoryOps;
    };
    // Make the entries of one directory. Clear the mark first: creating an
    // entry looks up its name, which must not start this again.
    function materialize(node) {
      const directory = node.lazyDirectory;
      node.lazyDirectory = null;
      materializedDirectories += 1;
      for (const [name, file] of entriesOf.get(directory)) {
        const childPath = `${directory}/${name}`;
        const existing = node.contents[name];
        if (file) {
          if (!existing) createIndexedLazyFile(FS, directory, name, file[1], file[0], fetchSync, onLoad);
        } else {
          makeLazy(existing || FS.mkdir(childPath), childPath);
        }
      }
    }

    // The top directories of the index, and every directory that already
    // exists (made by the bundle preload), become lazy directories. Only
    // existing paths are looked up here, so no lookup reaches a lazy directory.
    for (const directory of entriesOf.keys()) {
      const parent = directory.slice(0, directory.lastIndexOf('/'));
      if (!entriesOf.has(parent)) makeDirectories(directory);
    }
    for (const directory of entriesOf.keys()) {
      if (makeDirectories.has(directory)) makeLazy(FS.lookupPath(directory).node, directory);
    }
    const result = { ms: now() - startTime, files: fileCount, dirs: entriesOf.size, bytes: totalBytes, lazyDirectories: true };
    // Not enumerable, so that the result can go through postMessage.
    Object.defineProperty(result, 'materializedDirectories', { get: () => materializedDirectories, enumerable: false });
    return result;
  }

  // The file list of a scope of the TeX resources (tex/index,
  // docs/index-format.md), in the form that registerIndex takes:
  // [path, size, false, url]. indexes is [index-medium.json] for the medium
  // scope, or [index-medium.json, index-full-extra.json] for the full scope.
  // Package files have no url: the server serves them at their own path.
  // Generated files come from the last index that has them (the full scope's
  // replace the medium ones), at <prefix>generated/<scope>/<tree>/<path>.
  function scopeFiles(indexes, prefix = 'index/') {
    for (const index of indexes) {
      if (index.format !== 'quartz-tex-index' || index.version !== 1) {
        throw new Error(`not a quartz-tex-index version 1 file: ${index.format} ${index.version}`);
      }
    }
    const { trees } = indexes[0];
    const files = [];
    for (const index of indexes) {
      for (const packageEntry of Object.values(index.packages)) {
        for (const [relativePath, file] of Object.entries(packageEntry.files)) {
          // A size, or { bytes, loads } for an entry file with its own record.
          const size = typeof file === 'number' ? file : file.bytes;
          files.push([`${trees['texmf-dist']}/${relativePath}`, size, false]);
        }
      }
    }
    const generatedIndex = indexes[indexes.length - 1];
    for (const [tree, entries] of Object.entries(generatedIndex.generated)) {
      for (const [relativePath, size] of Object.entries(entries)) {
        files.push([`${trees[tree]}/${relativePath}`, size, false,
          `${prefix}generated/${generatedIndex.scope}/${tree}/${relativePath}`]);
      }
    }
    return files;
  }

  // TeX breaks log lines after max_print_line (79) characters. Join such lines
  // again, so that a file name or message is on one line.
  function unwrapTexLog(log) {
    const lines = (log || '').split('\n');
    const joined = [];
    let current = '';
    for (const line of lines) {
      current += line;
      if (line.length !== 79) {
        joined.push(current);
        current = '';
      }
    }
    if (current) joined.push(current);
    return joined.join('\n');
  }

  // Errors that TeX, LaTeX, TikZ and pdfTeX write to the log when a file is
  // missing. Each pattern gives the file names to look for, from its match.
  const MISSING_FILE_PATTERNS = [
    [/^! LaTeX Error: File `([^']+)' not found\./gm, (name) => withExtension(name, '.tex')],
    [/^! I can't find file `([^']+)'\./gm, (name) => {
      // pgfplots tries pgflibrarypgfplots.<name>.code.tex last, but the
      // library can also be tikzlibrarypgfplots.<name>.code.tex.
      const library = /^pgflibrarypgfplots\.(.+)\.code\.tex$/.exec(name);
      return library ? [name, `tikzlibrarypgfplots.${library[1]}.code.tex`] : withExtension(name, '.tex');
    }],
    [/^! Package tikz Error: I did not find the tikz library '([^']+)'\./gm,
      (library) => [`tikzlibrary${library}.code.tex`, `pgflibrary${library}.code.tex`]],
    [/^! Font \\[^=]+=([^\s]+)(?: at [^ ]+)? not loadable: Metric \(TFM\) file not found/gm, (name) => withExtension(name, '.tfm')],
    [/^!pdfTeX error: [^(]*\(file ([^)]+)\): cannot open/gm, (name) => [name]],
  ];
  function withExtension(name, extension) {
    return /\.[a-z0-9]+$/i.test(name) ? [name, name + extension] : [name + extension, name];
  }

  // The files that a failed compile in the medium scope did not find, and that
  // the full scope has: [{name, path, packageName}]. extraIndex is
  // index-full-extra.json. An empty list means that the full scope would not
  // help. The caller then switches to the full scope and compiles again (see
  // tex/tests).
  function missingFilesInFullScope(log, extraIndex) {
    if (!extraIndex.filesByName) {
      const byName = new Map();
      for (const [packageName, packageEntry] of Object.entries(extraIndex.packages)) {
        for (const relativePath of Object.keys(packageEntry.files)) {
          const name = relativePath.slice(relativePath.lastIndexOf('/') + 1);
          if (!byName.has(name)) byName.set(name, { path: relativePath, packageName });
        }
      }
      Object.defineProperty(extraIndex, 'filesByName', { value: byName, enumerable: false });
    }
    const found = [];
    const unwrapped = unwrapTexLog(log);
    for (const [pattern, candidatesOf] of MISSING_FILE_PATTERNS) {
      for (const match of unwrapped.matchAll(pattern)) {
        const reported = match[1].slice(match[1].lastIndexOf('/') + 1);
        for (const name of candidatesOf(reported)) {
          const entry = extraIndex.filesByName.get(name);
          if (entry && !found.some((item) => item.name === name)) {
            found.push({ name, ...entry });
            break;
          }
        }
      }
    }
    return found;
  }

  // Read a bundle in tar form (ustar, uncompressed; tex/bundle) into the form
  // that preloadBundle takes: {manifest: [[path, offset, size]], bytes}. The
  // files stay views into the same bytes, so nothing is copied. Paths in the
  // tar are relative to the file system root.
  function readTarBundle(bytes) {
    const decoder = new TextDecoder();
    const field = (offset, length) => {
      const raw = bytes.subarray(offset, offset + length);
      const end = raw.indexOf(0);
      return decoder.decode(end === -1 ? raw : raw.subarray(0, end));
    };
    const manifest = [];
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

  async function createEngine({ busytex, locateFile, files: indexFiles, variant = 'B', lsR = true, resetMode = 'dirty', baseUrl, urlSuffix = '', fetchSync, bundle = null, lazyDirectories = false }) {
    const timings = {};
    const output = { stdout: '', stderr: '' };
    let loadedFiles = [];

    let startTime = now();
    const Module = await busytex({
      thisProgram: '/bin/busytex',
      noInitialRun: true,
      locateFile,
      print: (line) => { output.stdout += line + '\n'; },
      printErr: (line) => { output.stderr += line + '\n'; },
      preRun: [(emscriptenModule) => Object.assign(emscriptenModule.ENV, engineEnvironment({ lsR }))],
    });
    timings.instantiateMs = now() - startTime;
    const FS = Module.FS;

    // The published BusyTeX build (Emscripten 3.1) has Module.asm, and its
    // assertions abort on any read of a name that it does not export, so
    // test for Module.asm first. Our own build (newer Emscripten) exports the
    // stack functions and the allocator's break pointer on Module.
    const publishedBuild = Module.asm !== undefined;
    const stackSave = publishedBuild ? Module.asm.stackSave : Module.stackSave;
    const stackRestore = publishedBuild ? Module.asm.stackRestore : Module.stackRestore;

    // Two heap layouts:
    //   fixed memory (published build): static data in the first 64 MB, so
    //     snapshot that and check that everything above it is zero (as
    //     upstream does).
    //   growable memory (our build, which exports _emscripten_get_sbrk_ptr):
    //     snapshot everything below the allocator's break at startup. After a
    //     run, zero from there to the highest break seen. That is exactly the
    //     memory TeX used, and it touches no other page.
    startTime = now();
    const breakPointer = publishedBuild ? null : Module._emscripten_get_sbrk_ptr();
    const currentBreak = () => new Uint32Array(Module.HEAPU8.buffer)[breakPointer >> 2];
    let headerBytes;
    if (breakPointer !== null) {
      headerBytes = currentBreak();
    } else {
      headerBytes = HEAP_HEADER_BYTES;
      const wordsAboveHeader = new Uint32Array(Module.HEAPU8.buffer, HEAP_HEADER_BYTES);
      for (let i = 0; i < wordsAboveHeader.length; i++) {
        if (wordsAboveHeader[i] !== 0) throw new Error('wasm memory above 64 MB is not zero after startup; heap reset is unsafe');
      }
    }
    const headerSnapshot = Module.HEAPU8.slice(0, headerBytes);
    let highestBreak = headerBytes;
    timings.heapCheckMs = now() - startTime;
    timings.headerBytes = headerBytes;

    // Preloaded files first, then everything else in the index as lazy files.
    const makeDirectories = directoryMaker(FS);
    const preload = bundle ? preloadBundle(FS, bundle, makeDirectories) : null;
    const registration = registerIndex(FS, indexFiles, {
      variant, lsR, baseUrl, urlSuffix, fetchSync, makeDirectories, lazyDirectories,
      skip: new Set(bundle ? bundle.manifest.map(([path]) => path) : []),
      onLoad: (path, size) => loadedFiles.push([path, size]),
    });
    // kpathsea resolves SELFAUTO* from the program path, so it must exist.
    FS.mkdirTree('/bin');
    FS.writeFile('/bin/busytex', '');
    FS.mkdirTree(WORK_DIRECTORY);
    FS.mkdirTree(FORMAT_DIRECTORY);
    FS.chdir(WORK_DIRECTORY);

    const openStreamCount = () => FS.streams.filter(Boolean).length;
    const flushStdio = () => {
      for (const fileDescriptor of [1, 2]) {
        const stream = FS.streams[fileDescriptor];
        if (stream && stream.tty && stream.tty.output && stream.tty.output.length) stream.tty.ops.fsync(stream.tty);
      }
    };
    const readIfExists = (path, encoding) =>
      FS.analyzePath(path).exists ? FS.readFile(path, encoding ? { encoding } : undefined) : null;
    const unlinkIfExists = (path) => { if (FS.analyzePath(path).exists) FS.unlink(path); };

    let abortReason = null;

    // One engine run: callMain, then undo the state it leaves behind.
    function run(args, { restoreStack = true } = {}) {
      if (abortReason) throw new Error('engine aborted earlier: ' + abortReason);
      output.stdout = '';
      output.stderr = '';
      loadedFiles = [];
      const openBeforeRun = FS.streams.map(Boolean);
      const stackPointer = stackSave();
      // In Node, Emscripten's exit handling sets process.exitCode to TeX's exit
      // status. Keep the host process's own exit code.
      const hostProcess = typeof process === 'object' ? process : null;
      const hostExitCode = hostProcess && hostProcess.exitCode;
      const runStart = now();
      let exitCode = null;
      try {
        exitCode = Module.callMain(args.slice());
      } catch (error) {
        // A real crash (abort, RuntimeError): the instance is unusable.
        abortReason = String(error);
      }
      const runMs = now() - runStart;
      if (hostProcess) hostProcess.exitCode = hostExitCode;
      flushStdio();
      // exit() unwinds through wasm frames without running their epilogues,
      // so the stack pointer (a wasm global, not in memory) is left lowered.
      const stackPointerAfterRun = stackSave();
      if (restoreStack) stackRestore(stackPointer);
      // Files TeX left open (e.g. the -recorder .fls), which process exit
      // would have closed.
      const leakedStreams = [];
      FS.streams.forEach((stream, fileDescriptor) => {
        if (stream && !openBeforeRun[fileDescriptor]) {
          leakedStreams.push(stream.path);
          FS.close(stream);
        }
      });
      const resetStart = now();
      if (breakPointer !== null) {
        highestBreak = Math.max(highestBreak, currentBreak());
        Module.HEAPU8.fill(0, headerBytes, highestBreak);
        Module.HEAPU8.set(headerSnapshot);
      } else {
        resetHeap(Module.HEAPU8, headerSnapshot, resetMode);
      }
      const resetMs = now() - resetStart;
      return {
        exitCode,
        crashed: abortReason,
        runMs,
        resetMs,
        stackLeak: stackPointer - stackPointerAfterRun,
        heapBytes: Module.HEAPU8.length,
        leakedStreams,
        openStreams: openStreamCount(),
        filesLoaded: loadedFiles,
        materializedDirectories: registration.materializedDirectories,
        stdout: output.stdout,
        stderr: output.stderr,
      };
    }

    // Build a format and store it in FORMAT_DIRECTORY.
    //
    // Without `source`: pdflatex.fmt from TeX Live's ini file, with the
    // command line from fmtutil.cnf:
    //   pdflatex pdftex language.dat -etex -translate-file=cp227.tcx *pdflatex.ini
    //
    // With `source`: a format on top of pdflatex.fmt (which must be loaded).
    //   mylatexformat false: `source` runs as is and must end with \dump.
    //   mylatexformat true:  `source` is a LaTeX document. mylatexformat.ltx
    //     dumps its preamble at \endofdump or \begin{document}. When a
    //     document is compiled with that format, TeX skips the document's own
    //     lines up to the same point.
    function buildFormat({ formatName = 'pdflatex', source = null, mylatexformat = false } = {}) {
      for (const extension of ['fmt', 'log']) unlinkIfExists(`${WORK_DIRECTORY}/${formatName}.${extension}`);
      let args;
      if (source === null) {
        args = ['pdflatex', '-ini', '-etex', '-interaction=nonstopmode', '-halt-on-error',
          '-translate-file=cp227.tcx', '*pdflatex.ini'];
      } else {
        FS.writeFile(`${WORK_DIRECTORY}/${formatName}.tex`, source);
        args = ['pdflatex', '-ini', '-interaction=nonstopmode', '-halt-on-error', `-jobname=${formatName}`,
          `&${FORMAT_DIRECTORY}/pdflatex`, ...(mylatexformat ? ['mylatexformat.ltx'] : []), `${formatName}.tex`];
      }
      const result = run(args);
      result.fmt = readIfExists(`${WORK_DIRECTORY}/${formatName}.fmt`);
      result.log = readIfExists(`${WORK_DIRECTORY}/${formatName}.log`, 'utf8');
      if (result.fmt) FS.writeFile(`${FORMAT_DIRECTORY}/${formatName}.fmt`, result.fmt);
      return result;
    }

    function loadFormat(formatBytes, formatName = 'pdflatex') {
      FS.writeFile(`${FORMAT_DIRECTORY}/${formatName}.fmt`, formatBytes);
    }

    function compile(texSource, { formatName = 'pdflatex', restoreStack = true } = {}) {
      for (const extension of ['tex', 'pdf', 'log', 'aux', 'fls']) unlinkIfExists(`${WORK_DIRECTORY}/main.${extension}`);
      FS.writeFile(`${WORK_DIRECTORY}/main.tex`, texSource);
      const result = run(['pdflatex', '-interaction=nonstopmode', '-halt-on-error', '-recorder',
        '-fmt', `${FORMAT_DIRECTORY}/${formatName}.fmt`, 'main.tex'], { restoreStack });
      result.pdf = readIfExists(`${WORK_DIRECTORY}/main.pdf`);
      result.log = readIfExists(`${WORK_DIRECTORY}/main.log`, 'utf8');
      result.fls = readIfExists(`${WORK_DIRECTORY}/main.fls`, 'utf8');
      return result;
    }

    return {
      Module,
      timings,
      preload,
      registration,
      run,
      buildFormat,
      loadFormat,
      compile,
      heapBytes: () => Module.HEAPU8.length,
      stackPointer: () => stackSave(),
    };
  }

  // The source of a shared TikZ format, from testdocs/format-contents.json.
  //   kind 'package':  TikZ, the packages and the libraries, loaded before
  //                    any class. Build without mylatexformat. Documents
  //                    compile unchanged.
  //   kind 'preamble': a full preamble with the standalone class. Build with
  //                    mylatexformat. Documents need toPreambleForm().
  function formatSource(contents, kind) {
    const packages = contents.packages.length ? contents.packages.join(',') : null;
    const libraries = contents.tikzLibraries.length ? contents.tikzLibraries.join(',') : null;
    if (kind === 'package') {
      return [
        '\\RequirePackage{tikz}',
        packages && `\\RequirePackage{${packages}}`,
        libraries && `\\usetikzlibrary{${libraries}}`,
        '\\dump',
      ].filter(Boolean).join('\n') + '\n';
    }
    if (kind === 'preamble') {
      return [
        '\\documentclass{standalone}',
        '\\usepackage{tikz}',
        packages && `\\usepackage{${packages}}`,
        libraries && `\\usetikzlibrary{${libraries}}`,
        '\\begin{document}',
        '\\end{document}',
      ].filter(Boolean).join('\n') + '\n';
    }
    throw new Error(`unknown format kind: ${kind}`);
  }

  // The form of a document for a mylatexformat-made format that already holds
  // the class and the standard preamble: TeX skips the lines up to
  // \endofdump, and the document's own preamble lines (without its
  // \documentclass) still run.
  function toPreambleForm(texSource) {
    const body = texSource.split('\n').filter((line) => !line.trimStart().startsWith('\\documentclass'));
    return ['% standard preamble: in the format', '\\endofdump', ...body].join('\n');
  }

  const api = { createEngine, scopeFiles, missingFilesInFullScope, unwrapTexLog, readTarBundle, registerIndex, preloadBundle, createIndexedLazyFile, engineEnvironment, resetHeap, toPreambleForm, formatSource, HEAP_HEADER_BYTES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalScope.BusytexEngine = api;
})(typeof self !== 'undefined' ? self : globalThis);
