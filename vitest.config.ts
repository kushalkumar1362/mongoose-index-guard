import { defineConfig } from 'vitest/config';

// MONGOOSE=8 runs the same tests with Mongoose 8. The default is 9.
const useMongoose8 = process.env.MONGOOSE === '8';

export default defineConfig({
  resolve: {
    alias: useMongoose8 ? [{ find: /^mongoose$/, replacement: 'mongoose8' }] : [],
  },
  test: {
    globalSetup: './test/global-setup.ts',
  },
});
