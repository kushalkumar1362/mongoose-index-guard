export interface Problem {
  collection: string;
  command: string;
  fields: string[];
  suggestion: Record<string, 1 | -1> | null;
}

export class MissingIndexError extends Error {
  readonly problems: Problem[];

  constructor(problems: Problem[]) {
    const lines = problems.map((p) => `${p.collection}.${p.command}: ${p.fields.join(', ')}`);
    super(`Queries that read a whole collection:\n${lines.join('\n')}`);
    this.name = 'MissingIndexError';
    this.problems = problems;
  }
}
