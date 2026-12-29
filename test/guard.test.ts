import { Schema, Types } from 'mongoose';
import type { Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createGuard } from '../src/guard.js';
import { indexGuard, MissingIndexError } from '../src/index.js';
import type { IndexGuard } from '../src/index.js';
import { connect, lineOf } from './helpers.js';

const userSchema = new Schema({ email: String, name: { type: String, index: true } });
const postSchema = new Schema({
  title: { type: String, index: true },
  author: { type: Schema.Types.ObjectId, ref: 'User' },
});

let connection: Connection;
let guard: IndexGuard;

function models() {
  return {
    User: connection.model('User', userSchema),
    Post: connection.model('Post', postSchema),
  };
}

beforeAll(async () => {
  connection = await connect('guard');
  const { User, Post } = models();
  await Promise.all([User.init(), Post.init()]); // indexes are ready

  const user = await User.create({ email: 'secret@example.com', name: 'Asha' });
  await Post.create({ title: 'Hello', author: user._id });
});

beforeEach(() => {
  guard = indexGuard(connection);
});

afterEach(async () => {
  await guard.stop();
});

afterAll(async () => {
  await connection.close();
});

test('rejects when a find has no index to use', async () => {
  await models().User.find({ email: 'secret@example.com' }); // @first

  const error: unknown = await guard.check().catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(MissingIndexError);
  expect((error as MissingIndexError).problems).toEqual([
    {
      collection: 'users',
      command: 'find',
      fields: ['email'],
      suggestion: { email: 1 },
      places: [lineOf('test/guard.test.ts', 'first')],
    },
  ]);
});

test('shows field names but never values', async () => {
  await models().User.find({ email: 'secret@example.com' });

  const error = (await guard.check().catch((reason: unknown) => reason)) as Error;

  expect(error.message).toContain('email');
  expect(error.message).not.toContain('secret@example.com');
});

test('resolves when every query is fine', async () => {
  const { User, Post } = models();

  const user = await User.findOne({ name: 'Asha' }); // has an index
  await User.findById(user?._id); // _id always has an index
  await User.find(); // asks for everything
  const post = await Post.findOne({ title: 'Hello' }).populate('author'); // a second find, by _id

  expect(post?.author).toMatchObject({ name: 'Asha' }); // populate really ran
  await expect(guard.check()).resolves.toBeUndefined();
});

test('clears its list, so one bad test does not fail the next one', async () => {
  await models().User.find({ email: 'a' });

  await expect(guard.check()).rejects.toBeInstanceOf(MissingIndexError);
  await expect(guard.check()).resolves.toBeUndefined();
});

test('reports the same query once, even with other values', async () => {
  const { User } = models();
  await User.find({ email: 'a' });
  await User.find({ email: 'b' });
  await User.find({ email: 'c' });

  await expect(guard.check()).rejects.toMatchObject({ problems: { length: 1 } });
});

test('reports the same query from two lines once, with both places', async () => {
  const { User } = models();
  for (const email of ['a', 'b', 'c']) {
    await User.find({ email }); // @loop
  }
  await User.find({ email: 'd' }); // @after

  await expect(guard.check()).rejects.toMatchObject({
    problems: [
      { places: [lineOf('test/guard.test.ts', 'loop'), lineOf('test/guard.test.ts', 'after')] },
    ],
  });
});

test('shows the place in the message', async () => {
  await models().User.find({ email: 'a' }); // @message

  await expect(guard.check()).rejects.toThrow(
    `users.find({ email: ? })\n  at ${lineOf('test/guard.test.ts', 'message')}\n  Add this index`,
  );
});

test('reports each different query', async () => {
  const { User, Post } = models();
  await User.find({ email: 'a' });
  await Post.find({ author: null });

  await expect(guard.check()).rejects.toMatchObject({
    problems: [{ collection: 'users' }, { collection: 'posts' }],
  });
});

test('names the schema and the index to add', async () => {
  await models().User.find({ email: 'a' });

  await expect(guard.check()).rejects.toThrow('userSchema.index({ email: 1 })');
});

test('says "schema" when no model uses the collection', async () => {
  await connection.collection('raw').insertOne({ email: 'a' });
  await connection.collection('raw').find({ email: 'a' }).toArray();

  await expect(guard.check()).rejects.toThrow(' schema.index({ email: 1 })');
});

test('the suggested index really fixes the query', async () => {
  const tasks = connection.collection('tasks');
  await tasks.insertOne({ status: 'open', age: 20, createdAt: new Date() });
  const run = () =>
    tasks
      .find({ age: { $gt: 18 }, status: 'open' })
      .sort({ createdAt: -1 })
      .toArray();

  await run();
  const error = (await guard.check().catch((reason: unknown) => reason)) as MissingIndexError;
  const suggestion = error.problems[0]?.suggestion ?? {};
  expect(Object.entries(suggestion)).toEqual([
    ['status', 1],
    ['createdAt', -1],
    ['age', 1],
  ]);

  await tasks.createIndex(suggestion);
  await run();
  await expect(guard.check()).resolves.toBeUndefined();
});

test('keeps two queries apart when they need different indexes', async () => {
  const { User } = models();
  await User.find({ email: 'a' });
  await User.find({ email: 'a' }).sort({ name: -1 }).hint({ $natural: 1 });

  await expect(guard.check()).rejects.toMatchObject({ problems: { length: 2 } });
});

test('suggests an index for conditions inside $and', async () => {
  await models().User.find({ $and: [{ email: 'a' }] });

  await expect(guard.check()).rejects.toThrow('userSchema.index({ email: 1 })');
});

test('does not disturb a filter that MongoDB refuses, and does not call it fine', async () => {
  const wrong = [{ $match: { $or: { email: 'secret@example.com' } } }];

  await expect(models().User.collection.aggregate(wrong).toArray()).rejects.toThrow(/\$or/);
  const error = await guard.check().catch((reason: unknown) => reason);

  expect(String(error)).toContain('users.aggregate({ $or: ? })');
  expect(String(error)).not.toContain('secret');
});

describe('checks what the driver really sent', () => {
  const byEmail = [{ command: 'find', fields: ['email'], suggestion: { email: 1 } }];

  test('also when the test changes the filter later', async () => {
    await guard.stop();
    guard = createGuard(connection, {}, () => Promise.resolve(undefined)); // explains twice
    const filter = { email: 'a' };

    await models().User.collection.findOne(filter);
    Object.assign(filter, { _id: new Types.ObjectId() });

    await expect(guard.check()).rejects.toMatchObject({ problems: byEmail });
  });

  test('a filter that writes itself with toBSON()', async () => {
    class ByEmail {
      toBSON() {
        return { email: 'a' };
      }
    }

    await models().User.collection.findOne(new ByEmail());

    await expect(guard.check()).rejects.toMatchObject({ problems: byEmail });
  });

  test('without the fields that ignoreUndefined leaves out', async () => {
    const other = await connect('guard_undefined', { ignoreUndefined: true });
    const User = other.model('User', userSchema);
    await User.create({ email: 'a' });
    const otherGuard = indexGuard(other);

    await User.findOne({ email: 'a', _id: undefined });
    const error: unknown = await otherGuard.check().catch((reason: unknown) => reason);
    await otherGuard.stop();
    await other.close();

    expect(error).toMatchObject({ problems: byEmail });
  });

  test('undefined is null when ignoreUndefined is off', async () => {
    await models().User.findOne({ email: 'a', _id: undefined });

    await expect(guard.check()).resolves.toBeUndefined();
  });
});

test.each([
  { aggregate: 'users', pipeline: {}, cursor: {} },
  { aggregate: 'users', cursor: {} },
  { update: 'users', updates: 1 },
  { delete: 'users', deletes: [null] },
])('does not change the error of a wrong command: %j', async (command) => {
  const run = () => connection.db?.command(command).catch((reason: unknown) => String(reason));
  await guard.stop();
  const withoutGuard = await run();

  guard = indexGuard(connection);

  expect(await run()).toBe(withoutGuard);
  await expect(guard.check()).rejects.toThrow('Could not check 1 query');
});

describe('the allow option', () => {
  const allow = ['users.find({ email: ? })'];

  test('a known query passes, and the others still fail', async () => {
    const allowing = indexGuard(connection, { allow });
    await models().User.find({ email: 'a' });
    await expect(allowing.check()).resolves.toBeUndefined();

    await models()
      .User.find({ email: 'a', _id: { $ne: null } })
      .hint({ $natural: 1 });
    await expect(allowing.check()).rejects.toMatchObject({
      problems: [{ fields: ['email', '_id'] }],
    });
    await allowing.stop();
  });

  test('an allowed query is not explained', async () => {
    await guard.stop(); // it would explain the query too
    let explains = 0;
    const count = ({ commandName }: { commandName: string }) => {
      if (commandName === 'explain') explains++;
    };
    const client = connection.getClient().on('commandStarted', count);
    const allowing = indexGuard(connection, { allow });

    await models().User.find({ email: 'a' });
    await allowing.check();
    client.off('commandStarted', count);
    await allowing.stop();

    expect(explains).toBe(0);
  });

  test('bulkWrite: leaves out only the allowed item', async () => {
    const allowing = indexGuard(connection, { allow: ['users.update({ email: ? })'] });
    await models().User.bulkWrite([
      { updateOne: { filter: { email: 'x' }, update: { email: 'y' } } },
      { deleteOne: { filter: { email: 'x' } } },
    ]);

    await expect(allowing.check()).rejects.toMatchObject({ problems: [{ command: 'delete' }] });
    await allowing.stop();
  });

  test('a wrong entry throws at the start', () => {
    expect(() => indexGuard(connection, { allow: ['users'] })).toThrow('cannot read allow[0]');
  });
});
