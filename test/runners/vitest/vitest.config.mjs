import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: process.env.MONGOOSE === '8' ? [{ find: /^mongoose$/, replacement: 'mongoose8' }] : [],
  },
  test: { include: ['users.mjs'], setupFiles: ['./guard.setup.mjs'] },
});
