// A stand-in for quartz's Rust side, for the Node tests: it gives the engine
// one file per request, and installs the file's whole TeX Live package into a
// local cache on the package's first use, as quartz will.
//
// Where an install comes from (the order of the planned design):
//   'common'  the release archive of a common package (tex/archives),
//             unpacked with tar into the cache directory
//   'mirror'  any other package. The tests have no network, so the files come
//             from the full tree on the site, as if downloaded and unpacked.
// Generated files (ls-R, texmf-var) ship with the index, so they are local.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DIST_MOUNT = '/texlive/texmf-dist/';

function createPackageSource({ site, index, archivesManifest }) {
  const cacheDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'package-cache-'));
  const packageOfPath = new Map(index.files.map(([filePath, , packageNumber]) => [filePath, packageNumber]));
  const installed = new Map();
  const installs = [];
  const requests = [];

  function install(packageNumber) {
    const [name, revision, archiveBytes, , layer] = index.packages[packageNumber];
    const startTime = performance.now();
    let source = 'mirror';
    const common = archivesManifest.common[name];
    if (common) {
      source = 'common';
      // Archives hold paths relative to texmf-dist, as TeX Live's do.
      fs.mkdirSync(path.join(cacheDirectory, 'texmf-dist'), { recursive: true });
      const result = childProcess.spawnSync('tar', ['-xJf', path.join(site, 'archives', common.path), '-C', path.join(cacheDirectory, 'texmf-dist')]);
      if (result.status !== 0) throw new Error(`tar failed for ${name}: ${result.stderr}`);
    }
    installed.set(packageNumber, source);
    installs.push({ name, revision, layer, source, archiveBytes: common ? common.bytes : archiveBytes, ms: performance.now() - startTime });
  }

  // fetchSync for createEngine: url is the site path of the file.
  function fetchSync(url) {
    const filePath = '/' + path.relative(site, url);
    const packageNumber = packageOfPath.get(filePath);
    requests.push(filePath);
    if (packageNumber === undefined) return new Uint8Array(fs.readFileSync(url)); // generated file
    if (!installed.has(packageNumber)) install(packageNumber);
    if (installed.get(packageNumber) === 'common') {
      return new Uint8Array(fs.readFileSync(path.join(cacheDirectory, 'texmf-dist', filePath.slice(DIST_MOUNT.length))));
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
