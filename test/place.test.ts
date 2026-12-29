import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { callIsAt, findPlace, madeByMongoose } from '../src/place.js';

const folder = mkdtempSync(path.join(tmpdir(), 'place-'));
afterAll(() => rmSync(folder, { recursive: true }));

describe('callIsAt', () => {
  const line = '  return User.findOne({ email });';
  const column = line.indexOf('findOne') + 1; // columns start at 1, not at 0

  test('the name is exactly at this column', () => {
    expect(callIsAt(line, column, 'findOne')).toBe(true);
  });

  test('the name is at another column', () => {
    expect(callIsAt(line, column + 1, 'findOne')).toBe(false);
    expect(callIsAt(line, 1, 'findOne')).toBe(false);
  });

  test('a longer name is not the same name', () => {
    expect(callIsAt(line, column, 'find')).toBe(false);
  });
});

describe('findPlace', () => {
  // Writes a source file with the call on line 3. Returns its path, the column, and the place we expect.
  function source(name: string, call: string, method: string) {
    const file = path.join(folder, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `// one\n// two\n  ${call};\n`);
    const shown = path.relative(process.cwd(), file).replaceAll('\\', '/');
    return { file, column: `  ${call}`.indexOf(method) + 1, expected: `${shown}:3` };
  }

  const inMongoose = path.join(folder, 'node_modules', 'mongoose', 'lib', 'model.js');
  const stackOf = (...frames: string[]) =>
    ['Error', ...frames.map((f) => `    at ${f}`)].join('\n');

  test('skips the frames of Mongoose and Node', () => {
    const { file, column, expected } = source('a.ts', 'User.findOne({ email })', 'findOne');
    const stack = stackOf(
      `Function.findOne (${inMongoose}:2263:13)`,
      `getUser (${file}:3:${column})`,
      'process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
      `async ${path.join(folder, 'caller.ts')}:9:3`,
    );

    expect(findPlace(stack, 'findOne')).toBe(expected);
  });

  test('uses the method when the user called it directly', () => {
    const { file, column, expected } = source('b.ts', "query.where('a').findOne()", 'findOne');

    expect(findPlace(stackOf(`${file}:3:${column}`), 'findOne')).toBe(expected);
  });

  test('looks for the name that the user wrote', () => {
    const byId = source('c.ts', 'User.findById(id)', 'findById');
    const alias = source('d.ts', 'User.get(id)', 'get');

    const byIdStack = stackOf(
      `Function.findOne (${inMongoose}:1:1)`,
      `Function.findById (${inMongoose}:2:2)`,
      `getUser (${byId.file}:3:${byId.column})`,
    );
    const aliasStack = stackOf(
      `Function.findOne [as get] (${inMongoose}:1:1)`,
      `getUser (${alias.file}:3:${alias.column})`,
    );

    expect(findPlace(byIdStack, 'findOne')).toBe(byId.expected);
    expect(findPlace(aliasStack, 'findOne')).toBe(alias.expected);
  });

  test('a plugin made the query: shows the line that called the plugin', () => {
    const { file, column, expected } = source('e.ts', 'User.paginate({ email })', 'paginate');
    const plugin = path.join(folder, 'node_modules', 'paginate', 'index.js');
    const stack = stackOf(
      `Function.find (${inMongoose}:1:1)`,
      `Function.paginate (${plugin}:5:5)`,
      `list (${file}:3:${column})`,
    );

    expect(findPlace(stack, 'find')).toBe(expected);
  });

  test.each(['my app/user.ts', 'app (old)/user.ts'])('works with the path %s', (name) => {
    const { file, column, expected } = source(name, 'User.findOne({ email })', 'findOne');
    const url = pathToFileURL(file).href;

    expect(findPlace(stackOf(`getUser (${file}:3:${column})`), 'findOne')).toBe(expected);
    expect(findPlace(stackOf(`${file}:3:${column}`), 'findOne')).toBe(expected);
    expect(findPlace(stackOf(`getUser (${url}:3:${column})`), 'findOne')).toBe(expected);
  });

  test('reads a file only once, because opening it for every bad query is slow', () => {
    const { file, column, expected } = source('once.ts', 'User.findOne({ email })', 'findOne');
    const stack = stackOf(`getUser (${file}:3:${column})`);

    expect(findPlace(stack, 'findOne')).toBe(expected);
    rmSync(file);
    expect(findPlace(stack, 'findOne')).toBe(expected);
  });

  describe('no line is better than a wrong line', () => {
    const { file, column } = source('f.ts', 'User.findOne({ email })', 'findOne');

    test.each([
      ['only library frames', `Function.findOne (${inMongoose}:1:1)`],
      ['a function that only waits for the query', `async getUser (${file}:3:${column})`],
      ['another text at that column', `getUser (${file}:3:${column + 2})`],
      ['another line', `getUser (${file}:2:${column})`],
      ['a line that does not exist', `getUser (${file}:99:${column})`],
      ['a file that does not exist', `getUser (${file}.gone:3:${column})`],
    ])('%s', (_name, frame) => {
      expect(findPlace(stackOf(frame), 'findOne')).toBeUndefined();
    });
  });
});

describe('madeByMongoose', () => {
  const mongoose = '    at Model.find (C:\\app\\node_modules\\mongoose\\lib\\model.js:10:5)';
  const pnpm =
    '    at run (/app/node_modules/.pnpm/kareem@3.0.0/node_modules/kareem/index.js:10:5)';
  const node = '    at processTicksAndRejections (node:internal/process/task_queues:104:5)';
  const waits = '    at async getUser (/app/src/user.ts:3:5)';
  const stack = (...frames: string[]) => ['Error', ...frames].join('\n');

  test('only Mongoose and Node were running', () => {
    expect(madeByMongoose(stack(mongoose, pnpm, node, waits))).toBe(true);
  });

  test.each([
    ['the user', '    at getUser (/app/src/user.ts:3:5)'],
    ['a plugin', '    at hook (/app/node_modules/some-plugin/index.js:3:5)'],
    ['a plugin for Mongoose', '    at hook (/app/node_modules/mongoose-delete/index.js:3:5)'],
  ])('%s was running too', (_name, frame) => {
    expect(madeByMongoose(stack(mongoose, frame, node))).toBe(false);
  });

  // Jest and some versions of Vite leave out the word "async".
  test('code after the start of the event loop only waits', () => {
    const waitsToo = waits.replace('async ', '');

    expect(madeByMongoose(stack(mongoose, node, waitsToo))).toBe(true);
    expect(madeByMongoose(stack(mongoose, waitsToo, node))).toBe(false);
  });

  test('is not certain without any line', () => {
    expect(madeByMongoose('')).toBe(false);
    expect(madeByMongoose(stack(node, waits))).toBe(false);
  });
});
