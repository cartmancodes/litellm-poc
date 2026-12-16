// `npm run perf`: the timed budgets alone (`*.timing.*`), one at a time, so that one budget's
// work cannot slow another's clock. The main config, its iOS project alone, with its own test match.
const { projects: [ios], ...main } = require("../jest.config");

module.exports = {
  ...main,
  ...ios,
  rootDir: "..",
  testMatch: ["<rootDir>/src/**/*.timing.ts?(x)"],
};
