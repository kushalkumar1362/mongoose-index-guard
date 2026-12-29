import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { indexGuard, MissingIndexError } from '../src/index.js';
import type { IndexGuard } from '../src/index.js';
import { connect, lineOf } from './helpers.js';

interface User {
  name: string; // has an index
  email: string; // has no index
  visits: number;
}

let connection: Connection;
let User: Model<User>;
let guard: IndexGuard;

beforeAll(async () => {
  connection = await connect('commands');
  User = connection.model(
    'User',
    new Schema<User>({ name: { type: String, index: true }, email: String, visits: Number }),
  );
  await User.init();
});

beforeEach(async () => {
  await User.deleteMany();
  await User.create({ name: 'Asha', email: 'a', visits: 0 });
  guard = indexGuard(connection);
});

afterEach(async () => {
  await guard.stop();
});

afterAll(async () => {
  await connection.close();
});

async function problems() {
  const error: unknown = await guard.check().catch((reason: unknown) => reason);
  if (error === undefined) return [];
  if (error instanceof MissingIndexError) return error.problems;
  throw new Error('check() failed in another way', { cause: error });
}

// Every method, with the command that Mongoose really sends for it.
const methods: [string, string, (filter: Partial<User>) => PromiseLike<unknown>][] = [
  ['findOne', 'find', (filter) => User.findOne(filter)], // @findOne
  ['countDocuments', 'aggregate', (filter) => User.countDocuments(filter)], // @countDocuments
  ['distinct', 'distinct', (filter) => User.distinct('visits', filter)], // @distinct
  ['aggregate', 'aggregate', (filter) => User.aggregate([{ $match: filter }])], // @aggregate
  ['updateOne', 'update', (filter) => User.updateOne(filter, { visits: 1 })], // @updateOne
  ['updateMany', 'update', (filter) => User.updateMany(filter, { visits: 1 })], // @updateMany
  ['findOneAndUpdate', 'findAndModify', (filter) => User.findOneAndUpdate(filter, { visits: 1 })], // @findOneAndUpdate
  ['findOneAndDelete', 'findAndModify', (filter) => User.findOneAndDelete(filter)], // @findOneAndDelete
  ['deleteOne', 'delete', (filter) => User.deleteOne(filter)], // @deleteOne
  ['deleteMany', 'delete', (filter) => User.deleteMany(filter)], // @deleteMany
];

describe.each(methods)('%s', (method, command, run) => {
  test('is reported without an index', async () => {
    await run({ email: 'a' });

    expect(await problems()).toEqual([
      {
        collection: 'users',
        command,
        fields: ['email'],
        suggestion: { email: 1 },
        places: [lineOf('test/commands.test.ts', method)],
      },
    ]);
  });

  test('is fine with an index', async () => {
    await run({ name: 'Asha' });

    expect(await problems()).toEqual([]);
  });
});

test('reports an $or with only one side indexed', async () => {
  await User.find({ $or: [{ name: 'Asha' }, { email: 'a' }] });

  expect(await problems()).toMatchObject([{ fields: ['name', 'email'], suggestion: null }]);
});

test('bulkWrite reports only the bad item', async () => {
  await User.bulkWrite([
    { updateOne: { filter: { name: 'Asha' }, update: { visits: 1 } } },
    { updateOne: { filter: { email: 'a' }, update: { visits: 2 } } },
    { deleteOne: { filter: { name: 'nobody' } } },
  ]);

  expect(await problems()).toMatchObject([{ command: 'update', fields: ['email'] }]);
});

test('never runs a write a second time', async () => {
  await User.updateOne({ email: 'a' }, { $inc: { visits: 1 } });
  await User.aggregate([
    { $match: { email: 'a' } },
    { $project: { runs: { $literal: 1 } } },
    { $merge: { into: 'copy', whenMatched: [{ $set: { runs: { $add: ['$runs', 1] } } }] } },
  ]);

  expect(await problems()).toHaveLength(2);
  expect(await User.findOne({ name: 'Asha' })).toMatchObject({ visits: 1 });
  expect(await connection.collection('copy').findOne()).toMatchObject({ runs: 1 });
});

test('checks a time series collection', async () => {
  await connection.createCollection('readings', { timeseries: { timeField: 'at' } });
  await connection.collection('readings').insertOne({ at: new Date(), value: 1 });
  await connection.collection('readings').find({ value: 1 }).toArray();

  expect(await problems()).toMatchObject([{ collection: 'readings', fields: ['value'] }]);
});

test('checks another database on the same connection', async () => {
  // On the wrong database this collection does not exist, and nothing would be reported.
  const orders = connection.useDb('commands_other').collection('orders');
  await orders.insertOne({ total: 1 });
  await orders.find({ total: 1 }).toArray();

  expect(await problems()).toMatchObject([{ collection: 'orders', fields: ['total'] }]);
});

test('leaves ignored collections alone', async () => {
  await guard.stop();
  guard = indexGuard(connection, { ignore: ['settings'] });
  await connection.collection('settings').insertOne({ key: 'theme' });

  await connection.collection('settings').find({ key: 'theme' }).toArray();
  await User.find({ email: 'a' });

  expect(await problems()).toMatchObject([{ collection: 'users' }]);
});

test('reports a driver call with a Map as the filter', async () => {
  await connection.db?.command({ find: 'users', filter: new Map([['email', 'a']]) });

  await expect(problems()).resolves.toMatchObject([
    { command: 'find', fields: ['email'], suggestion: { email: 1 } },
  ]);
});

// The driver changes the sort into a Map before it sends it.
test('suggests an index with the sort', async () => {
  await User.find({ email: 'a' }).sort({ visits: -1 });

  const [problem] = await problems();

  expect(Object.entries(problem?.suggestion ?? {})).toEqual([
    ['email', 1],
    ['visits', -1],
  ]);
});

test('suggests nothing for a regular expression', async () => {
  await User.find({ email: /a/i });

  await expect(problems()).resolves.toMatchObject([{ fields: ['email'], suggestion: null }]);
});
