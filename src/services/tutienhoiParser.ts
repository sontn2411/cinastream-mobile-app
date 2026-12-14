import pako from 'pako';
import { TUTIENHOI_CONFIG } from './tutienhoiConfig';

export interface TutienhoiEpisode {
  no: number;
  start: number;
  duration: number;
}

export interface TutienhoiAudioTrack {
  id: string;
  label: string;
  lang: string;
  is_default: boolean;
  hls_url: string | null;
}

export interface TutienhoiSubtitle {
  id: string;
  label: string;
  lang: string;
  url: string;
  format: string;
}

export interface TutienhoiPlayback {
  source?: string;
  hls_url: string | null;
  mp4_url: string | null;
  audio_tracks: TutienhoiAudioTrack[];
  subtitles: TutienhoiSubtitle[];
  default_audio_id: string | null;
  media_version: string | null;
  episodes: TutienhoiEpisode[];
}

export interface TutienhoiMovieMeta {
  movieId: string;
  title: string;
  posterUrl: string | null;
  pageUrl: string;
  mediaVersion: string | null;
  userAgent?: string;
  playback: TutienhoiPlayback;
}

export interface HlsStreamRendition {
  bandwidth: number;
  averageBandwidth?: number;
  resolution?: string;
  width?: number;
  height?: number;
  uri: string;
}

export interface HlsAudioRendition {
  groupId: string;
  name: string;
  language: string;
  isDefault: boolean;
  stableRenditionId?: string;
  uri: string;
}

export interface MasterPlaylistInfo {
  videoRenditions: HlsStreamRendition[];
  audioRenditions: HlsAudioRendition[];
}

export interface MediaSegment {
  index: number;
  uri: string;
  duration: number;
  start: number;
  end: number;
}

export interface MediaPlaylistInfo {
  targetDuration: number;
  segments: MediaSegment[];
  totalDuration: number;
}

// ----------------------------------------------------
// 1. EXTRACT RSC & METADATA FROM HTML
// ----------------------------------------------------

function extractBalancedObject(src: string, startIdx: number): string | null {
  let depth = 0;
  let inString = false;
  let isEscaped = false;
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (ch === '\\') {
        isEscaped = true;
      } else if (ch === '"') {
        inString = false;
      }
    } else {
      if (ch === '"') {
        inString = true;
      } else if (ch === '{' || ch === '[') {
        depth++;
      } else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) {
          return src.substring(startIdx, i + 1);
        }
      }
    }
  }
  return null;
}

function resolveRscRef<T>(rsc: string, val: T): T {
  if (typeof val !== 'string' || !val.startsWith('$')) {
    return val;
  }
  const refId = val.replace(/^[$@]+/, '');
  if (!refId) return val;

  const marker = `\n${refId}:`;
  const idx = rsc.indexOf(marker);
  const lineStart =
    idx !== -1
      ? idx + marker.length
      : rsc.startsWith(`${refId}:`)
        ? refId.length + 1
        : -1;
  if (lineStart === -1) return val;

  const lineEnd = rsc.indexOf('\n', lineStart);
  const rawLine = (
    lineEnd === -1 ? rsc.substring(lineStart) : rsc.substring(lineStart, lineEnd)
  ).trim();
  try {
    return JSON.parse(rawLine) as T;
  } catch {
    return val;
  }
}

export function extractMovieMetadataFromHtml(
  html: string,
  pageUrl: string,
): TutienhoiMovieMeta | null {
  try {
    const flightRegex = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
    let match: RegExpExecArray | null;
    let rsc = '';

    while ((match = flightRegex.exec(html)) !== null) {
      try {
        rsc += JSON.parse('"' + match[1] + '"');
      } catch {
        // Skip malformed chunk
      }
    }
    if (!rsc) rsc = html;

    const playbackKeyIndex = rsc.indexOf('"playback":');
    if (playbackKeyIndex === -1) return null;

    const braceStart = rsc.indexOf('{', playbackKeyIndex);
    if (braceStart === -1) return null;

    const rawPlaybackStr = extractBalancedObject(rsc, braceStart);
    if (!rawPlaybackStr) return null;

    const playbackObj = JSON.parse(rawPlaybackStr);
    playbackObj.episodes = resolveRscRef(rsc, playbackObj.episodes);
    playbackObj.audio_tracks = resolveRscRef(rsc, playbackObj.audio_tracks);
    playbackObj.subtitles = resolveRscRef(rsc, playbackObj.subtitles);

    let movieId = '';
    const movieMatch = rsc.match(/"movieId":"([^"]+)"/);
    if (movieMatch) {
      movieId = movieMatch[1];
    } else {
      const urlIdMatch = pageUrl.match(/-(hg-\d+|\d+)(?:\/|\?|$)/);
      movieId = urlIdMatch ? urlIdMatch[1] : `tt-${Date.now()}`;
    }

    let title = 'Phim Tu Tiên';
    const ogTitleMatch = html.match(
      /<meta\s+property="og:title"\s+content="([^"]+)"/i,
    );
    const titleTagMatch = html.match(/<title>([^<]+)<\/title>/i);
    if (ogTitleMatch) {
      title = ogTitleMatch[1].replace(/\s*[-|]\s*Tu Tiên.*$/i, '').trim();
    } else if (titleTagMatch) {
      title = titleTagMatch[1].replace(/\s*[-|]\s*Tu Tiên.*$/i, '').trim();
    }

    // Poster priority: JSON-LD VideoObject thumbnailUrl[0] -> og:image
    let posterUrl: string | null = null;
    const jsonLdMatch = html.match(
      /"@type"\s*:\s*"VideoObject"[\s\S]*?"thumbnailUrl"\s*:\s*\["([^"]+)"/,
    );
    if (jsonLdMatch) {
      posterUrl = jsonLdMatch[1];
    } else {
      const ogImageMatch = html.match(
        /<meta\s+property="og:image"\s+content="([^"]+)"/i,
      );
      if (ogImageMatch) {
        posterUrl = ogImageMatch[1];
      }
    }

    return {
      movieId,
      title,
      posterUrl: posterUrl ? resolveUrl(TUTIENHOI_CONFIG.ORIGIN, posterUrl) : null,
      pageUrl,
      mediaVersion: playbackObj.media_version || null,
      playback: {
        source: playbackObj.source,
        hls_url: playbackObj.hls_url || null,
        mp4_url: playbackObj.mp4_url || null,
        audio_tracks: Array.isArray(playbackObj.audio_tracks)
          ? playbackObj.audio_tracks
          : [],
        subtitles: Array.isArray(playbackObj.subtitles)
          ? playbackObj.subtitles
          : [],
        default_audio_id: playbackObj.default_audio_id || null,
        media_version: playbackObj.media_version || null,
        episodes: Array.isArray(playbackObj.episodes) ? playbackObj.episodes : [],
      },
    };
  } catch (err) {
    console.warn('[tutienhoiParser] extractMovieMetadataFromHtml failed:', err);
    return null;
  }
}

// ----------------------------------------------------
// 2. PARSE MASTER & MEDIA PLAYLISTS
// ----------------------------------------------------

export function resolveUrl(base: string, relative: string): string {
  if (relative.startsWith('http://') || relative.startsWith('https://')) {
    return relative;
  }
  if (relative.startsWith('//')) {
    return 'https:' + relative;
  }
  if (relative.startsWith('/')) {
    try {
      const u = new URL(base);
      return `${u.protocol}//${u.host}${relative}`;
    } catch {
      return `${TUTIENHOI_CONFIG.ORIGIN}${relative}`;
    }
  }
  const baseWithoutQuery = base.split(/[?#]/)[0];
  const lastSlash = baseWithoutQuery.lastIndexOf('/');
  if (lastSlash === -1) {
    return `${baseWithoutQuery}/${relative}`;
  }
  return `${baseWithoutQuery.substring(0, lastSlash + 1)}${relative}`;
}

export function parseMasterPlaylist(
  masterContent: string,
  baseUrl: string,
): MasterPlaylistInfo {
  const lines = masterContent.split(/\r?\n/);
  const videoRenditions: HlsStreamRendition[] = [];
  const audioRenditions: HlsAudioRendition[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) {
      const groupMatch = line.match(/GROUP-ID="([^"]+)"/i);
      const nameMatch = line.match(/NAME="([^"]+)"/i);
      const langMatch = line.match(/LANGUAGE="([^"]+)"/i);
      const defaultMatch = /DEFAULT=YES/i.test(line);
      const stableMatch = line.match(/STABLE-RENDITION-ID="([^"]+)"/i);
      const uriMatch = line.match(/URI="([^"]+)"/i);

      if (uriMatch) {
        audioRenditions.push({
          groupId: groupMatch ? groupMatch[1] : 'audio',
          name: nameMatch ? nameMatch[1] : 'Audio',
          language: langMatch ? langMatch[1] : 'vi',
          isDefault: defaultMatch,
          stableRenditionId: stableMatch ? stableMatch[1] : undefined,
          uri: resolveUrl(baseUrl, uriMatch[1]),
        });
      }
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bwMatch = line.match(/(?:^|,)BANDWIDTH=(\d+)/i);
      const avgBwMatch = line.match(/AVERAGE-BANDWIDTH=(\d+)/i);
      const resMatch = line.match(/RESOLUTION=(\d+x\d+)/i);
      const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 1000000;
      const averageBandwidth = avgBwMatch
        ? parseInt(avgBwMatch[1], 10)
        : undefined;
      let width: number | undefined;
      let height: number | undefined;
      if (resMatch) {
        const parts = resMatch[1].split('x');
        width = parseInt(parts[0], 10);
        height = parseInt(parts[1], 10);
      }

      for (let j = i + 1; j < lines.length; j++) {
        const nextLine = lines[j].trim();
        if (nextLine && !nextLine.startsWith('#')) {
          videoRenditions.push({
            bandwidth,
            averageBandwidth,
            resolution: resMatch ? resMatch[1] : undefined,
            width,
            height,
            uri: resolveUrl(baseUrl, nextLine),
          });
          i = j;
          break;
        }
      }
    }
  }

  return { videoRenditions, audioRenditions };
}

export function parseMediaPlaylist(
  mediaContent: string,
  baseUrl: string,
): MediaPlaylistInfo {
  const lines = mediaContent.split(/\r?\n/);
  const segments: MediaSegment[] = [];
  let targetDuration = 3;
  let currentStart = 0;
  let pendingDuration = 3.0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = parseFloat(line.split(':')[1]) || 3;
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const durMatch = line.match(/#EXTINF:([\d.]+)/i);
      if (durMatch) {
        pendingDuration = parseFloat(durMatch[1]) || 3.0;
      }
      continue;
    }

    if (!line.startsWith('#')) {
      const end = currentStart + pendingDuration;
      segments.push({
        index: segments.length,
        uri: resolveUrl(baseUrl, line),
        duration: pendingDuration,
        start: currentStart,
        end,
      });
      currentStart = end;
    }
  }

  return {
    targetDuration,
    segments,
    totalDuration: currentStart,
  };
}

// ----------------------------------------------------
// 3. JS FALLBACK DECODER (PNG -> TTRG -> MPEG-TS)
// ----------------------------------------------------
/* eslint-disable no-bitwise */

export function decodeSegmentToTs(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 376 && bytes[0] === 0x47 && bytes[188] === 0x47) {
    return bytes;
  }

  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) {
      throw new Error('Invalid PNG/TS segment signature');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 2;
  let pngEnd = -1;
  let totalIdat = 0;
  const idatChunks: Uint8Array[] = [];

  while (off + 8 <= bytes.length) {
    const len = view.getUint32(off, false);
    if (off + 12 + len > bytes.length) break;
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
      idatChunks.push(bytes.subarray(off + 8, off + 8 + len));
      totalIdat += len;
    }
    off += 12 + len;
    if (type === 'IEND') {
      pngEnd = off;
      break;
    }
  }

  // Some segments use a 1x1 PNG stub (e.g. bitDepth=1, colorType=3) with raw MPEG-TS appended after IEND.
  if (pngEnd >= 8 && pngEnd < bytes.length) {
    const tailLen = bytes.length - pngEnd;
    if (
      (tailLen >= 376 &&
        bytes[pngEnd] === 0x47 &&
        bytes[pngEnd + 188] === 0x47) ||
      (tailLen === 188 && bytes[pngEnd] === 0x47)
    ) {
      return bytes.subarray(pngEnd);
    }
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const compressed = new Uint8Array(totalIdat);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.length;
  }

  const raw = pako.inflate(compressed);
  const stride = width * bpp;
  if (raw.length !== height * (stride + 1)) {
    throw new Error(`Unexpected inflated length: ${raw.length}`);
  }

  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const s = y * (stride + 1) + 1;
    const d = y * stride;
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
        const p = a + u - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - u);
        const pc = Math.abs(p - c);
        o = v + (pa <= pb && pa <= pc ? a : pb <= pc ? u : c);
      }
      px[d + x] = o & 0xff;
    }
  }

  if (px[0] !== 0x54 || px[1] !== 0x54 || px[2] !== 0x52 || px[3] !== 0x47) {
    throw new Error('Missing TTRG header');
  }

  const pxView = new DataView(px.buffer, px.byteOffset, px.byteLength);
  const tsLen = pxView.getUint32(4, false);
  if (tsLen <= 0 || tsLen % 188 !== 0 || 8 + tsLen > px.length) {
    throw new Error(`Invalid TTRG length: ${tsLen}`);
  }

  const ts = px.subarray(8, 8 + tsLen);
  if (ts[0] !== 0x47) {
    throw new Error('Invalid MPEG-TS sync byte');
  }
  return ts;
}

export function readFirstPts(ts: Uint8Array): number | null {
  for (let i = 0; i + 188 <= ts.length; i += 188) {
    if (ts[i] !== 0x47) continue;
    const payloadStart = (ts[i + 1] & 0x40) !== 0;
    if (!payloadStart) continue;

    const adaptControl = (ts[i + 3] >> 4) & 0x03;
    let offset = i + 4;
    if (adaptControl === 2 || adaptControl === 3) {
      const adaptLen = ts[offset];
      offset += 1 + adaptLen;
    }
    if (offset + 14 > i + 188) continue;

    if (
      ts[offset] === 0x00 &&
      ts[offset + 1] === 0x00 &&
      ts[offset + 2] === 0x01
    ) {
      const streamId = ts[offset + 3];
      if (
        (streamId >= 0xc0 && streamId <= 0xdf) ||
        (streamId >= 0xe0 && streamId <= 0xef)
      ) {
        const ptsDtsFlags = (ts[offset + 7] >> 6) & 0x03;
        if (ptsDtsFlags >= 2) {
          const b9 = ts[offset + 9];
          const b10 = ts[offset + 10];
          const b11 = ts[offset + 11];
          const b12 = ts[offset + 12];
          const b13 = ts[offset + 13];
          return (
            (b9 & 0x0e) * 0x20000000 +
            (b10 & 0xff) * 0x400000 +
            ((b11 & 0xfe) << 14) +
            ((b12 & 0xff) << 7) +
            ((b13 & 0xfe) >> 1)
          );
        }
      }
    }
  }
  return null;
}

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let result = '';
  const len = bytes.length;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    result += B64_CHARS[bytes[i] >> 2];
    result += B64_CHARS[((bytes[i] & 3) << 4) | (bytes[i + 1] >> 4)];
    result += B64_CHARS[((bytes[i + 1] & 15) << 2) | (bytes[i + 2] >> 6)];
    result += B64_CHARS[bytes[i + 2] & 63];
  }
  if (i < len) {
    result += B64_CHARS[bytes[i] >> 2];
    if (i + 1 < len) {
      result += B64_CHARS[((bytes[i] & 3) << 4) | (bytes[i + 1] >> 4)];
      result += B64_CHARS[(bytes[i + 1] & 15) << 2];
      result += '=';
    } else {
      result += B64_CHARS[(bytes[i] & 3) << 4];
      result += '==';
    }
  }
  return result;
}
/* eslint-enable no-bitwise */

export function formatTimeHours(sec: number): string {
  const totalMs = Math.round(Math.max(0, sec) * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function convertSrtToVtt(
  srt: string,
  firstPtsVideo: number,
  partVideoStartSec: number,
): string {
  const vttHeader = `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${firstPtsVideo},LOCAL:${formatTimeHours(partVideoStartSec)}\n\n`;
  const converted = srt
    .replace(/\r\n/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return vttHeader + converted;
}
