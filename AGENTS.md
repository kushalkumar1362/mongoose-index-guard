# Guide for coding agents

`mongoose-index-guard` is an npm package that fails your tests when a MongoDB query has no index to use, and tells you
which index to add.

Read [docs/design.md](docs/design.md) before you change anything. It holds the design, the tested facts, the releases
and the future goals. When a decision changes, update that file in the same commit.

## Commands

| Command                            | What it does                                        |
| ---------------------------------- | --------------------------------------------------- |
| `pnpm install`                     | Install the tools                                   |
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
driver event -> command.ts -> explain (guard.ts) -> plan.ts -> suggest.ts -> message.ts
```

```
vitest.ts or jest.ts (the hooks of the runner) -> setup.ts -> guard.ts
```

Only `guard.ts` and `setup.ts` talk to MongoDB. The other files are plain functions, so their tests need no database.
`pnpm test` does not load `vitest.ts` and `jest.ts`. Only `pnpm test:package` runs them, with the real test runners.

## Rules

- Write the test first and watch it fail, then write the code.
- Tests use a real MongoDB. Do not mock MongoDB or Mongoose.
- No runtime dependencies. Import only types from Mongoose in `src`.
- Never put query values in messages, only field names. MongoDB's own error text can contain values, so never show it.
- Never report "fine" when a query could not be checked.
- No advice is better than wrong advice: return `null` when an index suggestion is not certain.
- Build only what the current release lists. Put new ideas under "Future goals" in the design.
- Use simple English in the docs and messages, and Conventional Commits.
- The maintainer commits, pushes and publishes. Prepare the change and suggest a commit message.
