import ReactNativeBlobUtil from 'react-native-blob-util';
import { MediaSegment } from './tutienhoiParser';
import { LocalEpisodeInfo } from './partPlanner';
import { excludeFromBackup } from './ttrgNative';
import {
  sanitizeId,
  TUTIENHOI_BASE_DIR,
  TUTIENHOI_CONFIG,
} from './tutienhoiConfig';

export type TutienhoiMode = 'dub' | 'vietsub';

export interface PartMetaJson {
  movieId: string;
  mode: TutienhoiMode;
  voice: string;
  voiceLabel: string;
  resolution: string;
  fromEp: number;
  toEp: number;
  mediaVersion: string | null;
  partVideoStartSec: number;
  firstPtsVideo: number;
  firstPtsAudio: number;
  trimStart: number;
  episodes: LocalEpisodeInfo[];
  status: 'completed' | 'downloading' | 'paused' | 'failed';
  totalBytes: number;
  lastPositionSec: number;
  createdAt: string;
}

export function getMovieDir(movieId: string): string {
  return `${TUTIENHOI_BASE_DIR}/${sanitizeId(movieId)}`;
}

export function extractResolutionTag(resolution?: string): string {
  if (!resolution) return '1080p';
  const match = resolution.match(/x(\d+)|(\d+)p/i);
  if (match) {
    return `${match[1] || match[2]}p`;
  }
  return sanitizeId(resolution);
}

export function getVariantKey(params: {
  mode: TutienhoiMode;
  voice: string;
  resolution: string;
  fromEp: number;
  toEp: number;
}): string {
  const resTag = extractResolutionTag(params.resolution);
  const voiceTag = sanitizeId(params.voice || (params.mode === 'vietsub' ? 'orig' : 'dub'));
  return `${params.mode}_${voiceTag}_${resTag}_ep${params.fromEp}-${params.toEp}`;
}

export function getPartDir(movieId: string, variantKey: string): string {
  return `${getMovieDir(movieId)}/${sanitizeId(variantKey)}`;
}

async function ensureDir(dirPath: string): Promise<void> {
  if (await ReactNativeBlobUtil.fs.exists(dirPath)) return;
  try {
    await ReactNativeBlobUtil.fs.mkdir(dirPath);
  } catch (err) {
    // Another concurrent operation (e.g., background poster download) may have created it
    if (!(await ReactNativeBlobUtil.fs.exists(dirPath))) {
      throw err;
    }
  }
}

export async function ensureBaseDownloadDirs(movieId: string, variantKey: string): Promise<{
  movieDir: string;
  partDir: string;
  segmentsDir: string;
}> {
  const movieDir = getMovieDir(movieId);
  const partDir = getPartDir(movieId, variantKey);
  const segmentsDir = `${partDir}/segments`;

  await ensureDir(TUTIENHOI_BASE_DIR);
  const nomediaPath = `${TUTIENHOI_BASE_DIR}/.nomedia`;
  if (!(await ReactNativeBlobUtil.fs.exists(nomediaPath))) {
    await ReactNativeBlobUtil.fs.writeFile(nomediaPath, '', 'utf8').catch(() => {});
  }
  await ensureDir(segmentsDir);
  await excludeFromBackup(TUTIENHOI_BASE_DIR);
  return { movieDir, partDir, segmentsDir };
}

export async function writeLocalHlsFiles(params: {
  partDir: string;
  videoSegments: MediaSegment[];
  audioSegments: MediaSegment[];
  videoTargetDuration: number;
  audioTargetDuration: number;
  resolution: string;
  hasSubtitle: boolean;
  subVttContent?: string;
  subM3u8Content?: string;
  meta: PartMetaJson;
}): Promise<string> {
  const {
    partDir,
    videoSegments,
    audioSegments,
    videoTargetDuration,
    audioTargetDuration,
    resolution,
    hasSubtitle,
    subVttContent,
    subM3u8Content,
    meta,
  } = params;

  // 1. video.m3u8
  const videoLines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(videoTargetDuration))}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ];
  for (const seg of videoSegments) {
    videoLines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
    videoLines.push(`segments/v_${String(seg.index).padStart(6, '0')}.ts`);
  }
  videoLines.push('#EXT-X-ENDLIST');
  await ReactNativeBlobUtil.fs.writeFile(
    `${partDir}/video.m3u8`,
    videoLines.join('\n'),
    'utf8',
  );

  // 2. audio.m3u8
  const audioLines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(audioTargetDuration))}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ];
  for (const seg of audioSegments) {
    audioLines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
    audioLines.push(`segments/a_${String(seg.index).padStart(6, '0')}.ts`);
  }
  audioLines.push('#EXT-X-ENDLIST');
  await ReactNativeBlobUtil.fs.writeFile(
    `${partDir}/audio.m3u8`,
    audioLines.join('\n'),
    'utf8',
  );

  // 3. Optional subtitle files
  if (hasSubtitle && subVttContent && subM3u8Content) {
    await ReactNativeBlobUtil.fs.writeFile(
      `${partDir}/sub_vi.vtt`,
      subVttContent,
      'utf8',
    );
    await ReactNativeBlobUtil.fs.writeFile(
      `${partDir}/sub_vi.m3u8`,
      subM3u8Content,
      'utf8',
    );
  }

  // 4. master.m3u8
  const masterLines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
  ];
  if (hasSubtitle && subVttContent && subM3u8Content) {
    masterLines.push(
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Tiếng Việt",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="vi",URI="sub_vi.m3u8"',
    );
    masterLines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=${resolution || '1920x1080'},AUDIO="aud",SUBTITLES="subs"`,
    );
  } else {
    masterLines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=${resolution || '1920x1080'},AUDIO="aud"`,
    );
  }
  masterLines.push('video.m3u8');

  const masterPath = `${partDir}/master.m3u8`;
  await ReactNativeBlobUtil.fs.writeFile(masterPath, masterLines.join('\n'), 'utf8');

  // 5. meta.json
  await ReactNativeBlobUtil.fs.writeFile(
    `${partDir}/meta.json`,
    JSON.stringify(meta, null, 2),
    'utf8',
  );

  return `file://${masterPath}`;
}

export async function saveMoviePoster(
  movieId: string,
  posterUrl: string | null,
): Promise<string | null> {
  if (!posterUrl) return null;
  try {
    const movieDir = getMovieDir(movieId);
    await ensureDir(movieDir);
    const posterPath = `${movieDir}/poster.jpg`;
    if (await ReactNativeBlobUtil.fs.exists(posterPath)) {
      return `file://${posterPath}`;
    }
    const res = await ReactNativeBlobUtil.config({
      path: posterPath,
      overwrite: true,
      timeout: 10000,
    }).fetch('GET', posterUrl, {
      'User-Agent': TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
      Referer: `${TUTIENHOI_CONFIG.ORIGIN}/`,
    });
    const status = res.info().status;
    if (status < 200 || status >= 300) {
      await ReactNativeBlobUtil.fs.unlink(posterPath).catch(() => {});
      return null;
    }
    const stat = await ReactNativeBlobUtil.fs.stat(posterPath);
    if (!Number(stat.size)) {
      await ReactNativeBlobUtil.fs.unlink(posterPath).catch(() => {});
      return null;
    }
    return `file://${posterPath}`;
  } catch {
    return null;
  }
}
