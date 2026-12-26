import { setTimeout as sleep } from 'node:timers/promises';
import mongoose from 'mongoose';
import type { Connection } from 'mongoose';
import { afterEach, beforeEach, describe, expect, inject, test } from 'vitest';
import { indexGuard, MissingIndexError } from '../src/index.js';
import type { IndexGuard } from '../src/index.js';
import { connect, delayNextExplain, delayNext } from './helpers.js';

async function failureOf(guard: IndexGuard): Promise<Error> {
  try {
    await guard.check();
  } catch (error) {
    return error as Error;
  }
  throw new Error('check() resolved, but it should have rejected');
}

describe('setup mistakes', () => {
  test('throws when the connection is not open', () => {
    const connection = mongoose.createConnection();

    expect(() => indexGuard(connection)).toThrow(/not connected/);
  });

  test('throws when monitorCommands is off, and shows what to add', async () => {
    const connection = await mongoose.createConnection(inject('mongoUri')).asPromise();

    expect(() => indexGuard(connection)).toThrow('{ monitorCommands: true }');

    await connection.close();
  });
});

describe('with a guard', () => {
  let connection: Connection;
  let guard: IndexGuard;

  beforeEach(async () => {
    connection = await connect('errors');
    await connection.collection('users').insertOne({ email: 'a', age: 1 });
    guard = indexGuard(connection);
  });

  afterEach(async () => {
    await guard.stop();
    await connection.close();
  });

  function find(filter: Record<string, unknown>) {
    return connection.collection('users').find(filter).toArray();
  }

  // MongoDB refuses this query, and its error text repeats the value.
  async function runRefusedQuery() {
    await expect(find({ age: { $type: 'secret-value' } })).rejects.toThrow('secret-value');
    await sleep(50); // the explain has failed too, and nobody has called check() yet
  }

  test('says so when a query could not be checked, without its values', async () => {
    await runRefusedQuery();

    const error = await failureOf(guard);

    expect(error.message).toMatch(/could not check/i);
    expect(error.message).toContain('users');
    expect(error.message).toContain('age');
    expect(error.message).toContain('BadValue');
    expect(error.message).not.toContain('secret-value');
  });

  test('reports a problem and a failed check together', async () => {
    await find({ email: 'a' });
    await runRefusedQuery();

    const error = await failureOf(guard);

    expect(error).toBeInstanceOf(MissingIndexError);
    expect((error as MissingIndexError).problems).toHaveLength(1);
    expect(error.message).toContain('email');
    expect(error.message).toMatch(/could not check/i);
  });

  test('says so when the connection closes before the check is done', async () => {
    await delayNextExplain(connection, 'errors');
    await find({ email: 'a' });
    await connection.close();

    expect((await failureOf(guard)).message).toMatch(/could not check/i);
  });

  test('waits for a slow explain', async () => {
    await delayNextExplain(connection, 'errors');
    await find({ email: 'a' });

    expect(await failureOf(guard)).toBeInstanceOf(MissingIndexError);
  });

  test('has nothing to judge when the collection was dropped', async () => {
    await connection.dropCollection('users');
    await find({ email: 'a' });

    await expect(guard.check()).resolves.toBeUndefined();
  });

  test('stop() waits for open checks', async () => {
    await delayNextExplain(connection, 'errors');
    await find({ email: 'a' });
    await guard.stop();
    await connection.close(); // would break an explain that is still open

    expect(await failureOf(guard)).toBeInstanceOf(MissingIndexError);
  });

  test('stop() can be called twice, and later queries are not seen', async () => {
    await guard.stop();
    await guard.stop();
    await find({ email: 'a' });

    await expect(guard.check()).resolves.toBeUndefined();
  });
});

test('has nothing to judge when findAndModify runs in a missing database', async () => {
  const connection = await connect('errors_missing_modify');
  const guard = indexGuard(connection);
  await delayNext(connection, 'errors_missing_modify', 'findAndModify'); // our explain comes first

  await connection.collection('nobody').findOneAndUpdate({ email: 'a' }, { $set: { name: 'b' } });

  await expect(guard.check()).resolves.toBeUndefined();
  await guard.stop();
  await connection.close();
});
