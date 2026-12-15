import { resolveAvailableUpdate, UpdateManifest } from '../src/services/appUpdater';

describe('resolveAvailableUpdate', () => {
  const baseManifest: UpdateManifest = {
    native: {
      versionCode: 2,
      versionName: '1.1.0',
      apkUrl: 'https://example.com/app-v1.1.0.apk',
      sha256: 'abc',
      changelog: 'Native fix',
    },
    ota: {
      targetNativeVersionCode: 2,
      jsVersion: '1.1.0-ota.1',
      bundleUrl: 'https://example.com/index.android.bundle',
      sha256: 'def123',
      changelog: 'JS fix',
    },
  };

  it('prioritizes APK update when native versionCode is newer', () => {
    const result = resolveAvailableUpdate(baseManifest, 1, '1.0.0');
    expect(result).toEqual({
      kind: 'apk',
      info: baseManifest.native,
    });
  });

  it('returns OTA update when native versionCode matches and jsVersion differs', () => {
    const result = resolveAvailableUpdate(baseManifest, 2, '1.1.0');
    expect(result).toEqual({
      kind: 'ota',
      info: baseManifest.ota,
    });
  });

  it('returns null when both native versionCode and jsVersion match', () => {
    const result = resolveAvailableUpdate(baseManifest, 2, '1.1.0-ota.1');
    expect(result).toBeNull();
  });

  it('ignores OTA when targetNativeVersionCode does not match current app', () => {
    const otaOnly: UpdateManifest = {
      ota: {
        targetNativeVersionCode: 3,
        jsVersion: '1.2.0-ota.1',
        bundleUrl: 'https://example.com/index.android.bundle',
        sha256: 'def123',
      },
    };
    expect(resolveAvailableUpdate(otaOnly, 2, '1.1.0')).toBeNull();
  });

  it('ignores OTA without sha256 or bundleUrl', () => {
    const invalidOta: UpdateManifest = {
      ota: {
        targetNativeVersionCode: 2,
        jsVersion: '1.1.0-ota.2',
        bundleUrl: 'https://example.com/index.android.bundle',
        sha256: '',
      },
    };
    expect(resolveAvailableUpdate(invalidOta, 2, '1.1.0')).toBeNull();
  });

  it('returns null for empty manifest', () => {
    expect(resolveAvailableUpdate(null, 1, '1.0.0')).toBeNull();
  });
});
