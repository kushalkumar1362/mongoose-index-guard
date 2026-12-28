// One test must pass and one must fail. test/package.cjs checks that.
import mongoose, { connect, Schema } from 'mongoose';
import { afterAll, afterEach, beforeAll, test } from 'vitest';

// Types are removed before the test runs, so the lines move. The message must still show the right one.
interface UserShape {
  email: string;
  name: string;
}

const User = mongoose.model(
  'User',
  new Schema<UserShape>({ email: String, name: { type: String, index: true } }),
);

beforeAll(async () => {
  await connect(process.env.TEST_MONGO_URI ?? '', { dbName: 'runner_vitest' });
});

afterEach(async () => {
  await mongoose.connection.dropDatabase();
});

afterAll(async () => {
  await mongoose.disconnect();
});

test('good query', async () => {
  await User.find({ name: 'Asha' });
});

test('bad query', async () => {
  await User.find({ email: 'secret@example.com' }); // @bad
});
