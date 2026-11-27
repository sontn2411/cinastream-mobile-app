import axios from 'axios';
import {
  extractMovieMetadataFromHtml,
  MediaPlaylistInfo,
  parseMasterPlaylist,
  parseMediaPlaylist,
  resolveUrl,
  TutienhoiEpisode,
} from './tutienhoiParser';
import { TUTIENHOI_CONFIG } from './tutienhoiConfig';

export interface RefreshUrlResult {
  ok: boolean;
  versionChanged?: boolean;
  message?: string;
  hlsUrl?: string;
  audioHlsUrl?: string | null;
  mediaVersion?: string | null;
  episodes?: TutienhoiEpisode[];
  videoMedia?: MediaPlaylistInfo;
  audioMedia?: MediaPlaylistInfo;
  subtitleUrl?: string | null;
}

export async function refreshMovieStreamUrls(params: {
  pageUrl: string;
  expectedMediaVersion: string | null;
  skipVersionCheck?: boolean;
  resolution: string;
  audioTrackId?: string;
  audioName?: string;
  mode: 'dub' | 'vietsub';
  userAgent?: string;
}): Promise<RefreshUrlResult> {
  const {
    pageUrl,
    expectedMediaVersion,
    skipVersionCheck = false,
    resolution,
    audioTrackId,
    audioName,
    mode,
    userAgent,
  } = params;

  const headers: Record<string, string> = {
    'User-Agent': userAgent || TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
  };

  try {
    const htmlRes = await axios.get<string>(pageUrl, {
      timeout: 20000,
      headers,
    });
    const meta = extractMovieMetadataFromHtml(htmlRes.data, pageUrl);
    if (!meta || !meta.playback.hls_url) {
      return { ok: false, message: 'Không tìm thấy dữ liệu phát phim khi làm mới URL.' };
    }

    if (
      !skipVersionCheck &&
      expectedMediaVersion &&
      meta.mediaVersion &&
      meta.mediaVersion !== expectedMediaVersion
    ) {
      return {
        ok: false,
        versionChanged: true,
        message: 'Phiên bản phim trên máy chủ đã thay đổi, cần tải lại phần này.',
      };
    }

    const masterUrl = resolveUrl(TUTIENHOI_CONFIG.ORIGIN, meta.playback.hls_url);
    const masterRes = await axios.get<string>(masterUrl, { timeout: 15000, headers });
    const masterInfo = parseMasterPlaylist(masterRes.data, masterUrl);

    const videoRendition =
      masterInfo.videoRenditions.find(v => v.resolution === resolution) ||
      masterInfo.videoRenditions.find(v =>
        resolution.includes('480')
          ? v.resolution?.includes('480') || (v.height && v.height <= 480)
          : v.resolution?.includes('1080') || (v.height && v.height >= 1080),
      ) ||
      masterInfo.videoRenditions[0];

    if (!videoRendition) {
      return { ok: false, message: 'Không tìm thấy luồng video tương ứng khi làm mới.' };
    }

    // Check direct audio_tracks[].hls_url first before searching masterInfo.audioRenditions
    const directAudioTrack =
      mode === 'dub' && audioTrackId
        ? meta.playback.audio_tracks.find(
            t => t.id === audioTrackId && Boolean(t.hls_url),
          )
        : undefined;

    let audioUri: string | undefined = directAudioTrack?.hls_url
      ? resolveUrl(TUTIENHOI_CONFIG.ORIGIN, directAudioTrack.hls_url)
      : undefined;

    if (!audioUri) {
      let audioRendition = masterInfo.audioRenditions.find(
        a => audioTrackId && a.stableRenditionId === audioTrackId,
      );
      if (!audioRendition && audioName) {
        audioRendition = masterInfo.audioRenditions.find(a => a.name === audioName);
      }
      if (!audioRendition && mode === 'vietsub') {
        audioRendition = masterInfo.audioRenditions.find(
          a => a.name.toLowerCase() === 'original' || a.language !== 'vi',
        );
      }
      if (!audioRendition) {
        audioRendition =
          masterInfo.audioRenditions.find(a => a.isDefault) ||
          masterInfo.audioRenditions[0];
      }
      audioUri = audioRendition?.uri;
    }

    if (!audioUri) {
      return { ok: false, message: 'Không tìm thấy luồng audio tương ứng khi làm mới.' };
    }

    const [videoRes, audioRes] = await Promise.all([
      axios.get<string>(videoRendition.uri, { timeout: 15000, headers }),
      axios.get<string>(audioUri, { timeout: 15000, headers }),
    ]);

    const videoMedia = parseMediaPlaylist(videoRes.data, videoRendition.uri);
    const audioMedia = parseMediaPlaylist(audioRes.data, audioUri);

    const viSub =
      meta.playback.subtitles.find(s => s.lang === 'vi') ||
      meta.playback.subtitles[0];
    const subtitleUrl = viSub?.url
      ? resolveUrl(TUTIENHOI_CONFIG.ORIGIN, viSub.url)
      : null;

    return {
      ok: true,
      hlsUrl: meta.playback.hls_url,
      audioHlsUrl: directAudioTrack?.hls_url || null,
      mediaVersion: meta.mediaVersion,
      episodes: meta.playback.episodes,
      videoMedia,
      audioMedia,
      subtitleUrl,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Lỗi làm mới URL tải xuống.',
    };
  }
}
