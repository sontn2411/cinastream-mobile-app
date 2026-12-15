# Hướng dẫn phát hành cập nhật (Hybrid Update: OTA JS + APK)

Ứng dụng **Cinastream** (`playFlim`) sử dụng cơ chế **Hybrid Update** để tự động kiểm tra và cập nhật khi người dùng mở app (hoặc bấm **Kiểm tra cập nhật** trong **Cài đặt**):

- **OTA JS Bundle:** Dùng khi chỉ thay đổi code JavaScript/TypeScript hoặc giao diện (không sửa `android/` và không cài thư viện native mới). App tải `ota-bundle.zip` (gồm `index.android.bundle` + assets/logo), giải nén, kiểm tra `sha256` và tự khởi động lại để áp dụng ngay.
- **APK Native:** Dùng khi thay đổi code native (`android/`), quyền `AndroidManifest.xml`, cấu hình Gradle hoặc thêm thư viện native mới. App tải file `.apk`, kiểm tra `sha256` và mở trình cài đặt Android để cập nhật đè.

---

## 1. Các file liên quan trong dự án

- Cấu hình phiên bản & URL manifest: [src/services/updaterConfig.ts](src/services/updaterConfig.ts)
- Logic kiểm tra, tải và xác thực SHA-256: [src/services/appUpdater.ts](src/services/appUpdater.ts)
- State & Popup cập nhật: [src/store/useUpdaterStore.ts](src/store/useUpdaterStore.ts), [src/components/UpdateModal.tsx](src/components/UpdateModal.tsx)
- Native Android (nạp bundle OTA, rollback khi crash, cài APK): [AppUpdaterModule.kt](android/app/src/main/java/com/playflim/updater/AppUpdaterModule.kt), [MainApplication.kt](android/app/src/main/java/com/playflim/MainApplication.kt)
- Script đóng gói OTA & sinh `version.json`: [scripts/build-ota.js](scripts/build-ota.js)

URL mặc định kiểm tra cập nhật:
`https://github.com/sontn2411/cinastream-mobile-app/releases/latest/download/version.json`

---

## 2. Quy trình phát hành bản cập nhật JS (OTA)

Áp dụng khi **chỉ sửa code trong `src/` hoặc `App.tsx`** (không đụng `android/` và không thêm package native):

1. Mở [src/services/updaterConfig.ts](src/services/updaterConfig.ts) và tăng `CURRENT_JS_VERSION` (ví dụ `'1.0.0'` -> `'1.0.1'`).
2. Chạy lệnh đóng gói bundle OTA:
   ```bash
   npm run build:ota
   ```
   Lệnh này sẽ tạo ra 2 file trong thư mục `dist/ota/`:
   - `dist/ota/ota-bundle.zip` (chứa `index.android.bundle` và các thư mục `drawable-*` assets/logo)
   - `dist/ota/version.json` (đã điền sẵn `jsVersion`, `targetNativeVersionCode` và `sha256` của file zip)
3. Mở `dist/ota/version.json`, cập nhật nội dung `ota.changelog` (và bật `ota.forceUpdate: true` nếu muốn bắt buộc cập nhật).
4. Lên GitHub -> mục **Releases** -> **Draft a new release**:
   - **Tag:** đặt đúng theo mẫu `ota-<jsVersion>` (ví dụ `ota-1.0.1`) để khớp với `ota.bundleUrl` trong `version.json`.
   - Giữ tùy chọn **Set as the latest release** (không đánh dấu *pre-release*).
   - Upload **cả 2 file** `ota-bundle.zip` và `version.json` vào Release này rồi bấm **Publish release**.

---

## 3. Quy trình phát hành bản cập nhật Core (APK)

Áp dụng khi **có sửa code trong `android/`** hoặc **cài thêm thư viện native mới**:

1. Mở [android/app/build.gradle](android/app/build.gradle) và tăng cả `versionCode` lẫn `versionName`:
   ```groovy
   versionCode 2
   versionName "1.1.0"
   ```
2. Cập nhật `CURRENT_JS_VERSION` trong [src/services/updaterConfig.ts](src/services/updaterConfig.ts) cho đồng bộ (ví dụ `'1.1.0'`).
3. Build file APK release:
   ```bash
   npm run build:apk
   ```
   File APK tạo ra nằm tại: `android/app/build/outputs/apk/release/app-release.apk`.
4. Chạy tiếp lệnh sau để sinh `dist/ota/version.json` kèm sẵn `sha256` của file APK vừa build:
   ```bash
   npm run build:ota
   ```
5. Mở `dist/ota/version.json`, cập nhật `native.changelog` (và `native.forceUpdate` nếu cần).
6. Lên GitHub -> **Releases** -> **Draft a new release**:
   - **Tag:** đặt đúng theo mẫu `v<versionName>` (ví dụ `v1.1.0`) để khớp với `native.apkUrl` trong `version.json`.
   - Giữ tùy chọn **Set as the latest release**.
   - Upload **cả 2 file** `app-release.apk` và `version.json` rồi bấm **Publish release**.

---

## 4. Lưu ý quan trọng khi test & vận hành

- **Phải test OTA trên bản Release APK:** Bản Debug chạy qua Metro bundler sẽ luôn ưu tiên nạp code từ Metro server, không nạp bundle OTA offline.
- **Đảm bảo APK nền khác phiên bản với bản OTA:** Bản cài trên điện thoại phải được build *trước* khi tăng `CURRENT_JS_VERSION`, khi mở app mới phát hiện chênh lệch và hiện popup.
- **Repo Public:** Đường dẫn `/releases/latest/download/version.json` yêu cầu repo GitHub phải ở chế độ **Public**. Nếu repo code chính là Private, hãy tạo 1 repo Public riêng chỉ để chứa Releases và cập nhật lại `UPDATE_MANIFEST_URL` trong [src/services/updaterConfig.ts](src/services/updaterConfig.ts).
- **Keystore đồng nhất:** Mọi bản APK phát hành phải ký bằng cùng một keystore thì Android mới cho phép cài đè mà không mất dữ liệu offline.
- **Tự động Rollback:** Nếu bundle OTA mới tải về gặp lỗi khiến app crash trước khi mount xong, lần mở app kế tiếp native sẽ tự động quay về bundle gốc nằm trong APK.
