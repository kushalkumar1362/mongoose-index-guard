import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { expect, test } from 'vitest';
import { indexGuard, MissingIndexError } from '../src/index.js';

test('checks a find inside a transaction', async () => {
  // Transactions need a replica set, so this file starts its own server.
  const server = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    instanceOpts: [{ launchTimeout: 60_000 }],
  });
  const connection = await mongoose
    .createConnection(server.getUri('transaction'), { monitorCommands: true })
    .asPromise();
  const users = connection.collection('users');
  await users.insertOne({ email: 'a' });
  const guard = indexGuard(connection);

  await connection.transaction(async (session) => {
    await users.find({ email: 'a' }, { session }).toArray();
  });

  await expect(guard.check()).rejects.toBeInstanceOf(MissingIndexError);

  await guard.stop();
  await connection.close();
  await server.stop();
}, 90_000);
