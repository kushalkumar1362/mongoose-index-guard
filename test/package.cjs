// Run with `pnpm test:package`, after a build.
// The other tests load src. This one loads the built package by its name, like a user does.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');

async function checkExports() {
  const required = require('mongoose-index-guard');
  const imported = await import('mongoose-index-guard');

  for (const loaded of [required, imported]) {
    assert.equal(typeof loaded.indexGuard, 'function');
    assert.equal(typeof loaded.MissingIndexError, 'function');
  }
  assert.equal(typeof require('mongoose-index-guard/jest').guardAllTests, 'function');
  assert.equal(typeof (await import('mongoose-index-guard/jest')).guardAllTests, 'function');
}

function run(file, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...env },
    });
    let output = '';
    child.stdout.on('data', (data) => (output += data));
    child.stderr.on('data', (data) => (output += data));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

// Runs a small project with the real test runner. Its bad query must fail and its good query must pass.
async function checkRunner(name, file, args, env, testFile) {
  const { code, output } = await run(file, args, env);
  const source = readFileSync(testFile, 'utf8').split('\n');
  const line = source.findIndex((text) => text.trimEnd().endsWith('// @bad')) + 1;

  assert.equal(code, 1, `${name} should report one failed test:\n${output}`);
  assert.match(output, /Tests:?\s+1 failed\D+1 passed/, `${name}:\n${output}`);
  assert.match(output, /userSchema\.index\(\{ email: 1 \}\)/, `${name}:\n${output}`);
  const place = `at test/runners/${path.basename(path.dirname(testFile))}/${path.basename(testFile)}:${line}`;
  assert.ok(output.includes(`${place}\n`), `${name} should show "${place}":\n${output}`);
  assert.doesNotMatch(output, /MissingIndexError[^]*secret@example\.com[^]*Add this index/);
  console.log(`guardAllTests works with ${name}.`);
}

function binary(name, file) {
  return path.join(path.dirname(require.resolve(`${name}/package.json`)), file);
}

async function main() {
  await checkExports();
  console.log('The built package works with require and import.');

  if (existsSync('.env')) process.loadEnvFile('.env');
  const server = await MongoMemoryServer.create();
  const env = { TEST_MONGO_URI: server.getUri() };
  const runners = path.join(__dirname, 'runners');

  try {
    const results = await Promise.allSettled([
      checkRunner(
        'Vitest',
        binary('vitest', 'vitest.mjs'),
        ['run', '--config', path.join(runners, 'vitest/vitest.config.mjs')],
        env,
        path.join(runners, 'vitest/users.ts'),
      ),
      checkRunner(
        'Jest',
        binary('jest', 'bin/jest.js'),
        ['--config', path.join(runners, 'jest/jest.config.cjs')],
        // Mongoose 9 needs this in Jest.
        { ...env, NODE_OPTIONS: '--experimental-vm-modules' },
        path.join(runners, 'jest/users.cjs'),
      ),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error(result.reason.message);
        process.exitCode = 1;
      }
    }
  } finally {
    await server.stop();
  }
}

main();
