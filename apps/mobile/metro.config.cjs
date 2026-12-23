const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [...(config.watchFolders || []), monorepoRoot];
config.resolver.unstable_enablePackageExports = true;
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

// TypeScript `NodeNext` 源码使用 `.js` 相对扩展名，Metro 在源码模式需要回退解析 `.ts` / `.tsx`
const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = (name) =>
    defaultResolveRequest
      ? defaultResolveRequest(context, name, platform)
      : context.resolveRequest(context, name, platform);

  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    try {
      return resolve(moduleName);
    } catch {
      return resolve(moduleName.slice(0, -3));
    }
  }
  return resolve(moduleName);
};

module.exports = config;
