const path = require('node:path');

const expoRoot = path.dirname(require.resolve('expo/package.json'));

module.exports = function babelConfig(api) {
  api.cache(true);
  return {
    presets: [require.resolve('babel-preset-expo', { paths: [expoRoot] })],
  };
};
