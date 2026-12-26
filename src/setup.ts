import type { Connection, ConnectionStates, Model, Mongoose } from 'mongoose';
import { indexGuard, safeReason } from './guard.js';
import type { IndexGuard, IndexGuardOptions } from './guard.js';
import { MissingIndexError } from './message.js';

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
  await Promise.all(models.map(buildModelIndexes));
}

async function buildModelIndexes(model: Model<unknown>): Promise<void> {
  try {
    await model.createIndexes();
  } catch (error) {
    // Do not pass the error on: MongoDB's text can contain values from the data.
    throw new Error(
      `mongoose-index-guard: could not build the indexes of ${model.modelName}: ${safeReason(error)}`,
    );
  }
}

/** Guards the default connection of Mongoose in every test of a test file. */
export function addGuard(mongoose: Mongoose, options: IndexGuardOptions, hooks: TestHooks): void {
  const connection = mongoose.connection;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- always used with .call(connection)
  const { openUri, close, dropDatabase } = connection;

  let guard: IndexGuard | undefined;
  let guardedClient: unknown;
  let kept: Error[] = [];

  function startGuard() {
    guard = indexGuard(connection, options);
    guardedClient = connection.getClient();
  }

  // Cleanup can run before our afterEach. So finish the open checks first, and keep the error for later.
  async function keepProblems() {
    try {
      await guard?.check();
    } catch (error) {
      kept.push(error as Error);
    }
  }

  async function report() {
    await keepProblems();
    const errors = kept;
    kept = [];
    if (errors.length > 0) throw joinErrors(errors);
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

  // mongoose.disconnect() calls this method.
  connection.close = async function (force) {
    await keepProblems();
    await guard?.stop();
    guard = undefined;
    guardedClient = undefined;
    await close.call(connection, force);
  };

  // A drop also removes the indexes, so build them again.
  connection.dropDatabase = async function () {
    await keepProblems();
    await dropDatabase.call(connection);
    await buildIndexes(connection);
  };

  if (connection.readyState === CONNECTED) startGuard();

  hooks.beforeEach(async () => {
    // Without a connection, Mongoose would wait for one until the test times out.
    if (connection.readyState === CONNECTED) await buildIndexes(connection);
  });

  hooks.afterEach(report);

  hooks.afterAll(async () => {
    try {
      await report();
    } finally {
      await guard?.stop();
      Object.assign(connection, { openUri, close, dropDatabase });
    }
  });
}

// Usually there is one error. With a cleanup in the middle of a test there can be more.
function joinErrors(errors: Error[]): Error {
  const byMessage = new Map(errors.map((error) => [error.message, error]));
  const different = [...byMessage.values()];
  if (different.length === 1 && different[0]) return different[0];

  const message = different.map((error) => error.message).join('\n\n');
  const problems = different.flatMap((error) =>
    error instanceof MissingIndexError ? error.problems : [],
  );
  return problems.length > 0 ? new MissingIndexError(message, problems) : new Error(message);
}
