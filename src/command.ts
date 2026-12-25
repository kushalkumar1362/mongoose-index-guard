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
  filter: Fields;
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

export function toChecks(event: CommandEvent): Check[] {
  const { commandName, databaseName, command } = event;
  if (commandName !== 'find') return [];

  // Without a filter, reading everything is what the user asked for.
  const filter = (command.filter ?? {}) as Fields;
  if (Object.keys(filter).length === 0) return [];

  return [
    {
      database: databaseName,
      collection: command[commandName] as string,
      command: commandName,
      filter,
      sort: command.sort,
      explainable: withoutSessionFields(command),
    },
  ];
}

function withoutSessionFields(command: Fields): Fields {
  return Object.fromEntries(Object.entries(command).filter(([key]) => !SESSION_FIELDS.has(key)));
}
