import axios from 'axios';
import {
  HlsAudioRendition,
  HlsStreamRendition,
  MediaPlaylistInfo,
  MediaSegment,
  TutienhoiEpisode,
} from './tutienhoiParser';
import { ChunkSizeOption, TUTIENHOI_CONFIG } from './tutienhoiConfig';

export interface PlannedPart {
  partNo: number;
  fromEp: number;
  toEp: number;
  rangeStart: number;
  rangeEnd: number;
  durationSec: number;
  estimatedBytes: number;
}

export interface LocalEpisodeInfo {
  no: number;
  localStart: number;
  duration: number;
}

export interface PartSegmentSelection {
  videoSegments: MediaSegment[];
  audioSegments: MediaSegment[];
  partVideoStartSec: number;
  trimStart: number;
  localEpisodes: LocalEpisodeInfo[];
}

// Cache measured bytes/sec by `${movieId}:${resolution}`
const bitrateSampleCache = new Map<string, number>();

export function planMovieParts(
  episodes: TutienhoiEpisode[],
  chunkSize: ChunkSizeOption,
  totalBytesPerSec: number,
): PlannedPart[] {
  if (!episodes.length) return [];

  const parts: PlannedPart[] = [];
  let partNo = 1;

  for (let i = 0; i < episodes.length; i += chunkSize) {
    const slice = episodes.slice(i, i + chunkSize);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const rangeStart = first.start;
    const rangeEnd = last.start + last.duration;
    const durationSec = Math.max(1, rangeEnd - rangeStart);
    const estimatedBytes = Math.round(
      totalBytesPerSec * durationSec * TUTIENHOI_CONFIG.SIZE_ESTIMATE_MULTIPLIER,
    );

    parts.push({
      partNo,
      fromEp: first.no,
      toEp: last.no,
      rangeStart,
      rangeEnd,
      durationSec,
      estimatedBytes,
    });
    partNo++;
  }

  return parts;
}

export function selectSegmentsForPart(
  videoMedia: MediaPlaylistInfo,
  audioMedia: MediaPlaylistInfo,
  episodes: TutienhoiEpisode[],
  fromEp: number,
  toEp: number,
): PartSegmentSelection {
  const partEpisodes = episodes.filter(e => e.no >= fromEp && e.no <= toEp);
  if (!partEpisodes.length) {
    throw new Error(`Không tìm thấy tập ${fromEp}–${toEp}`);
  }

  const rangeStart = partEpisodes[0].start;
  const lastEp = partEpisodes[partEpisodes.length - 1];
  const rangeEnd = lastEp.start + lastEp.duration;

  // Video (standard timeline)
  const videoSegments = videoMedia.segments.filter(
    seg => seg.end > rangeStart && seg.start < rangeEnd,
  );
  if (!videoSegments.length) {
    throw new Error(`Không tìm thấy segment video cho tập ${fromEp}–${toEp}`);
  }

  const partVideoStartSec = videoSegments[0].start;
  const trimStart = Math.max(0, rangeStart - partVideoStartSec);

  // Audio (±6s buffer to absorb EXTINF drift; player syncs via PTS)
  const buf = TUTIENHOI_CONFIG.AUDIO_BUFFER_SEC;
  let audioSegments = audioMedia.segments.filter(
    seg => seg.end > rangeStart - buf && seg.start < rangeEnd + buf,
  );
  if (!audioSegments.length) {
    audioSegments = audioMedia.segments.slice(0, 1);
  }
  if (!audioSegments.length) {
    throw new Error(`Không tìm thấy segment audio cho tập ${fromEp}–${toEp}`);
  }

  const localEpisodes: LocalEpisodeInfo[] = partEpisodes.map(ep => ({
    no: ep.no,
    localStart: Math.max(0, ep.start - partVideoStartSec),
    duration: ep.duration,
  }));

  return {
    videoSegments,
    audioSegments,
    partVideoStartSec,
    trimStart,
    localEpisodes,
  };
}

/**
 * Estimate bytes/sec accurately:
 * 1. Prefer AVERAGE-BANDWIDTH if declared in Master Playlist.
 * 2. Otherwise sample 3 video segments spread across the movie + 1 audio segment
 *    and cache by movieId + resolution.
 * Never use peak BANDWIDTH (which overestimates by ~3x).
 */
export async function estimateStreamBytesPerSec(params: {
  movieId: string;
  videoRendition: HlsStreamRendition;
  audioRendition?: HlsAudioRendition;
  videoMedia: MediaPlaylistInfo;
  audioMedia?: MediaPlaylistInfo;
  headers?: Record<string, string>;
}): Promise<number> {
  const {
    movieId,
    videoRendition,
    videoMedia,
    audioMedia,
    headers,
  } = params;

  const resKey = `${movieId}:${videoRendition.resolution || videoRendition.bandwidth}`;
  const cached = bitrateSampleCache.get(resKey);
  if (cached) return cached;

  // Audio default ~65 kbps (~8.5 KB/s)
  let audioBytesPerSec = 8500;
  if (audioMedia && audioMedia.segments.length > 0) {
    try {
      const sampleAudio = audioMedia.segments[Math.floor(audioMedia.segments.length / 2)];
      const headOrGet = await axios.get<ArrayBuffer>(sampleAudio.uri, {
        responseType: 'arraybuffer',
        timeout: 8000,
        headers,
      });
      if (headOrGet.data && sampleAudio.duration > 0) {
        // PNG overhead is smaller than raw TS for audio (~1.7x TS vs PNG)
        audioBytesPerSec = (headOrGet.data.byteLength * 1.7) / sampleAudio.duration;
      }
    } catch {
      // keep default 8.5 KB/s
    }
  }

  // Prefer AVERAGE-BANDWIDTH when declared
  if (videoRendition.averageBandwidth && videoRendition.averageBandwidth > 0) {
    const videoBytesPerSec = videoRendition.averageBandwidth / 8;
    const total = videoBytesPerSec + audioBytesPerSec;
    bitrateSampleCache.set(resKey, total);
    return total;
  }

  // Otherwise sample 3 video segments spread across the movie (20%, 50%, 80%)
  const segs = videoMedia.segments;
  if (segs.length > 0) {
    const indices = Array.from(
      new Set([
        Math.floor(segs.length * 0.2),
        Math.floor(segs.length * 0.5),
        Math.floor(segs.length * 0.8),
      ]),
    ).filter(idx => idx >= 0 && idx < segs.length);

    let totalBytes = 0;
    let totalDur = 0;
    await Promise.all(
      indices.map(async idx => {
        try {
          const seg = segs[idx];
          const res = await axios.get<ArrayBuffer>(seg.uri, {
            responseType: 'arraybuffer',
            timeout: 10000,
            headers,
          });
          if (res.data && seg.duration > 0) {
            totalBytes += res.data.byteLength;
            totalDur += seg.duration;
          }
        } catch {
          // ignore individual sample error
        }
      }),
    );

    if (totalBytes > 0 && totalDur > 0) {
      const videoBytesPerSec = totalBytes / totalDur;
      const total = videoBytesPerSec + audioBytesPerSec;
      bitrateSampleCache.set(resKey, total);
      return total;
    }
  }

  // Fallback realistic defaults from measured spec data
  const is1080 =
    videoRendition.resolution?.includes('1080') ||
    (videoRendition.height !== undefined && videoRendition.height >= 1080);
  const fallbackVideoBps = is1080 ? 310_000 : 120_000; // ~2.4 Mbps vs ~0.92 Mbps
  const total = fallbackVideoBps + audioBytesPerSec;
  bitrateSampleCache.set(resKey, total);
  return total;
}
