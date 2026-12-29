import { describe, expect, test } from 'vitest';
import { fieldNames, suggestIndex } from '../src/suggest.js';

// toEqual ignores the order of keys, but the order of fields in an index matters.
function inOrder(index: Record<string, 1 | -1> | null) {
  return index && Object.entries(index);
}

describe('suggestIndex', () => {
  test('exact match', () => {
    expect(suggestIndex({ email: 'a' })).toEqual({ email: 1 });
    expect(suggestIndex({ email: { $eq: 'a' } })).toEqual({ email: 1 });
    expect(suggestIndex({ email: null })).toEqual({ email: 1 });
    expect(suggestIndex({ createdAt: new Date() })).toEqual({ createdAt: 1 });
    expect(suggestIndex({ address: { city: 'Delhi' } })).toEqual({ address: 1 });
  });

  test('exact matches first, then sort, then ranges', () => {
    const filter = { age: { $gt: 18 }, status: 'open' };

    expect(inOrder(suggestIndex(filter, { createdAt: -1 }))).toEqual([
      ['status', 1],
      ['createdAt', -1],
      ['age', 1],
    ]);
  });

  test('reads a sort that the driver sends as a Map', () => {
    const sort = new Map([['createdAt', -1]]);

    expect(inOrder(suggestIndex({ status: 'open' }, sort))).toEqual([
      ['status', 1],
      ['createdAt', -1],
    ]);
  });

  test('treats $in as an exact match, and two limits on one field as one range', () => {
    const filter = { age: { $gte: 18, $lt: 65 }, status: { $in: ['open', 'new'] } };

    expect(inOrder(suggestIndex(filter))).toEqual([
      ['status', 1],
      ['age', 1],
    ]);
  });

  test('names each field once', () => {
    expect(suggestIndex({ status: 'open' }, { status: -1 })).toEqual({ status: 1 });
    expect(suggestIndex({ age: { $gt: 18 } }, { age: -1 })).toEqual({ age: -1 });
  });

  test('reads simple conditions inside $and like a normal filter', () => {
    expect(suggestIndex({ $and: [{ token: 'x' }] })).toEqual({ token: 1 });

    // The range comes first here, but the exact match must still lead the index.
    const filter = { $and: [{ age: { $gt: 18 } }, { status: 'open' }] };
    expect(inOrder(suggestIndex(filter, { createdAt: -1 }))).toEqual([
      ['status', 1],
      ['createdAt', -1],
      ['age', 1],
    ]);
  });

  test('joins $and with the fields next to it, also when nested', () => {
    const filter = { age: { $gt: 18 }, $and: [{ status: 'open' }, { $and: [{ city: 'Delhi' }] }] };

    expect(inOrder(suggestIndex(filter))).toEqual([
      ['status', 1],
      ['city', 1],
      ['age', 1],
    ]);
  });

  test('names a field once when $and repeats it', () => {
    expect(suggestIndex({ $and: [{ age: { $gt: 18 } }, { age: { $lt: 65 } }] })).toEqual({
      age: 1,
    });
  });

  test('gives no advice when one condition inside $and is not simple', () => {
    expect(suggestIndex({ $and: [{ a: 1 }, { $or: [{ b: 1 }, { c: 1 }] }] })).toBeNull();
    expect(suggestIndex({ $and: [{ a: 1 }, { name: /asha/ }] })).toBeNull();
  });

  test('gives no advice when it is not sure', () => {
    expect(suggestIndex({ $or: [{ a: 1 }, { b: 1 }] })).toBeNull();
    expect(suggestIndex({ status: 'open', $or: [{ a: 1 }, { b: 1 }] })).toBeNull();
    expect(suggestIndex({ name: /asha/ })).toBeNull();
    expect(suggestIndex({ name: { $regex: 'asha' } })).toBeNull();
    expect(suggestIndex({ age: { $ne: 1 } })).toBeNull();
    expect(suggestIndex({ age: { $gt: 1, $ne: 5 } })).toBeNull();
    expect(suggestIndex({ a: 1 }, { score: { $meta: 'textScore' } })).toBeNull();
  });
});

describe('fieldNames', () => {
  test('lists the fields of a simple filter', () => {
    expect(fieldNames({ status: 'open', age: { $gt: 18 } })).toEqual(['status', 'age']);
  });

  test('reads a Map like an object', () => {
    const range = new Map([['$gt', 18]]);
    const filter = { $and: [new Map<string, unknown>([['age', range]]), { status: 'open' }] };

    expect(fieldNames(new Map([['email', 'a']]))).toEqual(['email']);
    expect(fieldNames(filter)).toEqual(['age', 'status']);
    expect(suggestIndex(filter)).toEqual({ status: 1, age: 1 });
  });

  test('does not fail for a filter that MongoDB refuses', () => {
    expect(fieldNames({ $or: { email: 'a' } })).toEqual(['$or']);
    expect(fieldNames({ $and: 'a' })).toEqual(['$and']);
    expect(fieldNames({ $nor: [null, { b: 1 }] })).toEqual(['b']);
  });

  test('looks inside $and, $or and $nor, and names each field once', () => {
    expect(fieldNames({ a: 1, $or: [{ b: 1 }, { 'c.d': 2 }, { a: 3 }] })).toEqual([
      'a',
      'b',
      'c.d',
    ]);
    expect(fieldNames({ $and: [{ a: 1 }, { $nor: [{ b: 1 }] }] })).toEqual(['a', 'b']);
  });

  test('lists an operator that has no field by its own name', () => {
    expect(fieldNames({ $where: 'this.a > 1' })).toEqual(['$where']);
  });
});
