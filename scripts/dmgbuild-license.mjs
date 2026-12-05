/**
 * macOS 磁盘镜像许可对话框的中文按钮。
 *
 * electron-builder 把许可正文按语言放进 dmgbuild。dmgbuild 用语言表里的
 * `buttons: "Simplified"` 去查默认按钮，表的键却是 `"Simplified Chinese"`，
 * 查不到就整组退回英文。语言菜单仍由系统语言编号显示成「中文」，所以看起来
 * 只有名字是中文，左侧说明和同意 / 不同意 / 打印 / 保存都是英文。
 *
 * dmgbuild 要的是按固定顺序排好的 6 项列表，不是 electron-builder 按钮文件
 * 里的对象。这里在真正调用 dmgbuild 之前把简体中文写成那个列表。顺序是
 * 语言名、同意、不同意、打印、保存、左侧说明。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

/** 与当前 electron-builder 的 dmgUtil.js 钉在同一份 dmgbuild。升级构建器时测试会先红。 */
export const DMGBUILD_TOOLSET = {
  releaseName: 'dmg-builder@1.2.5',
  checksums: {
    'dmgbuild-bundle-arm64-75c8a6c.tar.gz':
      '793404d0c96687e27d5ee40a668d498c92e36a64d6c2906df511031adb33cbeb',
    'dmgbuild-bundle-x86_64-75c8a6c.tar.gz':
      '1664972f9cc2d6e8fce3b63e42cd30078aff602669c5856939c4519921200433',
  },
};

export const ZH_CN_LICENSE_BUTTONS = [
  '中文',
  '同意',
  '不同意',
  '打印',
  '保存',
  '如果您同意本许可协议的条款，请按“同意”来安装此软件。如果您不同意，请按“不同意”。',
];

/**
 * @param {object} settings dmgbuild 的 settings JSON
 * @returns {object} 同一对象；有简体中文许可时补上按钮列表
 */
export function localizeDmgLicense(settings) {
  const license = settings?.license;
  if (license?.licenses?.zh_CN == null) return settings;
  license.buttons = { ...license.buttons, zh_CN: [...ZH_CN_LICENSE_BUTTONS] };
  return settings;
}

async function realDmgbuildPath() {
  const fromBuilder = createRequire(require.resolve('electron-builder/package.json'));
  const { downloadBuilderToolset } = fromBuilder('app-builder-lib/out/util/electronGet.js');
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const filenameWithExt = `dmgbuild-bundle-${arch}-75c8a6c.tar.gz`;
  const dir = await downloadBuilderToolset({
    releaseName: DMGBUILD_TOOLSET.releaseName,
    filenameWithExt,
    checksums: DMGBUILD_TOOLSET.checksums,
  });
  return join(dir, 'dmgbuild');
}

async function main() {
  const args = process.argv.slice(2);
  const settingsIndex = args.indexOf('-s');
  const settingsPath = settingsIndex === -1 ? null : args[settingsIndex + 1];
  if (settingsPath) {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    localizeDmgLicense(settings);
    writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  }
  const real = await realDmgbuildPath();
  const child = spawnSync(real, args, { stdio: 'inherit' });
  if (child.error) {
    console.error(child.error);
    process.exit(1);
  }
  process.exit(child.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
