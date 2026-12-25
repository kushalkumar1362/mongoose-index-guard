import type { Connection } from 'mongoose';
import { toChecks } from './command.js';
import type { Check, CommandEvent } from './command.js';
import { MissingIndexError } from './message.js';
import type { Problem } from './message.js';
import { readsWholeCollection } from './plan.js';

export interface IndexGuard {
  /** Waits for open checks, then rejects with MissingIndexError if a query had no index to use. */
  check(): Promise<void>;
  /** Stops listening and waits for open checks. Safe to call twice. */
  stop(): Promise<void>;
}

export function indexGuard(connection: Connection): IndexGuard {
  const client = connection.getClient();
  let open: Promise<Problem | null>[] = [];

  async function inspect(check: Check): Promise<Problem | null> {
    const explain = await client
      .db(check.database)
      .command({ explain: check.explainable, verbosity: 'queryPlanner' });

    if (!readsWholeCollection(explain)) return null;

    return {
      collection: check.collection,
      command: check.command,
      fields: Object.keys(check.filter),
      suggestion: null,
    };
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
      const problems = withoutRepeats(results.filter((result) => result !== null));
      if (problems.length > 0) throw new MissingIndexError(problems);
    },

    async stop() {
      client.off('commandStarted', onCommand);
      await Promise.allSettled(open);
    },
  };
}

function withoutRepeats(problems: Problem[]): Problem[] {
  const byKey = new Map(
    problems.map((p) => [JSON.stringify([p.collection, p.command, p.fields]), p]),
  );
  return [...byKey.values()];
}
