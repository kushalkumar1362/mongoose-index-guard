import { AsyncLocalStorage } from 'node:async_hooks';
import type { Mongoose } from 'mongoose';
import type { Check } from './command.js';
import { findPlace, madeByUser } from './place.js';
import { fieldNames } from './suggest.js';

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Wrapper = (this: never, ...args: never[]) => unknown;
type Fields = Record<string, unknown>;

// All of them get the filter, and Model.find() and the others call them at once.
const QUERY_METHODS = [
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndDelete',
  'findOneAndReplace',
  'countDocuments',
  'distinct',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
];

const STACK_LINES = 25; // enough to get out of Mongoose and a plugin

/** What we remember when a query is made. */
interface Note {
  method: string;
  error: Error;
  /** Is this the command of our query, and not of another one that runs inside of it? */
  matches(check: Check): boolean;
  /** The query around it, for example when populate() makes this one. */
  outer: Note | undefined;
}

const notes = new WeakMap<object, Note>();

// Follows a query through every await, until the driver sends its command.
const running = new AsyncLocalStorage<Note | undefined>();

// Every copy of Mongoose made with new Mongoose() has the same Query class.
const tracing = new WeakMap<object, { guards: number; restore: () => void }>();

/** Starts to note where queries are made. Returns a function that stops it. */
export function traceQueries(mongoose: Mongoose): () => void {
  const key = mongoose.Query.prototype as object;
  const active = tracing.get(key) ?? { guards: 0, restore: wrapMethods(mongoose) };
  tracing.set(key, active);
  active.guards++;

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    active.guards--;
    if (active.guards > 0) return;
    active.restore();
    tracing.delete(key);
  };
}

/** Call it inside the commandStarted listener. The place is only worked out when you ask for it. */
export function placeOf(check: Check): () => string | undefined {
  const current = running.getStore();

  return () => {
    if (!current?.matches(check)) return undefined;

    let note: Note | undefined = current;
    while (note && !madeByUser(note.error.stack ?? '')) note = note.outer;
    return note && findPlace(note.error.stack ?? '', note.method);
  };
}

function wrapMethods({ Query, Aggregate, Model }: Mongoose): () => void {
  const undo = [
    ...QUERY_METHODS.map((name) =>
      replace(Query.prototype, name, (original) => {
        return function noted(this: typeof Query.prototype, ...args) {
          if (!notes.has(this)) {
            const filter = () => this.getFilter() as Fields;
            notes.set(
              this,
              takeNote(
                name,
                noted,
                matching(() => this.model, filter),
              ),
            );
          }
          return original.apply(this, args);
        } as Method;
      }),
    ),

    // Model.aggregate() calls model() at once.
    replace(Aggregate.prototype, 'model', (original) => {
      return function noted(this: typeof Aggregate.prototype, ...args) {
        if (!notes.has(this)) {
          const [model] = args as [{ collection: { collectionName: string } }];
          const filter = () =>
            (this.pipeline()[0] as { $match?: Fields } | undefined)?.$match ?? {};
          notes.set(
            this,
            takeNote(
              'aggregate',
              noted,
              matching(() => model, filter),
            ),
          );
        }
        return original.apply(this, args);
      } as Method;
    }),

    // There is no query object here, so note and run in one step.
    replace(Model, 'bulkWrite', (original) => {
      return function noted(this: typeof Model, ...args) {
        const matches = ({ collection, command }: Check) =>
          collection === this.collection.collectionName &&
          (command === 'update' || command === 'delete');
        return running.run(takeNote('bulkWrite', noted, matches), () => original.apply(this, args));
      } as Method;
    }),

    ...[Query.prototype, Aggregate.prototype].map((prototype) =>
      replace(prototype, 'exec', (original) => {
        return function (this: object, ...args) {
          return running.run(notes.get(this), () => original.apply(this, args));
        } as Method;
      }),
    ),
  ];

  return () => undo.forEach((restore) => restore());
}

// Returns a function that puts the original back, but only if nobody else changed the method after us.
function replace(target: object, name: string, wrap: (original: Method) => Method): () => void {
  const methods = target as Record<string, Method | undefined>;
  const original = methods[name];
  if (!original) return () => undefined;

  const ours = wrap(original);
  methods[name] = ours;
  return () => {
    if (methods[name] === ours) methods[name] = original;
  };
}

// The text of a stack is expensive. Node writes it only when somebody reads error.stack.
function takeNote(method: string, wrapper: Wrapper, matches: Note['matches']): Note {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  const error = new Error();
  Error.stackTraceLimit = STACK_LINES;
  Error.captureStackTrace(error, wrapper); // starts below our own function
  Error.stackTraceLimit = limit;

  return { method, error, matches, outer: running.getStore() };
}

function matching(
  model: () => { collection: { collectionName: string } } | undefined,
  filter: () => Fields,
): Note['matches'] {
  return (check) =>
    check.collection === model()?.collection.collectionName &&
    String(fieldNames(check.filter).sort()) === String(fieldNames(filter()).sort());
}
