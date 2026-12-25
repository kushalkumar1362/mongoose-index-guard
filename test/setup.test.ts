import mongoose, { Schema } from 'mongoose';
import { expect, test } from 'vitest';
import { connect } from './helpers.js';

test('connects to a temporary MongoDB', async () => {
  const connection = await connect('setup');
  const User = connection.model('User', new Schema({ email: String }));

  await User.create({ email: 'a@example.com' });

  expect(await User.countDocuments()).toBe(1);

  await connection.close();
});

test('uses the Mongoose version we asked for', () => {
  const wanted = process.env.MONGOOSE ?? '9';

  expect(mongoose.version.split('.')[0]).toBe(wanted);
});

test.runIf(process.env.MONGOMS_VERSION)('uses the MongoDB version we asked for', async () => {
  const connection = await connect('setup_version');

  const info = await connection.db?.admin().serverInfo();
  await connection.close();

  expect(info?.version).toBe(process.env.MONGOMS_VERSION);
});
