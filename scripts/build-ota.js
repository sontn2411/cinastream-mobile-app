const { execSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const otaOutDir = path.join(rootDir, 'dist', 'ota');
const packageDir = path.join(otaOutDir, 'package');
const bundlePath = path.join(packageDir, 'index.android.bundle');
const zipPath = path.join(otaOutDir, 'ota-bundle.zip');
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

fs.rmSync(packageDir, { recursive: true, force: true });
fs.mkdirSync(packageDir, { recursive: true });
if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

console.log('Building Android OTA JS bundle + assets...');
execSync(
  `npx react-native bundle --platform android --dev false --entry-file index.js --bundle-output "${bundlePath}" --assets-dest "${packageDir}"`,
  { cwd: rootDir, stdio: 'inherit' },
);

console.log('Packaging ota-bundle.zip...');
if (process.platform === 'win32') {
  execSync(
    `powershell -NoProfile -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${packageDir}', '${zipPath}')"`,
    { cwd: rootDir, stdio: 'inherit' },
  );
} else {
  execSync(`zip -r "${zipPath}" .`, { cwd: packageDir, stdio: 'inherit' });
}

const zipHash = sha256File(zipPath);
const jsVersion = readUpdaterConfig();
const nativeVer = readGradleVersion();

const manifest = {
  native: {
    versionCode: nativeVer.versionCode,
    versionName: nativeVer.versionName,
    apkUrl: `https://github.com/sontn2411/cinastream-mobile-app/releases/download/v${nativeVer.versionName}/cinastream-mobile-beta-v.${nativeVer.versionName}.apk`,
    ...(fs.existsSync(apkPath) ? { sha256: sha256File(apkPath) } : {}),
    changelog: 'Mo ta thay doi ban APK...',
    forceUpdate: false,
  },
  ota: {
    targetNativeVersionCode: nativeVer.versionCode,
    jsVersion,
    bundleUrl: `https://github.com/sontn2411/cinastream-mobile-app/releases/download/ota-${jsVersion}/ota-bundle.zip`,
    sha256: zipHash,
    changelog: 'Mo ta thay doi ban JS...',
    forceUpdate: false,
  },
};

const manifestOutPath = path.join(otaOutDir, 'version.json');
fs.writeFileSync(manifestOutPath, JSON.stringify(manifest, null, 2), 'utf8');

console.log('\nOTA build completed!');
console.log(`Zip package: ${zipPath}`);
console.log(`SHA-256: ${zipHash}`);
console.log(`Sample version.json written to: ${manifestOutPath}`);
