---
name: trial-install
description: Use before releasing mongoose-index-guard, or after changing package.json exports, the build or the README example. Installs the packed file in empty Vitest and Jest projects and runs the README example.
---

# Trial install

The tests in `test/` load `src`, not the package that users install. In 0.1.0 all of them passed while `require` was
broken for Jest users. This check finds that kind of problem.

## Steps

1. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` (also with `MONGOOSE=8`), `pnpm build` and `pnpm test:package`. Stop if
   one fails.
2. Make a temporary folder **outside this repository**. Pack into it: `npm pack --pack-destination <folder>`. Only
   `dist`, the README, the license and `package.json` may be in the file.
3. Make these empty projects in that folder. Before every command, check that you are in the right folder, so nothing is
   installed into this repository.

   | Project | Install                                          | Module format | Extra                                                  |
   | ------- | ------------------------------------------------ | ------------- | ------------------------------------------------------ |
   | 1       | Vitest, Mongoose 9, TypeScript and `@types/node` | `import`      | Also run `tsc --noEmit`                                |
   | 2       | Jest, Mongoose 8                                 | `require`     |                                                        |
   | 3       | Jest, Mongoose 9                                 | `require`     | Set `NODE_OPTIONS=--experimental-vm-modules` to run it |

   Each one also needs `mongodb-memory-server` and the packed file.

4. Make two tests in each project, and add a `User` model with an `email` field:
   - **By hand:** copy the example from "Use it by hand" in the README. For Jest, remove the `vitest` import and the types,
     and use `require`.
   - **Setup file:** copy the setup file and the config from "Use" in the README. The test file must not mention the guard.
     It connects, runs `User.findOne({ email })`, and calls `dropDatabase()` in `afterEach`.

   Run them apart, because the setup file would also guard the first test.
5. Run each test twice:
   - **Without an index on `email`**: the test must fail and suggest `userSchema.index({ email: 1 })`. The message must show
     the file and the line of `User.findOne()`. Compare it with the real line in the file.
   - **With `index: true` on `email`**: the test must pass.
6. Remove the index again. Copy the line of the query from the message into `allow`. Now the test must pass.

## Report

Show a table with all results for each project. A failure in the "without an index" run is the correct result, so say
that clearly. If the README example needed any other change to work, fix the README.

Do not publish. The maintainer does that.
