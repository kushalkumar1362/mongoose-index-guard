export interface Problem {
  collection: string;
  command: string;
  fields: string[];
  suggestion: Record<string, 1 | -1> | null;
  /** Where the query was made, for example 'src/user.ts:12'. Empty when it is not certain. */
  places: string[];
}

/** A query that we could not explain. Never keep the error text: it can contain query values. */
export interface Unchecked {
  collection: string;
  command: string;
  fields: string[];
  reason: string;
  places: string[];
}

export class MissingIndexError extends Error {
  readonly problems: Problem[];

  constructor(message: string, problems: Problem[]) {
    super(message);
    this.name = 'MissingIndexError';
    this.problems = problems;
  }
}

export function formatProblems(
  problems: Problem[],
  schemaName: (collection: string) => string,
): string {
  const title =
    problems.length === 1
      ? '1 query reads a whole collection:'
      : `${problems.length} queries read a whole collection:`;

  const blocks = problems.map((problem) => {
    if (problem.suggestion === null) {
      return `${queryText(problem)}\n  No index suggestion: this query is too complex to advise on safely.`;
    }

    const keys = Object.entries(problem.suggestion)
      .map(([field, direction]) => `${quoted(field)}: ${direction}`)
      .join(', ');
    return `${queryText(problem)}\n  Add this index: ${schemaName(problem.collection)}.index({ ${keys} })`;
  });

  return [title, ...blocks].join('\n\n');
}

export function formatUnchecked(unchecked: Unchecked[]): string {
  const title =
    unchecked.length === 1
      ? 'Could not check 1 query:'
      : `Could not check ${unchecked.length} queries:`;
  const blocks = unchecked.map((query) => `${queryText(query)}\n  Reason: ${query.reason}`);

  return [title, ...blocks].join('\n\n');
}

function queryText(query: Problem | Unchecked): string {
  const fields = query.fields.map((field) => `${quoted(field)}: ?`).join(', ');
  const text = `  ${query.collection}.${query.command}({ ${fields} })`;
  return [text, ...query.places.map((place) => `  at ${place}`)].join('\n');
}

// 'address.city' needs quotes in JavaScript, email does not. A quote inside of a name gets a backslash.
function quoted(field: string): string {
  return /^[\w$]+$/.test(field) ? field : `'${field.replace(/[\\']/g, '\\$&')}'`;
}
