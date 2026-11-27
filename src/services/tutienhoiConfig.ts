import ReactNativeBlobUtil from 'react-native-blob-util';

export const TUTIENHOI_CONFIG = {
  ORIGIN: 'https://tutienhoi.com',
  ALLOWED_HOST_SUFFIXES: ['tutienhoi.com'],
  WATCH_PATH_PATTERNS: ['/xem-phim/', '/watch/'],
  TTRG_MAGIC: 'TTRG',
  CHUNK_SIZES: [1, 10, 20, 30, 50] as const,
  DEFAULT_CHUNK_SIZE: 20 as const,
  DEFAULT_CONCURRENCY: 4,
  DEFAULT_MAX_RETRIES: 5,
  AUDIO_BUFFER_SEC: 6,
  SIZE_ESTIMATE_MULTIPLIER: 1.05,
  MIN_FREE_SPACE_BUFFER_BYTES: 500 * 1024 * 1024, // 500 MB
  DEFAULT_USER_AGENT:
    'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36',
} as const;

export const TUTIENHOI_BASE_DIR = `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/downloads/tutienhoi`;

export type ChunkSizeOption = (typeof TUTIENHOI_CONFIG.CHUNK_SIZES)[number];

export function isAllowedTutienhoiUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.startsWith('about:blank') || lower.startsWith('data:')) {
    return true;
  }
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return TUTIENHOI_CONFIG.ALLOWED_HOST_SUFFIXES.some(
      suffix => host === suffix || host.endsWith(`.${suffix}`),
    );
  } catch {
    return false;
  }
}

export function isMovieWatchUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return TUTIENHOI_CONFIG.WATCH_PATH_PATTERNS.some(p => lower.includes(p));
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}
