import path from 'node:path';
import { runInThisContext } from 'node:vm';
import { Mongoose, Schema, Types } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { toChecks } from '../src/command.js';
import type { CommandEvent } from '../src/command.js';
import { placeOf, traceQueries } from '../src/trace.js';
import { connect, lineOf } from './helpers.js';

const userSchema = new Schema(
  { email: String, age: Number },
  {
    statics: {
      byEmail(email: string) {
        return this.findOne({ email }); // @static
      },
    },
  },
);
userSchema.virtual('posts', { ref: 'Post', localField: '_id', foreignField: 'author' });

const askingSchema = new Schema({ email: String });
askingSchema.pre('findOne', async function () {
  await models().User.findOne({ age: 1 }); // @hook
});

const nativeSchema = new Schema({ email: String });
nativeSchema.pre('findOne', async function () {
  await models().User.collection.findOne({ age: 1 }); // another collection
  await this.model.collection.findOne({ age: 1 }); // the same collection
});

// The same filter as the query around it, but another command.
const sameFilterSchema = new Schema({ email: String });
sameFilterSchema.pre('findOne', async function () {
  await this.model.collection.updateOne(this.getFilter(), { $set: { age: 2 } });
});
sameFilterSchema.pre('aggregate', async function () {
  await this.model().collection.findOne({ email: 'x' });
});

// Exactly the same command as the one around it.
const twinSchema = new Schema({ email: String });
twinSchema.pre('findOne', async function () {
  await this.model.collection.findOne({ email: 'x' });
});
twinSchema.post('findOne', async function () {
  await this.model.collection.findOne({ email: 'x' });
});
twinSchema.pre('aggregate', async function () {
  const same = [{ $match: { email: 'x' } }];
  await this.model().collection.aggregate(same).toArray();
});
twinSchema.pre('bulkWrite', async function () {
  await this.collection.updateOne({ email: 'x' }, { $set: { email: 'x' } });
});

const nativeBulkSchema = new Schema({ email: String, age: Number });
nativeBulkSchema.pre('bulkWrite', async function () {
  await this.collection.updateMany({ age: 1 }, { $set: { age: 2 } });
  await this.collection.deleteOne({ email: 'x' });
});

const pluginSchema = new Schema({ email: String });
pluginSchema.pre('findOne', () => queryInLibrary(models().User, { age: 1 }));

const variableSchema = new Schema({ email: String });
variableSchema.pre('findOne', async function () {
  const method = ['find', 'One'].join('') as 'findOne';
  await models().User[method]({ age: 1 });
});

// Code in node_modules that waits for something before it makes a query. Its stack has no line of the user.
const queryInLibrary = runInThisContext(
  'async (model, filter) => { await null; await model.findOne(filter); }',
  { filename: path.resolve('node_modules/some-plugin/index.js') },
) as (model: unknown, filter: object) => Promise<void>;

let connection: Connection;
let stop: () => void;
let seen: { fields: string; place: () => string | undefined }[] = [];

function admin() {
  const { User } = models();
  const Admin = User.discriminators?.Admin ?? User.discriminator('Admin', new Schema({}));
  return Admin as Model<{ email: string; age: number }>;
}

function models() {
  return {
    User: connection.model('User', userSchema),
    Post: connection.model('Post', new Schema({ author: Schema.Types.ObjectId }), 'posts', {
      overwriteModels: true,
    }),
    Asking: connection.model('Asking', askingSchema),
    Native: connection.model('Native', nativeSchema),
    Variable: connection.model('Variable', variableSchema),
    SameFilter: connection.model('SameFilter', sameFilterSchema),
    NativeBulk: connection.model('NativeBulk', nativeBulkSchema),
    Twin: connection.model('Twin', twinSchema),
    Plugin: connection.model('Plugin', pluginSchema),
  };
}

// The place of every query, in the order MongoDB got them.
async function placesOf(run: () => Promise<unknown>) {
  seen = [];
  await run();
  return seen.map(({ place }) => place());
}

const mark = (name: string) => lineOf('test/trace.test.ts', name);

beforeAll(async () => {
  connection = await connect('trace');
  stop = traceQueries(connection.base);
  connection.getClient().on('commandStarted', (event: CommandEvent) => {
    for (const check of toChecks(event)) {
      seen.push({ fields: Object.keys(check.filter).join(), place: placeOf(check, event) });
    }
  });

  const user = await models().User.create({ email: 'a', age: 1 });
  await models().Post.create({ author: user._id });
});

afterAll(async () => {
  stop();
  await connection.close();
});

describe('shows the line that made the query', () => {
  test('a query with await', async () => {
    const places = await placesOf(async () => {
      await models().User.findOne({ email: 'a' }); // @await
    });

    expect(places).toEqual([mark('await')]);
  });

  test('a function that only returns the query', async () => {
    const { User } = models();
    async function repository() {
      return User.findOne({ email: 'a' }); // @returned
    }
    async function service() {
      return repository();
    }

    expect(await placesOf(service)).toEqual([mark('returned')]);
  });

  test('a class and a static method', async () => {
    class Users {
      constructor(private readonly model = models().User) {}
      get(email: string) {
        return this.model.findOne({ email }); // @class
      }
    }

    expect(await placesOf(async () => new Users().get('a'))).toEqual([mark('class')]);
    expect(await placesOf(async () => models().User.byEmail('a'))).toEqual([mark('static')]);
  });

  test('made here, run in another place', async () => {
    const query = models().User.findOne({ email: 'a' }); // @made
    const run = async () => query.exec();

    expect(await placesOf(run)).toEqual([mark('made')]);
  });

  test('update, delete, distinct, count and aggregate', async () => {
    const { User } = models();
    const places = await placesOf(async () => {
      await User.updateOne({ email: 'x' }, { age: 2 }); // @update
      await User.deleteMany({ email: 'x' }); // @delete
      await User.findOneAndUpdate({ email: 'x' }, { age: 2 }); // @findOneAndUpdate
      await User.distinct('age', { email: 'x' }); // @distinct
      await User.countDocuments({ email: 'x' }); // @count
      await User.aggregate([{ $match: { email: 'x' } }]); // @aggregate
    });

    expect(places).toEqual(
      ['update', 'delete', 'findOneAndUpdate', 'distinct', 'count', 'aggregate'].map(mark),
    );
  });

  test('find() that becomes another command', async () => {
    const { User } = models();
    const places = await placesOf(async () => {
      await User.find({ email: 'x' }).countDocuments(); // @findCount
      await User.find({ email: 'x' }).updateMany({}, { age: 2 }); // @findUpdate
      await User.exists({ email: 'x' }); // @exists
      await User.findByIdAndDelete(new Types.ObjectId()); // @byId
      await User.replaceOne({ email: 'x' }, { age: 2 }); // @replace
    });

    expect(places).toEqual(['findCount', 'findUpdate', 'exists', 'byId', 'replace'].map(mark));
  });

  test('a discriminator, which adds a field to every filter', async () => {
    const Admin = admin();
    const updateOne = { filter: { email: 'x' }, update: { age: 2 } };
    const places = await placesOf(async () => {
      await Admin.findOne({ email: 'x' }); // @admin
      await Admin.aggregate([{ $match: { email: 'x' } }]); // @adminAggregate
      await Admin.bulkWrite([{ updateOne }]); // @adminBulk
    });

    for (const { fields } of seen) expect(fields.split(',').sort()).toEqual(['__t', 'email']);
    expect(places).toEqual(['admin', 'adminAggregate', 'adminBulk'].map(mark));
  });

  test('bulkWrite with all kinds of operations', async () => {
    const filter = { email: 'x' };
    const update = { age: 2 };
    const items = [
      { insertOne: { document: { email: 'b' } } },
      { updateMany: { filter, update } },
      { replaceOne: { filter, replacement: { email: 'x', ...update } } },
      { deleteOne: { filter } },
      { deleteMany: { filter: { age: 9 } } },
    ];
    const places = await placesOf(async () => {
      await models().User.bulkWrite(items); // @bulkAll
    });

    expect(places).toEqual(Array(4).fill(mark('bulkAll')));
  });

  test('bulkWrite, once for each item', async () => {
    const places = await placesOf(async () => {
      const update = { age: 2 };
      const updateOne = { filter: { email: 'x' }, update };
      await models().User.bulkWrite([{ updateOne }, { updateOne }]); // @bulk
    });

    expect(places).toEqual([mark('bulk'), mark('bulk')]);
  });

  test('populate shows the line of the query around it', async () => {
    const places = await placesOf(async () => {
      await models().User.findOne({ email: 'a' }).populate('posts'); // @populate
    });

    expect(places).toEqual([mark('populate'), mark('populate')]);
  });

  test('a query in a hook has its own line', async () => {
    const places = await placesOf(async () => {
      await models().Asking.findOne({ email: 'a' }); // @asking
    });

    expect(places).toEqual([mark('hook'), mark('asking')]);
  });

  test('50 queries at the same time are not mixed up', async () => {
    const { User } = models();
    await placesOf(async () => {
      const queries = Array.from({ length: 50 }, (_, i) => {
        if (i % 2 === 0) return User.findOne({ email: 'a' }); // @even
        return User.findOne({ age: 1 }); // @odd
      });
      await Promise.all(queries);
    });

    expect(seen).toHaveLength(50);
    for (const { fields, place } of seen) {
      expect(place()).toBe(mark(fields === 'email' ? 'even' : 'odd'));
    }
  });

  test('does not depend on the stack trace limit, and does not change it', async () => {
    const before = Error.stackTraceLimit;
    Error.stackTraceLimit = 1;
    try {
      const places = await placesOf(async () => {
        await models().User.findOne({ email: 'a' }); // @limit
      });

      expect(places).toEqual([mark('limit')]);
      expect(Error.stackTraceLimit).toBe(1);
    } finally {
      Error.stackTraceLimit = before;
    }
  });
});

test('works when nobody may change the stack trace limit', async () => {
  Object.defineProperty(Error, 'stackTraceLimit', { writable: false });
  try {
    await expect(models().User.findOne({ email: 'a' })).resolves.toMatchObject({ email: 'a' });
  } finally {
    Object.defineProperty(Error, 'stackTraceLimit', { writable: true });
  }
});

describe('shows no line when it is not certain', () => {
  test('a cursor', async () => {
    const places = await placesOf(async () => {
      const cursor = models().User.find({ email: 'a' }).cursor();
      for await (const user of cursor) expect(user.email).toBe('a');
    });

    expect(places).toEqual([undefined]);
  });

  test('a call to the MongoDB driver', async () => {
    const places = await placesOf(() => models().User.collection.findOne({ email: 'a' }));

    expect(places).toEqual([undefined]);
  });

  test('a call to the driver in a hook does not get the line of the query around it', async () => {
    const places = await placesOf(async () => {
      await models().Native.findOne({ email: 'a' }); // @native
    });

    expect(places).toEqual([undefined, undefined, mark('native')]);
  });

  test('a call to the driver in a hook, with the same filter but another command', async () => {
    const places = await placesOf(async () => {
      await models().SameFilter.findOne({ email: 'x' }); // @sameFilter
      await models().SameFilter.aggregate([{ $match: { email: 'x' } }]); // @sameFilterAggregate
    });

    expect(places).toEqual([undefined, mark('sameFilter'), undefined, mark('sameFilterAggregate')]);
  });

  test('a call to the driver in a hook that is exactly the same', async () => {
    const { Twin } = models();
    const updateOne = { filter: { email: 'x' }, update: { email: 'x' } };

    const find = await placesOf(async () => {
      await Twin.findOne({ email: 'x' }); // @twin
    });
    const aggregate = await placesOf(async () => {
      await Twin.aggregate([{ $match: { email: 'x' } }]); // @twinAggregate
    });
    const bulk = await placesOf(async () => {
      await Twin.bulkWrite([{ updateOne }]); // @twinBulk
    });

    expect(find).toEqual([undefined, mark('twin'), undefined]);
    expect(aggregate).toEqual([undefined, mark('twinAggregate')]);
    expect(bulk).toEqual([undefined, mark('twinBulk')]);
  });

  test('a call to the driver in transform(), which runs after the query', async () => {
    const { User } = models();
    let nested: Promise<unknown> | undefined;
    const ask = (user: unknown) => {
      nested = User.collection.findOne({ email: 'b' });
      return user;
    };

    const places = await placesOf(async () => {
      await User.findOne({ email: 'a' }).transform(ask); // @transform
      await nested;
    });

    expect(places).toEqual([mark('transform'), undefined]);
  });

  test('a call to the driver in a bulkWrite hook', async () => {
    const updateOne = { filter: { email: 'x' }, update: { age: 2 } };
    const places = await placesOf(async () => {
      await models().NativeBulk.bulkWrite([{ updateOne }]); // @nativeBulk
    });

    expect(places).toEqual([undefined, undefined, mark('nativeBulk')]);
  });

  test('a query that a library makes in a hook', async () => {
    const places = await placesOf(async () => {
      await models().Plugin.findOne({ email: 'a' }); // @plugin
    });

    expect(places).toEqual([undefined, mark('plugin')]);
  });

  test('something changed how Node writes a stack trace', async () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- only put back, never called
    const before = Error.prepareStackTrace;
    await placesOf(async () => {
      Error.prepareStackTrace = (_error, frames) => frames;
      await models().User.findOne({ email: 'a' });
    });

    try {
      expect(seen.map(({ place }) => place())).toEqual([undefined]);
    } finally {
      Error.prepareStackTrace = before;
    }
  });

  test('a query in a hook without a certain line does not get the line around it', async () => {
    const places = await placesOf(async () => {
      await models().Variable.findOne({ email: 'a' }); // @variable
    });

    expect(places).toEqual([undefined, mark('variable')]);
  });

  test('an error while we compare the query does not stop anything', async () => {
    const places = await placesOf(async () => {
      const query = models().User.findOne({ email: 'a' });
      query.getFilter = () => {
        throw new Error('from a library');
      };
      await expect(query).resolves.toMatchObject({ email: 'a' });
    });

    expect(places).toEqual([undefined]);
  });

  test('the name of the method is in a variable', async () => {
    const method = ['find', 'One'].join('') as 'findOne';

    expect(await placesOf(async () => models().User[method]({ email: 'a' }))).toEqual([undefined]);
  });
});

describe('leaves Mongoose as it was', () => {
  const base = () => connection.base;
  const exec = () =>
    Object.getOwnPropertyDescriptor(base().Query.prototype, 'exec')?.value as unknown;
  const findOne = () =>
    Object.getOwnPropertyDescriptor(base().Query.prototype, 'findOne')?.value as unknown;

  beforeEach(() => stop()); // the one from beforeAll

  test('two guards: only the last stop puts the methods back', () => {
    const original = [exec(), findOne()];

    const stopFirst = traceQueries(base());
    const wrapped = [exec(), findOne()];
    const stopSecond = traceQueries(base());

    expect(wrapped).not.toEqual(original);
    expect([exec(), findOne()]).toEqual(wrapped); // not wrapped twice
    stopFirst();
    stopFirst(); // a second call changes nothing
    expect([exec(), findOne()]).toEqual(wrapped);
    stopSecond();
    expect([exec(), findOne()]).toEqual(original);
  });

  test('two copies made with new Mongoose() share their methods', () => {
    const original = exec();
    const stopFirst = traceQueries(new Mongoose());
    const stopSecond = traceQueries(new Mongoose());

    stopFirst();
    stopSecond();

    expect(exec()).toBe(original);
  });

  test('keeps the change of a library that wrapped exec after us', () => {
    const original = exec();
    const stopOurs = traceQueries(base());
    const theirs = function theirs() {};
    Object.assign(base().Query.prototype, { exec: theirs });

    stopOurs();

    expect(exec()).toBe(theirs);
    Object.assign(base().Query.prototype, { exec: original });
  });
});
