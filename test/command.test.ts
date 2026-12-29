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

test('the driver also accepts a Map', () => {
  const filter = new Map([['age', 1]]);
  const stages = [new Map([['$match', filter]]), new Map([['$sort', { age: 1 }]])];

  expect(toChecks(event('find', { find: 'users', filter }))).toMatchObject([{ filter }]);
  expect(toChecks(event('aggregate', { aggregate: 'users', pipeline: stages }))).toMatchObject([
    { filter, sort: { age: 1 } },
  ]);
  expect(toChecks(event('find', { find: 'users', filter: new Map() }))).toEqual([]);
});

test('skips commands that are not queries', () => {
  expect(toChecks(event('insert', { insert: 'users', documents: [{ age: 1 }] }))).toEqual([]);
});

test('skips our own explain', () => {
  const explain = { find: 'users', filter: { age: 1 } };

  expect(toChecks(event('explain', { explain, verbosity: 'queryPlanner' }))).toEqual([]);
});

test.each([
  ['count', { count: 'users', query: { age: 1 } }],
  ['distinct', { distinct: 'users', key: 'email', query: { age: 1 } }],
  ['findAndModify', { findAndModify: 'users', query: { age: 1 }, update: { $set: { age: 2 } } }],
])('reads the filter of %s', (name, command) => {
  expect(toChecks(event(name, command))).toEqual([
    {
      database: 'shop',
      collection: 'users',
      command: name,
      filter: { age: 1 },
      sort: undefined,
      explainable: command,
    },
  ]);
});

test('reads the sort of findAndModify', () => {
  const command = { findAndModify: 'users', query: { age: 1 }, sort: { email: 1 }, remove: true };

  expect(toChecks(event('findAndModify', command))).toMatchObject([{ sort: { email: 1 } }]);
});

test('splits updates, because MongoDB explains only one at a time', () => {
  const first = { q: { age: 1 }, u: { $set: { age: 2 } } };
  const second = { q: { email: 'a' }, u: { $set: { age: 3 } } };
  const command = { update: 'users', updates: [first, second], ordered: true };

  expect(toChecks(event('update', command))).toMatchObject([
    { filter: first.q, explainable: { update: 'users', updates: [first], ordered: true } },
    { filter: second.q, explainable: { update: 'users', updates: [second], ordered: true } },
  ]);
});

test('splits deletes, and skips one that deletes everything', () => {
  const some = { q: { age: 1 }, limit: 1 };
  const everything = { q: {}, limit: 0 };
  const checks = toChecks(event('delete', { delete: 'users', deletes: [everything, some] }));

  expect(checks).toHaveLength(1);
  expect(checks).toMatchObject([{ filter: some.q, explainable: { deletes: [some] } }]);
});

test('reads the $match and $sort at the start of an aggregate', () => {
  const pipeline = [{ $match: { age: 1 } }, { $sort: { email: 1 } }, { $limit: 5 }];
  const command = { aggregate: 'users', pipeline, cursor: {} };

  expect(toChecks(event('aggregate', command))).toMatchObject([
    { collection: 'users', filter: { age: 1 }, sort: { email: 1 }, explainable: command },
  ]);
});

test('uses no sort when the aggregate changes the data first', () => {
  const pipeline = [{ $match: { age: 1 } }, { $group: { _id: '$email' } }, { $sort: { _id: 1 } }];

  const checks = toChecks(event('aggregate', { aggregate: 'users', pipeline, cursor: {} }));

  expect(checks).toHaveLength(1);
  expect(checks[0]?.sort).toBeUndefined();
});

test.each([
  ['has no steps', { aggregate: 'users', pipeline: [] }],
  ['has an empty $match', { aggregate: 'users', pipeline: [{ $match: {} }] }],
  ['does not start with $match', { aggregate: 'users', pipeline: [{ $group: { _id: '$age' } }] }],
  ['is for the whole database', { aggregate: 1, pipeline: [{ $match: { age: 1 } }] }],
])('skips an aggregate that %s', (_reason, command) => {
  expect(toChecks(event('aggregate', command))).toEqual([]);
});
