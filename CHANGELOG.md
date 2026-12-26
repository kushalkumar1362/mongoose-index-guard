# Changelog

Versions follow [semantic versioning](https://semver.org).

## 0.1.0 - not released yet

First version.

- `indexGuard()` finds queries that read a whole collection: `find`, `count`, `distinct`, `aggregate`, `update`,
  `delete` and `findAndModify`, also inside `bulkWrite`, `populate` and transactions.
- Suggests an index for simple queries, also inside `$and`.
- The `ignore` option leaves chosen collections alone.
- Says so when a query could not be checked.
