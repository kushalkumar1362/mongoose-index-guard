# mongoose-index-guard

Fails your tests when a MongoDB query has no index to use, and tells you which index to add.

```
MissingIndexError: 1 query reads a whole collection:

  users.find({ email: ? })
  Add this index: userSchema.index({ email: 1 })
```

## Why

A query without an index feels fast on a laptop with 50 records and gets slow with real data. Usually nobody
notices until users complain. This package finds the problem while your tests run.

It asks MongoDB for the plan of each query and looks for a step that reads the whole collection. It does not
measure time, so it works with tiny test data and gives the same result every run.

## Install

```
npm install --save-dev mongoose-index-guard
```

You need Node 22 or newer, Mongoose 8 or 9, and tests that use a real MongoDB (tested with 8.0 and 9.0), for
example with
[mongodb-memory-server](https://github.com/typegoose/mongodb-memory-server).

## Use

This example uses Vitest. For Jest, see [Jest](#jest) below.

```ts
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { indexGuard, type IndexGuard } from 'mongoose-index-guard';
import { afterAll, afterEach, beforeAll, test } from 'vitest';
import { User } from './user.js';

let server: MongoMemoryServer;
let guard: IndexGuard;

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri(), { monitorCommands: true }); // the guard needs this
  await Promise.all(Object.values(mongoose.models).map((model) => model.init())); // indexes are ready
  guard = indexGuard(mongoose.connection);
}, 60_000); // the first run downloads MongoDB

afterEach(async () => {
  try {
    await guard.check(); // before the cleanup
  } finally {
    await User.deleteMany();
  }
});

afterAll(async () => {
  await guard.stop();
  await mongoose.disconnect();
  await server.stop();
});

test('finds a user by email', async () => {
  await User.findOne({ email: 'asha@example.com' }); // fails if email has no index
});
```

Three things matter:

1. **Turn on `monitorCommands`.** Without it the driver does not report queries. `indexGuard()` throws if it is
   off.
2. **Wait for `model.init()`.** While an index is still being built, a good query can look bad.
3. **Call `check()` before the cleanup, and clean up with `deleteMany()`.** Dropping a collection or the database
   also drops its indexes, and it can hide a problem.

### Jest

Remove the `vitest` import from the example. Both `import` and `require` work.

With **Mongoose 9**, start Jest with this setting. Without it, Jest blocks a part of the MongoDB driver, and
connecting ends in a timeout. Mongoose 8 does not need it.

```
NODE_OPTIONS=--experimental-vm-modules npx jest
```

In PowerShell, run `$env:NODE_OPTIONS = '--experimental-vm-modules'` first, then `npx jest`.

### TypeScript

Install `@types/node` too. Without it, TypeScript does not accept `monitorCommands`.

## API

### `indexGuard(connection, options?)`

Starts listening on a Mongoose connection. Throws if it is not connected or if `monitorCommands` is off.

| Option   | What it does                                                            | Default |
| -------- | ----------------------------------------------------------------------- | ------- |
| `ignore` | Collection names to leave alone, for example small ones: `['settings']` | none    |

### `guard.check()`

Waits for all open checks, then resolves, or rejects:

- with `MissingIndexError` if a query reads a whole collection
- with a plain `Error` if a query could not be checked

It always clears its list, so one bad test does not fail the next one.

### `guard.stop()`

Stops listening and waits for open checks. Safe to call twice.

### `MissingIndexError`

`error.problems` is a list of `{ collection, command, fields, suggestion }`. `suggestion` is an index such as
`{ email: 1 }`, or `null`.

## What it checks

Every Mongoose or driver call on the connection that sends one of these commands: `find`, `count`, `distinct`,
`aggregate`, `update`, `delete` and `findAndModify`. That includes `populate`, `countDocuments`, `bulkWrite`, and
queries in a transaction.

Queries without a filter, such as `User.find()`, are skipped, because reading everything is what they ask for.

**Suggestions** are given for exact values, `$in`, ranges and sort, also inside `$and`. For anything else, such as `$or` or `$regex`,
the problem is reported without a suggestion. The schema name in the message is a guess: the model `User` becomes
`userSchema`. Check a suggestion before you add it, because every index also makes writes a little slower.

**Privacy:** messages have field names only, never the values of your query.

## Known limits

- A `$lookup` that reads a whole collection is not found yet.
- An aggregate that does not start with `$match` is skipped.
- A sort without an index, which happens in memory, is not reported.
- If tests run in parallel on one connection, a problem can show up in the wrong test.
- A partial index is used only when the query repeats its condition. The query is reported correctly, but the message
  does not tell you that a similar index exists.
- If your own tests listen to `commandStarted`, they also see our `explain` commands.
- If a test sends a query that MongoDB refuses on purpose, `check()` rejects, because it could not be checked.
- It is made for tests. Do not use it in production, because it sends an extra command for every query.

## Similar tools

[mongoose-lens](https://www.npmjs.com/package/mongoose-lens) reports slow queries while your app runs. Use it to watch a
running app. Use `mongoose-index-guard` to fail a test before the query gets there.

## License

[MIT](LICENSE)
