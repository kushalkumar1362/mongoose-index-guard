# Design: mongoose-index-guard

Status: approved on 25 December 2026. Versions 0.1.0 and 0.2.0 were published on 26 December 2026.

## 1. Why

A query without an index feels fast on a laptop with 50 records and gets slow with real data. Usually
nobody notices until users complain. This package finds the problem while the tests run.

**For:** developers who use Mongoose and have tests that talk to a real MongoDB, for example with
`mongodb-memory-server`.

**Goals**

- Working in five minutes from the README.
- A message that says what is wrong and what to add.
- Few false alarms. A tool that cries wolf gets removed.

**Not goals:** running in production, a dashboard, adding indexes automatically, or replacing MongoDB's
own performance tools.

## 2. How it is used

In every test file, with one setup file:

```ts
import mongoose from 'mongoose';
import { guardAllTests } from 'mongoose-index-guard/vitest'; // or /jest

guardAllTests(mongoose, {
  ignore: ['settings'], // a whole collection
  allow: ['tokens.find({ email: ? })'], // one known query, copied from the message
});
```

Or by hand, in one test file:

```ts
import { indexGuard } from 'mongoose-index-guard';

await mongoose.connect(uri, { monitorCommands: true });
await Promise.all(Object.values(mongoose.models).map((model) => model.init())); // indexes are ready
const guard = indexGuard(mongoose.connection, { ignore: ['settings'] });

afterEach(() => guard.check()); // must run before the test data is cleaned up
afterAll(() => guard.stop());
```

```
1 query reads a whole collection:

  users.find({ email: ? })
  at src/user.service.ts:12
  Add this index: userSchema.index({ email: 1 })
```

### Public API

| Name                                | What it does                                                               |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `indexGuard(connection, options?)`  | Starts listening. Throws if not connected or if `monitorCommands` is off.  |
| `options.ignore`                    | Collection names to leave alone. Default: none.                            |
| `options.allow`                     | Known queries to leave alone, copied from the message. Default: none.      |
| `guard.check()`                     | Waits for open checks. Rejects with `MissingIndexError`, or resolves.      |
| `guard.stop()`                      | Stops listening. Safe to call twice.                                       |
| `MissingIndexError`                 | Has `problems`: collection, command, field names, suggestion, places.      |
| `guardAllTests(mongoose, options?)` | From `/vitest` or `/jest`. Guards `mongoose.connect()` in every test file. |

`check()` always clears its list, so one bad test does not fail the next one.

## 3. How it works

```
Mongoose query -> driver event -> filter -> explain -> judge -> suggest -> check() throws
```

1. **Listen** to `commandStarted` on `connection.getClient()`.
2. **Filter.** Keep `find`, `count`, `distinct`, `aggregate`, `update`, `delete` and `findAndModify`. Skip
   ignored collections, allowed queries, and queries with an empty filter, because reading everything is what they ask for.
3. **Explain** at once, without waiting for `check()`. Copy the command, remove the session fields, and
   run `explain` with `queryPlanner`. That plans the query and does not run it.
4. **Judge.** Search the whole winning plan. A `COLLSCAN` step is a problem. Skip `rejectedPlans`,
   and skip `command`, `parsedQuery` and `filter`, because they repeat the user's query.
5. **Suggest** an index: exact matches first, then sort fields, then ranges.
6. **Report** each different problem once, with all the places that made it.

### The file and line

`src/trace.ts` wraps the query methods of Mongoose while a guard runs. The last `stop()` puts them back. The ES module and the
CommonJS build share one state, because a project can load both.

1. When a query is **made**, save the stack trace. The user's line is always in it then.
2. When it **runs**, carry this note through every `await` with `AsyncLocalStorage`.
3. While a **hook** runs, no command belongs to the query around it. A hook can call the driver with exactly the same command.
4. When the driver **sends** the command, compare the collection, the command and the field names with the note. This finds
   other code that sends its own command. A query sends its command only once, so the same command again is from other code,
   for example from `transform()`.
5. Only for a query that is reported, `src/place.ts` finds the first line that is not in a library. It opens the file and looks
   if the name of the called method is really at that line and column. If anything does not match, there is no line.

A query that Mongoose makes itself, for example for `populate`, gets the place of the query around it. This is only so when
nothing but Mongoose was running. A query of another library in a hook gets no line.

### The setup file

`addGuard()` in `src/setup.ts` changes three methods of Mongoose's default connection, and puts them back at the end:

| Moment           | What the setup does                                               |
| ---------------- | ----------------------------------------------------------------- |
| `openUri()`      | Turn on `monitorCommands`, connect, start the guard               |
| `dropDatabase()` | Finish open checks and keep any error, then drop                  |
| `close()`        | Finish open checks and keep any error, stop the guard, then close |
| `afterEach`      | Check, and throw the kept errors                                  |
| `afterAll`       | The same check, stop the guard, put the original methods back     |

In a test database, indexes are often missing: `autoIndex` is off, the database was dropped, or Mongoose is still
building. So the setup judges a query in two steps:

1. During the test, only `explain` the query. A plan with an index is fine.
2. If the plan is `COLLSCAN` or `EOF`, wait for `check()`. Then build the indexes of that one collection and `explain`
   again. Report the query only if it still reads the whole collection. If an index could not be built, say "could not
   check".

### Files

| File             | Job                                                    | Needs MongoDB to test |
| ---------------- | ------------------------------------------------------ | --------------------- |
| `src/index.ts`   | Public exports only                                    | no                    |
| `src/guard.ts`   | Listen, keep track of open checks, `check()`, `stop()` | yes                   |
| `src/command.ts` | Event to clean commands: filter, split, strip          | no                    |
| `src/plan.ts`    | Find a whole-collection read in a plan                 | no                    |
| `src/suggest.ts` | Filter and sort to an index, or `null`                 | no                    |
| `src/message.ts` | Problems to readable text                              | no                    |
| `src/allow.ts`   | Read the `allow` list, and find a query in it          | no                    |
| `src/trace.ts`   | Note where Mongoose makes a query, and carry the note  | yes                   |
| `src/place.ts`   | The text of a stack trace to `file:line`, or nothing   | no                    |
| `src/setup.ts`   | All the logic of the setup file                        | yes                   |
| `src/vitest.ts`  | `guardAllTests()` with the hooks of Vitest             | yes                   |
| `src/jest.ts`    | `guardAllTests()` with the hooks of Jest               | yes                   |

### Index suggestions

- Supported: plain values, `$eq`, `$in`, `$gt`, `$gte`, `$lt`, `$lte`, and sort, also inside `$and`.
- Everything else, such as `$or`, `$regex` and `$where`: report the problem with no suggestion. No advice is
  better than wrong advice.
- Example: `find({ status: 'open', age: { $gt: 18 } }).sort({ createdAt: -1 })` gives
  `{ status: 1, createdAt: -1, age: 1 }`.

## 4. Tested facts

Tried on 25 December 2026 with a throwaway script: MongoDB 8.2.1, Mongoose 9.13.6, Node 24.8.

| Query                                    | Command sent    | Steps in the plan                 |
| ---------------------------------------- | --------------- | --------------------------------- |
| `findOne`, no index                      | `find`          | `LIMIT, COLLSCAN`                 |
| `find`, with index                       | `find`          | `FETCH, IXSCAN`                   |
| `findById`                               | `find`          | `EXPRESS_IXSCAN`                  |
| `find()` with no filter                  | `find`          | `COLLSCAN`, so it must be skipped |
| `countDocuments`, no index               | `aggregate`     | `GROUP, COLLSCAN`                 |
| `distinct`, no index                     | `distinct`      | `COLLSCAN`                        |
| `updateOne`, no index                    | `update`        | `UPDATE, COLLSCAN`                |
| `deleteOne`, no index                    | `delete`        | `DELETE, COLLSCAN`                |
| `findOneAndUpdate`, no index             | `findAndModify` | `UPDATE, COLLSCAN`                |
| `$or` with only one side indexed         | `find`          | `SUBPLAN, COLLSCAN`               |
| `populate`                               | a second `find` | `EXPRESS_IXSCAN`                  |
| `$lookup`, joined field has no index     | `aggregate`     | `EQ_LOOKUP, FETCH, IXSCAN`        |
| collection does not exist or was dropped | `find`          | `EOF`                             |

What this taught us:

1. **`bulkWrite` cannot be explained as one command:** "explained write batches must be of size 1". Split
   `updates` and `deletes`, and explain each item alone.
2. **`$lookup` hides its problem** in MongoDB 8. There is no `COLLSCAN`. The plan has `EQ_LOOKUP` with
   `strategy: "HashJoin"`, which means the other collection is read in full. MongoDB 9.0 is different, see
   "How a `$lookup` looks in the plan" below.
3. **Cleanup can hide a problem.** After the collection is dropped, the plan is only `EOF`. That is why the
   explain starts at once and `check()` must run before cleanup.
4. **Our own `explain` also causes an event**, named `explain`. The list of allowed commands skips it.
5. `connection.getClient().options.monitorCommands` tells if the setting is on.

6. Mongoose 8.24.15 and 9.13.6 send the same commands and get the same plans. The Mongoose 8 run used a pool
   with one connection.
7. Queries in a transaction and on a time series collection can be explained.
8. Only session fields must be removed. `writeConcern`, `readConcern` and `maxTimeMS` can stay.
9. `$out` and `$merge` can be explained, and the explain plans them without running them.
10. If the connection closes too early, `explain` fails with a driver error that has no `codeName`.
11. `explain` repeats the user's query in `command`, `parsedQuery` and `filter`. A query value such as
    `{ stage: 'COLLSCAN' }` would look like a plan step there.

12. All tests also pass on MongoDB 8.0.40 and 9.0.9, with Mongoose 8 and 9 (26 December 2026).
13. Jest without ES modules cannot load a package that has only ES modules, so we also build CommonJS.
14. Mongoose 9 in Jest needs `NODE_OPTIONS=--experimental-vm-modules`, because MongoDB driver 7 uses
    `import('os')`. Without it, connecting ends in a timeout, also without our package. Mongoose 8 is fine.
15. Vitest runs the user's `afterEach` and `afterAll` before the ones of a setup file. Jest runs the setup file's first, but
    an `afterEach` inside a `describe` still runs before them. So cleanup can always come before our check.
16. `mongoose.connect()` calls `connection.openUri()`, and `mongoose.disconnect()` calls `connection.close()`, in Mongoose
    8 and 9. Changing the connection also catches `import { connect } from 'mongoose'`.
17. If two `connect()` calls start together, the second one returns before the connection is ready.
18. The setup works with Vitest 3.2.7, 4.1.12 and 5.1.2, and Jest 30.5.2.
19. Test files that share one database at the same time can drop each other's collections. The plan is then `EOF`, and a
    problem is missed.
20. `explain` of `findAndModify` fails with `NamespaceNotFound` when the database does not exist. If only the collection
    is missing, the plan is `EOF`, as for other commands.

### Trial on a real project

On 26 December 2026 the package ran inside the tests of
[LibreChat](https://github.com/LibreChat-AI/LibreChat) (`packages/data-schemas`, commit 9470709, Mongoose 9, Jest).

- 171 test files with a real MongoDB. The guard saw 4,056 tests.
- It reported 1,693 problems. 1,401 were in files that turn index building off (`autoIndex: false`), so the indexes
  were missing only in the test. Most of the rest were queries written only for the tests.
- Checked again in a clean database with all indexes built: `presets` by `user`, and `tokens` by `token`, read the
  whole collection in application code. The suggested index fixed the token query.
- `dropDatabase()` before each test removes the indexes and gives false alarms. The README warns about it.
- The token query got no suggestion at first, because its simple conditions were inside `$and`. This is fixed.
- Tests that count driver events also see our `explain` commands.

### Trial of the setup file

On 26 December 2026 `guardAllTests()` ran in the same LibreChat tests, next to a setup file written by hand for 0.1.0.
55 test files did not load, also without the guard, because Jest could not load one of their ES modules.

- 7,164 tests. Both setups reported the same 381 tests with a missing index.
- 9 tests were reported only by the setup written by hand. All 9 were false alarms: an index was still being built, was
  removed by the test, or was missing after a drop.
- The first version built the indexes of all 86 models after each drop. A test then took about 2.5 s instead of 0.6 s.
  With the final version, a file with 85 tests took 27 s, and 17 s without the guard.
- Tests that count driver events still fail, because they also see our `explain` commands. The README says so.
- On a busy PC, `mongodb-memory-server` sometimes could not start in 10 seconds. That also happened in our own tests.

### The file and line

Tried on 27 December 2026: 50 ways to write a query (111 queries), Mongoose 8.24.15 and 9.13.6, Vitest 3.2.7, 4.1.12 and 5.1.2,
and Jest 30.5.2 with Babel, ts-jest and SWC, with and without coverage.

- The stack trace when the driver **sends** the command is not usable. For `return User.findOne()` in an async function it
  shows the caller. LibreChat has at least 64 such lines.
- The stack trace when the query is **made** gave no wrong line in all 18 setups. 101 or 102 of the 111 queries got a line.
- No line: cursors, calls to the driver, a method name in a variable, and `save()`. Queries made before connecting have none
  either, because the guard starts after connecting.
- A function that only waits for the query is `at async getUser` in the stack. Jest and some versions of Vite leave out the word
  `async`. But these lines always come after `processTicksAndRejections`, so the code stops there.
- A Jest transform without source maps gave 1 wrong line of 111. Normal errors have wrong lines there too.

### Trial of 0.3.0

On 27 to 29 December 2026 in the same LibreChat tests, with our setup file and config outside of LibreChat.

- All 279 test files, 9500 tests: 9497 have the same result and the same queries as 0.2.0. The other 3 only ran out of time on a
  slow PC, 2 of them with 0.2.0.
- The messages show 140 different lines, and every one has a call on it. The queries without a line that we looked up were calls
  to the driver, or the test had a spy on the method (`jest.spyOn(User, 'aggregate')`).
- `token.spec.ts` took 16.1 s with 0.2.0 and with 0.3.0 (median, run in turns), and 9.1 s without a guard.
- A test with only bad queries was 38% slower at first, because every bad query opened the source file again. Now each file is
  read once, and this worst case is 11 to 15% slower than 0.2.0.
- 29 of the 59 tests in `token.spec.ts` failed because of 8 queries. With these 8 lines in `allow` all tests passed. Without one
  of them, only its 6 tests failed.
- After the fixes of the second review, all files ran again. The numbers are the same: 998 reported queries, 566 with a line.

### How a `$lookup` looks in the plan

Tried on 2 January 2027 with MongoDB 8.0.40, 8.2.1 and 9.0.9. Mongoose 8.24.15 and 9.13.6 gave the same results. The truth is
`collectionScans` in `executionStats`, which runs the query.

- **A bug in 0.3.0 with MongoDB 9.0.** There, `EQ_LOOKUP` has two `inputStages`: first our collection, then the other one. A bad
  `$lookup` has a `COLLSCAN` in the second. The guard reports it for the wrong collection, suggests an index that is already
  there, and `ignore` with the other collection does not help. With `autoIndex: false` the setup file also reports a good
  `$lookup`, because it builds only the indexes of our collection.
- `HashJoin` and `NestedLoopJoin` read the whole collection. `IndexedLoopJoin` uses an index. `NonExistentForeignCollection` says
  nothing. An empty collection, and one with 20 documents, give the same answer. With 10,500 documents `HashJoin` becomes
  `NestedLoopJoin`, which reads the whole collection again for each document.
- **Often there is no strategy.** With `$unwind` after the `$lookup`, with its own pipeline, or after `$addFields`, the plan only
  repeats the `$lookup`. A good one and a bad one look the same.
- So we do not read the strategy. We always ask for the plan of the query that the `$lookup` makes: a search in the other
  collection, with the made-up value `1`. Four things gave false alarms, and each has an answer:
  - MongoDB moves a later `$match` into the `$lookup`. So take the `$lookup` from the plan, not from the command.
  - A partial index with a condition on the joined field depends on the value. So say nothing.
  - MongoDB 9.0 prints an own `$sort` in a form that it cannot read back (`Location17312`). Asking with the user's own `$lookup`
    instead gave a false alarm. So say nothing.
  - With `let`, one made-up value does not fit every query. So say nothing.
- With these rules: 15 kinds of indexes, 28 forms of `$lookup`, 6 kinds of values and 3 settings of MongoDB's engine gave no false
  alarm on any version (2,445 `$lookup`s for each setting). With ordinary indexes, without `let` and with the normal
  engine setting, no bad one was missed in MongoDB 8. In 9.0, only the ones with an own `$sort` and `$limit`, or an own `$sort` and a later `$match`, were missed.
- A sparse, wildcard or collated index on the joined field can also hide a bad `$lookup`: our question can use the index, and the
  real `$lookup` sometimes cannot.
- An aggregate that does not start with `$match` can be explained like any other.
- Not tried in detail: `$graphLookup`, and a `$lookup` inside of `$facet`, `$unionWith` or another `$lookup`.
- `toBSON()` runs twice with a guard: once for our copy, and once when the driver sends the query. If it gives another value each
  time, MongoDB gets the second value. The driver tells us about the command before it writes it, so we cannot avoid this.

## 5. What can go wrong

| Case                                  | What we do                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| `monitorCommands` is off              | Throw at the start and show the line to add                                   |
| Indexes are still being built         | README shows `Model.init()` first                                             |
| `explain` fails                       | `check()` rejects with "could not check", never a silent pass                 |
| Plan is only `EOF`                    | Nothing to judge, so skip. README explains the cleanup order                  |
| A plan with steps we do not know      | Only `COLLSCAN` counts. Tests on several versions catch changes               |
| Tests run in parallel on a connection | A problem may show in the wrong test. README says so                          |
| `stop()` while checks are open        | Wait for them, so no work is left after the tests                             |
| Private data in a query               | Messages and errors have field names only                                     |
| An index cannot be built              | "Could not check", with the model name and MongoDB's short code, not its text |
| Setup in Jest's `setupFiles`          | Throw and say to use `setupFilesAfterEnv`                                     |
| The line of a query is not certain    | Show no line. No line is better than a wrong line                             |
| Another library also wraps Mongoose   | `stop()` puts a method back only if it is still ours                          |
| The user's objects are not plain      | Check a copy, written like the driver writes it. It also cannot change later  |
| Our listener has an error             | "Could not check". It must never throw, because that stops the user's query   |
| Nobody may change `Error`             | Make the note with the user's own stack trace limit, and never throw          |
| An `allow` entry cannot be read       | Throw at the start, with its position. Never repeat it, it can hold a value   |

## 6. Decisions

| Decision                                 | Why                                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| Listen to the driver                     | Sees every real query, also `populate`. Plugin hooks need one hook per method |
| Not MongoDB's profiler                   | Needs database settings and cannot point to a test                            |
| Judge the plan, not the time             | Time is meaningless with tiny test data. The plan is the same every run       |
| Fail the test, not only warn             | Warnings get ignored                                                          |
| Work with any test runner                | `check()` just rejects, so by hand it works in Vitest, Jest and `node:test`   |
| Mongoose first, plain driver maybe later | The suggestion can be a line the developer pastes into the schema             |
| Ship ES modules and CommonJS             | Many Jest projects use `require` and cannot load ES modules                   |
| A setup function, not only a config line | Options are easy to pass, and the user gives us their own copy of Mongoose    |
| One import path for each test runner     | Vitest has no global hooks, and Jest users do not have `vitest` installed     |
| Build indexes only for a doubtful query  | With 86 models, building all of them made a test about 4 times slower         |
| The setup guards only `connect()`        | Almost all tests use it. For `createConnection()` there is `indexGuard()`     |
| Note the place when a query is made      | Later the stack shows who waits for the query, not who made it                |
| `allow` takes the text of the message    | Easy to copy, and it works for every query, also when the line is not known   |
| Not a comment above the query            | It needs the line, and puts words for a test tool into the application        |
| Not a file that a command writes         | Test files run at the same time and would all write to it. Maybe later        |
| Release from GitHub Actions              | No npm token is stored, and npm shows which commit the package comes from     |
| A `$lookup` has its own name            | `users.$lookup({ email: ? })` names the collection that is read, and `allow` takes it |
| No strategy, always ask                  | The plan often has none. One question works for every `$lookup` and version    |
| Build and publish in different jobs      | Code from other packages never runs with the right to publish                 |
| TypeScript 6.0, not 7.1                  | `typescript-eslint` 8.77 supports only versions below 6.1                     |

**Similar tools** (npm search, 26 December 2026; check again before publishing):

- `mongoose-lens` (first published in May 2026) reports slow queries while an app runs, and suggests an index. It
  explains a query only when it is slower than a time limit, 200 ms by default. With tiny test data, bad queries stay
  under such a limit. Our job is different: fail the test, whatever the time.
- `mongoose-query-logger` shows warnings only and was last published in 2020.
- The name `mongoose-index-guard` is free.

## 7. Tools

Latest versions on 25 December 2026. Check again at the start.

- Node 22 and 24 for development (24.11 or newer, `tsdown` needs it), pnpm, TypeScript 6.0, strict mode.
- Vitest 5.1 and `mongodb-memory-server` 12.1.
- `tsdown` 0.23 to build. ES modules and CommonJS, both with types.
- Mongoose as peer dependency: `^8 || ^9`. Keep 8 only if its tests pass.
- ESLint, Prettier, husky, commitlint, and GitHub Actions.
- MIT license, with a `LICENSE` file.

## 8. Testing

- Unit tests for `command`, `plan`, `suggest` and `message`, using real plans saved from MongoDB.
- Tests with a real MongoDB for `guard`: every row in section 4 and every row in section 5.
- The built package: load it by name with `require` and `import`, because the other tests use `src`. Also run two small
  projects in `test/runners` with the real Vitest and Jest, and check the line in the message.
- No false alarms: a group of queries with good indexes must all pass.
- GitHub Actions: Node 22 and 24, Mongoose 8 and 9, and the two newest major MongoDB versions.
- Before each release: `npm pack`, install the file in an empty project, and follow the README.

## 9. Releases

### 0.1.0: useful and small

- `indexGuard`, `ignore`, `check`, `stop`, `MissingIndexError`.
- All seven commands, with `bulkWrite` split into single items.
- Index suggestions for simple queries.
- README with the problem, a short recording, setup, options and known limits.

Build order, each step with tests and working on its own:

1. Project setup: TypeScript, Vitest, a temporary MongoDB, checks.
2. `find` without an index makes `check()` fail.
3. The errors and edge cases from section 5.
4. Index suggestions and the final message.
5. The other commands, `bulkWrite` and `ignore`.
6. README, GitHub Actions, trial install, publish.

**Done when** all tests pass, a trial install works from the README, and it has been tried on one real
Mongoose project, with a note of what it found.

### 0.2.0: easier setup

In this order:

- A ready-made setup for Jest and Vitest that adds the guard to every test file. It turns on `monitorCommands`, and
  missing indexes in the test database give no false alarms, also after `dropDatabase()`. Trying 0.1.0 in LibreChat showed that writing this by
  hand is hard and easy to get wrong.
- README: say clearly that `mongodb-memory-server` downloads MongoDB on the first run, and how to use an installed one.

### 0.3.0: safer releases, easier to adopt

In this order:

- Release by pushing a tag. GitHub Actions checks that the tag, `package.json` and the changelog have the same
  version, runs all checks, waits for the maintainer's approval, publishes to npm with trusted publishing (no stored
  token), and creates the GitHub release from `CHANGELOG.md`.
- Show the file and line that ran the query. No line is better than a wrong line.
- Allow one known query, not only a whole collection. A project with many old problems can then start to use the guard
  and fix them one by one.

### 0.3.1: the right collection with MongoDB 9.0

- A `$lookup` in MongoDB 9.0 gives no report for the wrong collection any more. It is still not found, as in MongoDB 8.

### 0.4.0: no wrong advice, fewer blind spots

In this order:

- No false alarm from the user's own text in a plan: `transformBy`, and every step of an aggregate after the first.
- No index suggestion when something else decides which index is used: a `hint`, a `collation`, or `sort({ $natural: 1 })`. The same
  for a regular expression inside of `$in`.
- The copy of a command keeps the type of every number: `Long`, `Double` and `Int32`.
- Strange names: a space before a collection name, a new line in a field name, a field called `__proto__`, `2fa` or `2024`.
- Find a `$lookup` that reads a whole collection, also in an aggregate that does not start with `$match`. The message:

  ```
  users.$lookup({ email: ? })
  in orders.aggregate({ status: ? })
  at src/report.ts:12
  Add this index: userSchema.index({ email: 1 })
  ```

  `allow` takes the first line. An `allow` line for the aggregate leaves the whole aggregate alone, as before. `ignore` works with
  both collections.
- Easier to trust and to help with: badges, a form for bug reports, and a short `CONTRIBUTING.md`.

Known limits that stay: `let`, `$graphLookup`, a `$lookup` inside of `$facet`, `$unionWith` or another `$lookup`, and a
`toBSON()` that gives another value each time.

### 0.5.0: better advice

- Say when a partial index exists but the query does not repeat its condition.
- Warn when a sort has no index and happens in memory.
- Say when an existing index could be extended, instead of adding one more.

### 1.0.0: stable

- The API has not changed for two releases, and it works in at least two real projects.
- From here, breaking changes need a new major version.

Versions follow semantic versioning. Each release has a `CHANGELOG.md` entry and a GitHub release.

### How to release

1. Set the version in `package.json` and the date in `CHANGELOG.md`, and merge to `master`.
2. Push the tag, for example `v0.3.0`. This starts `.github/workflows/release.yml`.
3. When all checks are green, the maintainer approves the environment `npm` on GitHub. The package is then published, and the
   GitHub release is created.

If only the last job fails, choose "Re-run failed jobs". "Re-run all jobs" cannot work, because a version can be published only
once.

npm trusts only this repository, this workflow file and this environment. If one of these names changes, change it on npmjs.com
too.

## 10. Future goals

Ideas, not promises. Start one only when a user needs it.

- Support for the plain MongoDB driver without Mongoose.
- A report of indexes that no test uses.
- Say when an entry in `allow` is not needed any more.
- A command that writes the `allow` list.
- A GitHub Action that comments on a pull request.
- Finding many small queries that should be one (the "N+1" problem).
- A page with a live example.
