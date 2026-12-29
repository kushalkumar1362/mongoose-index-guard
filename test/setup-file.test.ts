import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { connect, Schema } from 'mongoose';
import type { Connection, Mongoose } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import type { IndexGuardOptions } from '../src/index.js';
import { MissingIndexError } from '../src/index.js';
import { addGuard } from '../src/setup.js';
import type { TestHooks } from '../src/setup.js';
import { delayNext, delayNextExplain, lineOf } from './helpers.js';

type HookName = keyof TestHooks;

const used: Mongoose[] = [];
let databases = 0;
let server: MongoMemoryServer;
let uri: string;

// A server has only one place for a delay, and errors.test.ts uses it at the same time.
// So this file starts its own server.
beforeAll(async () => {
  server = await MongoMemoryServer.create({
    instance: { args: ['--setParameter', 'enableTestCommands=1'], launchTimeout: 60_000 },
  });
  uri = server.getUri();
}, 90_000);

afterAll(async () => {
  await server.stop();
});

// Every test gets its own database, so tests never share data or indexes.
function database() {
  databases += 1;
  return { dbName: `setup_file_${databases}` };
}

function newMongoose(): Mongoose {
  const instance = new mongoose.Mongoose();
  used.push(instance);
  return instance;
}

function userSchema(options = {}) {
  return new Schema({ email: String, name: { type: String, index: true } }, options);
}

// Saves the functions that addGuard gives to the test runner, so a test can call them itself.
function guardTests(instance: Mongoose, options: IndexGuardOptions = {}) {
  const saved = new Map<HookName, () => Promise<void>>();
  addGuard(instance, options, {
    afterEach: (run) => void saved.set('afterEach', run),
    afterAll: (run) => void saved.set('afterAll', run),
  });

  return async (name: HookName) => {
    const run = saved.get(name);
    if (!run) throw new Error(`addGuard did not use ${name}`);
    await run();
  };
}

// Mongoose adds one listener itself when monitorCommands is on. The others are guards.
function countGuards(client: ReturnType<Connection['getClient']>) {
  return client.listenerCount('commandStarted') - 1;
}

function changedMethods(connection: Connection) {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- only compared, never called
  return [connection.openUri, connection.close, connection.dropDatabase];
}

afterEach(async () => {
  for (const instance of used.splice(0)) {
    // A test can disconnect by itself.
    if (instance.connection.readyState === mongoose.ConnectionStates.connected)
      await instance.connection.db?.dropDatabase();
    await instance.disconnect();
  }
});

describe('addGuard', () => {
  test('finds a bad query without any setting from the user', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    const User = instance.model('User', userSchema());
    await instance.connect(uri, database());

    await User.find({ email: 'a' });

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('accepts a query with an index, also with autoIndex off', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    const User = instance.model('User', userSchema({ autoIndex: false }));
    await instance.connect(uri, database());

    await User.find({ name: 'Asha' });

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('gives no false alarm for a model that is created inside a test', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    await instance.connect(uri, database());

    const User = instance.model('User', userSchema());
    await User.collection.insertOne({ name: 'Asha' });
    await User.find({ name: 'Asha' }); // the index may not be ready yet

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('builds indexes only for a collection with a doubtful query', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    const options = { autoIndex: false, autoCreate: false };
    const User = instance.model('User', userSchema(options));
    instance.model('Post', userSchema(options));
    await instance.connect(uri, database());
    await User.create({ name: 'Asha' });

    await User.find({ name: 'Asha' });
    expect(await User.collection.indexes()).toHaveLength(1); // nothing changes during the test
    await run('afterEach');

    expect(await User.collection.indexExists('name_1')).toBe(true);
    const collections = await instance.connection.listCollections();
    expect(collections.map((collection) => collection.name)).toEqual(['users']);
  });

  test('passes the allow option on', async () => {
    const instance = newMongoose();
    const run = guardTests(instance, { allow: ['users.find({ email: ? })'] });
    const User = instance.model('User', userSchema());
    await instance.connect(uri, database());

    await User.find({ email: 'a' });
    await expect(run('afterEach')).resolves.toBeUndefined();

    await User.countDocuments({ email: 'a' });
    await expect(run('afterEach')).rejects.toThrow('users.aggregate({ email: ? })');
  });

  test('a wrong allow entry throws at once, before a test connects', () => {
    expect(() => guardTests(newMongoose(), { allow: ['users'] })).toThrow('cannot read allow[0]');
  });

  test('passes the ignore option on', async () => {
    const instance = newMongoose();
    const run = guardTests(instance, { ignore: ['users'] });
    const User = instance.model('User', userSchema());
    await instance.connect(uri, database());

    await User.find({ email: 'a' });

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('does nothing when a test file never connects', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    instance.model('User', userSchema());

    await expect(run('afterEach')).resolves.toBeUndefined();
    await expect(run('afterAll')).resolves.toBeUndefined();
  });

  test('moves to the new client when the tests connect again', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    const User = instance.model('User', userSchema());
    await instance.connect(uri, database());
    const firstClient = instance.connection.getClient();
    await instance.disconnect();
    await instance.connect(uri, database());

    await User.find({ email: 'a' });

    expect(countGuards(firstClient)).toBe(0);
    await expect(run('afterEach')).rejects.toMatchObject({ problems: { length: 1 } });
  });

  test('listens once when connect is called twice', async () => {
    const instance = newMongoose();
    guardTests(instance);
    const options = database();

    await instance.connect(uri, options);
    await instance.connect(uri, options);

    expect(countGuards(instance.connection.getClient())).toBe(1);
  });

  test('waits for the connection when two connects start together', async () => {
    const instance = newMongoose();
    guardTests(instance);
    const options = database();

    await Promise.all([instance.connect(uri, options), instance.connect(uri, options)]);

    expect(countGuards(instance.connection.getClient())).toBe(1);
  });

  test('puts the original methods back at the end', async () => {
    const instance = newMongoose();
    const originals = changedMethods(instance.connection);
    const run = guardTests(instance);
    expect(changedMethods(instance.connection)).not.toEqual(originals);
    await instance.connect(uri, database());
    const client = instance.connection.getClient();

    await run('afterAll');

    expect(changedMethods(instance.connection)).toEqual(originals);
    expect(countGuards(client)).toBe(0);
  });

  test('guards a connection that is already open', async () => {
    const instance = newMongoose();
    const User = instance.model('User', userSchema());
    await instance.connect(uri, { ...database(), monitorCommands: true });
    await User.create({ email: 'a' }); // the collection must exist, or there is nothing to judge
    const run = guardTests(instance);

    await User.find({ email: 'a' });

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('throws when an open connection does not report its queries', async () => {
    const instance = newMongoose();
    await instance.connect(uri, database());

    expect(() => guardTests(instance)).toThrow('{ monitorCommands: true }');
  });

  test('also guards a connect that is imported by name', async () => {
    used.push(mongoose);
    const run = guardTests(mongoose);
    await connect(uri, database());
    await mongoose.connection.collection('users').insertOne({ email: 'a' });

    await mongoose.connection.collection('users').find({ email: 'a' }).toArray();

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
    await run('afterAll');
  });
});

describe('cleanup', () => {
  async function guardedUsers(connectOptions = {}) {
    const instance = newMongoose();
    const run = guardTests(instance);
    const User = instance.model('User', userSchema({ autoIndex: false }));
    await instance.connect(uri, { ...database(), ...connectOptions });
    return { instance, run, User };
  }

  test('keeps a problem when the test drops the database', async () => {
    const { instance, run, User } = await guardedUsers();

    await User.find({ email: 'a' });
    await instance.connection.dropDatabase();

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('finishes an open check before it drops the database', async () => {
    const { instance, run, User } = await guardedUsers({ appName: 'slow_drop' });
    await delayNextExplain(instance.connection, 'slow_drop');

    await User.find({ email: 'a' });
    await instance.connection.dropDatabase();

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('accepts a query with an index after a drop', async () => {
    const { instance, run, User } = await guardedUsers();

    await instance.connection.dropDatabase();
    await User.create({ name: 'Asha' });
    await User.find({ name: 'Asha' });

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('finds a bad query on a collection that does not exist yet', async () => {
    const { instance, run, User } = await guardedUsers();

    await instance.connection.dropDatabase();
    await User.find({ email: 'a' });

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('checks findOneAndUpdate in a database that does not exist yet', async () => {
    const { instance, run, User } = await guardedUsers({ appName: 'late_modify' });

    await instance.connection.dropDatabase();
    await delayNext(instance.connection, 'late_modify', 'findAndModify'); // our explain comes first
    await User.findOneAndUpdate({ name: 'Asha' }, { email: 'a' });
    await expect(run('afterEach')).resolves.toBeUndefined();

    await instance.connection.dropDatabase();
    await delayNext(instance.connection, 'late_modify', 'findAndModify');
    await User.findOneAndUpdate({ email: 'a' }, { name: 'Asha' });
    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('still reports a bad query when the test drops its collection', async () => {
    const { instance, run } = await guardedUsers({ appName: 'late_drop' });
    const logs = instance.connection.collection('logs'); // no model, so no index can be built
    await logs.insertOne({ level: 'info' });

    await delayNext(instance.connection, 'late_drop', 'drop'); // our explain comes first
    await logs.find({ level: 'info' }).toArray();
    await logs.drop();

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('gives no false alarm when a query asks for an index that is not built yet', async () => {
    const { run, User } = await guardedUsers();
    await User.create({ name: 'Asha' });

    await expect(User.find({ name: 'Asha' }).hint({ name: 1 })).rejects.toThrow(); // MongoDB refuses it

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('reports the problems from before and after a drop', async () => {
    const { instance, run, User } = await guardedUsers();

    await User.find({ email: 'a' });
    await instance.connection.dropDatabase();
    await User.find({ email: 'a' }).sort({ name: 1 }).hint({ $natural: 1 });

    const error: unknown = await run('afterEach').catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(MissingIndexError);
    expect((error as MissingIndexError).problems).toHaveLength(2);
    expect((error as MissingIndexError).message).toContain('userSchema.index({ email: 1 })');
    expect((error as MissingIndexError).message).toContain(
      'userSchema.index({ email: 1, name: 1 })',
    );
  });

  test('reports the same problem once, also with a drop in between', async () => {
    const { instance, run, User } = await guardedUsers();

    const find = (email: string) => User.find({ email });
    await find('a');
    await instance.connection.dropDatabase();
    await find('b');

    await expect(run('afterEach')).rejects.toMatchObject({ problems: { length: 1 } });
  });

  test('shows both lines of the same query, also with a drop in between', async () => {
    const { instance, run, User } = await guardedUsers();

    await User.find({ email: 'a' }); // @before-drop
    await instance.connection.dropDatabase();
    await User.find({ email: 'a' }); // @after-drop

    const error = (await run('afterEach').catch((reason: unknown) => reason)) as Error;

    expect(error.message).toContain(lineOf('test/setup-file.test.ts', 'before-drop'));
    expect(error.message).toContain(lineOf('test/setup-file.test.ts', 'after-drop'));
  });

  test('keeps a problem when the test disconnects', async () => {
    const { instance, run, User } = await guardedUsers({ appName: 'slow_close_bad' });
    await delayNextExplain(instance.connection, 'slow_close_bad');

    await User.find({ email: 'a' });
    await instance.disconnect();

    await expect(run('afterEach')).rejects.toBeInstanceOf(MissingIndexError);
  });

  test('gives no false alarm when the test disconnects', async () => {
    const { instance, run, User } = await guardedUsers({ appName: 'slow_close_good' });
    await delayNextExplain(instance.connection, 'slow_close_good');

    await User.find({ name: 'Asha' });
    await instance.disconnect();

    await expect(run('afterEach')).resolves.toBeUndefined();
  });

  test('reports a late problem at the end, and still puts the methods back', async () => {
    const instance = newMongoose();
    const originals = changedMethods(instance.connection);
    const run = guardTests(instance);
    const User = instance.model('User', userSchema());
    await instance.connect(uri, database());

    await User.find({ email: 'a' });

    await expect(run('afterAll')).rejects.toBeInstanceOf(MissingIndexError);
    expect(changedMethods(instance.connection)).toEqual(originals);
  });

  test('says which model has an index that cannot be built, without the value', async () => {
    const instance = newMongoose();
    const run = guardTests(instance);
    const User = instance.model(
      'User',
      new Schema({ email: { type: String, unique: true } }, { autoIndex: false }),
    );
    await instance.connect(uri, database());
    const secret = { email: 'secret@example.com' };
    await User.collection.insertMany([{ ...secret }, { ...secret }]);

    await User.find(secret);
    const error = (await run('afterEach').catch((reason: unknown) => reason)) as Error;

    expect(error).not.toBeInstanceOf(MissingIndexError);
    expect(error.message).toContain('Could not check 1 query');
    expect(error.message).toContain('Reason: could not build the indexes of User (DuplicateKey)');
    expect(error.message).not.toContain('secret@example.com');
  });
});
