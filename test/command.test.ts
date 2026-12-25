import { expect, test } from 'vitest';
import { toChecks } from '../src/command.js';

// The driver adds these fields to every command. They belong to the user's session, not to the query.
const sessionFields = {
  lsid: { id: 'session-1' },
  txnNumber: 1,
  startTransaction: true,
  autocommit: false,
  $clusterTime: { clusterTime: 1 },
  $readPreference: { mode: 'primary' },
  $db: 'shop',
};

function event(commandName: string, command: Record<string, unknown>) {
  return { commandName, databaseName: 'shop', command: { ...command, ...sessionFields } };
}

test('turns a find into one check without session fields', () => {
  const find = { find: 'users', filter: { age: 1 }, sort: { email: 1 }, limit: 5 };

  expect(toChecks(event('find', find))).toEqual([
    {
      database: 'shop',
      collection: 'users',
      command: 'find',
      filter: { age: 1 },
      sort: { email: 1 },
      explainable: find,
    },
  ]);
});

test('does not change the event, because it belongs to the driver', () => {
  const original = event('find', { find: 'users', filter: { age: 1 } });
  const before = structuredClone(original);

  toChecks(original);

  expect(original).toEqual(before);
});

test('skips a find that asks for everything', () => {
  expect(toChecks(event('find', { find: 'users', filter: {} }))).toEqual([]);
  expect(toChecks(event('find', { find: 'users' }))).toEqual([]);
});

test('skips commands that are not queries', () => {
  expect(toChecks(event('insert', { insert: 'users', documents: [{ age: 1 }] }))).toEqual([]);
});

test('skips our own explain', () => {
  const explain = { find: 'users', filter: { age: 1 } };

  expect(toChecks(event('explain', { explain, verbosity: 'queryPlanner' }))).toEqual([]);
});
