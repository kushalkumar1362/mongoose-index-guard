# Guide for coding agents

`mongoose-index-guard` is an npm package that fails your tests when a MongoDB query has no index to use, and tells you
which index to add.

Read [docs/design.md](docs/design.md) before you change anything. It holds the design, the tested facts, the releases
and the future goals. When a decision changes, update that file in the same commit.

## Commands

| Command                            | What it does                                        |
| ---------------------------------- | --------------------------------------------------- |
| `pnpm install`                     | Install the tools                                   |
| `pnpm check`                       | Lint, types, build, all tests with Mongoose 8 and 9 |
| `pnpm test`                        | All tests, with a temporary MongoDB and Mongoose 9  |
| `pnpm vitest run test/xyz.test.ts` | One test file                                       |
| `pnpm lint`, `pnpm format`         | Check the code style, or fix the formatting         |
| `pnpm typecheck`                   | Check the types. Vitest does not do this            |
| `pnpm build && pnpm test:package`  | Build, then load the built package like a user does |

- Set the environment variable `MONGOOSE=8` to run the same tests with Mongoose 8. Both versions must pass.
- The first test run downloads MongoDB. To use an installed one, set `MONGOMS_SYSTEM_BINARY` and `MONGOMS_VERSION`, for
  example in a `.env` file.

## Code

```
driver event -> command.ts -> allow.ts -> explain (guard.ts) -> plan.ts -> suggest.ts -> message.ts
```

```
vitest.ts or jest.ts (the hooks of the runner) -> setup.ts -> guard.ts
```

```
a query is made -> trace.ts (notes the stack trace) -> guard.ts -> place.ts (file and line) -> message.ts
```

Only `guard.ts` and `setup.ts` talk to MongoDB. `trace.ts` wraps the query methods of Mongoose, so its tests need a database
too. The other files are plain functions, and their tests need none.
`pnpm test` does not load `vitest.ts` and `jest.ts`. Only `pnpm test:package` runs them, with the real test runners.

## Rules

- Write the test first and watch it fail, then write the code.
- A bug has a cause. Before you fix it, ask what else has the same cause, and write a test for those cases too.
- Try strange input before you call a feature done: a `Map`, `undefined`, an object with `toBSON()`, an object that the test
  changes later, a wrong command, a query inside of a hook, two guards at once, `import` together with `require`.
- Say that a check passed only when `pnpm check` ends with "All checks passed". Never filter its output or guess.
- One review before a release is enough. Fix what gives a wrong result in code that people really write, and prove it with a test.
  Everything else goes to the next release.
- Tests use a real MongoDB. Do not mock MongoDB or Mongoose.
- No runtime dependencies. Import only types from Mongoose in `src`.
- Never put query values in messages, only field names. MongoDB's own error text can contain values, so never show it.
- Never report "fine" when a query could not be checked.
- No advice is better than wrong advice: return `null` when an index suggestion is not certain.
- No line is better than a wrong line: show no place when it is not certain.
- Build only what the current release lists. Put new ideas under "Future goals" in the design.
- Change only what the task needs. Do not tidy or reformat the code next to it. If you find dead code, report it and do not
  delete it.
- Before you write a helper, check if `src` or Node.js already has one.
- Use simple English in the docs and messages, and Conventional Commits.
- The maintainer commits, pushes and releases. Prepare the change and suggest a commit message. A pushed version tag starts
  the release, see "How to release" in the design.
