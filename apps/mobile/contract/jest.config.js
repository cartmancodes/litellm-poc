// The contract test runs the real `octet hub` and `octet-relay` binaries, so it is not part of
// `npm test` (which must stay hermetic). Run it with `npm run contract` after
// `cargo build -p octet -p octet-relay`; it fails, not skips, when either binary is missing.
const { transformIgnorePatterns } = require("../jest.shared");

module.exports = {
  preset: "jest-expo",
  rootDir: "..",
  testEnvironment: "node",
  testMatch: ["<rootDir>/contract/**/*.contract.test.ts"],
  testTimeout: 30_000,
  transformIgnorePatterns,
};
