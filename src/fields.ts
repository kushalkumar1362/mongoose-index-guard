/** The driver accepts a Map instead of any object, and it sends a sort as a Map itself. */
export function entriesOf(value: unknown): [string, unknown][] {
  return value instanceof Map ? [...(value as Map<string, unknown>)] : Object.entries(value ?? {});
}

export function toObject(value: unknown): Record<string, unknown> {
  return Object.fromEntries(entriesOf(value));
}
