/**
 * Cấu hình URL manifest & phiên bản JS hiện tại cho Hybrid Updater.
 * - Khi chỉ thay đổi code JS/TS: tăng `CURRENT_JS_VERSION` và build OTA bundle.
 * - Khi thay đổi native Android (`android/`): tăng `versionCode` trong `android/app/build.gradle`
 *   và build file `.apk` mới.
 */
export const UPDATE_MANIFEST_URL =
  'https://github.com/sontn2411/cinastream-mobile-app/releases/latest/download/version.json';

export const CURRENT_JS_VERSION = '1.0.0';

export const UPDATE_CHECK_TIMEOUT_MS = 8000;
