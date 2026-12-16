// `npm test`: every test but the timed budgets (`*.timing.*`, run alone by `npm run perf`) and the
// contract test (`npm run contract`).
const { transformIgnorePatterns } = require("./jest.shared");

module.exports = {
  preset: "jest-expo",
  testTimeout: 15000,
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/contract/"],
  transformIgnorePatterns,
  collectCoverageFrom: ["app/**", "src/**", "modules/**", "!**/*.test.*", "!**/*.timing.*", "!src/testing/**", "!src/protocol.ts"],
};
