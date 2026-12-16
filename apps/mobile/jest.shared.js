const preset = require("jest-expo/jest-preset");

/** jest-expo's own transform list, with `@noble` (ESM only) among the packages it transforms.
 * Every jest config of the app takes it from here, so none keeps a hand copy that drifts from
 * the preset. */
const transformIgnorePatterns = preset.transformIgnorePatterns.map((pattern) =>
  pattern.startsWith("/node_modules/(?!(") ? pattern.replace(/\)\)$/, "|@noble))") : pattern,
);

module.exports = { transformIgnorePatterns };
