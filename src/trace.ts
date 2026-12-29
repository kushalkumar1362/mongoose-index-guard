import { AsyncLocalStorage } from 'node:async_hooks';
import type { Mongoose } from 'mongoose';
import type { Check } from './command.js';
import { toObject } from './fields.js';
import { findPlace, madeByMongoose } from './place.js';
import { fieldNames } from './suggest.js';

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Wrapper = (this: never, ...args: never[]) => unknown;
type HasCollection = { collection: { collectionName: string } };

// The methods of a query, and the command that MongoDB gets from them.
// All of them get the filter, and Model.find() and the others call them at once.
const COMMANDS: Record<string, string> = {
  find: 'find',
  findOne: 'find',
  findOneAndUpdate: 'findAndModify',
  findOneAndDelete: 'findAndModify',
  findOneAndReplace: 'findAndModify',
  countDocuments: 'aggregate',
  distinct: 'distinct',
  updateOne: 'update',
  updateMany: 'update',
  replaceOne: 'update',
  deleteOne: 'delete',
  deleteMany: 'delete',
};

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

interface State {
  notes: WeakMap<object, Note>;
  /** Follows a query through every await, until the driver sends its command. */
  running: AsyncLocalStorage<Note | undefined>;
  /** Every copy of Mongoose made with new Mongoose() has the same Query class. */
  tracing: WeakMap<object, { guards: number; restore: () => void }>;
}

// With import and require, this file can run twice in one process. Both must share one state.
const STATE = Symbol.for('mongoose-index-guard.trace.1');
const { notes, running, tracing } = ((globalThis as { [STATE]?: State })[STATE] ??= {
  notes: new WeakMap(),
  running: new AsyncLocalStorage(),
  tracing: new WeakMap(),
});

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
    try {
      if (!current?.matches(check)) return undefined;

      let note: Note | undefined = current;
      while (note && madeByMongoose(note.error.stack ?? '')) note = note.outer;
      return note && findPlace(note.error.stack ?? '', note.method);
    } catch {
      return undefined; // for example when a library changed how stack traces are written
    }
  };
}

function wrapMethods({ Query, Aggregate, Model, Schema }: Mongoose): () => void {
  // Mongoose runs all hooks with this object. If a later version has none, there is nothing to wrap.
  const hooks = (new Schema() as unknown as { s?: { hooks?: object } }).s?.hooks ?? {};

  const undo = [
    ...Object.keys(COMMANDS).map((name) =>
      replace(Query.prototype, name, (original) => {
        return function noted(this: typeof Query.prototype & { op: string }, ...args) {
          if (!notes.has(this)) {
            // Ask the query late: find().countDocuments() is another command than find().
            const matches = (check: Check) =>
              isCommandOf(check, this.model, COMMANDS[this.op], this.getFilter());
            notes.set(this, takeNote(name, noted, matches));
          }
          return original.apply(this, args);
        } as Method;
      }),
    ),

    // Model.aggregate() calls model() at once.
    replace(Aggregate.prototype, 'model', (original) => {
      return function noted(this: typeof Aggregate.prototype, ...args) {
        if (!notes.has(this)) {
          const [model] = args as [HasCollection];
          const matches = (check: Check) => {
            const { $match } = toObject(this.pipeline()[0]);
            return isCommandOf(check, model, 'aggregate', $match);
          };
          notes.set(this, takeNote('aggregate', noted, matches));
        }
        return original.apply(this, args);
      } as Method;
    }),

    // There is no query object here, so note and run in one step.
    replace(Model, 'bulkWrite', (original) => {
      return function noted(this: typeof Model, ...args) {
        const [items] = args as [Record<string, { filter?: unknown }>[]];
        const matches = (check: Check) =>
          items
            .flatMap((item) => Object.entries(item))
            .some(([name, { filter }]) => isCommandOf(check, this, COMMANDS[name], filter));
        return running.run(takeNote('bulkWrite', noted, matches), () => original.apply(this, args));
      } as Method;
    }),

    // A hook can send exactly the same command as our query. So no command of a hook is ours.
    ...['execPre', 'execPost'].map((name) =>
      replace(Object.getPrototypeOf(hooks) as object, name, (original) => {
        return function (this: unknown, ...args) {
          const note = running.getStore();
          const inHook = note && { ...note, matches: () => false };
          return running.run(inHook, () => original.apply(this, args));
        };
      }),
    ),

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
  setStackLines(0);
  const error = new Error();
  setStackLines(STACK_LINES);
  Error.captureStackTrace(error, wrapper); // starts below our own function
  setStackLines(limit);

  return { method, error, matches, outer: running.getStore() };
}

// Some projects make Error read-only. Then "=" throws, but Reflect.set() only returns false.
function setStackLines(lines: number): void {
  Reflect.set(Error, 'stackTraceLimit', lines);
}

// Other code can send its own command while our query runs. It must not get the line of our query.
function isCommandOf(
  check: Check,
  model: HasCollection,
  command: string | undefined,
  filter: unknown,
): boolean {
  return (
    check.collection === model.collection.collectionName &&
    check.command === command &&
    String(fieldNames(check.filter).sort()) === String(fieldNames(filter).sort())
  );
}
