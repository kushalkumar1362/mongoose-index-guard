# mongoose-index-guard

Fails your tests when a MongoDB query has no index to use, and tells you which index to add.

```
MissingIndexError: 1 query reads a whole collection:

  users.find({ email: ? })
  at src/user.service.ts:12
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

### The first run downloads MongoDB

This is about `mongodb-memory-server`, not about this package. On the first run it downloads a MongoDB program and keeps
it for later. So the first run is slow, needs the internet, and can hit the time limit of your tests. Give the
`beforeAll` that starts the server more time, for example 60 seconds.

To use a MongoDB that is already installed, and download nothing, set two environment variables before you run the tests:

| Variable                | Value                                |
| ----------------------- | ------------------------------------ |
| `MONGOMS_SYSTEM_BINARY` | The full path of `mongod`            |
| `MONGOMS_VERSION`       | Its version, from `mongod --version` |

```
# macOS and Linux
export MONGOMS_SYSTEM_BINARY=/usr/local/bin/mongod
export MONGOMS_VERSION=8.2.1

# Windows PowerShell
$env:MONGOMS_SYSTEM_BINARY = 'C:/Program Files/MongoDB/Server/8.2/bin/mongod.exe'
$env:MONGOMS_VERSION = '8.2.1'
```

Your own databases are safe: only the program is used, and every run starts a new, temporary database.

## Use

Add one setup file, and every test file that calls `mongoose.connect()` is guarded. You do not change your tests.

**Vitest** (3, 4 or 5)

```ts
// guard.setup.ts
import mongoose from 'mongoose';
import { guardAllTests } from 'mongoose-index-guard/vitest';

guardAllTests(mongoose);
```

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { setupFiles: ['./guard.setup.ts'] },
});
```

**Jest**

```js
// guard.setup.js
const mongoose = require('mongoose');
const { guardAllTests } = require('mongoose-index-guard/jest');

guardAllTests(mongoose);
```

```js
// jest.config.js
module.exports = {
  setupFilesAfterEnv: ['<rootDir>/guard.setup.js'],
};
```

With **Mongoose 9**, Jest needs [one more setting](#jest-with-mongoose-9).

Now a test fails when one of its queries has no index to use. The setup also:

- turns on `monitorCommands`, which the guard needs
- checks a bad-looking query again after the test, with all indexes of that collection built, so a missing index in the
  test database gives no false alarm
- checks the queries before your tests drop the database or disconnect, so the cleanup cannot hide a problem

To leave some collections alone, pass `ignore`: `guardAllTests(mongoose, { ignore: ['settings'] })`.

### Start in an old project

An old project can have many bad queries. You do not have to fix all of them first:

1. Add the guard and run your tests. The failed tests show your bad queries.
2. Copy the line of each query into `allow`. Now your tests pass, and every **new** bad query fails.

   ```ts
   guardAllTests(mongoose, {
     allow: [
       'tokens.find({ email: ? })', // copied from the message
       'tokens.delete({ token: ? })',
     ],
   });
   ```

3. When you have time, remove one line, add the index, and run the tests again.

The list is usually shorter than it looks: in one test file of a real project, 29 failed tests came from 8 queries.

**Good to know**

- Only `mongoose.connect()` is guarded. For `mongoose.createConnection()`, use the guard [by hand](#use-it-by-hand).
- To check a bad-looking query again, the setup builds the indexes of its collection in the test database, even when your
  schema has `autoIndex: false`.
- If test files run at the same time, give each file its own database. Otherwise one file can drop the data of another,
  and a problem can be missed.

### Use it by hand

For one test file, for another test runner, or for `createConnection()`. This example uses Vitest. For Jest, remove the
`vitest` import. Both `import` and `require` work.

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

### Jest with Mongoose 9

Start Jest with this setting. Without it, Jest blocks a part of the MongoDB driver, and
connecting ends in a timeout. Mongoose 8 does not need it.

```
NODE_OPTIONS=--experimental-vm-modules npx jest
```

In PowerShell, run `$env:NODE_OPTIONS = '--experimental-vm-modules'` first, then `npx jest`.

### TypeScript

When you use the guard by hand, install `@types/node` too. Without it, TypeScript does not accept `monitorCommands`.

## API

### `guardAllTests(mongoose, options?)`

From `mongoose-index-guard/vitest` or `mongoose-index-guard/jest`. Call it once, in a setup file. It takes the same
options as `indexGuard`.

### `indexGuard(connection, options?)`

Starts listening on a Mongoose connection. Throws if it is not connected or if `monitorCommands` is off.

| Option   | What it does                                                                           | Default |
| -------- | -------------------------------------------------------------------------------------- | ------- |
| `ignore` | Collection names to leave alone, for example small ones: `['settings']`                | none    |
| `allow`  | Known queries to leave alone, copied from the message: `['tokens.find({ email: ? })']` | none    |

An allowed query has the same collection, the same command and the same fields. The order of the fields does not matter. It is
allowed in every file, and it is not checked at all. An entry that cannot be read throws an error at the start.

### `guard.check()`

Waits for all open checks, then resolves, or rejects:

- with `MissingIndexError` if a query reads a whole collection
- with a plain `Error` if a query could not be checked

It always clears its list, so one bad test does not fail the next one.

### `guard.stop()`

Stops listening and waits for open checks. Safe to call twice.

### `MissingIndexError`

`error.problems` is a list of `{ collection, command, fields, suggestion, places }`. `suggestion` is an index such as
`{ email: 1 }`, or `null`. `places` is a list such as `['src/user.service.ts:12']`, and it is empty when the line is not
certain.

## What it checks

Every Mongoose or driver call on the connection that sends one of these commands: `find`, `count`, `distinct`,
`aggregate`, `update`, `delete` and `findAndModify`. That includes `populate`, `countDocuments`, `bulkWrite`, and
queries in a transaction.

Queries without a filter, such as `User.find()`, are skipped, because reading everything is what they ask for.

**Suggestions** are given for exact values, `$in`, ranges and sort, also inside `$and`. For anything else, such as `$or` or `$regex`,
the problem is reported without a suggestion. The schema name in the message is a guess: the model `User` becomes
`userSchema`. Check a suggestion before you add it, because every index also makes writes a little slower.

**The file and line** show where your code made the query. If the same query comes from many places, you see all of them. No
line is better than a wrong line, so there is none when it is not certain:

- for a cursor, such as `User.find().cursor()`
- for a call to the MongoDB driver, such as `User.collection.findOne()`
- when the method name is in a variable, such as `User[method]()`
- when a test puts a spy on the method, such as `jest.spyOn(User, 'find')`
- for a query that you make before connecting
- for a query that a library makes in a hook of your schema
- for a query with an `undefined` field, when you use `ignoreUndefined`

For a query that `populate` makes, you see the line of the query around it.

**Privacy:** messages have field names only, never the values of your query.

## Known limits

- A `$lookup` that reads a whole collection is not found yet.
- An aggregate that does not start with `$match` is skipped.
- A sort without an index, which happens in memory, is not reported.
- If tests run in parallel on one connection, a problem can show up in the wrong test.
- A partial index is used only when the query repeats its condition. The query is reported correctly, but the message
  does not tell you that a similar index exists.
- If your own tests listen to `commandStarted`, they also see our `explain` commands.
- To find the line, the guard wraps some methods of Mongoose while it runs, and puts them back at the end.
- If you use a custom Jest transform without source maps, the line can be wrong. The lines in your normal errors are wrong
  then too.
- `allow` only knows the names in the message. So it cannot tell `{ $or: [{ a: 1 }, { b: 1 }] }` from `{ a: 1, b: 1 }`, and
  `users.find({ $expr: ? })` allows every `$expr` on that collection. For an aggregate, only the first `$match` counts.
- If a test sends a query that MongoDB refuses on purpose, `check()` rejects, because it could not be checked.
- Set `ignoreUndefined` when you connect. The guard cannot see it when you set it for one query only.
- It is made for tests. Do not use it in production, because it sends an extra command for every query.

## Similar tools

[mongoose-lens](https://www.npmjs.com/package/mongoose-lens) reports slow queries while your app runs. Use it to watch a
running app. Use `mongoose-index-guard` to fail a test before the query gets there.

## License

[MIT](LICENSE)
