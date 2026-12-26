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

4. Copy the example from the README. For Jest, remove the `vitest` import and the types, and use `require`. Add a `User`
   model with an `email` field.
5. Run each project twice:
   - **Without an index on `email`**: the test must fail and suggest `userSchema.index({ email: 1 })`.
   - **With `index: true` on `email`**: the test must pass.

## Report

Show a table with both results for each project. A failure in the "without an index" run is the correct result, so say
that clearly. If the README example needed any other change to work, fix the README.

Do not publish. The maintainer does that.
