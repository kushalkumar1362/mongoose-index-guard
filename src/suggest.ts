type Fields = Record<string, unknown>;
type Index = Record<string, 1 | -1>;

const EXACT = new Set(['$eq', '$in']);
const RANGE = new Set(['$gt', '$gte', '$lt', '$lte']);
const LOGICAL = new Set(['$and', '$or', '$nor']);

// Works for a wrong filter too, such as { $or: {} }. MongoDB must refuse it, not we.
export function fieldNames(filter: Fields): string[] {
  const names = Object.entries(filter).flatMap(([key, value]) =>
    LOGICAL.has(key) && Array.isArray(value)
      ? value.flatMap((part) => fieldNames((part ?? {}) as Fields))
      : [key],
  );
  return [...new Set(names)];
}

// The order is equality, sort, range. Returns null when not sure: no advice beats wrong advice.
export function suggestIndex(filter: Fields, sort?: unknown): Index | null {
  const exact: string[] = [];
  const range: string[] = [];

  for (const [field, value] of conditionsIn(filter)) {
    if (field.startsWith('$')) return null; // $or, $where and so on
    const kind = kindOf(value);
    if (kind === null) return null;
    if (kind === 'exact') exact.push(field);
    else range.push(field);
  }

  const index: Index = {};
  for (const field of exact) index[field] = 1;

  // The driver sends sort as a Map.
  const sortFields = sort instanceof Map ? [...sort] : Object.entries(sort ?? {});
  for (const [field, direction] of sortFields as [string, unknown][]) {
    if (direction !== 1 && direction !== -1) return null;
    if (!Object.hasOwn(index, field)) index[field] = direction;
  }

  for (const field of range) {
    if (!Object.hasOwn(index, field)) index[field] = 1;
  }

  return index;
}

function kindOf(value: unknown): 'exact' | 'range' | null {
  if (value instanceof RegExp) return null;
  if (value === null || typeof value !== 'object') return 'exact';

  const operators = Object.keys(value).filter((key) => key.startsWith('$'));
  if (operators.length === 0) return 'exact'; // a date, an id or a plain object
  if (operators.every((name) => EXACT.has(name))) return 'exact';
  if (operators.every((name) => RANGE.has(name))) return 'range';
  return null;
}

// { a: 1, $and: [{ b: 2 }] } means the same as { a: 1, b: 2 }.
function conditionsIn(filter: Fields): [string, unknown][] {
  const pairs: [string, unknown][] = [];

  for (const [key, value] of Object.entries(filter)) {
    if (key === '$and') {
      for (const part of value as Fields[]) {
        pairs.push(...conditionsIn(part));
      }
    } else {
      pairs.push([key, value]);
    }
  }
  return pairs;
}
