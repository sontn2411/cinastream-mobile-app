import { NativeModules, Platform } from 'react-native';
import axios from 'axios';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {
  CURRENT_JS_VERSION,
  UPDATE_CHECK_TIMEOUT_MS,
  UPDATE_MANIFEST_URL,
} from './updaterConfig';

export interface NativeUpdateInfo {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256?: string;
  changelog?: string;
  forceUpdate?: boolean;
}

export interface OtaUpdateInfo {
  targetNativeVersionCode: number;
  jsVersion: string;
  bundleUrl: string;
  sha256: string;
  changelog?: string;
  forceUpdate?: boolean;
}

export interface UpdateManifest {
  native?: NativeUpdateInfo;
  ota?: OtaUpdateInfo;
}

export type AvailableUpdate =
  | { kind: 'apk'; info: NativeUpdateInfo }
  | { kind: 'ota'; info: OtaUpdateInfo };

export interface AppVersionInfo {
  versionCode: number;
  versionName: string;
  jsVersion: string;
  isUsingOtaBundle: boolean;
}

interface NativeAppUpdaterSpec {
  getAppVersionInfo(): Promise<{
    versionCode: number;
    versionName: string;
    activeOtaJsVersion: string | null;
    isUsingOtaBundle: boolean;
  }>;
  sha256File(filePath: string): Promise<string>;
  stageOtaBundle(
    bundlePath: string,
    nativeVersionCode: number,
    jsVersion: string,
  ): Promise<boolean>;
  extractZip(zipPath: string, destDir: string): Promise<boolean>;
  markBundleBootSuccess(): Promise<boolean>;
  restartApp(): Promise<boolean>;
  installApk(filePath: string): Promise<{
    started: boolean;
    needsPermission: boolean;
  }>;
}

const NativeAppUpdater: NativeAppUpdaterSpec | undefined =
  Platform.OS === 'android' ? NativeModules.AppUpdater : undefined;

export function resolveAvailableUpdate(
  manifest: UpdateManifest | null | undefined,
  currentVersionCode: number,
  currentJsVersion: string,
): AvailableUpdate | null {
  if (!manifest) return null;

  if (
    manifest.native &&
    typeof manifest.native.versionCode === 'number' &&
    manifest.native.versionCode > currentVersionCode &&
    manifest.native.apkUrl
  ) {
    return { kind: 'apk', info: manifest.native };
  }

  if (
    manifest.ota &&
    manifest.ota.targetNativeVersionCode === currentVersionCode &&
    manifest.ota.jsVersion &&
    manifest.ota.jsVersion !== currentJsVersion &&
    manifest.ota.bundleUrl &&
    manifest.ota.sha256
  ) {
    return { kind: 'ota', info: manifest.ota };
  }

  return null;
}

export async function getEffectiveAppVersion(): Promise<AppVersionInfo> {
  if (!NativeAppUpdater) {
    return {
      versionCode: 1,
      versionName: '1.0',
      jsVersion: CURRENT_JS_VERSION,
      isUsingOtaBundle: false,
    };
  }
  const info = await NativeAppUpdater.getAppVersionInfo();
  return {
    versionCode: info.versionCode,
    versionName: info.versionName,
    jsVersion: info.activeOtaJsVersion || CURRENT_JS_VERSION,
    isUsingOtaBundle: info.isUsingOtaBundle,
  };
}

export async function markBundleBootSuccess(): Promise<void> {
  if (!NativeAppUpdater) return;
  try {
    await NativeAppUpdater.markBundleBootSuccess();
  } catch {
    // Ignore boot-ack errors
  }
}

export async function checkForAppUpdate(
  manifestUrl: string = UPDATE_MANIFEST_URL,
): Promise<{
  update: AvailableUpdate | null;
  current: AppVersionInfo;
}> {
  const current = await getEffectiveAppVersion();
  const separator = manifestUrl.includes('?') ? '&' : '?';
  const res = await axios.get<UpdateManifest>(
    `${manifestUrl}${separator}t=${Date.now()}`,
    {
      timeout: UPDATE_CHECK_TIMEOUT_MS,
      headers: {
        'Cache-Control': 'no-cache',
      },
    },
  );
  const update = resolveAvailableUpdate(
    res.data,
    current.versionCode,
    current.jsVersion,
  );
  return { update, current };
}

async function ensureDir(dirPath: string): Promise<void> {
  if (await ReactNativeBlobUtil.fs.exists(dirPath)) return;
  try {
    await ReactNativeBlobUtil.fs.mkdir(dirPath);
  } catch (err) {
    if (!(await ReactNativeBlobUtil.fs.exists(dirPath))) {
      throw err;
    }
  }
}

export async function downloadAndApplyOta(
  ota: OtaUpdateInfo,
  onProgress?: (pct: number, receivedBytes: number, totalBytes: number) => void,
): Promise<void> {
  if (!NativeAppUpdater) {
    throw new Error('OTA chỉ hỗ trợ trên Android.');
  }

  const safeVersion = ota.jsVersion.replace(/[^a-zA-Z0-9._-]/g, '_');
  const otaDir = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/ota/${safeVersion}`;
  await ensureDir(otaDir);
  const bundlePath = `${otaDir}/index.android.bundle`;
  const isZipPackage = ota.bundleUrl.toLowerCase().split('?')[0].endsWith('.zip');
  const downloadPath = isZipPackage ? `${otaDir}/ota-bundle.zip` : bundlePath;

  if (await ReactNativeBlobUtil.fs.exists(downloadPath)) {
    await ReactNativeBlobUtil.fs.unlink(downloadPath).catch(() => {});
  }

  const task = ReactNativeBlobUtil.config({
    path: downloadPath,
    overwrite: true,
  }).fetch('GET', ota.bundleUrl);

  task.progress((received, total) => {
    const rec = Number(received) || 0;
    const tot = Number(total) || 0;
    const pct = tot > 0 ? Math.min(99, Math.round((rec / tot) * 100)) : 0;
    onProgress?.(pct, rec, tot);
  });

  const res = await task;
  const status = res.info().status;
  if (status < 200 || status >= 300) {
    await ReactNativeBlobUtil.fs.unlink(downloadPath).catch(() => {});
    throw new Error(`Tải bản cập nhật JS thất bại (HTTP ${status}).`);
  }

  const actualHash = await NativeAppUpdater.sha256File(downloadPath);
  if (actualHash.toLowerCase() !== ota.sha256.trim().toLowerCase()) {
    await ReactNativeBlobUtil.fs.unlink(downloadPath).catch(() => {});
    throw new Error('File cập nhật JS bị lỗi hoặc sai chữ ký SHA-256.');
  }

  if (isZipPackage) {
    await NativeAppUpdater.extractZip(downloadPath, otaDir);
    await ReactNativeBlobUtil.fs.unlink(downloadPath).catch(() => {});
    if (!(await ReactNativeBlobUtil.fs.exists(bundlePath))) {
      throw new Error('Gói cập nhật OTA không chứa file index.android.bundle.');
    }
  }

  onProgress?.(100, 1, 1);
  await NativeAppUpdater.stageOtaBundle(
    bundlePath,
    ota.targetNativeVersionCode,
    ota.jsVersion,
  );
  await NativeAppUpdater.restartApp();
}

export function getCachedApkPath(versionName: string): string {
  const safeVer = versionName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${ReactNativeBlobUtil.fs.dirs.CacheDir}/updates/cinastream-${safeVer}.apk`;
}

export async function hasValidCachedApk(
  apk: NativeUpdateInfo,
): Promise<string | null> {
  if (!NativeAppUpdater) return null;
  const apkPath = getCachedApkPath(apk.versionName);
  try {
    if (!(await ReactNativeBlobUtil.fs.exists(apkPath))) {
      return null;
    }
    const stat = await ReactNativeBlobUtil.fs.stat(apkPath);
    if (!Number(stat.size)) {
      await ReactNativeBlobUtil.fs.unlink(apkPath).catch(() => {});
      return null;
    }
    if (apk.sha256) {
      const actualHash = await NativeAppUpdater.sha256File(apkPath);
      if (actualHash.toLowerCase() !== apk.sha256.trim().toLowerCase()) {
        await ReactNativeBlobUtil.fs.unlink(apkPath).catch(() => {});
        return null;
      }
    }
    return apkPath;
  } catch {
    return null;
  }
}

export async function cleanupUnusedCachedApks(
  keepVersionName?: string,
): Promise<void> {
  if (Platform.OS !== 'android') return;
  const updatesDir = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/updates`;
  try {
    if (!(await ReactNativeBlobUtil.fs.exists(updatesDir))) return;
    const files = await ReactNativeBlobUtil.fs.ls(updatesDir);
    const keepFile = keepVersionName
      ? `cinastream-${keepVersionName.replace(/[^a-zA-Z0-9._-]/g, '_')}.apk`
      : null;
    for (const file of files) {
      if (keepFile && file === keepFile) continue;
      await ReactNativeBlobUtil.fs.unlink(`${updatesDir}/${file}`).catch(() => {});
    }
  } catch {
    // Ignore cleanup errors
  }
}

export async function downloadAndInstallApk(
  apk: NativeUpdateInfo,
  onProgress?: (pct: number, receivedBytes: number, totalBytes: number) => void,
): Promise<{
  filePath: string;
  started: boolean;
  needsPermission: boolean;
}> {
  if (!NativeAppUpdater) {
    throw new Error('Cập nhật APK chỉ hỗ trợ trên Android.');
  }

  // Reuse already-downloaded APK (e.g., if Android restarted app after granting install permission)
  const cachedPath = await hasValidCachedApk(apk);
  if (cachedPath) {
    onProgress?.(100, 1, 1);
    const installRes = await NativeAppUpdater.installApk(cachedPath);
    return {
      filePath: cachedPath,
      started: installRes.started,
      needsPermission: installRes.needsPermission,
    };
  }

  const updatesDir = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/updates`;
  await ensureDir(updatesDir);
  await cleanupUnusedCachedApks(apk.versionName);
  const apkPath = getCachedApkPath(apk.versionName);

  if (await ReactNativeBlobUtil.fs.exists(apkPath)) {
    await ReactNativeBlobUtil.fs.unlink(apkPath).catch(() => {});
  }

  const task = ReactNativeBlobUtil.config({
    path: apkPath,
    overwrite: true,
  }).fetch('GET', apk.apkUrl);

  task.progress((received, total) => {
    const rec = Number(received) || 0;
    const tot = Number(total) || 0;
    const pct = tot > 0 ? Math.min(99, Math.round((rec / tot) * 100)) : 0;
    onProgress?.(pct, rec, tot);
  });

  const res = await task;
  const status = res.info().status;
  if (status < 200 || status >= 300) {
    await ReactNativeBlobUtil.fs.unlink(apkPath).catch(() => {});
    throw new Error(`Tải file APK thất bại (HTTP ${status}).`);
  }

  if (apk.sha256) {
    const actualHash = await NativeAppUpdater.sha256File(apkPath);
    if (actualHash.toLowerCase() !== apk.sha256.trim().toLowerCase()) {
      await ReactNativeBlobUtil.fs.unlink(apkPath).catch(() => {});
      throw new Error('File APK tải về bị lỗi hoặc sai chữ ký SHA-256.');
    }
  }

  onProgress?.(100, 1, 1);
  const installRes = await NativeAppUpdater.installApk(apkPath);
  return {
    filePath: apkPath,
    started: installRes.started,
    needsPermission: installRes.needsPermission,
  };
}

export async function triggerInstallApk(filePath: string): Promise<{
  started: boolean;
  needsPermission: boolean;
}> {
  if (!NativeAppUpdater) {
    throw new Error('Cập nhật APK chỉ hỗ trợ trên Android.');
  }
  return NativeAppUpdater.installApk(filePath);
}
