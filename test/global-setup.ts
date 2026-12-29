import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    mongoUri: string;
  }
}

// Runs once, before all test files. The returned function runs once, after all of them.
export default async function setup(project: TestProject) {
  if (existsSync('.env')) loadEnvFile('.env');

  const server = await MongoMemoryServer.create({
    instance: {
      args: ['--setParameter', 'enableTestCommands=1'], // lets a test ask MongoDB for a slow answer
      launchTimeout: 60_000, // a busy computer needs more than the usual 10 seconds
    },
  });
  project.provide('mongoUri', server.getUri());

  return async () => {
    await server.stop();
  };
}
