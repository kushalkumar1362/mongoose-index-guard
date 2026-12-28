// One test must pass and one must fail. test/package.cjs checks that.
const mongoose = require('mongoose');

const { connect, Schema } = mongoose;

const User = mongoose.model(
  'User',
  new Schema({ email: String, name: { type: String, index: true } }),
);

beforeAll(async () => {
  await connect(process.env.TEST_MONGO_URI, { dbName: 'runner_jest' });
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
