import { describe, expect, test } from 'vitest';
import { allowedQueries } from '../src/allow.js';
import type { Check } from '../src/command.js';
import { formatProblems } from '../src/message.js';
import { fieldNames } from '../src/suggest.js';

function query(collection: string, command: string, filter: Record<string, unknown>): Check {
  return { database: 'test', collection, command, filter, sort: undefined, explainable: {} };
}

describe('a line copied from the message', () => {
  test.each([
    query('users', 'find', { email: 'a' }),
    query('users', 'findAndModify', { token: 'a', 'metadata.set': 'b' }),
    query('users', 'aggregate', { $expr: {} }),
    query('users', 'update', { $or: [{ email: 'a' }, { name: 'b' }] }),
    query('fs.files', 'find', { filename: 'a' }),
    query('my-tokens', 'delete', { token: 'a' }),
    query('users', 'find', { "a': ?, 'b": 1 }),
    query('users', 'find', { "it's": 1, 'say "hi"': 1, 'back\\slash': 1, "end\\'": 1 }),
    query('users', 'find', { 'a, b': 1, 'a:b': 1, 'why?': 1, '': 1, 'x.find({ y': 1 }),
  ])('allows its own query: $collection.$command', (check) => {
    const fields = fieldNames(check.filter);
    const text = formatProblems([{ ...check, fields, suggestion: null, places: [] }], () => '');
    const line = text.split('\n')[2] ?? '';

    expect(line).toContain(`${check.collection}.${check.command}(`);
    expect(allowedQueries([line])(check)).toBe(true);
  });
});

describe('allows only this query', () => {
  const isAllowed = allowedQueries(['users.find({ email: ?, age: ? })']);

  test.each([
    ['another collection', query('posts', 'find', { email: 'a', age: 1 })],
    ['another command', query('users', 'update', { email: 'a', age: 1 })],
    ['one field less', query('users', 'find', { email: 'a' })],
    ['one field more', query('users', 'find', { email: 'a', age: 1, name: 'b' })],
  ])('not %s', (_name, check) => {
    expect(isAllowed(check)).toBe(false);
  });

  test('without a list, nothing is allowed', () => {
    expect(allowedQueries([])(query('users', 'find', { email: 'a' }))).toBe(false);
  });
});

test('quotes inside of a field name do not make it two fields', () => {
  const strange = query('users', 'find', { "a': ?, 'b": 1 });
  const [, , line = ''] = formatProblems(
    [{ ...strange, fields: fieldNames(strange.filter), suggestion: null, places: [] }],
    () => '',
  ).split('\n');

  expect(allowedQueries([line])(query('users', 'find', { a: 1, b: 1 }))).toBe(false);
});

test('the order of the fields, the quotes and the spaces do not matter', () => {
  const check = query('users', 'find', { email: 'a', 'address.city': 'b' });

  for (const entry of [
    "users.find({ 'address.city': ?, email: ? })",
    'users.find({ "address.city": ?, "email": ? })',
    "users.find({email:?,'address.city':?})",
    "  users.find({ email: ?, 'address.city': ?, })  ",
  ]) {
    expect(allowedQueries([entry])(check), entry).toBe(true);
  }
});

test.each([
  ['only a collection', 'tokens'],
  ['a method of Mongoose, not a command', 'tokens.findOne({ email: ? })'],
  ['a value and not a question mark', "tokens.find({ email: 'secret@example.com' })"],
  ['more than one line', 'tokens.find({ email: ? })\n  at src/token.ts:12'],
])('refuses %s, and does not repeat it', (_name, entry) => {
  const read = () => allowedQueries(['users.find({ email: ? })', entry]);

  expect(read).toThrow(
    'mongoose-index-guard: cannot read allow[1]. ' +
      'Copy the whole line from the message, for example: tokens.find({ email: ? })',
  );
  expect(read).not.toThrow(/secret/);
});
