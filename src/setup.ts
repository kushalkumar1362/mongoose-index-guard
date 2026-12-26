import type { Connection, ConnectionStates, Mongoose } from 'mongoose';
import { indexGuard } from './guard.js';
import type { IndexGuard, IndexGuardOptions } from './guard.js';

const CONNECTED: ConnectionStates = 1;

/** The hooks of a test runner, such as Vitest or Jest. */
export interface TestHooks {
  beforeEach(run: () => Promise<void>): void;
  afterEach(run: () => Promise<void>): void;
  afterAll(run: () => Promise<void>): void;
}

// Mongoose builds indexes by itself only when autoIndex is on, and never again after dropDatabase().
export async function buildIndexes(connection: Connection): Promise<void> {
  const models = Object.values(connection.models);
  await Promise.all(models.map((model) => model.createIndexes()));
}

/** Guards the default connection of Mongoose in every test of a test file. */
export function addGuard(mongoose: Mongoose, options: IndexGuardOptions, hooks: TestHooks): void {
  const connection = mongoose.connection;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- always used with .call(connection)
  const openUri = connection.openUri;

  let guard: IndexGuard | undefined;
  let guardedClient: unknown;

  function startGuard() {
    guard = indexGuard(connection, options);
    guardedClient = connection.getClient();
  }

  // mongoose.connect() calls this method, also when a test imports connect by name.
  connection.openUri = async function (uri, connectOptions) {
    await openUri.call(connection, uri, { ...connectOptions, monitorCommands: true });
    await connection.asPromise(); // a second connect() can return before the first one is ready

    if (connection.getClient() !== guardedClient) {
      const oldGuard = guard;
      startGuard();
      await oldGuard?.stop();
    }
    await buildIndexes(connection);
    return connection;
  };

  if (connection.readyState === CONNECTED) startGuard();

  hooks.beforeEach(async () => {
    // Without a connection, Mongoose would wait for one until the test times out.
    if (connection.readyState === CONNECTED) await buildIndexes(connection);
  });

  hooks.afterEach(async () => {
    await guard?.check();
  });

  hooks.afterAll(async () => {
    try {
      await guard?.check();
    } finally {
      await guard?.stop();
      connection.openUri = openUri;
    }
  });
}
