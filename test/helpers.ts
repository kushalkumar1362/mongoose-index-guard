import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { inject } from 'vitest';

// Give each test file its own name, so files never share data.
export async function connect(
  name: string,
  options: mongoose.ConnectOptions = {},
): Promise<mongoose.Connection> {
  const connection = await mongoose
    .createConnection(inject('mongoUri'), {
      dbName: name,
      appName: name,
      monitorCommands: true,
      ...options,
    })
    .asPromise();

  // In watch mode the server stays up between runs, so start clean.
  await connection.dropDatabase();

  return connection;
}

export function delayNextExplain(connection: mongoose.Connection, name: string) {
  return delayNext(connection, name, 'explain');
}

// Makes the real MongoDB answer the next command late. Only for connections with this name.
// The server keeps one delay at a time, so two test files that run together must not share a server.
export async function delayNext(connection: mongoose.Connection, name: string, command: string) {
  await connection
    .getClient()
    .db('admin')
    .command({
      configureFailPoint: 'failCommand',
      mode: { times: 1 },
      data: { failCommands: [command], blockConnection: true, blockTimeMS: 300, appName: name },
    });
}

/** The line of a test file that ends with the comment "// @name", written like in our messages. */
export function lineOf(file: string, name: string): string {
  const lines = readFileSync(file, 'utf8').split('\n');
  const line = lines.findIndex((text) => text.trimEnd().endsWith(`// @${name}`)) + 1;
  if (line === 0) throw new Error(`No line with // @${name} in ${file}`);
  return `${file}:${line}`;
}
