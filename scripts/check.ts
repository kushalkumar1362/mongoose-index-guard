import { spawnSync } from 'node:child_process';

// The steps of GitHub Actions, but only with the Node and the MongoDB of this computer.
// Only the exit code of a step counts.
const STEPS: [command: string, mongoose?: string][] = [
  ['pnpm lint'],
  ['pnpm typecheck'],
  ['pnpm build'],
  ['pnpm test', '9'],
  ['pnpm test', '8'],
  ['pnpm test:package', '9'],
  ['pnpm test:package', '8'],
];

for (const [command, mongoose] of STEPS) {
  const name = mongoose ? `${command} with Mongoose ${mongoose}` : command;
  console.log(`\n> ${name}`);

  const env = mongoose ? { ...process.env, MONGOOSE: mongoose } : process.env;
  const { status } = spawnSync(command, { shell: true, stdio: 'inherit', env });
  if (status !== 0) {
    console.error(`\nFAILED: ${name} (exit code ${status})`);
    process.exit(1);
  }
}
console.log('\nAll checks passed.');
