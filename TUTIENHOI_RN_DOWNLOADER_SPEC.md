# Đặc Tả Kỹ Thuật & Kế Hoạch Triển Khai: App Tải Phim tutienhoi.com (React Native)

> **Mục đích tài liệu**: Đặc tả kỹ thuật đầy đủ (AI-ready specification) để lập trình viên hoặc AI coding agent triển khai ngay app **React Native (Android & iOS)** cho phép duyệt `tutienhoi.com` bằng WebView, quét phim và tải về xem offline kiểu YouTube với **1080p/480p**, bản **Lồng tiếng (Nam/Nữ)** hoặc **Vietsub (tiếng gốc + phụ đề tiếng Việt)**.
>
> **Phạm vi sử dụng**: App **nội bộ, chỉ một người dùng (chủ sở hữu)**. Không phát hành lên App Store / Google Play, nên không cần tuân thủ chính sách store. Phân phối:
>
> - **Android**: cài trực tiếp file APK (sideload). **Khuyến nghị làm Android trước.**
> - **iOS**: cài qua Xcode bằng Apple ID cá nhân (tài khoản miễn phí phải ký lại app mỗi 7 ngày; tài khoản Developer trả phí có hạn 1 năm).

---

## 1. Bối Cảnh, Luồng Người Dùng & Kết Quả Reverse-Engineering

### 1.1. Luồng trải nghiệm người dùng

1. Mở màn hình **Trình duyệt tích hợp (`react-native-webview`)** tại `https://tutienhoi.com`, tìm và chọn phim như trình duyệt bình thường (popup/redirect quảng cáo bị chặn, xem mục 3.1).
2. Thanh điều khiển gồm Back, Forward, Reload, URL hiện tại và **nút nổi "Quét & Kiểm tra phim"**. Nút này nổi bật khi URL khớp trang xem phim `/xem-phim/` hoặc `/watch/`.
3. Bấm **"Quét & Kiểm tra phim"**:
   - App trích xuất metadata: `movieId`, tên phim, ảnh bìa, danh sách tập `episodes`, các độ phân giải, các track audio (lồng tiếng/gốc), phụ đề, `media_version`.
   - **Không cần bấm Play**: mọi thông tin đều có sẵn trong HTML SSR và Master Playlist.
   - Nếu không tìm thấy phim -> thông báo: _"Hãy mở vào trang xem phim trước khi quét"_.
   - Nếu tìm thấy -> mở **BottomSheet Tùy chọn tải phim**:
     1. **Loại bản phim**:
        - **Lồng tiếng** -> chọn giọng **Nữ** (VD `Nữ - Vân Mộng`) hoặc **Nam** (VD `Nam - Huyền Kiếm`).
        - **Vietsub** -> âm thanh gốc (`Original`, `zh`) **kèm phụ đề tiếng Việt**.
     2. **Chất lượng**: `1080p` (mặc định) hoặc `480p`.
     3. **Chia phần theo số tập (KHÔNG cho tải trọn bộ một lần)**: chọn `10`, `20` _(mặc định)_, `30` hoặc `50` tập/phần. App tự sinh danh sách phần (VD phim 100 tập, mức 20 -> `Phần 1: Tập 1–20` … `Phần 5: Tập 81–100`), mỗi phần kèm **dung lượng ước tính**. Nếu tổng số tập `<=` mức chia thì chỉ có 1 phần.
     4. Chọn 1 hoặc nhiều phần -> **Bắt đầu tải**. Các phần vào hàng đợi và tải lần lượt. Tải xong phần nào xem được ngay phần đó, và có thể xóa lẻ từng phần.
4. Xem offline trong màn hình **"Tải xuống"** (kiểu YouTube): hiển thị _"Đang xem Tập X"_, nút chuyển tập trước/sau, tự xem tiếp từ vị trí dở.

### 1.2. Kết quả Reverse-Engineering (`tutienhoi.com`)

- **Nền tảng**: Next.js (App Router) phía sau Cloudflare.
- **Truy cập**: `GET` URL phim trả `200 OK`. Không CAPTCHA, không DRM, không iframe bên thứ ba. Hiện tại **không yêu cầu cookie/Referer** cho `.m3u8`, segment và `.srt`.
- **Cấu trúc phim**: toàn bộ các tập được gộp vào **1 luồng HLS duy nhất** (phim mẫu: 230 tập, ~198 phút). Danh sách tập là mảng mốc thời gian `{ no, start, duration }` (giây).
- **Tách luồng**: 1 luồng video (1080p/480p, không có tiếng) và nhiều luồng audio riêng (`Original` zh, `Vân Mộng` vi, `Huyền Kiếm` vi). Phụ đề là file `.srt` riêng.
- **Ngụy trang segment (cả video lẫn audio)**:
  1. Đuôi file giả xoay vòng: `0.css`, `1.js`, `2.ttf`, `3.woff2`, `4.svg`, `5.webp`, `6.png`, `7.jpg`, `8.css`…
  2. Mỗi segment là **ảnh PNG 24-bit RGB hợp lệ**. Pixel RGB chứa header `"TTRG"` + độ dài + **MPEG-TS thuần (không mã hóa)**.
- **Số liệu thực đo (phim mẫu)**:

| Luồng       | Thời lượng segment                  | Kích thước thực tế                                 | Bitrate thực tế            |
| :---------- | :---------------------------------- | :------------------------------------------------- | :------------------------- |
| Video 1080p | 3,000s                              | 0,49–1,30 MB/segment (TB ~0,92 MB)                 | **~2,4 Mbps ≈ 18 MB/phút** |
| Video 480p  | 3,000s                              | (chưa đo; `AVERAGE-BANDWIDTH` khai báo ~0,92 Mbps) | ~7 MB/phút (ước tính)      |
| Audio       | 6,016 / 6,016 / 5,973s (chu kỳ lặp) | ~28 KB PNG / ~49 KB TS                             | ~65 kbps                   |

> [!WARNING] > `BANDWIDTH=8460584` trong Master Playlist là **bitrate đỉnh**, không phải trung bình. Không được dùng giá trị này để ước tính dung lượng (sẽ sai khoảng 3 lần). Cả phim mẫu 1080p thực tế chỉ khoảng **~3,5 GB**, chứ không phải 12 GB.

---

## 2. Đặc Tả Giao Thức Dữ Liệu

### Bước 1: Lấy metadata từ HTML trang phim

- Request: `GET https://tutienhoi.com/xem-phim/<slug>-<id>/`. Server rewrite nội bộ sang `/watch/<movieId>` (header `x-middleware-rewrite`).
- Tìm tất cả các khối Next.js Flight payload:
  ```regex
  self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)
  ```
- Unescape từng chuỗi bằng `JSON.parse('"' + match[1] + '"')`, rồi nối lại thành chuỗi `rsc`.
- Trích object `"playback"`:
  - **Bắt buộc** dùng **balanced brace parser** (đếm `{}`/`[]`, bỏ qua ký tự trong chuỗi `"..."` và escape `\"`), bắt đầu từ ký tự `{` ngay sau `"playback":`, rồi `JSON.parse`.
  - **Không dùng regex** kiểu `/"playback":(\{.*?\})/`, vì sẽ bị cắt cụt ở object con.
- **Xử lý tham chiếu RSC**: Next.js có thể thay giá trị bằng tham chiếu, ví dụ `"episodes":"$4e"` hoặc `"$@4e"`. Khi gặp chuỗi bắt đầu bằng `$` + id hex:
  - Tìm dòng `4e:` trong `rsc` (mỗi dòng có dạng `<id>:<json>`) rồi parse giá trị của dòng đó.
  - Nếu không resolve được -> chuyển sang lớp dự phòng (mục 3.1).
- Cấu trúc thực tế:
  ```json
  {
    "movieId": "hg-530601",
    "playback": {
      "source": "hongguo",
      "hls_url": "/Gbs5Xkc-OQGB/<token>/i.m3u8",
      "mp4_url": null,
      "audio_tracks": [
        {
          "id": "27620",
          "label": "Nữ - Vân Mộng",
          "lang": "vi",
          "is_default": true,
          "hls_url": null
        },
        {
          "id": "27609",
          "label": "Nam - Huyền Kiếm",
          "lang": "vi",
          "is_default": false,
          "hls_url": null
        }
      ],
      "subtitles": [
        {
          "id": "27507",
          "label": "Việt Nam",
          "lang": "vi",
          "url": "/Gbs5Xkc-OQGB/<token>.srt",
          "format": "srt"
        }
      ],
      "default_audio_id": null,
      "media_version": "hg2-ff97213a...",
      "episodes": [
        { "no": 1, "start": 0, "duration": 128.147 },
        { "no": 2, "start": 128.147, "duration": 109.203 }
      ]
    }
  }
  ```
- **Ảnh bìa (`posterUrl`)**: lấy theo thứ tự ưu tiên:
  1. `thumbnailUrl[0]` trong JSON-LD `"@type":"VideoObject"` (có trong `rsc`/HTML);
  2. `<meta property="og:image">`.
- **Lưu ý tương thích**:
  - Mọi đường dẫn tương đối (`/...`) đều ghép với origin `https://tutienhoi.com`.
  - Nếu `mp4_url != null` và `hls_url == null` -> chuyển sang chế độ tải MP4 trực tiếp (chỉ chia phần theo byte-range nếu server hỗ trợ; nếu không thì tải nguyên file).
  - Nếu `audio_tracks[i].hls_url != null` -> dùng trực tiếp URL này thay vì tìm trong Master Playlist.
- **Token trong URL có thể hết hạn**: đoạn `<token>` trông như chuỗi mã hóa và có thể đổi theo thời gian hoặc theo deploy. Luôn lưu `pageUrl` + `media_version` để làm mới URL khi cần (mục 3.4).

### Bước 2: Parse Master Playlist (`i.m3u8`)

```m3u8
#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Original",DEFAULT=NO,AUTOSELECT=YES,LANGUAGE="zh",URI="/Gbs5Xkc-OQGB/.../i.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Vân Mộng",LANGUAGE="vi",DEFAULT=YES,AUTOSELECT=YES,STABLE-RENDITION-ID="27620",URI="/Gbs5Xkc-OQGB/.../i.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Huyền Kiếm",LANGUAGE="vi",DEFAULT=NO,AUTOSELECT=NO,STABLE-RENDITION-ID="27609",URI="/Gbs5Xkc-OQGB/.../i.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1341568,AVERAGE-BANDWIDTH=924445,RESOLUTION=854x480,AUDIO="audio"
/Gbs5Xkc-OQGB/.../i.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=8460584,RESOLUTION=1920x1080,AUDIO="audio"
/Gbs5Xkc-OQGB/.../i.m3u8
```

- **Map giọng lồng tiếng**: `STABLE-RENDITION-ID` (Master) === `audio_tracks[].id` (RSC). Từ đó lấy nhãn `Nữ - …` / `Nam - …`.
- **Track gốc**: `NAME="Original"`, hoặc track có `LANGUAGE != "vi"`.

### Bước 3: Parse Media Playlist (Video & Audio)

- Video: `#EXT-X-TARGETDURATION:3`, mỗi segment `3.000000`s. Audio: `#EXT-X-TARGETDURATION:6`, chu kỳ `6.016 / 6.016 / 5.973`s.
- `#EXT-X-PLAYLIST-TYPE:VOD`. Không có `#EXT-X-KEY` và `#EXT-X-MAP`.
- URL segment là đường dẫn tương đối so với thư mục chứa media playlist.
- Tính mốc tích lũy cho từng luồng: `seg[i] = { index, uri, duration, start, end }`.

> [!IMPORTANT] > **Không giả định timeline cộng dồn `#EXTINF` của audio và video khớp nhau tuyệt đối.** Phim mẫu: tổng video = 11.886s, tổng audio ≈ 11.895s, mảng tập = 11.888,3s, tức chênh nhau vài giây. Việc đồng bộ chính xác giữa hình và tiếng **phải dựa vào PTS** trong gói MPEG-TS (mục Bước 5).

### Bước 4: Giải mã `PNG -> TTRG -> MPEG-TS` (Video & Audio)

**Tự nhận diện định dạng segment**:

- `bytes[0] === 0x47 && bytes[188] === 0x47` -> MPEG-TS thuần, ghi thẳng ra đĩa.
- 8 byte đầu là `89 50 4E 47 0D 0A 1A 0A` -> giải mã theo quy trình bên dưới.

**Quy trình**:

1. Duyệt chunk PNG (`length uint32BE | type 4 ASCII | data | crc 4B`):
   - `IHDR` -> lấy `width`, `height`, `bitDepth` (phải là 8), `colorType` (`2`=RGB/`bpp=3`, `6`=RGBA/`bpp=4`).
   - Gom data của mọi chunk `IDAT`; dừng khi gặp `IEND`.
2. `zlib inflate` -> `raw`, độ dài phải bằng `height * (1 + width * bpp)`.
3. Unfilter scanline: hỗ trợ đủ 5 filter `0..4` (None/Sub/Up/Average/Paeth). Dữ liệu mẫu dùng filter `0`.
4. `pixels[0..3] == "TTRG"`; `tsLen = uint32BE(pixels, 4)`; kiểm tra `tsLen > 0`, `tsLen % 188 == 0`, `8 + tsLen <= pixels.length`.
5. `ts = pixels[8 .. 8 + tsLen]`; xác nhận `ts[0] == 0x47`.

**Code tham chiếu (TypeScript, dùng để port sang Kotlin/Swift)**:

```ts
function decodeSegmentToTs(
  bytes: Uint8Array,
  zlibInflate: (d: Uint8Array) => Uint8Array,
): Uint8Array {
  if (bytes.length >= 376 && bytes[0] === 0x47 && bytes[188] === 0x47)
    return bytes; // TS thuần

  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++)
    if (bytes[i] !== sig[i])
      throw new Error('Invalid PNG/TS segment signature');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8,
    width = 0,
    height = 0,
    bitDepth = 8,
    colorType = 2,
    totalIdat = 0;
  const idat: Uint8Array[] = [];
  while (off + 8 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(
      bytes[off + 4],
      bytes[off + 5],
      bytes[off + 6],
      bytes[off + 7],
    );
    if (type === 'IHDR') {
      width = view.getUint32(off + 8, false);
      height = view.getUint32(off + 12, false);
      bitDepth = bytes[off + 16];
      colorType = bytes[off + 17];
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(off + 8, off + 8 + len));
      totalIdat += len;
    }
    off += 12 + len;
    if (type === 'IEND') break;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(
      `Unsupported PNG: bitDepth=${bitDepth}, colorType=${colorType}`,
    );
  }
  const bpp = colorType === 6 ? 4 : 3;

  const compressed = new Uint8Array(totalIdat);
  let pos = 0;
  for (const c of idat) {
    compressed.set(c, pos);
    pos += c.length;
  }
  const raw = zlibInflate(compressed);

  const stride = width * bpp;
  if (raw.length !== height * (stride + 1))
    throw new Error(`Unexpected inflated length: ${raw.length}`);
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)],
      s = y * (stride + 1) + 1,
      d = y * stride;
    if (f === 0) {
      px.set(raw.subarray(s, s + stride), d);
      continue;
    }
    for (let x = 0; x < stride; x++) {
      const v = raw[s + x];
      const a = x >= bpp ? px[d + x - bpp] : 0;
      const u = y > 0 ? px[d - stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[d - stride + x - bpp] : 0;
      let o = v;
      if (f === 1) o = v + a;
      else if (f === 2) o = v + u;
      else if (f === 3) o = v + ((a + u) >> 1);
      else if (f === 4) {
        const p = a + u - c,
          pa = Math.abs(p - a),
          pb = Math.abs(p - u),
          pc = Math.abs(p - c);
        o = v + (pa <= pb && pa <= pc ? a : pb <= pc ? u : c);
      }
      px[d + x] = o & 0xff;
    }
  }

  if (px[0] !== 0x54 || px[1] !== 0x54 || px[2] !== 0x52 || px[3] !== 0x47)
    throw new Error('Missing TTRG header');
  const tsLen = new DataView(px.buffer, px.byteOffset, px.byteLength).getUint32(
    4,
    false,
  );
  if (tsLen <= 0 || tsLen % 188 !== 0 || 8 + tsLen > px.length)
    throw new Error(`Invalid TTRG length: ${tsLen}`);
  const ts = px.subarray(8, 8 + tsLen);
  if (ts[0] !== 0x47) throw new Error('Invalid MPEG-TS sync byte');
  return ts;
}
```

**Đọc `firstPts` của segment (bắt buộc, làm ở tầng native sau khi giải mã)**:

- Duyệt từng gói TS 188 byte. Tìm gói đầu tiên có `payload_unit_start_indicator = 1` mà payload bắt đầu bằng PES start code `00 00 01` và cờ `PTS_DTS_flags` có bit PTS.
- Đọc PTS 33-bit (đơn vị 90 kHz).
- Trả `firstPts` về JS cho từng segment (ít nhất là segment video đầu tiên và segment audio đầu tiên của mỗi phần).

### Bước 5: Cắt theo phần, đồng bộ hình/tiếng & phụ đề WebVTT

Với mỗi phần `[fromEp, toEp]`: `rangeStart = episodes[fromEp-1].start`, `rangeEnd = episodes[toEp-1].start + episodes[toEp-1].duration`.

1. **Video (timeline chuẩn)**: chọn các segment video có `seg.end > rangeStart && seg.start < rangeEnd`. Ghi `partVideoStartSec = firstVideoSeg.start` (theo cộng dồn `EXTINF` video).
2. **Audio (lấy biên dư)**: chọn các segment audio theo timeline audio, phủ `[rangeStart - 6s, rangeEnd + 6s]` (dư 1 segment mỗi đầu để bù chênh lệch timeline). Không cố căn biên audio trùng biên video. Player tự đồng bộ theo PTS.
3. **Mốc cục bộ khi phát** (player tính `currentTime = 0` tại segment video đầu tiên của phần):
   - `localStart(ep) = ep.start - partVideoStartSec`
   - `trimStart = localStart(fromEp)`: khi mở phần, tự `seek(trimStart)` để bỏ đoạn dư của tập trước.
4. **Phụ đề (chỉ cho bản Vietsub)**:
   - Tải `.srt` (UTF-8). Parse các block `(startSec, endSec, text)` theo timeline gốc của phim.
   - Lọc các cue giao với `[rangeStart, rangeEnd]`. **Giữ nguyên timestamp gốc**, không trừ offset.
   - Chuyển sang WebVTT: header `WEBVTT`, đổi `,` thành `.` trong timestamp, và **bắt buộc** thêm dòng:
     ```text
     WEBVTT
     X-TIMESTAMP-MAP=MPEGTS:<firstPtsVideo>,LOCAL:<hh:mm:ss.mmm của partVideoStartSec>
     ```
     Dòng này cho player biết thời điểm `LOCAL` (timeline gốc) tương ứng với PTS `MPEGTS` trong file `.ts`. Thiếu nó, phụ đề sẽ lệch hoặc không hiện từ Phần 2 trở đi.
   - Tạo `sub_vi.m3u8` (VOD, 1 segment trỏ tới `sub_vi.vtt`, `EXTINF` = tổng thời lượng phần).

### Bước 6: Ước tính dung lượng

- **Ưu tiên**: `AVERAGE-BANDWIDTH` của rendition nếu có.
- **Nếu không có** (như 1080p): tải mẫu 3 segment video rải đều trong phim + 1 segment audio, tính `bytesPerSec` trung bình rồi cache theo `movieId + resolution`.
- `estimatedBytes(part) = (videoBps + audioBps) * partDuration * 1.05`. Hệ số 1,05 dành cho biên dư, playlist và phụ đề.
- Tham khảo phim mẫu ở 1080p: 20 tập (~15–20 phút) ≈ **300–400 MB**; cả phim ≈ **3,5 GB**.

---

## 3. Kiến Trúc Ứng Dụng React Native

```mermaid
flowchart TD
    A["BrowserScreen (WebView)"] -->|"Quét phim"| B["webviewScanScript (inject)"]
    B -->|"postMessage SCAN_RESULT"| C["tutienhoiParser (Master/Media m3u8)"]
    C --> D["DownloadOptionsSheet (Lồng tiếng/Vietsub, chất lượng, chia phần)"]
    D --> E["downloadQueue (SQLite/MMKV)"]
    E -->|"startBatch"| F["Native TtrgDownloader (Kotlin/Swift)"]
    F -->|"Tải + PNG->TTRG->TS + firstPts + Atomic Write"| G["Sandbox: downloads/movieId/variant"]
    G --> H["localHlsBuilder (m3u8 + vtt + meta.json)"]
    H --> I["DownloadsScreen + PlayerScreen (react-native-video)"]
```

### 3.1. WebView & cơ chế quét (Hybrid Scanner)

**Cấu hình WebView**:

- `setSupportMultipleWindows={false}`: chặn popup `window.open`.
- `onShouldStartLoadWithRequest`: chỉ cho phép host `tutienhoi.com` (kể cả subdomain) và `about:blank`. Chặn `intent://`, `market://` và domain lạ (quảng cáo/redirect).
- `allowsInlineMediaPlayback`, `mediaPlaybackRequiresUserAction` để tránh tự phát video gây tốn data.

> [!NOTE]
> Next.js App Router điều hướng kiểu SPA. Vì vậy sau khi bấm từ trang chủ vào phim, DOM hiện tại **thường không còn** `self.__next_f.push(...)` của trang phim. Không được parse `document.documentElement.outerHTML`.

1. **Lớp chính (Active Scan)**: `webViewRef.current.injectJavaScript(SCAN_SCRIPT)`:
   - `fetch(location.href, { credentials: 'include' })` -> HTML SSR của đúng URL đang xem.
   - Parse `"playback"` (Bước 1), `posterUrl`, `document.title`.
   - `window.ReactNativeWebView.postMessage(JSON.stringify({...}))`. Chỉ gửi dữ liệu đã trích xuất, không gửi toàn bộ HTML.
2. **Lớp dự phòng (Passive Hook)** trong `injectedJavaScriptBeforeContentLoaded`:
   - Bọc `window.fetch` và `XMLHttpRequest.prototype.open`, ghi vào `window.__CAPTURED_MEDIA__` mọi URL chứa `/i.m3u8` hoặc `.srt`.
   - Nếu lớp chính thất bại -> dùng dữ liệu đã ghi nhận. Nếu chưa có -> nhắc người dùng bấm Play 1 giây rồi quét lại. Lúc này sẽ thiếu nhãn giọng Nam/Nữ và `episodes`; hiển thị theo `NAME` trong Master và chỉ cho tải theo phút.

**Contract `onMessage`**:

```ts
export type WebViewScanMessage =
  | {
      type: 'SCAN_RESULT';
      ok: true;
      pageUrl: string;
      title: string;
      posterUrl: string | null;
      movieId: string;
      mediaVersion: string | null;
      playback: {
        hls_url: string | null;
        mp4_url: string | null;
        audio_tracks: Array<{
          id: string;
          label: string;
          lang: string;
          is_default: boolean;
          hls_url: string | null;
        }>;
        subtitles: Array<{
          id: string;
          label: string;
          lang: string;
          url: string;
          format: string;
        }>;
        episodes: Array<{ no: number; start: number; duration: number }>;
      };
      userAgent: string; // navigator.userAgent, dùng lại cho request native
      capturedFallback?: { m3u8Urls: string[]; srtUrls: string[] };
    }
  | {
      type: 'SCAN_RESULT';
      ok: false;
      reason: 'NOT_A_MOVIE_PAGE' | 'NO_PLAYBACK_FOUND' | 'FETCH_ERROR';
      message: string;
      capturedFallback?: { m3u8Urls: string[]; srtUrls: string[] };
    };
```

**Cookie & User-Agent cho request native**:

- Hiện tại không cần cookie. Để phòng trường hợp website bật Cloudflare sau này:
  - **Không** dùng `document.cookie`, vì không đọc được cookie HttpOnly như `cf_clearance`.
  - Dùng `@react-native-cookies/cookies` (`CookieManager.get(url, useWebKit=true)` trên iOS) để lấy cookie từ kho của WebView.
  - Gửi kèm **đúng `userAgent` của WebView**, vì cookie Cloudflare gắn với User-Agent.

### 3.2. Quy tắc tùy chọn tải (`DownloadOptionsSheet.tsx`)

- **`mode = 'dub'` (Lồng tiếng)**:
  - Lọc track `LANGUAGE="vi"`, map nhãn qua `STABLE-RENDITION-ID === audio_tracks[].id`.
  - Nút **Nữ** (label chứa `"Nữ"`, hoặc `is_default`) / **Nam** (label chứa `"Nam"`). Nếu chỉ có 1 giọng thì chọn sẵn. Nếu không có track `vi` thì disable tùy chọn Lồng tiếng.
  - Không tải phụ đề.
- **`mode = 'vietsub'`**:
  - Audio gốc (`NAME="Original"`, hoặc `LANGUAGE != "vi"`) + phụ đề `lang: "vi"`.
  - Nếu phim không có phụ đề `vi` thì disable tùy chọn Vietsub.
- **`resolution`**: mặc định cao nhất (`1920x1080`), cho phép đổi `854x480`.
- **`chunkSize ∈ [10, 20, 30, 50]`** (mặc định `20`):
  - Sinh `parts[] = { partNo, fromEp, toEp, rangeStart, rangeEnd, estimatedBytes }`.
  - **Không có tùy chọn tải trọn bộ một lần.**
  - Đánh dấu các phần đã tải hoặc đang tải (cùng biến thể) để tránh tải trùng.
- Hiển thị tổng dung lượng các phần đã chọn và so với `getFreeDiskSpaceBytes()`. Chặn nút tải nếu thiếu chỗ (chừa thêm 500 MB an toàn).

### 3.3. Cấu trúc module

| File                                      | Trách nhiệm                                                                |
| :---------------------------------------- | :------------------------------------------------------------------------- |
| `src/screens/BrowserScreen.tsx`           | WebView + thanh điều hướng + nút Quét                                      |
| `src/components/DownloadOptionsSheet.tsx` | Tùy chọn tải (mục 3.2)                                                     |
| `src/screens/DownloadsScreen.tsx`         | Thư viện offline: phim, các phần, dung lượng, xóa                          |
| `src/screens/PlayerScreen.tsx`            | Phát offline, "Đang xem Tập X", chuyển tập, xem tiếp                       |
| `src/services/webviewScanScript.ts`       | Script Active Scan + Passive Hook                                          |
| `src/services/tutienhoiParser.ts`         | Parse RSC (balanced brace + resolve `$ref`), Master/Media m3u8             |
| `src/services/partPlanner.ts`             | Chia phần, chọn segment video/audio (Bước 5), ước tính dung lượng (Bước 6) |
| `src/services/subtitleService.ts`         | `.srt` -> lọc cue -> `.vtt` có `X-TIMESTAMP-MAP`                           |
| `src/services/localHlsBuilder.ts`         | Sinh `master.m3u8`, `video.m3u8`, `audio.m3u8`, `sub_vi.m3u8`, `meta.json` |
| `src/services/urlRefresher.ts`            | Quét lại `pageUrl` để làm mới URL khi gặp 403/404                          |
| `src/store/downloadQueue.ts`              | Hàng đợi + trạng thái từng segment (SQLite khuyến nghị)                    |
| `native/TtrgDownloader`                   | Tải, giải mã, đọc PTS, Atomic Write, chạy nền                              |

### 3.4. Native Module `TtrgDownloader`

**Contract**:

```ts
export interface SegmentJob {
  index: number; // index segment trong media playlist gốc (dùng để map khi URL đổi)
  url: string;
  outputPath: string; // VD: <downloads>/hg-530601/dub_nu_1080p_ep1-20/segments/v_000123.ts
  readPts?: boolean; // true cho segment video & audio đầu tiên của phần
}

export interface DownloadBatchOptions {
  taskId: string;
  jobs: SegmentJob[];
  concurrency?: number; // mặc định 4
  maxRetries?: number; // mặc định 5, exponential backoff + jitter
  headers?: Record<string, string>; // User-Agent (+ Cookie nếu cần)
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

export interface NativeTtrgDownloaderSpec {
  startBatch(
    options: DownloadBatchOptions,
  ): Promise<{ results: SegmentResult[] }>;
  cancelBatch(taskId: string): Promise<void>;
  getFreeDiskSpaceBytes(): Promise<number>;
  excludeFromBackup(path: string): Promise<void>; // iOS; Android no-op
}
```

**Yêu cầu chung (Android & iOS)**:

- **Không truyền byte** PNG/TS qua bridge. Native tự tải, giải mã và ghi file.
- **Atomic Write**: ghi `<outputPath>.tmp` -> `flush`/`close` -> kiểm tra `size % 188 == 0` -> `rename` sang `<outputPath>`. Khi Resume, bỏ qua file `.ts` đã tồn tại và xóa mọi file `.tmp` còn sót.
- **Xử lý lỗi HTTP**:
  - `429`/`503`: tôn trọng header `Retry-After`, giảm `concurrency` xuống 2 trong 60 giây.
  - `5xx` / lỗi mạng: retry với backoff + jitter.
  - `403`/`404`/`410`: **không retry**. Trả `httpStatus` về JS để `urlRefresher` làm mới URL.
- Emit `ProgressEvent` đã throttle (300–500 ms).

**Làm mới URL khi token hết hạn (`urlRefresher.ts`)**:

1. `GET pageUrl` trực tiếp (hoặc qua WebView nếu cần cookie) -> parse lại `playback` và Master.
2. Nếu `media_version` **khác** bản đã lưu -> đánh dấu phần là "cần tải lại" và báo người dùng (nội dung đã thay đổi).
3. Nếu **giống** -> chọn lại rendition tương ứng (video theo `RESOLUTION`, audio theo `STABLE-RENDITION-ID`/`NAME`), map segment theo `index`, cập nhật URL trong hàng đợi rồi tiếp tục tải.

**Android (Kotlin)**:

- HTTP: `OkHttpClient` + Coroutines `Dispatchers.IO` + `Semaphore(concurrency)`.
- Giải nén: `java.util.zip.Inflater`.
- **Chạy nền**: `WorkManager` (`CoroutineWorker`) + `setForeground(ForegroundInfo(..., FOREGROUND_SERVICE_TYPE_DATA_SYNC))`, có notification tiến độ.
  - Quyền cần khai báo: `INTERNET`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC` (Android 14+), `POST_NOTIFICATIONS` (Android 13+, xin quyền lúc chạy).
  - Android 15 giới hạn `dataSync` khoảng 6 giờ/24 giờ. Xử lý callback timeout: checkpoint rồi lên lịch tiếp. Với phần 300–400 MB thì thực tế không chạm giới hạn này.

**iOS (Swift) — Chọn hướng (a): chỉ tải khi app đang mở + Resume**:

- HTTP: `URLSession` + `withTaskGroup`, giới hạn `concurrency`.
- Giải nén: `import zlib` (`inflateInit_` / `inflate` / `inflateEnd`).
- Trong lúc tải: bật `UIApplication.shared.isIdleTimerDisabled = true` để màn hình không tự khóa. Hiển thị banner _"Giữ app mở để tải"_.
- Khi app xuống nền: gọi `beginBackgroundTask` (~30 giây) để hoàn tất các segment đang tải dở và lưu checkpoint, rồi tạm dừng. Khi app quay lại `active` thì tự Resume.
- _(Mở rộng sau nếu cần)_ Hướng (b): background `URLSession` download task lưu PNG thô, giải mã khi app quay lại. Cách này phức tạp hơn và iOS có thể bóp tốc độ khi có hàng trăm task.

### 3.5. Lưu trữ & phát offline kiểu YouTube (không FFmpeg, không `.mp4`)

**Cấu trúc thư mục** (mỗi biến thể là một thư mục riêng, không ghi đè lẫn nhau):

```text
<appPrivateDir>/downloads/
├── .nomedia                                   # Android: chặn Gallery quét file .ts
└── <movieId>/
    ├── movie.json                             # title, posterUrl, pageUrl, mediaVersion, episodes
    ├── poster.jpg
    └── <mode>_<voice>_<res>_ep<from>-<to>/    # VD: dub_nu_1080p_ep1-20, vietsub_1080p_ep21-40
        ├── meta.json
        ├── master.m3u8
        ├── video.m3u8
        ├── audio.m3u8
        ├── sub_vi.m3u8                        # chỉ bản Vietsub
        ├── sub_vi.vtt                         # chỉ bản Vietsub (có X-TIMESTAMP-MAP)
        └── segments/
            ├── v_000123.ts ...                # đánh số theo index gốc
            └── a_000061.ts ...
```

**`meta.json`**:

```json
{
  "movieId": "hg-530601",
  "mode": "dub",
  "voice": "nu",
  "resolution": "1920x1080",
  "fromEp": 1,
  "toEp": 20,
  "mediaVersion": "hg2-ff97213a...",
  "partVideoStartSec": 0,
  "firstPtsVideo": 126000,
  "firstPtsAudio": 126000,
  "trimStart": 0,
  "episodes": [
    { "no": 1, "localStart": 0, "duration": 128.147 },
    { "no": 2, "localStart": 128.147, "duration": 109.203 }
  ],
  "status": "completed",
  "totalBytes": 352000000,
  "lastPositionSec": 0,
  "createdAt": "2026-11-27T10:00:00+07:00"
}
```

**Local playlist**:

- `video.m3u8` / `audio.m3u8`: `#EXT-X-VERSION:3`, `#EXT-X-PLAYLIST-TYPE:VOD`, `#EXT-X-TARGETDURATION` lấy từ bản gốc, **giữ nguyên `#EXTINF` gốc** của từng segment đã tải, có `#EXT-X-ENDLIST`.
- `master.m3u8`: 1 `#EXT-X-STREAM-INF` (`AUDIO="aud"`, `SUBTITLES="subs"` nếu là Vietsub) + 1 `#EXT-X-MEDIA:TYPE=AUDIO` + (tùy chọn) 1 `#EXT-X-MEDIA:TYPE=SUBTITLES,DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="vi"`.

**Bảo vệ bộ nhớ**:

- **iOS**: lưu ở `Application Support/downloads`, gọi `excludeFromBackup` (`isExcludedFromBackup = true`) để iCloud không backup hàng GB video.
- **Android**: lưu ở `context.filesDir/downloads`. Nếu dùng `getExternalFilesDir` thì tạo thêm file `.nomedia`.

**Phát offline (`PlayerScreen.tsx` + `react-native-video`)**:

- **Android (ExoPlayer)**: phát trực tiếp `file://.../master.m3u8`.
- **iOS (AVPlayer)**: không phát HLS từ `file://` được ổn định, nên chạy **static server cục bộ** (khuyến nghị `@dr.pogodin/react-native-static-server`, chỉ bind `127.0.0.1`, cổng ngẫu nhiên) phục vụ thư mục `downloads/`. Khi `AppState` chuyển `active`, kiểm tra và khởi động lại server nếu socket đã bị đóng.
- **Khi mở một phần**: `seek(lastPositionSec > 0 ? lastPositionSec : trimStart)`.
- **"Đang xem Tập X"**: tìm tập có `localStart <= currentTime < localStart + duration` trong `meta.json`. Nút tập trước/sau thì `seek(localStart)`. Khi xem hết tập cuối của phần, gợi ý mở phần tiếp theo nếu đã tải.
- Lưu `lastPositionSec` mỗi 5 giây và khi thoát màn hình.

**`DownloadsScreen.tsx`**: danh sách phim (poster, tên), các biến thể và phần đã tải (trạng thái, tiến độ, dung lượng), nút tạm dừng/tiếp tục, xóa lẻ từng phần hoặc xóa cả phim.

---

## 4. Lộ Trình Triển Khai

- [ ] **Phase 0 — PoC rủi ro kỹ thuật (làm TRƯỚC, ~1–2 ngày)**:
  - Script Node.js: tải ~40 segment video + ~20 segment audio của phim mẫu ở giữa phim (ví dụ tập 21–22), giải mã ra `.ts`, đọc `firstPts`, sinh `master.m3u8` + `sub_vi.vtt` (có `X-TIMESTAMP-MAP`).
  - Kiểm tra phát trên **ExoPlayer (Android)** và **AVPlayer (iOS, qua server cục bộ)**:
    - hình và tiếng khớp nhau;
    - phụ đề khớp lời thoại;
    - `seek(trimStart)` đúng đầu tập.
  - Nếu tiếng bị lệch: điều chỉnh cách chọn biên audio, hoặc thêm `#EXT-X-DISCONTINUITY`/offset theo PTS. **Chốt cách làm trước khi sang Phase 1.**
- [ ] **Phase 1 — WebView, quét phim & tùy chọn tải**: `BrowserScreen` (chặn popup/domain lạ), `webviewScanScript`, `tutienhoiParser` (balanced brace + resolve `$ref` + `posterUrl`), `partPlanner` (chia phần, ước tính dung lượng bằng lấy mẫu), `DownloadOptionsSheet`.
- [ ] **Phase 2 — Native `TtrgDownloader` (Android trước)**: Kotlin `OkHttp` + `Inflater` + unfilter + TTRG + đọc PTS + Atomic Write + xử lý lỗi HTTP. Sau đó port sang Swift.
- [ ] **Phase 3 — Hàng đợi, Resume & chạy nền**: `downloadQueue` (SQLite), `urlRefresher`, WorkManager + foreground notification (Android), luồng iOS hướng (a), kiểm tra dung lượng trống.
- [ ] **Phase 4 — Thư viện & trình phát offline**: `localHlsBuilder`, `subtitleService`, `DownloadsScreen`, `PlayerScreen` (Tập X, chuyển tập, xem tiếp), static server iOS, `excludeFromBackup`, `.nomedia`.
- [ ] **Phase 5 — Kiểm thử thực tế**:
  - Tắt mạng / kill app giữa chừng rồi Resume (không có file hỏng).
  - Token hết hạn (giả lập 403) -> tự làm mới URL.
  - Phim ít tập (`<` mức chia), phim không có lồng tiếng, phim không có phụ đề.
  - Font tiếng Việt trong phụ đề trên cả hai nền tảng.
  - Tách các hằng số dễ thay đổi (regex RSC, magic `"TTRG"`, danh sách host cho phép) ra một file config.

---

## 5. Lưu Ý Kỹ Thuật Quan Trọng

1. **Dung lượng**: ước tính bằng `AVERAGE-BANDWIDTH` hoặc lấy mẫu segment, **không dùng `BANDWIDTH`** (bitrate đỉnh, sai khoảng 3 lần). Phim mẫu 1080p thực tế ~18 MB/phút, khoảng 300–400 MB cho 20 tập.
2. **RAM**: mỗi segment video 1080p khoảng 0,5–1,3 MB. Giải mã xong ghi ngay ra đĩa và giải phóng buffer. Không giữ nhiều hơn `concurrency` segment trong bộ nhớ.
3. **Đồng bộ hình/tiếng**: timeline `EXTINF` của audio và video **không khớp tuyệt đối**. Lấy biên audio dư ±1 segment và để player đồng bộ theo PTS. Phải xác nhận bằng Phase 0.
4. **Phụ đề**: luôn chuyển `.srt` sang `.vtt`, giữ timestamp gốc và **bắt buộc có `X-TIMESTAMP-MAP`**. iOS không nạp `.srt` rời cho luồng HLS.
5. **URL có thể hết hạn**: luôn lưu `pageUrl`, `mediaVersion` và `index` segment. Lỗi 403/404 thì làm mới URL, không retry mù.
6. **Tương thích định dạng**: tự nhận diện TS thuần hay PNG, đọc `colorType` động (RGB/RGBA), hỗ trợ đủ 5 PNG filter, có nhánh `mp4_url`.
7. **Lịch sự với server**: `concurrency` mặc định 4, tôn trọng `Retry-After`, có backoff + jitter, để IP không bị Cloudflare chặn.
