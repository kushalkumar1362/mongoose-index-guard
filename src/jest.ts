import type { Mongoose } from 'mongoose';
import type { IndexGuardOptions } from './guard.js';
import { addGuard } from './setup.js';
import type { TestHooks } from './setup.js';

/** Call this in a file listed in setupFilesAfterEnv. It guards mongoose.connect() in every test file. */
export function guardAllTests(mongoose: Mongoose, options: IndexGuardOptions = {}): void {
  const { beforeEach, afterEach, afterAll } = globalThis as unknown as Partial<TestHooks>;
  if (!beforeEach || !afterEach || !afterAll) {
    throw new Error(
      'mongoose-index-guard: no test hooks found. List this file in setupFilesAfterEnv, not in setupFiles.',
    );
  }

  addGuard(mongoose, options, { beforeEach, afterEach, afterAll });
}
