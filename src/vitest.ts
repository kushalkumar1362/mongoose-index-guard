import type { Mongoose } from 'mongoose';
import { afterAll, afterEach } from 'vitest';
import type { IndexGuardOptions } from './guard.js';
import { addGuard } from './setup.js';

/** Call this in a file listed in setupFiles. It guards mongoose.connect() in every test file. */
export function guardAllTests(mongoose: Mongoose, options: IndexGuardOptions = {}): void {
  addGuard(mongoose, options, { afterEach, afterAll });
}
