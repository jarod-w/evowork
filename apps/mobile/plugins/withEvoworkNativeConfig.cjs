/**
 * Expo Config Plugin：为 EvoWork 手机端注入双端安全与零留存原生配置（28 篇 §3.2 / M-R4）：
 *   - Android：强制 `allowBackup=false`，注册私有 `cacheDir/evowork-scans` 的 `FileProvider`，
 *     彻底禁止单据图片进入系统相册或外部存储；
 *   - iOS：补齐相机/麦克风/语音听写隐私描述与非豁免加密声明。
 */
const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withInfoPlist } = require('@expo/config-plugins');

const FILE_PATHS_XML = `<?xml version="1.0" encoding="utf-8"?>
<paths>
  <cache-path name="evowork_scans" path="evowork-scans/" />
</paths>
`;

function withEvoworkNativeConfig(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.NSCameraUsageDescription =
      mod.modResults.NSCameraUsageDescription ||
      'EvoWork 需要访问摄像头以扫描桌面配对二维码或拍摄单据（拍摄的照片不会写入系统相册）。';
    mod.modResults.NSMicrophoneUsageDescription =
      mod.modResults.NSMicrophoneUsageDescription ||
      'EvoWork 需要访问麦克风以通过语音输入任务需求。';
    mod.modResults.NSSpeechRecognitionUsageDescription =
      mod.modResults.NSSpeechRecognitionUsageDescription ||
      'EvoWork 使用系统语音听写将你的语音转为输入框文字。';
    mod.modResults.ITSAppUsesNonExemptEncryption = false;
    return mod;
  });

  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:allowBackup'] = 'false';
      app.$['android:fullBackupContent'] = 'false';
      app.provider = app.provider || [];
      const authority = '${applicationId}.evowork.fileprovider';
      const exists = app.provider.some((p) => p.$?.['android:authorities'] === authority);
      if (!exists) {
        app.provider.push({
          $: {
            'android:name': 'androidx.core.content.FileProvider',
            'android:authorities': authority,
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/evowork_file_paths',
              },
            },
          ],
        });
      }
    }
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const xmlDir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, 'evowork_file_paths.xml'), FILE_PATHS_XML, 'utf8');
      return mod;
    },
  ]);

  return config;
}

module.exports = withEvoworkNativeConfig;
