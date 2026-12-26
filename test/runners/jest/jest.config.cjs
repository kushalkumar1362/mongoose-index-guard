module.exports = {
  rootDir: __dirname,
  testMatch: ['<rootDir>/users.cjs'],
  setupFilesAfterEnv: ['<rootDir>/guard.setup.cjs'],
  moduleNameMapper: process.env.MONGOOSE === '8' ? { '^mongoose$': 'mongoose8' } : {},
  transform: {},
};
