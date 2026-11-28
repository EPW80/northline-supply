/** @type {import('@types/eslint').Linter.BaseConfig} */
module.exports = {
  root: true,
  extends: [
    "@remix-run/eslint-config",
    "@remix-run/eslint-config/node",
    "@remix-run/eslint-config/jest-testing-library",
    "prettier",
  ],
  globals: {
    shopify: "readonly"
  },
  settings: {
    // Tests run on Vitest, which has a Jest-compatible API. The jest preset
    // above can't detect a Jest install, so tell it which API to lint against.
    jest: { version: 29 },
  },
};
