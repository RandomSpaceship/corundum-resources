// A format that the app built on the device is the same, byte for byte, as a
// format that Node builds with the same engine, bundles and preamble. The pin
// (format-pin.json) is the SHA-256 of a format that the app made. When this
// test fails after a change to the engine, the bundles, the index or the
// preamble, make the pin again (docs/findings/format-equality.md, "Make the
// pin again").
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildNodeFormat, sha256, readPin } = require('./format-pin.cjs');

test('format equality: the Node format is the same as the format that the app built', async () => {
  const pin = readPin();
  const format = await buildNodeFormat(pin.formatName);
  assert.equal(format.length, pin.size, 'size differs from the app format');
  assert.equal(sha256(format), pin.sha256, 'SHA-256 differs from the app format');
});
