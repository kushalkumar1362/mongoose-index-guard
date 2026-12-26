// rejectedPlans were not chosen by MongoDB. The other three repeat the user's query,
// so a query value could look like a plan step.
const SKIP = new Set(['rejectedPlans', 'command', 'parsedQuery', 'filter']);

export function readsWholeCollection(explain: unknown): boolean {
  return hasStage(explain, 'COLLSCAN');
}

/** MongoDB had nothing to plan, for example because the collection does not exist. */
export function hasNothingToRead(explain: unknown): boolean {
  return hasStage(explain, 'EOF');
}

function hasStage(explain: unknown, stage: string): boolean {
  if (explain === null || typeof explain !== 'object') {
    return false;
  }

  return Object.entries(explain).some(([key, value]) => {
    if (SKIP.has(key)) return false;
    if (key === 'stage' && value === stage) return true;
    return hasStage(value, stage);
  });
}
