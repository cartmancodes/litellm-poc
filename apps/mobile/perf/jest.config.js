// `npm run perf`: the timed budgets alone (`*.timing.*`), one at a time, so that one budget's
// work cannot slow another's clock. The main config, with its own test match.
const main = require("../jest.config");

module.exports = {
  ...main,
  rootDir: "..",
  testMatch: ["<rootDir>/src/**/*.timing.ts?(x)"],
};
