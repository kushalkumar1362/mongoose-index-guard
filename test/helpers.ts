import mongoose from 'mongoose';
import { inject } from 'vitest';

// Give each test file its own name, so files never share data.
export async function connect(name: string): Promise<mongoose.Connection> {
  const connection = await mongoose
    .createConnection(inject('mongoUri'), { dbName: name, monitorCommands: true })
    .asPromise();

  // In watch mode the server stays up between runs, so start clean.
  await connection.dropDatabase();

  return connection;
}
