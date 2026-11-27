import axios from 'axios';
import ReactNativeBlobUtil from 'react-native-blob-util';
import {
  convertSrtToVtt,
  decodeSegmentToTs,
  parseMasterPlaylist,
  parseMediaPlaylist,
  readFirstPts,
  resolveUrl,
  uint8ArrayToBase64,
  TutienhoiMovieMeta,
} from './tutienhoiParser';
import { BASE_DOWNLOAD_DIR } from './facebookDownloader';

export interface PoCOptions {
  movie: TutienhoiMovieMeta;
  targetEpisodeNo?: number;
  segmentCount?: number; // e.g. 8-12 segments for quick PoC (~25-36s video)
  preferQuality?: '1080p' | '480p';
  voiceType?: 'nu' | 'nam' | 'original';
  onProgress?: (log: string, percent: number) => void;
  signal?: AbortSignal;
}

export interface PoCResult {
  success: boolean;
  masterUri: string;
  firstPtsVideo?: number;
  firstPtsAudio?: number;
  videoSegmentsCount: number;
  audioSegmentsCount: number;
  totalBytes: number;
  durationSec: number;
  logs: string[];
}

export async function runTutienhoiPhase0PoC(options: PoCOptions): Promise<PoCResult> {
  const {
    movie,
    targetEpisodeNo = 1,
    segmentCount = 8,
    preferQuality = '1080p',
    voiceType = 'nu',
    onProgress,
  } = options;

  const logs: string[] = [];
  const log = (msg: string, percent = 0) => {
    logs.push(msg);
    onProgress?.(msg, percent);
  };

  const movieId = movie.movieId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const pocDir = `${BASE_DOWNLOAD_DIR}/tutienhoi/${movieId}/poc`;
  const segDir = `${pocDir}/segments`;

  try {
    log('Bắt đầu khởi tạo thư mục kiểm thử PoC Phase 0...', 5);
    await ReactNativeBlobUtil.fs.mkdir(segDir);

    const hlsUrl = movie.playback.hls_url;
    if (!hlsUrl) {
      throw new Error('Phim không có hls_url trong metadata playback.');
    }

    const fullMasterUrl = resolveUrl('https://tutienhoi.com', hlsUrl);
    log(`Đang tải Master Playlist từ: ${fullMasterUrl}`, 10);

    const masterRes = await axios.get<string>(fullMasterUrl, {
      timeout: 15000,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      },
    });

    const masterInfo = parseMasterPlaylist(masterRes.data, fullMasterUrl);
    log(
      `Master Playlist: tìm thấy ${masterInfo.videoRenditions.length} luồng video, ${masterInfo.audioRenditions.length} luồng audio.`,
      18,
    );

    // 1. Pick video rendition
    let selectedVideo = masterInfo.videoRenditions.find(v =>
      preferQuality === '480p'
        ? v.resolution?.includes('480') || (v.height && v.height <= 480)
        : v.resolution?.includes('1080') || (v.height && v.height >= 1080),
    );
    if (!selectedVideo && masterInfo.videoRenditions.length > 0) {
      selectedVideo = masterInfo.videoRenditions[0];
    }
    if (!selectedVideo) {
      throw new Error('Không tìm thấy luồng video phù hợp trong Master Playlist.');
    }

    // 2. Pick audio rendition
    let selectedAudio = masterInfo.audioRenditions.find(a => {
      const nameLower = a.name.toLowerCase();
      if (voiceType === 'nu') return nameLower.includes('vân mộng') || nameLower.includes('nữ');
      if (voiceType === 'nam') return nameLower.includes('huyền kiếm') || nameLower.includes('nam');
      return a.language === 'zh' || nameLower.includes('original') || nameLower.includes('gốc');
    });
    if (!selectedAudio && masterInfo.audioRenditions.length > 0) {
      selectedAudio = masterInfo.audioRenditions.find(a => a.isDefault) || masterInfo.audioRenditions[0];
    }
    if (!selectedAudio) {
      throw new Error('Không tìm thấy luồng audio phù hợp trong Master Playlist.');
    }

    log(`Đã chọn Video: ${selectedVideo.resolution || 'Mặc định'}, Audio: ${selectedAudio.name}`, 25);

    // 3. Fetch Video Media Playlist
    log('Đang tải danh sách segment video...', 28);
    const videoMediaRes = await axios.get<string>(selectedVideo.uri, {
      timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Mobile)' },
    });
    const videoMedia = parseMediaPlaylist(videoMediaRes.data, selectedVideo.uri);

    // 4. Fetch Audio Media Playlist
    log('Đang tải danh sách segment audio...', 32);
    const audioMediaRes = await axios.get<string>(selectedAudio.uri, {
      timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Mobile)' },
    });
    const audioMedia = parseMediaPlaylist(audioMediaRes.data, selectedAudio.uri);

    // Determine target episode start time
    const epIndex = Math.max(0, targetEpisodeNo - 1);
    const targetEp = movie.playback.episodes[epIndex] || { start: 0, duration: 120 };
    const rangeStart = targetEp.start;

    // Filter segments around rangeStart
    let targetVideoSegs = videoMedia.segments.filter(s => s.end > rangeStart);
    if (targetVideoSegs.length === 0) {
      targetVideoSegs = videoMedia.segments.slice(0, segmentCount);
    } else {
      targetVideoSegs = targetVideoSegs.slice(0, segmentCount);
    }

    const rangeEnd = targetVideoSegs[targetVideoSegs.length - 1].end;
    let targetAudioSegs = audioMedia.segments.filter(
      s => s.end >= rangeStart - 6 && s.start <= rangeEnd + 6,
    );
    if (targetAudioSegs.length === 0) {
      targetAudioSegs = audioMedia.segments.slice(0, Math.ceil(segmentCount / 2));
    }

    log(
      `Đã lập kế hoạch PoC: Tải ${targetVideoSegs.length} segment video + ${targetAudioSegs.length} segment audio.`,
      40,
    );

    let totalBytesWritten = 0;
    let firstPtsVideo: number | undefined;
    let firstPtsAudio: number | undefined;

    // 5. Download and decode Video segments
    const savedVideoSegLines: string[] = [];
    for (let i = 0; i < targetVideoSegs.length; i++) {
      const seg = targetVideoSegs[i];
      const percent = 40 + Math.round((i / targetVideoSegs.length) * 25);
      log(`[Video ${i + 1}/${targetVideoSegs.length}] Đang tải & giải mã PNG -> TS...`, percent);

      const resp = await axios.get<ArrayBuffer>(seg.uri, {
        responseType: 'arraybuffer',
        timeout: 20000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Mobile)' },
      });

      const rawBytes = new Uint8Array(resp.data);
      const tsBytes = decodeSegmentToTs(rawBytes);

      if (firstPtsVideo === undefined) {
        const pts = readFirstPts(tsBytes);
        if (pts !== null) {
          firstPtsVideo = pts;
          log(`  -> Đã đọc PTS Video đầu tiên: ${pts} (90kHz)`, percent);
        }
      }

      const filename = `v_${String(seg.index).padStart(6, '0')}.ts`;
      const filePath = `${segDir}/${filename}`;
      const b64 = uint8ArrayToBase64(tsBytes);
      await ReactNativeBlobUtil.fs.writeFile(filePath, b64, 'base64');
      totalBytesWritten += tsBytes.length;

      savedVideoSegLines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
      savedVideoSegLines.push(`segments/${filename}`);
    }

    // 6. Download and decode Audio segments
    const savedAudioSegLines: string[] = [];
    for (let i = 0; i < targetAudioSegs.length; i++) {
      const seg = targetAudioSegs[i];
      const percent = 65 + Math.round((i / targetAudioSegs.length) * 20);
      log(`[Audio ${i + 1}/${targetAudioSegs.length}] Đang tải & giải mã audio...`, percent);

      const resp = await axios.get<ArrayBuffer>(seg.uri, {
        responseType: 'arraybuffer',
        timeout: 20000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Mobile)' },
      });

      const rawBytes = new Uint8Array(resp.data);
      const tsBytes = decodeSegmentToTs(rawBytes);

      if (firstPtsAudio === undefined) {
        const pts = readFirstPts(tsBytes);
        if (pts !== null) {
          firstPtsAudio = pts;
          log(`  -> Đã đọc PTS Audio đầu tiên: ${pts} (90kHz)`, percent);
        }
      }

      const filename = `a_${String(seg.index).padStart(6, '0')}.ts`;
      const filePath = `${segDir}/${filename}`;
      const b64 = uint8ArrayToBase64(tsBytes);
      await ReactNativeBlobUtil.fs.writeFile(filePath, b64, 'base64');
      totalBytesWritten += tsBytes.length;

      savedAudioSegLines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
      savedAudioSegLines.push(`segments/${filename}`);
    }

    // 7. Handle Subtitles if available
    let hasSub = false;
    const sub = movie.playback.subtitles.find(s => s.lang === 'vi') || movie.playback.subtitles[0];
    if (sub && sub.url && firstPtsVideo !== undefined) {
      try {
        log('Đang tải và đồng bộ phụ đề WebVTT với PTS video...', 88);
        const subUrl = resolveUrl('https://tutienhoi.com', sub.url);
        const subRes = await axios.get<string>(subUrl, { timeout: 15000 });
        const vttContent = convertSrtToVtt(subRes.data, firstPtsVideo, targetVideoSegs[0].start);
        await ReactNativeBlobUtil.fs.writeFile(`${pocDir}/sub_vi.vtt`, vttContent, 'utf8');

        const subM3u8 = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:' + Math.ceil(rangeEnd - targetVideoSegs[0].start),
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXT-X-PLAYLIST-TYPE:VOD',
          `#EXTINF:${(rangeEnd - targetVideoSegs[0].start).toFixed(3)},`,
          'sub_vi.vtt',
          '#EXT-X-ENDLIST',
        ].join('\n');
        await ReactNativeBlobUtil.fs.writeFile(`${pocDir}/sub_vi.m3u8`, subM3u8, 'utf8');
        hasSub = true;
      } catch (err) {
        log(`Tải phụ đề thất bại (bỏ qua): ${String(err)}`, 89);
      }
    }

    // 8. Generate Local Playlists
    log('Đang tạo các file HLS Playlist cục bộ...', 92);

    // video.m3u8
    const videoM3u8Content = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${Math.ceil(videoMedia.targetDuration)}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      ...savedVideoSegLines,
      '#EXT-X-ENDLIST',
    ].join('\n');
    await ReactNativeBlobUtil.fs.writeFile(`${pocDir}/video.m3u8`, videoM3u8Content, 'utf8');

    // audio.m3u8
    const audioM3u8Content = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${Math.ceil(audioMedia.targetDuration)}`,
      '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD',
      ...savedAudioSegLines,
      '#EXT-X-ENDLIST',
    ].join('\n');
    await ReactNativeBlobUtil.fs.writeFile(`${pocDir}/audio.m3u8`, audioM3u8Content, 'utf8');

    // master.m3u8
    const masterLines = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
    ];
    if (hasSub) {
      masterLines.push(
        '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Vietnamese",DEFAULT=YES,AUTOSELECT=YES,LANGUAGE="vi",URI="sub_vi.m3u8"',
      );
      masterLines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=${selectedVideo.resolution || '1920x1080'},AUDIO="aud",SUBTITLES="subs"`,
      );
    } else {
      masterLines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=${selectedVideo.resolution || '1920x1080'},AUDIO="aud"`,
      );
    }
    masterLines.push('video.m3u8');

    const masterFilePath = `${pocDir}/master.m3u8`;
    await ReactNativeBlobUtil.fs.writeFile(masterFilePath, masterLines.join('\n'), 'utf8');

    // Create .nomedia file
    try {
      await ReactNativeBlobUtil.fs.writeFile(`${pocDir}/.nomedia`, '', 'utf8');
    } catch {
      // Ignore
    }

    const durationSec = targetVideoSegs.reduce((acc, s) => acc + s.duration, 0);

    log(
      `Hoàn thành Phase 0 PoC! Đã sinh master.m3u8 (${(totalBytesWritten / 1024 / 1024).toFixed(2)} MB, thời lượng ~${Math.round(durationSec)}s).`,
      100,
    );

    return {
      success: true,
      masterUri: `file://${masterFilePath}`,
      firstPtsVideo,
      firstPtsAudio,
      videoSegmentsCount: targetVideoSegs.length,
      audioSegmentsCount: targetAudioSegs.length,
      totalBytes: totalBytesWritten,
      durationSec,
      logs,
    };
  } catch (error: any) {
    const errorMsg = error?.message || String(error);
    log(`Lỗi kiểm thử PoC: ${errorMsg}`, 0);
    return {
      success: false,
      masterUri: '',
      videoSegmentsCount: 0,
      audioSegmentsCount: 0,
      totalBytes: 0,
      durationSec: 0,
      logs,
    };
  }
}
