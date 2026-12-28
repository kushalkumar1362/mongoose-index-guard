import type { Check } from './command.js';
import { fieldNames } from './suggest.js';

// "tokens.find({ email: ? })": the collection can have dots, so the command must be one that we check.
const ENTRY =
  /^\s*(.+)\.(find|count|distinct|aggregate|update|delete|findAndModify)\(\{(.*)\}\)\s*$/;

/** Reads the allow list. Throws when an entry is not a line from our message. */
export function allowedQueries(entries: string[]): (check: Check) => boolean {
  const allowed = new Set(
    entries.map((entry, index) => {
      const key = readEntry(entry);
      if (key) return key;
      // The entry can have a query value in it, so do not repeat it here.
      throw new Error(
        `mongoose-index-guard: cannot read allow[${index}]. ` +
          'Copy the whole line from the message, for example: tokens.find({ email: ? })',
      );
    }),
  );

  return (check) => allowed.has(keyOf(check.collection, check.command, fieldNames(check.filter)));
}

function readEntry(entry: string): string | undefined {
  const [, collection, command, inside] = ENTRY.exec(entry) ?? [];
  if (!collection || !command || inside === undefined) return undefined;

  // " email: ?, 'address.city': ? " gives [" email", " 'address.city'", " "]
  const parts = inside.split(/:\s*\?\s*(?:,|$)/);
  const rest = parts.pop();
  if (rest?.trim()) return undefined; // something is left that is not "name: ?"

  const fields = parts.map((part) => part.trim().replace(/^(['"])(.*)\1$/, '$2'));
  return keyOf(collection, command, fields);
}

// { a: ?, b: ? } and { b: ?, a: ? } are the same query.
function keyOf(collection: string, command: string, fields: string[]): string {
  return JSON.stringify([collection, command, [...fields].sort()]);
}
