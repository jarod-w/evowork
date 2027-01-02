import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, useColorScheme, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import * as WebBrowser from 'expo-web-browser';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { bytesToHex } from '@evowork/mobile-protocol/client';

import appConfig from './app.json';
import {
  IDENTITY_ORIGIN_STORAGE_KEY,
  resolveInitialIdentityOrigin,
} from './src/auth/identity-origin.js';
import { MobileAuthSession } from './src/auth/mobile-auth.js';
import { MobileClient } from './src/client/mobile-client.js';
import {
  createDocumentScannerAdapter,
  createExpoCryptoProvider,
  createPhotoPickerAdapter,
  createSecureVaultAdapter,
  createTempFileJanitor,
  createVoiceDictationAdapter,
  detectMobilePlatform,
  readTempUriBytes,
  scanQrCodeOfflineNonGms,
} from './src/native/adapters.js';
import {
  configureForegroundNotifications,
  registerNativePushWithRelay,
  subscribeNotificationDeepLinks,
} from './src/native/push-bridge.js';
import { TabBar } from './src/screens/components.js';
import {
  AlbumScreen,
  ArtifactScreen,
  CaptureScreen,
  ConfirmScreen,
  FormScreen,
} from './src/screens/CaptureAndFormScreens.js';
import { HomeScreen } from './src/screens/HomeScreen.js';
import { InboxScreen, MeScreen } from './src/screens/InboxAndMeScreens.js';
import { PairingScreen } from './src/screens/PairingScreen.js';
import { TaskDetailScreen, TasksScreen } from './src/screens/TasksAndDetailScreens.js';
import { MobileAppStore, type MobileAppState } from './src/state/mobile-store.js';
import { buildTabBarModel } from './src/ui/screen-models.js';
import { MOBILE_DARK_THEME, MOBILE_LIGHT_THEME } from './src/ui/theme.js';

const DEVICE_ID_STORAGE_KEY = 'evowork.mobile.device_id.v1';
const OAUTH_REDIRECT_URI = 'evowork-mobile://oauth/callback';
const CONFIG_IDENTITY_ORIGIN = appConfig.expo?.extra?.evowork?.defaultIdentityOrigin;
const ENV_IDENTITY_ORIGIN =
  typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_IDENTITY_ORIGIN : undefined;

configureForegroundNotifications();

interface RuntimeBundle {
  readonly auth: MobileAuthSession;
  readonly client: MobileClient;
  readonly store: MobileAppStore;
  readonly janitor: ReturnType<typeof createTempFileJanitor>;
  readonly vault: ReturnType<typeof createSecureVaultAdapter>;
}

export default function App() {
  const systemScheme = useColorScheme();
  const [themeOverride, setThemeOverride] = useState<'light' | 'dark' | null>(null);
  const theme = useMemo(() => {
    const mode = themeOverride ?? (systemScheme === 'dark' ? 'dark' : 'light');
    return mode === 'dark' ? MOBILE_DARK_THEME : MOBILE_LIGHT_THEME;
  }, [systemScheme, themeOverride]);

  const runtimeRef = useRef<RuntimeBundle | null>(null);
  const signingInRef = useRef(false);
  const [appState, setAppState] = useState<MobileAppState | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [identityOrigin, setIdentityOrigin] = useState<string>(() =>
    resolveInitialIdentityOrigin({
      envOrigin: ENV_IDENTITY_ORIGIN,
      configOrigin: CONFIG_IDENTITY_ORIGIN,
    }),
  );

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.bg);
  }, [theme.bg]);

  useEffect(() => {
    let active = true;
    const crypto = createExpoCryptoProvider();
    const vault = createSecureVaultAdapter();
    const janitor = createTempFileJanitor();
    const scanner = createDocumentScannerAdapter();
    const picker = createPhotoPickerAdapter(crypto);
    const voice = createVoiceDictationAdapter();

    let unsubscribeStore: (() => void) | undefined;
    let unsubscribeDeepLinks: (() => void) | undefined;
    const appStateSub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        void janitor.purgeAll();
      }
    });

    void (async () => {
      let deviceId = await vault.getItem(DEVICE_ID_STORAGE_KEY);
      if (!deviceId) {
        deviceId = `mob_${bytesToHex(crypto.randomBytes(8))}`;
        await vault.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
      }

      const persistedOrigin = await vault.getItem(IDENTITY_ORIGIN_STORAGE_KEY);
      const initialOrigin = resolveInitialIdentityOrigin({
        persisted: persistedOrigin,
        envOrigin: ENV_IDENTITY_ORIGIN,
        configOrigin: CONFIG_IDENTITY_ORIGIN,
      });

      const auth = new MobileAuthSession({
        identityOrigin: initialOrigin,
        deviceId,
        vault,
        crypto,
      });
      await auth.load();

      const client = new MobileClient({
        mobileDeviceId: deviceId,
        platform: detectMobilePlatform(),
        appVersion: '0.1.0',
        vault,
        crypto,
        getAccessToken: () => auth.getAccessToken(),
        autoReconnect: true,
        heartbeatIntervalMs: 25_000,
      });

      const store = new MobileAppStore({
        client,
        scanner,
        photoPicker: picker,
        voice,
        janitor,
        readTempFileBytes: readTempUriBytes,
      });

      if (!active) {
        store.dispose();
        return;
      }

      runtimeRef.current = { auth, client, store, janitor, vault };
      setIdentityOrigin(initialOrigin);
      setSignedIn(auth.isSignedIn);
      unsubscribeStore = store.subscribe((next) => setAppState(next));
      await store.hydrate();
      setAppState(store.getState());

      const firstDesktop = store.getState().pairedDesktops[0];
      if (auth.isSignedIn && firstDesktop) {
        void registerNativePushWithRelay({
          client,
          relayWsUrl: firstDesktop.relayUrl,
        });
      }

      unsubscribeDeepLinks = subscribeNotificationDeepLinks((target) => {
        if (target.taskId) {
          void store.openTask(target.taskId);
        } else {
          store.navigate('inbox');
        }
      });
    })();

    return () => {
      active = false;
      appStateSub.remove();
      unsubscribeDeepLinks?.();
      unsubscribeStore?.();
      runtimeRef.current?.store.dispose();
    };
  }, []);

  const runtime = runtimeRef.current;
  if (!runtime || !appState) {
    return (
      <SafeAreaProvider>
        <View style={[styles.fill, { backgroundColor: theme.bg }]} />
      </SafeAreaProvider>
    );
  }

  const { auth, client, store, janitor, vault } = runtime;
  const tabItems = buildTabBarModel(appState);
  const showTabBar =
    appState.screen === 'home' ||
    appState.screen === 'tasks' ||
    appState.screen === 'inbox' ||
    appState.screen === 'me';

  const handleChangeIdentityOrigin = async (nextOrigin: string): Promise<void> => {
    auth.setIdentityOrigin(nextOrigin);
    await vault.setItem(IDENTITY_ORIGIN_STORAGE_KEY, nextOrigin);
    setIdentityOrigin(nextOrigin);
  };

  const handleSignIn = async (space: 'company' | 'personal' = 'personal'): Promise<void> => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    try {
      const req = auth.beginPkceAuthorization(OAUTH_REDIRECT_URI, space);
      const result = await WebBrowser.openAuthSessionAsync(req.authorizeUrl, OAUTH_REDIRECT_URI);
      if (result.type === 'success' && result.url) {
        const parsed = new URL(result.url);
        if (
          parsed.origin + parsed.pathname !== OAUTH_REDIRECT_URI &&
          result.url.split('?')[0] !== OAUTH_REDIRECT_URI
        )
          return;
        const code = parsed.searchParams.get('code');
        const stateParam = parsed.searchParams.get('state');
        if (code && stateParam) {
          await auth.completePkceCallback({ code, state: stateParam });
          setSignedIn(true);
        }
      }
    } finally {
      signingInRef.current = false;
    }
  };

  const handlePairQr = async (qrUri: string): Promise<void> => {
    const paired = await store.pairWithQr(qrUri);
    if (paired.ok) {
      void registerNativePushWithRelay({
        client,
        relayWsUrl: paired.desktop.relayUrl,
      });
    }
  };

  const handleLogout = async (): Promise<void> => {
    await janitor.purgeAll();
    client.disconnect();
    await auth.logout();
    setSignedIn(false);
    store.navigate('pairing');
  };

  const renderScreen = () => {
    if (!signedIn || appState.screen === 'pairing') {
      return (
        <PairingScreen
          theme={theme}
          signedIn={signedIn}
          identityOrigin={identityOrigin}
          onChangeIdentityOrigin={handleChangeIdentityOrigin}
          onSignIn={handleSignIn}
          onPairQr={handlePairQr}
          onOfflineScanQr={async () => {
            const res = await scanQrCodeOfflineNonGms();
            return res.cancelled ? null : res.data;
          }}
          onBack={
            signedIn && appState.pairedDesktops.length > 0 ? () => store.navigate('me') : undefined
          }
          errorText={appState.lastError}
        />
      );
    }

    switch (appState.screen) {
      case 'home':
        return (
          <HomeScreen
            theme={theme}
            state={appState}
            onChangeDraft={(t) => store.setComposerDraft(t)}
            onSelectProject={(id) => store.setSelectedProject(id)}
            onSend={() => void store.submitNewTask()}
            onToggleDictation={() => {
              if (appState.dictating) void store.stopVoiceDictation();
              else void store.startVoiceDictation();
            }}
            onOpenCapture={() => store.navigate('capture')}
            onOpenAlbum={() => store.navigate('album')}
            onOpenPairing={() => store.navigate('pairing')}
          />
        );
      case 'tasks':
        return (
          <TasksScreen
            theme={theme}
            state={appState}
            onChangeFilter={(f) => store.setTaskFilter(f)}
            onOpenTask={(id) => void store.openTask(id)}
            onRefresh={() => void store.refreshAll()}
          />
        );
      case 'task':
        return (
          <TaskDetailScreen
            theme={theme}
            state={appState}
            onBack={() => store.navigate('tasks')}
            onRefresh={() => {
              const id = appState.activeTaskDetail?.taskId;
              if (id) void store.openTask(id);
            }}
            onToggleTool={(id) => store.toggleToolExpansion(id)}
            onDecideApproval={(d) => void store.decideActiveApproval(d)}
            onInterrupt={() => void store.interruptActiveTask()}
            onSendFollowup={(t) => void store.sendFollowup(t)}
            onOpenArtifact={(id) => void store.openArtifactPreview(id)}
          />
        );
      case 'inbox':
        return (
          <InboxScreen
            theme={theme}
            state={appState}
            onActItem={(item) => void store.actOnInboxItem(item)}
            onRefresh={() => void store.refreshAll()}
          />
        );
      case 'me':
        return (
          <MeScreen
            theme={theme}
            state={appState}
            onSelectDesktop={(id) => void store.selectDesktop(id)}
            onOpenPairing={() => store.navigate('pairing')}
            onToggleAutomation={(id) => void store.toggleAutomation(id)}
            onToggleTheme={() => setThemeOverride(theme.kind === 'dark' ? 'light' : 'dark')}
            onLogout={() => void handleLogout()}
          />
        );
      case 'capture':
        return (
          <CaptureScreen
            theme={theme}
            onBack={() => store.navigate('home')}
            onCapture={(mode) => void store.captureWithScanner(mode)}
          />
        );
      case 'album':
        return (
          <AlbumScreen
            theme={theme}
            onBack={() => store.navigate('home')}
            onPick={() => void store.pickFromAlbum()}
          />
        );
      case 'confirm':
        return (
          <ConfirmScreen
            theme={theme}
            state={appState}
            onBack={() => {
              void store.discardStagedPages();
              store.navigate('home');
            }}
            onAddCapture={() => store.navigate('capture')}
            onAddAlbum={() => store.navigate('album')}
            onReorderPage={(from, to) => store.reorderStagedPage(from, to)}
            onRemovePage={(idx) => void store.removeStagedPage(idx)}
            onSelectTemplate={(id) => store.selectFormTemplate(id)}
            onSetAddToLibrary={(v) => store.setAddToLibrary(v)}
            onConfirm={() => void store.confirmAndRecognize()}
          />
        );
      case 'form':
        return (
          <FormScreen
            theme={theme}
            state={appState}
            onBack={() => store.navigate('home')}
            onSwitchTemplate={(id) => void store.switchActiveFormTemplate(id)}
            onUpdateField={(k, v) => store.updateFormField(k, v)}
            onPeekOriginal={(k) => void store.peekFieldOriginal(k)}
            onSubmit={() => void store.submitActiveForm()}
            onConfirmWriteApproval={(d) => void store.confirmFormWriteApproval(d)}
          />
        );
      case 'artifact':
        return (
          <ArtifactScreen
            theme={theme}
            state={appState}
            onBack={() => store.navigate('task')}
            onChangePage={(page) => {
              const id = appState.activeArtifactPreview?.artifactId;
              if (id) void store.openArtifactPreview(id, { page });
            }}
            onRequestModification={(instruction) =>
              void store.requestArtifactModification(instruction)
            }
            onShare={() => void store.shareActiveArtifact()}
            onOpenOnDesktop={() => void store.openActiveArtifactOnDesktop()}
          />
        );
    }
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.bg }]} edges={['top', 'bottom']}>
        <StatusBar style={theme.kind === 'dark' ? 'light' : 'dark'} />
        <View style={styles.fill}>{renderScreen()}</View>
        {showTabBar ? (
          <TabBar theme={theme} items={tabItems} onSelect={(tab) => store.navigate(tab)} />
        ) : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
