/**
 * Expo / Metro monorepo 配置（28 篇 §3.1 / M-Q2）。
 *
 * 启用 `unstable_enablePackageExports` 以解析 `@evowork/mobile-protocol/client`
 * （零 `node:*` / 零 `Buffer` 的 Hermes 安全入口），并将 monorepo 根纳入 watchFolders。
 * 在安装 Expo 依赖后可直接供 `npx expo start` / `npx expo prebuild` 加载。
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = resolve(projectRoot, '../..');

export function extendExpoMetroConfig(baseConfig) {
  return {
    ...baseConfig,
    watchFolders: [...(baseConfig.watchFolders ?? []), monorepoRoot],
    resolver: {
      ...baseConfig.resolver,
      unstable_enablePackageExports: true,
      nodeModulesPaths: [
        resolve(projectRoot, 'node_modules'),
        resolve(monorepoRoot, 'node_modules'),
      ],
    },
  };
}
