import { entriesOf, toObject } from './fields.js';

type Fields = Record<string, unknown>;

export interface CommandEvent {
  commandName: string;
  databaseName: string;
  command: Fields;
}

export interface Check {
  database: string;
  collection: string;
  command: string;
  /** An object or a Map. Read it with entriesOf(). */
  filter: object;
  sort: unknown;
  explainable: Fields;
}

// These belong to the user's session. Our explain runs outside of it.
const SESSION_FIELDS = new Set([
  'lsid',
  'txnNumber',
  'startTransaction',
  'autocommit',
  '$clusterTime',
  '$readPreference',
  '$db',
]);

interface Query {
  filter: object;
  sort?: unknown;
  command: Fields;
}

export function toChecks(event: CommandEvent): Check[] {
  const { commandName, databaseName, command } = event;

  // An aggregate on the whole database has the number 1 here, not a collection name.
  const collection = command[commandName];
  if (typeof collection !== 'string') return [];

  return (
    queriesIn(commandName, command)
      // Without a filter, reading everything is what the user asked for.
      .filter((query) => entriesOf(query.filter).length > 0)
      .map((query) => ({
        database: databaseName,
        collection,
        command: commandName,
        filter: query.filter,
        sort: query.sort,
        explainable: withoutSessionFields(query.command),
      }))
  );
}

// Each command keeps its filter in a different place. Commands that are not listed are not checked.
function queriesIn(commandName: string, command: Fields): Query[] {
  switch (commandName) {
    case 'find':
      return [{ filter: command.filter ?? {}, sort: command.sort, command }];

    case 'count':
    case 'distinct':
    case 'findAndModify':
      return [{ filter: command.query ?? {}, sort: command.sort, command }];

    // MongoDB explains only one update or delete at a time, so split them.
    case 'update':
      return (command.updates as unknown[]).map((item) => ({
        filter: toObject(item).q ?? {},
        command: { ...command, updates: [item] },
      }));

    case 'delete':
      return (command.deletes as unknown[]).map((item) => ({
        filter: toObject(item).q ?? {},
        command: { ...command, deletes: [item] },
      }));

    case 'aggregate': {
      const [first, second] = (command.pipeline as unknown[]).slice(0, 2).map(toObject);
      return [{ filter: first?.$match ?? {}, sort: second?.$sort, command }];
    }

    default:
      return [];
  }
}

function withoutSessionFields(command: Fields): Fields {
  return Object.fromEntries(Object.entries(command).filter(([key]) => !SESSION_FIELDS.has(key)));
}
