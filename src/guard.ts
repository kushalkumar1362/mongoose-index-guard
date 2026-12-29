import type { Connection, ConnectionStates } from 'mongoose';
import { allowedQueries } from './allow.js';
import { CHECKED, toChecks } from './command.js';
import type { Check, CommandEvent, Fields } from './command.js';
import { formatProblems, formatUnchecked, MissingIndexError } from './message.js';
import type { Problem, Unchecked } from './message.js';
import { hasNothingToRead, readsWholeCollection } from './plan.js';
import { fieldNames, suggestIndex } from './suggest.js';
import { placeOf, traceQueries } from './trace.js';

const CONNECTED: ConnectionStates = 1;

export interface IndexGuardOptions {
  /** Collection names to leave alone. */
  ignore?: string[];
  /** Known queries to leave alone. Copy the line from the message: 'tokens.find({ email: ? })' */
  allow?: string[];
}

export interface IndexGuard {
  /**
   * Waits for open checks. Rejects with MissingIndexError if a query had no index to use,
   * or with a plain Error if a query could not be checked.
   */
  check(): Promise<void>;
  /** Stops listening and waits for open checks. Safe to call twice. */
  stop(): Promise<void>;
}

/** A check that also knows where the query was made. */
interface TracedCheck extends Check {
  place: () => string | undefined;
}

interface Doubtful {
  check: TracedCheck;
  readsAll: boolean;
}

interface Result {
  problem?: Problem;
  unchecked?: Unchecked;
  /** Looks bad, but maybe only because the indexes are missing in the test. */
  doubtful?: Doubtful;
}

/** Builds the indexes of the collection. Returns the reason when that fails. */
export type BuildIndexes = (check: Check) => Promise<string | undefined>;

export function indexGuard(connection: Connection, options: IndexGuardOptions = {}): IndexGuard {
  return createGuard(connection, options);
}

/** With buildIndexes, a query is reported only if it is still bad after the indexes are built. */
export function createGuard(
  connection: Connection,
  options: IndexGuardOptions,
  buildIndexes?: BuildIndexes,
): IndexGuard {
  if (connection.readyState !== CONNECTED) {
    throw new Error('mongoose-index-guard: not connected. Connect first, then call indexGuard().');
  }

  const client = connection.getClient();
  if (!client.options.monitorCommands) {
    throw new Error(
      'mongoose-index-guard: cannot see any queries. Turn on monitorCommands when you connect:\n' +
        '  mongoose.connect(uri, { monitorCommands: true })',
    );
  }

  const ignored = new Set(options.ignore);
  const isAllowed = allowedQueries(options.allow ?? []);
  let open: Promise<Result>[] = [];
  const stopTracing = traceQueries(connection.base);

  function describe(check: TracedCheck) {
    const place = check.place();
    return {
      collection: check.collection,
      command: check.command,
      fields: fieldNames(check.filter),
      places: place ? [place] : [],
    };
  }

  async function explain(check: Check): Promise<unknown> {
    try {
      return await client
        .db(check.database)
        .command({ explain: check.explainable, verbosity: 'queryPlanner' });
    } catch (error) {
      // findAndModify gives this error when the database does not exist. Other commands get the plan EOF.
      if (safeReason(error) === 'NamespaceNotFound') return { stage: 'EOF' };
      throw error;
    }
  }

  function toProblem(check: TracedCheck): Result {
    return {
      problem: { ...describe(check), suggestion: suggestIndex(check.filter, check.sort) },
    };
  }

  // Never rejects: a failed explain is a result too, and check() reports it.
  async function inspect(check: TracedCheck): Promise<Result> {
    try {
      const plan = await explain(check);
      const readsAll = readsWholeCollection(plan);
      if (buildIndexes && (readsAll || hasNothingToRead(plan))) {
        return { doubtful: { check, readsAll } };
      }
      return readsAll ? toProblem(check) : {};
    } catch (error) {
      // MongoDB also refuses a query with a hint when that index is not built yet.
      if (buildIndexes && safeReason(error) === 'BadValue') {
        return { doubtful: { check, readsAll: false } };
      }
      return { unchecked: { ...describe(check), reason: safeReason(error) } };
    }
  }

  // The test is over now, so building indexes cannot disturb it.
  async function inspectAgain(doubtful: Doubtful[], build: BuildIndexes): Promise<Result[]> {
    const builds = new Map<string, Promise<string | undefined>>();

    return Promise.all(
      doubtful.map(async ({ check, readsAll }) => {
        const key = JSON.stringify([check.database, check.collection]);
        const building = builds.get(key) ?? build(check);
        builds.set(key, building);

        try {
          const failure = await building;
          const plan = await explain(check);
          // The test may have removed the collection. Then the first answer counts.
          const stillBad = readsWholeCollection(plan) || (readsAll && hasNothingToRead(plan));
          if (!stillBad) return {};
          if (failure) return { unchecked: { ...describe(check), reason: failure } };
          return toProblem(check);
        } catch (error) {
          return { unchecked: { ...describe(check), reason: safeReason(error) } };
        }
      }),
    );
  }

  // The model User usually has a schema called userSchema.
  function schemaName(collection: string): string {
    const model = Object.values(connection.models).find(
      (candidate) => candidate.collection.collectionName === collection,
    );
    if (!model) return 'schema';
    return `${model.modelName.charAt(0).toLowerCase()}${model.modelName.slice(1)}Schema`;
  }

  // What MongoDB really gets, written like the driver writes it. The objects of the user can be a Map, can have
  // a toBSON() method, and can change later.
  function copyOf(command: Fields): Fields {
    const { BSON } = connection.base.mongo;
    return BSON.deserialize(BSON.serialize(command, client.bsonOptions), { bsonRegExp: true });
  }

  // Explain at once: the test may delete its data before check() runs.
  function onCommand(event: CommandEvent) {
    const { commandName, command } = event;
    const collection = String(command[commandName]);
    if (!CHECKED.has(commandName) || ignored.has(collection)) return;

    try {
      const checks = toChecks({ ...event, command: copyOf(command) })
        .filter((check) => !isAllowed(check))
        .map((check) => ({ ...check, place: placeOf(check, event) }));
      open.push(...checks.map(inspect));
    } catch (error) {
      // The driver is sending the user's query right now. An error here would stop it.
      const query = { collection, command: commandName, fields: [], places: [] };
      open.push(Promise.resolve({ unchecked: { ...query, reason: safeReason(error) } }));
    }
  }

  client.on('commandStarted', onCommand);

  return {
    async check() {
      const waiting = open;
      open = [];

      const results = await Promise.all(waiting);
      if (buildIndexes) {
        const doubtful = results.flatMap((result) => result.doubtful ?? []);
        results.push(...(await inspectAgain(doubtful, buildIndexes)));
      }
      const problems = withoutRepeats(results.flatMap((result) => result.problem ?? []));
      const unchecked = withoutRepeats(results.flatMap((result) => result.unchecked ?? []));

      const parts: string[] = [];
      if (problems.length > 0) parts.push(formatProblems(problems, schemaName));
      if (unchecked.length > 0) parts.push(formatUnchecked(unchecked));
      const message = parts.join('\n\n');

      if (problems.length > 0) throw new MissingIndexError(message, problems);
      if (unchecked.length > 0) throw new Error(message);
    },

    async stop() {
      client.off('commandStarted', onCommand);
      stopTracing();
      await Promise.all(open);
    },
  };
}

// MongoDB's error text can repeat query values, so use only its short code name.
export function safeReason(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  return 'codeName' in error && typeof error.codeName === 'string' ? error.codeName : error.name;
}

// The same query can come from many places. Report it once, with all of its places.
function withoutRepeats<Query extends Problem | Unchecked>(queries: Query[]): Query[] {
  const byKey = new Map<string, Query>();
  for (const query of queries) {
    const key = keyOf(query);
    const known = byKey.get(key);
    if (known) known.places = [...new Set([...known.places, ...query.places])];
    else byKey.set(key, query);
  }
  return [...byKey.values()];
}

function keyOf(query: Problem | Unchecked): string {
  const suggestion = 'suggestion' in query && query.suggestion;
  return JSON.stringify([query.collection, query.command, query.fields, suggestion]);
}
