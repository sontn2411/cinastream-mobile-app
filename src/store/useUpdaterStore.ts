import { Platform } from 'react-native';
import { create } from 'zustand';
import {
  AppVersionInfo,
  AvailableUpdate,
  checkForAppUpdate,
  cleanupUnusedCachedApks,
  downloadAndApplyOta,
  downloadAndInstallApk,
  getEffectiveAppVersion,
  hasValidCachedApk,
  triggerInstallApk,
} from '../services/appUpdater';
import { useDialogStore } from './useDialogStore';

interface UpdaterState {
  versionInfo: AppVersionInfo | null;
  hasAutoChecked: boolean;
  isChecking: boolean;
  availableUpdate: AvailableUpdate | null;
  showModal: boolean;
  isDownloading: boolean;
  progress: number;
  receivedBytes: number;
  totalBytes: number;
  error: string | null;
  downloadedApkPath: string | null;
  needsInstallPermission: boolean;

  loadVersionInfo: () => Promise<void>;
  checkUpdate: (options?: { silent?: boolean }) => Promise<void>;
  startUpdate: () => Promise<void>;
  retryInstallApk: () => Promise<void>;
  dismissModal: () => void;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  versionInfo: null,
  hasAutoChecked: false,
  isChecking: false,
  availableUpdate: null,
  showModal: false,
  isDownloading: false,
  progress: 0,
  receivedBytes: 0,
  totalBytes: 0,
  error: null,
  downloadedApkPath: null,
  needsInstallPermission: false,

  loadVersionInfo: async () => {
    try {
      const info = await getEffectiveAppVersion();
      set({ versionInfo: info });
    } catch {
      // Ignore
    }
  },

  checkUpdate: async options => {
    if (Platform.OS !== 'android') return;
    const silent = options?.silent ?? false;
    if (get().isChecking || get().isDownloading) return;
    if (silent && get().hasAutoChecked) return;

    set({
      isChecking: true,
      error: null,
      ...(silent ? { hasAutoChecked: true } : {}),
    });

    try {
      const { update, current } = await checkForAppUpdate();
      let cachedApkPath: string | null = null;
      if (update?.kind === 'apk') {
        cachedApkPath = await hasValidCachedApk(update.info);
      } else if (!update) {
        cleanupUnusedCachedApks().catch(() => {});
      }

      set({
        versionInfo: current,
        availableUpdate: update,
        downloadedApkPath: cachedApkPath,
        needsInstallPermission: false,
        showModal: Boolean(update),
        isChecking: false,
      });

      if (!update && !silent) {
        useDialogStore.getState().showDialog({
          title: 'Đã là bản mới nhất',
          message: `Bạn đang dùng phiên bản ${current.versionName} (JS ${current.jsVersion}).`,
        });
      }
    } catch (err: any) {
      set({ isChecking: false });
      if (!silent) {
        useDialogStore.getState().showDialog({
          title: 'Không thể kiểm tra cập nhật',
          message:
            err?.message ||
            'Vui lòng kiểm tra kết nối mạng hoặc cấu hình version.json.',
        });
      }
    }
  },

  startUpdate: async () => {
    const { availableUpdate, isDownloading } = get();
    if (!availableUpdate || isDownloading) return;

    set({
      isDownloading: true,
      progress: 0,
      receivedBytes: 0,
      totalBytes: 0,
      error: null,
      needsInstallPermission: false,
    });

    try {
      if (availableUpdate.kind === 'ota') {
        await downloadAndApplyOta(
          availableUpdate.info,
          (pct, receivedBytes, totalBytes) => {
            set({ progress: pct, receivedBytes, totalBytes });
          },
        );
        set({ isDownloading: false, showModal: false });
      } else {
        const res = await downloadAndInstallApk(
          availableUpdate.info,
          (pct, receivedBytes, totalBytes) => {
            set({ progress: pct, receivedBytes, totalBytes });
          },
        );
        set({
          isDownloading: false,
          downloadedApkPath: res.filePath,
          needsInstallPermission: res.needsPermission,
          showModal: res.needsPermission,
        });
      }
    } catch (err: any) {
      set({
        isDownloading: false,
        error: err?.message || 'Tải bản cập nhật thất bại.',
      });
    }
  },

  retryInstallApk: async () => {
    const { downloadedApkPath } = get();
    if (!downloadedApkPath) return;
    try {
      const res = await triggerInstallApk(downloadedApkPath);
      set({
        needsInstallPermission: res.needsPermission,
        showModal: res.needsPermission,
        error: null,
      });
    } catch (err: any) {
      set({
        error: err?.message || 'Không thể mở trình cài đặt APK.',
      });
    }
  },

  dismissModal: () => {
    const { availableUpdate, isDownloading } = get();
    if (isDownloading) return;
    if (availableUpdate?.info.forceUpdate) return;
    set({ showModal: false, error: null });
  },
}));
