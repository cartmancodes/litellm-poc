// `npm run perf`: the timed budgets alone (`*.timing.*`), one at a time, so that one budget's
// work cannot slow another's clock. The main config, its iOS project alone, with its own test match.
const { projects, ...main } = require("../jest.config");

const nameOf = (project) => (typeof project.displayName === "string" ? project.displayName : project.displayName?.name);
const ios = projects.find((project) => nameOf(project) === "ios");
if (!ios) throw new Error("perf/jest.config.js: the main config has no project named ios");

module.exports = {
  ...main,
  ...ios,
  rootDir: "..",
  testMatch: ["<rootDir>/src/**/*.timing.ts?(x)"],
};
