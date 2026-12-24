// Makes the pin again. Usage (through `nix run .#format-pin -- FOLDER`):
// FOLDER has the .fmt files of a self-test run (corundum:
// .scratch/selftest-tex/formats/). The file name of each format is its key,
// and the format has its name inside. So the script builds the format of the
// default preamble in Node under each name, and keeps the names that give the
// same bytes as the app's file. Then it writes format-pin.json to stdout.
const fs = require('node:fs');
const path = require('node:path');
const { buildNodeFormat, sha256 } = require('./format-pin.cjs');

(async () => {
  const folder = process.argv[2];
  if (!folder) throw new Error('usage: format-pin FOLDER (the formats folder of a self-test run)');
  const files = fs.readdirSync(folder).filter((name) => name.endsWith('.fmt')).sort();
  const matches = [];
  for (const file of files) {
    const formatName = file.slice(0, -'.fmt'.length);
    const appBytes = fs.readFileSync(path.join(folder, file));
    const nodeBytes = await buildNodeFormat(formatName);
    const same = Buffer.from(nodeBytes).equals(appBytes);
    console.error(`${same ? 'same     ' : 'no match '} ${formatName.slice(0, 12)} app ${appBytes.length} node ${nodeBytes.length}`);
    if (same) matches.push({ formatName, size: appBytes.length, sha256: sha256(appBytes) });
  }
  if (!matches.length) {
    console.error('No app format is the same as the Node format of the default preamble. Do not pin: see docs/findings/format-equality.md.');
    process.exit(1);
  }
  const date = new Date().toISOString().slice(0, 10);
  console.log(JSON.stringify({
    comment: `The format that corundum built on the device for its default tikz preamble (selftest/run.sh release tikz), made by the app on ${date} at corundum commit <FILL IN: git rev-parse HEAD in corundum>, with the TeX release <FILL IN: tag>. formatName is the key that the app gave it (formatKey() of the library). The format has the jobname in it, so the Node build uses the same name. To make this pin again, run: nix run .#format-pin -- <the formats folder of a self-test run>`,
    ...matches[0],
  }, null, 2));
})().catch((error) => { console.error(error); process.exit(1); });
