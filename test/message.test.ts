import { expect, test } from 'vitest';
import { formatProblems, formatUnchecked } from '../src/message.js';
import type { Problem } from '../src/message.js';

const schemaName = (collection: string) => (collection === 'users' ? 'userSchema' : 'schema');

const byEmail: Problem = {
  collection: 'users',
  command: 'find',
  fields: ['email'],
  suggestion: { email: 1 },
  places: [],
};

test('one problem', () => {
  expect(formatProblems([byEmail], schemaName)).toBe(
    [
      '1 query reads a whole collection:',
      '',
      '  users.find({ email: ? })',
      '  Add this index: userSchema.index({ email: 1 })',
    ].join('\n'),
  );
});

test('two problems, one without a suggestion', () => {
  const tooComplex: Problem = {
    collection: 'posts',
    command: 'find',
    fields: ['title', 'views'],
    suggestion: null,
    places: [],
  };

  expect(formatProblems([byEmail, tooComplex], schemaName)).toBe(
    [
      '2 queries read a whole collection:',
      '',
      '  users.find({ email: ? })',
      '  Add this index: userSchema.index({ email: 1 })',
      '',
      '  posts.find({ title: ?, views: ? })',
      '  No index suggestion: this query is too complex to advise on safely.',
    ].join('\n'),
  );
});

test('keeps the order and direction, and quotes names with a dot', () => {
  const problem: Problem = {
    collection: 'users',
    command: 'find',
    fields: ['address.city'],
    suggestion: { 'address.city': 1, createdAt: -1 },
    places: [],
  };

  const text = formatProblems([problem], schemaName);

  expect(text).toContain("users.find({ 'address.city': ? })");
  expect(text).toContain("userSchema.index({ 'address.city': 1, createdAt: -1 })");
});

test('shows every place of a query, before the index', () => {
  const places = ['src/user.service.ts:12', 'src/login.ts:40'];

  expect(formatProblems([{ ...byEmail, places }], schemaName)).toBe(
    [
      '1 query reads a whole collection:',
      '',
      '  users.find({ email: ? })',
      '  at src/user.service.ts:12',
      '  at src/login.ts:40',
      '  Add this index: userSchema.index({ email: 1 })',
    ].join('\n'),
  );
});

test('shows the place of a query that could not be checked', () => {
  const query = { collection: 'users', command: 'find', fields: ['age'], reason: 'BadValue' };

  expect(formatUnchecked([{ ...query, places: ['src/user.ts:7'] }])).toBe(
    [
      'Could not check 1 query:',
      '',
      '  users.find({ age: ? })',
      '  at src/user.ts:7',
      '  Reason: BadValue',
    ].join('\n'),
  );
});
