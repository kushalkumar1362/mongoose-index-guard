import { expect, test } from 'vitest';
import { formatProblems } from '../src/message.js';
import type { Problem } from '../src/message.js';

const schemaName = (collection: string) => (collection === 'users' ? 'userSchema' : 'schema');

const byEmail: Problem = {
  collection: 'users',
  command: 'find',
  fields: ['email'],
  suggestion: { email: 1 },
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
  };

  const text = formatProblems([problem], schemaName);

  expect(text).toContain("users.find({ 'address.city': ? })");
  expect(text).toContain("userSchema.index({ 'address.city': 1, createdAt: -1 })");
});
