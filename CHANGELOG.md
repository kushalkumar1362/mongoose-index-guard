# Changelog

Versions follow [semantic versioning](https://semver.org).

## 0.3.0 - unreleased

- The message shows the file and line that made the query, for example `at src/user.service.ts:12`. If the line is not
  certain, it shows none. `error.problems` has the same in `places`.
- The `allow` option leaves one known query alone, not only a whole collection. Copy the line from the message:
  `allow: ['tokens.find({ email: ? })']`. So a project with many old problems can start now and fix them one by one.
- Fixed: some bad queries passed. The guard now checks what the driver really sends, also when the test changes the filter
  later, when you use `ignoreUndefined`, and when the filter is a `Map` or has a `toBSON()` method.
- Fixed: a wrong command, such as an aggregate without a pipeline, gets the error of MongoDB again, not one from the guard.
- Releases are now published by GitHub Actions, with provenance: npm shows which commit the package was built from.

## 0.2.0 - 2026-12-26

- `guardAllTests()` adds the guard to every test file, with one small setup file. Import it from
  `mongoose-index-guard/vitest` or `mongoose-index-guard/jest`. It turns on `monitorCommands` and keeps problems
  when a test cleans up the database. `autoIndex: false` and `dropDatabase()` give no false alarms, because a bad-looking
  query is checked again with its indexes built.
- Fix: `findOneAndUpdate()` in a database that does not exist yet is no longer reported as "could not check".
- README: `mongodb-memory-server` downloads MongoDB on the first run, and how to use an installed one.

## 0.1.0 - 2026-12-26

First version.

- `indexGuard()` finds queries that read a whole collection: `find`, `count`, `distinct`, `aggregate`, `update`,
  `delete` and `findAndModify`, also inside `bulkWrite`, `populate` and transactions.
- Suggests an index for simple queries, also inside `$and`.
- The `ignore` option leaves chosen collections alone.
- Says so when a query could not be checked.
