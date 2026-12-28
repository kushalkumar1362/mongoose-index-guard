import type { Connection, ConnectionStates, Mongoose } from 'mongoose';
import { allowedQueries } from './allow.js';
import type { Check } from './command.js';
import { createGuard, safeReason } from './guard.js';
import type { IndexGuard, IndexGuardOptions } from './guard.js';
import { MissingIndexError } from './message.js';

const CONNECTED: ConnectionStates = 1;

/** The hooks of a test runner, such as Vitest or Jest. */
export interface TestHooks {
  afterEach(run: () => Promise<void>): void;
  afterAll(run: () => Promise<void>): void;
}

// Mongoose builds indexes by itself only when autoIndex is on, and not again after dropDatabase().
// Returns the reason when an index cannot be built.
async function buildIndexes(connection: Connection, check: Check): Promise<string | undefined> {
  if (check.database !== connection.name) return undefined; // another database has other models

  const models = Object.values(connection.models).filter(
    (model) => model.collection.collectionName === check.collection,
  );
  for (const model of models) {
    try {
      // Mongoose may still be building. createIndexes() reports the error if that failed.
      await model.init().catch(() => undefined);
      await model.createIndexes();
    } catch (error) {
      // MongoDB's text can contain values from the data, so use only its short code name.
      return `could not build the indexes of ${model.modelName} (${safeReason(error)})`;
    }
  }
  return undefined;
}

/** Guards the default connection of Mongoose in every test of a test file. */
export function addGuard(mongoose: Mongoose, options: IndexGuardOptions, hooks: TestHooks): void {
  allowedQueries(options.allow ?? []); // a wrong entry throws here, not later inside connect()

  const connection = mongoose.connection;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- always used with .call(connection)
  const { openUri, close, dropDatabase } = connection;

  let guard: IndexGuard | undefined;
  let guardedClient: unknown;
  let kept: Error[] = [];

  function startGuard() {
    guard = createGuard(connection, options, (check) => buildIndexes(connection, check));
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

  connection.dropDatabase = async function () {
    await keepProblems();
    await dropDatabase.call(connection);
  };

  if (connection.readyState === CONNECTED) startGuard();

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
