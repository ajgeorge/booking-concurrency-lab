/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.spec.ts'],
  // Integration tests share a Testcontainers Postgres per suite and hammer it
  // with parallel requests; suites themselves must not compete for the docker host.
  testTimeout: 120_000,
  maxWorkers: 1
};
