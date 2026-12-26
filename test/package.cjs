// Run with `pnpm test:package`, after a build.
// The other tests load src. This one loads the built package by its name, like a user does.
const assert = require('node:assert/strict');

async function main() {
  const required = require('mongoose-index-guard');
  const imported = await import('mongoose-index-guard');

  for (const loaded of [required, imported]) {
    assert.equal(typeof loaded.indexGuard, 'function');
    assert.equal(typeof loaded.MissingIndexError, 'function');
  }

  console.log('The built package works with require and import.');
}

main();
