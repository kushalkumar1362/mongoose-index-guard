import { expect, test } from 'vitest';
import { hasNothingToRead, readsWholeCollection } from '../src/plan.js';
import { plans } from './fixtures/plans.js';

test('finds a whole-collection read inside another step', () => {
  expect(readsWholeCollection(plans.findNoIndex)).toBe(true); // LIMIT, COLLSCAN
});

test('accepts a query that uses an index', () => {
  expect(readsWholeCollection(plans.findWithIndex)).toBe(false); // FETCH, IXSCAN
});

test('finds an $or with only one side indexed', () => {
  expect(readsWholeCollection(plans.orOneSideIndexed)).toBe(true); // SUBPLAN, COLLSCAN
});

test('finds a whole-collection read inside an aggregate', () => {
  expect(readsWholeCollection(plans.aggregateNoIndex)).toBe(true); // stages, $cursor, COLLSCAN
});

test('has nothing to judge when the collection does not exist', () => {
  expect(readsWholeCollection(plans.missingCollection)).toBe(false); // EOF
  expect(hasNothingToRead(plans.missingCollection)).toBe(true);
  expect(hasNothingToRead(plans.findNoIndex)).toBe(false);
});

test('ignores plans that MongoDB did not choose', () => {
  // Made by hand: a good winning plan next to a rejected one that reads everything.
  const explain = {
    queryPlanner: {
      winningPlan: { stage: 'FETCH', inputStage: { stage: 'IXSCAN' } },
      rejectedPlans: [{ stage: 'COLLSCAN' }],
    },
  };

  expect(readsWholeCollection(explain)).toBe(false);
});

test('is not fooled by a query value that looks like a plan', () => {
  // The query was: { email: 'a', note: { stage: 'COLLSCAN' } }, with an index on email.
  expect(readsWholeCollection(plans.valueLooksLikeAPlan)).toBe(false);
});

test('is not fooled by a value in the repeated aggregate command', () => {
  // Made by hand: the user's pipeline is repeated in command, next to a good plan.
  const explain = {
    queryPlanner: { winningPlan: { stage: 'FETCH', inputStage: { stage: 'IXSCAN' } } },
    command: {
      aggregate: 'users',
      pipeline: [{ $match: { email: 'a', note: { stage: 'COLLSCAN' } } }],
    },
  };

  expect(readsWholeCollection(explain)).toBe(false);
});
