export interface Problem {
  collection: string;
  command: string;
  fields: string[];
  suggestion: Record<string, 1 | -1> | null;
}

/** A query that we could not explain. Never keep the error text: it can contain query values. */
export interface Unchecked {
  collection: string;
  command: string;
  fields: string[];
  reason: string;
}

export class MissingIndexError extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[], unchecked: Unchecked[] = []) {
    const parts = [`Queries that read a whole collection:\n${problems.map(describe).join('\n')}`];
    if (unchecked.length > 0) parts.push(uncheckedText(unchecked));

    super(parts.join('\n\n'));
    this.name = 'MissingIndexError';
    this.problems = problems;
  }
}

export function uncheckedText(unchecked: Unchecked[]): string {
  const lines = unchecked.map((query) => `${describe(query)} (${query.reason})`);
  return `Could not check these queries:\n${lines.join('\n')}`;
}

function describe(query: Problem | Unchecked): string {
  return `${query.collection}.${query.command}: ${query.fields.join(', ')}`;
}
