import type { Connection, ConnectionStates } from 'mongoose';
import { toChecks } from './command.js';
import type { Check, CommandEvent } from './command.js';
import { MissingIndexError, uncheckedText } from './message.js';
import type { Problem, Unchecked } from './message.js';
import { readsWholeCollection } from './plan.js';

const CONNECTED: ConnectionStates = 1;

export interface IndexGuard {
  /**
   * Waits for open checks. Rejects with MissingIndexError if a query had no index to use,
   * or with a plain Error if a query could not be checked.
   */
  check(): Promise<void>;
  /** Stops listening and waits for open checks. Safe to call twice. */
  stop(): Promise<void>;
}

interface Result {
  problem?: Problem;
  unchecked?: Unchecked;
}

export function indexGuard(connection: Connection): IndexGuard {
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

  let open: Promise<Result>[] = [];

  // Never rejects: a failed explain is a result too, and check() reports it.
  async function inspect(check: Check): Promise<Result> {
    const query = {
      collection: check.collection,
      command: check.command,
      fields: Object.keys(check.filter),
    };

    try {
      const explain = await client
        .db(check.database)
        .command({ explain: check.explainable, verbosity: 'queryPlanner' });

      return readsWholeCollection(explain) ? { problem: { ...query, suggestion: null } } : {};
    } catch (error) {
      return { unchecked: { ...query, reason: safeReason(error) } };
    }
  }

  // Explain at once: the test may delete its data before check() runs.
  function onCommand(event: CommandEvent) {
    open.push(...toChecks(event).map(inspect));
  }

  client.on('commandStarted', onCommand);

  return {
    async check() {
      const waiting = open;
      open = [];

      const results = await Promise.all(waiting);
      const problems = withoutRepeats(results.flatMap((result) => result.problem ?? []));
      const unchecked = withoutRepeats(results.flatMap((result) => result.unchecked ?? []));

      if (problems.length > 0) throw new MissingIndexError(problems, unchecked);
      if (unchecked.length > 0) throw new Error(uncheckedText(unchecked));
    },

    async stop() {
      client.off('commandStarted', onCommand);
      await Promise.all(open);
    },
  };
}

// MongoDB's error text can repeat query values, so use only its short code name.
function safeReason(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  return 'codeName' in error && typeof error.codeName === 'string' ? error.codeName : error.name;
}

function withoutRepeats<Query extends Problem | Unchecked>(queries: Query[]): Query[] {
  const byKey = new Map(
    queries.map((q) => [JSON.stringify([q.collection, q.command, q.fields]), q]),
  );
  return [...byKey.values()];
}
