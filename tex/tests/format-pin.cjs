// Shared by format-equality.test.cjs and the pin script (nix run .#format-pin).
// Builds the format of corundum's default tikz preamble in Node, as the app
// builds it on the device: buildFormat() with mylatexformat, and the cache key
// of the app as the format name.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { newEngine, readDocument } = require('./helpers.cjs');

// tikz-block.tex has comment lines that the app's preamble does not have, and
// mylatexformat keeps them in the format. Without them, the preamble is the
// same as the app's, line by line.
// A format starts after the preamble, so the body of the document does not
// change the format (docs/findings/format-equality.md).
const appPreamble = () =>
  readDocument('tikz-block')
    .split('\n')
    .filter((line) => !line.startsWith('%'))
    .join('\n');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// The format of formatName, built in a new engine (as the app builds in a
// new worker).
async function buildNodeFormat(formatName) {
  const { engine } = await newEngine();
  const result = engine.buildFormat({ formatName, source: appPreamble(), mylatexformat: true });
  if (result.crashed !== null || result.exitCode !== 0 || !result.fmt) {
    throw new Error(`format build failed (exit ${result.exitCode}, crashed ${result.crashed})\n${(result.log || '').slice(-1500)}`);
  }
  return result.fmt;
}

const pinFile = path.join(__dirname, 'format-pin.json');
const readPin = () => JSON.parse(fs.readFileSync(pinFile, 'utf8'));

module.exports = { buildNodeFormat, sha256, readPin, pinFile };
