import {
  NativeEventEmitter,
  NativeModules,
  Platform,
  EmitterSubscription,
} from 'react-native';

export interface SegmentJob {
  index: number;
  url: string;
  outputPath: string;
  readPts?: boolean;
}

export interface DownloadBatchOptions {
  taskId: string;
  jobs: SegmentJob[];
  concurrency?: number;
  maxRetries?: number;
  headers?: Record<string, string>;
  notificationTitle?: string;
}

export interface SegmentResult {
  index: number;
  ok: boolean;
  bytes?: number;
  firstPts?: number;
  httpStatus?: number;
  error?: string;
}

export interface ProgressEvent {
  taskId: string;
  completedCount: number;
  totalCount: number;
  bytesWritten: number;
  speedBytesPerSec: number;
}

interface NativeTtrgDownloaderInterface {
  startBatch(options: DownloadBatchOptions): Promise<{ results: SegmentResult[] }>;
  cancelBatch(taskId: string): Promise<void>;
  getFreeDiskSpaceBytes(): Promise<number>;
  excludeFromBackup(path: string): Promise<void>;
  setOrientation?(mode: 'portrait' | 'landscape' | 'auto'): void;
  setImmersive?(enabled: boolean): void;
}

const NativeTtrgDownloader: NativeTtrgDownloaderInterface | undefined =
  NativeModules.TtrgDownloader;

const eventEmitter = NativeTtrgDownloader
  ? new NativeEventEmitter(NativeModules.TtrgDownloader)
  : null;

export function isNativeTtrgAvailable(): boolean {
  return !!NativeTtrgDownloader;
}

export async function startNativeBatch(
  options: DownloadBatchOptions,
): Promise<{ results: SegmentResult[] }> {
  if (!NativeTtrgDownloader) {
    throw new Error(
      `Native module TtrgDownloader chưa khả dụng trên nền tảng ${Platform.OS}. Hãy build lại bản native.`,
    );
  }
  return NativeTtrgDownloader.startBatch(options);
}

export async function cancelNativeBatch(taskId: string): Promise<void> {
  if (!NativeTtrgDownloader) return;
  return NativeTtrgDownloader.cancelBatch(taskId);
}

export async function getFreeDiskSpaceBytes(): Promise<number> {
  if (!NativeTtrgDownloader) {
    // Fallback large value if native module is missing (e.g. in tests)
    return 10 * 1024 * 1024 * 1024;
  }
  return NativeTtrgDownloader.getFreeDiskSpaceBytes();
}

export async function excludeFromBackup(path: string): Promise<void> {
  if (!NativeTtrgDownloader) return;
  return NativeTtrgDownloader.excludeFromBackup(path);
}

export function subscribeTtrgProgress(
  listener: (event: ProgressEvent) => void,
): EmitterSubscription | null {
  if (!eventEmitter) return null;
  return eventEmitter.addListener('TtrgDownloadProgress', listener);
}

export function setScreenOrientation(
  mode: 'portrait' | 'landscape' | 'auto',
): void {
  try {
    NativeTtrgDownloader?.setOrientation?.(mode);
  } catch {
    // Ignore on platforms without native orientation helper
  }
}

export function setImmersiveMode(enabled: boolean): void {
  try {
    NativeTtrgDownloader?.setImmersive?.(enabled);
  } catch {
    // Ignore
  }
}
