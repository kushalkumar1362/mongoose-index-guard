// rejectedPlans were not chosen by MongoDB. The other three repeat the user's query,
// so a query value could look like a plan step.
const SKIP = new Set(['rejectedPlans', 'command', 'parsedQuery', 'filter']);

export function readsWholeCollection(explain: unknown): boolean {
  if (explain === null || typeof explain !== 'object') {
    return false;
  }

  return Object.entries(explain).some(([key, value]) => {
    if (SKIP.has(key)) return false;
    if (key === 'stage' && value === 'COLLSCAN') return true;
    return readsWholeCollection(value);
  });
}
