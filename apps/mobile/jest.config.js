// `npm test`: every test but the timed budgets (`*.timing.*`, run alone by `npm run perf`) and the
// contract test (`npm run contract`), as iOS; then the UI, hook and screen tests again as Android,
// where the values the app fixes at import by platform (a sheet's keyboard padding, the monospace
// face, the unlock's name) take their Android form. `--selectProjects ios` (or `android`) runs one.
const path = require("node:path");
const { transformIgnorePatterns } = require("./jest.shared");
const androidPreset = require("jest-expo/android/jest-preset");
// Private to jest-expo: an upgrade that moves it fails every test at load, by name.
const { resolveBabelOptions } = require("jest-expo/src/resolveBabelOptions");

/** Every test, built as jest-expo's default preset builds them: as iOS. */
const ios = {
  displayName: "ios",
  preset: "jest-expo",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testPathIgnorePatterns: ["/node_modules/", "<rootDir>/contract/"],
  transformIgnorePatterns,
};

// jest-expo's platform presets give babel-jest only a `caller` (which platform to build for), which
// drops the Expo Babel preset its default preset passes when an app has no Babel config file, as
// this one has none. The Android build gets both: Expo's options with the Android caller.
const [babelPattern, [, { caller }]] = Object.entries(androidPreset.transform).find(
  ([, transform]) => Array.isArray(transform) && transform[0] === "babel-jest",
);

// On Android, expo-router loads expo-symbols, then expo-font, which imports expo-asset without
// depending on it: expo, its peer, does. So it is resolved from expo, wherever npm puts it.
const expoDir = path.dirname(require.resolve("expo/package.json"));
const expoAsset = require.resolve("expo-asset", { paths: [expoDir] });

/** The UI, hook and screen tests, built as Android. */
const android = {
  displayName: "android",
  preset: "jest-expo/android",
  transform: { [babelPattern]: ["babel-jest", { ...resolveBabelOptions(__dirname), caller }] },
  moduleNameMapper: { "^expo-asset$": expoAsset },
  testMatch: ["<rootDir>/src/{ui,hooks,screens}/**/*.test.ts?(x)"],
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  transformIgnorePatterns,
};

module.exports = {
  projects: [ios, android],
  // Jest takes the timeout for every project from here: a project's own is an unknown option.
  testTimeout: 15000,
  collectCoverageFrom: ["app/**", "src/**", "modules/**", "!**/*.test.*", "!**/*.timing.*", "!src/testing/**", "!src/protocol.ts"],
};
