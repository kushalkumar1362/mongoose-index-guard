import { Schema } from 'mongoose';
import type { Connection } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { indexGuard, MissingIndexError } from '../src/index.js';
import type { IndexGuard } from '../src/index.js';
import { connect } from './helpers.js';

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
  await models().User.find({ email: 'secret@example.com' });

  const error: unknown = await guard.check().catch((reason: unknown) => reason);

  expect(error).toBeInstanceOf(MissingIndexError);
  expect((error as MissingIndexError).problems).toEqual([
    { collection: 'users', command: 'find', fields: ['email'], suggestion: null },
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

test('reports each different query', async () => {
  const { User, Post } = models();
  await User.find({ email: 'a' });
  await Post.find({ author: null });

  await expect(guard.check()).rejects.toMatchObject({
    problems: [{ collection: 'users' }, { collection: 'posts' }],
  });
});
