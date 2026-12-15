const { execSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const otaOutDir = path.join(rootDir, 'dist', 'ota');
const bundlePath = path.join(otaOutDir, 'index.android.bundle');
const apkPath = path.join(
  rootDir,
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk',
);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function readUpdaterConfig() {
  const configPath = path.join(rootDir, 'src', 'services', 'updaterConfig.ts');
  const content = fs.readFileSync(configPath, 'utf8');
  const match = content.match(/CURRENT_JS_VERSION\s*=\s*['"]([^'"]+)['"]/);
  return match ? match[1] : '1.0.0';
}

function readGradleVersion() {
  const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
  const content = fs.readFileSync(gradlePath, 'utf8');
  const codeMatch = content.match(/versionCode\s+(\d+)/);
  const nameMatch = content.match(/versionName\s+["']([^"']+)["']/);
  return {
    versionCode: codeMatch ? Number(codeMatch[1]) : 1,
    versionName: nameMatch ? nameMatch[1] : '1.0',
  };
}

fs.mkdirSync(otaOutDir, { recursive: true });

console.log('Building Android OTA JS bundle...');
execSync(
  `npx react-native bundle --platform android --dev false --entry-file index.js --bundle-output "${bundlePath}"`,
  { cwd: rootDir, stdio: 'inherit' },
);

const bundleHash = sha256File(bundlePath);
const jsVersion = readUpdaterConfig();
const nativeVer = readGradleVersion();

const manifest = {
  native: {
    versionCode: nativeVer.versionCode,
    versionName: nativeVer.versionName,
    apkUrl: `https://github.com/sontn2411/cinastream-mobile-app/releases/download/v${nativeVer.versionName}/app-release.apk`,
    sha256: fs.existsSync(apkPath) ? sha256File(apkPath) : '<sha256-cua-file-apk>',
    changelog: 'Mo ta thay doi ban APK...',
    forceUpdate: false,
  },
  ota: {
    targetNativeVersionCode: nativeVer.versionCode,
    jsVersion,
    bundleUrl: `https://github.com/sontn2411/cinastream-mobile-app/releases/download/ota-${jsVersion}/index.android.bundle`,
    sha256: bundleHash,
    changelog: 'Mo ta thay doi ban JS...',
    forceUpdate: false,
  },
};

const manifestOutPath = path.join(otaOutDir, 'version.json');
fs.writeFileSync(manifestOutPath, JSON.stringify(manifest, null, 2), 'utf8');

console.log('\nOTA build completed!');
console.log(`Bundle: ${bundlePath}`);
console.log(`SHA-256: ${bundleHash}`);
console.log(`Sample version.json written to: ${manifestOutPath}`);
