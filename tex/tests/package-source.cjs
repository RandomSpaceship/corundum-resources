// A stand-in for quartz's Rust side, for the Node tests: it gives the engine
// one file per request, and installs the file's whole TeX Live package into a
// local cache on the package's first use, as quartz will
// (docs/index-format.md, "When the engine requests a file").
//
// Where an install comes from:
//   'release'  the package has a releaseArchive: the archive from the release
//              is checked against its SHA-512 and unpacked with tar
//   'mirror'   any other package. The tests have no network, so the files come
//              from the full tree on the site, as if downloaded and unpacked.
//              (tex/tools/check_mirror_download.py tests real downloads.)
// Generated files ship with the index, so they are local.
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function createPackageSource({ site, indexes }) {
  const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'package-cache-'));
  const distMount = indexes[0].trees['texmf-dist'];
  const packageOfPath = new Map();
  for (const index of indexes) {
    for (const [name, packageEntry] of Object.entries(index.packages)) {
      for (const relativePath of Object.keys(packageEntry.files)) packageOfPath.set(`${distMount}/${relativePath}`, { name, packageEntry, scope: index.scope });
    }
  }
  const installed = new Map();
  const installs = [];
  const requests = [];

  function install({ name, packageEntry, scope }) {
    const startTime = performance.now();
    let source = 'mirror';
    const archive = packageEntry.releaseArchive;
    if (archive) {
      source = 'release';
      const archivePath = path.join(site, archive.file);
      const sha512 = crypto.createHash('sha512').update(fs.readFileSync(archivePath)).digest('hex');
      if (sha512 !== archive.sha512) throw new Error(`${name}: SHA-512 of ${archive.file} does not match the index`);
      // Archives hold paths relative to texmf-dist, as TeX Live's do.
      fs.mkdirSync(path.join(cacheDirectory, 'texmf-dist'), { recursive: true });
      const result = childProcess.spawnSync('tar', ['-xJf', archivePath, '-C', path.join(cacheDirectory, 'texmf-dist')]);
      if (result.status !== 0) throw new Error(`tar failed for ${name}: ${result.stderr}`);
    }
    installed.set(name, source);
    installs.push({ name, scope, source, archiveBytes: archive ? archive.bytes : packageEntry.archiveBytes, ms: performance.now() - startTime });
  }

  // fetchSync for createEngine: url is the site path of the file.
  function fetchSync(url) {
    const filePath = '/' + path.relative(site, url);
    const owner = packageOfPath.get(filePath);
    requests.push(filePath);
    if (!owner) return new Uint8Array(fs.readFileSync(url)); // generated file
    if (!installed.has(owner.name)) install(owner);
    if (installed.get(owner.name) === 'release') {
      return new Uint8Array(fs.readFileSync(path.join(cacheDirectory, 'texmf-dist', filePath.slice(distMount.length + 1))));
    }
    return new Uint8Array(fs.readFileSync(url));
  }

  return {
    fetchSync,
    installs,
    requests,
    remove: () => fs.rmSync(cacheDirectory, { recursive: true, force: true }),
  };
}

module.exports = { createPackageSource };
