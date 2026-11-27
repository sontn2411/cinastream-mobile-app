import { formatTimeHours } from './tutienhoiParser';

interface SrtCue {
  startSec: number;
  endSec: number;
  startRaw: string;
  endRaw: string;
  text: string;
}

function parseSrtTimestamp(ts: string): number {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  const s = parseInt(m[3], 10);
  const ms = parseInt(m[4].padEnd(3, '0'), 10);
  return h * 3600 + min * 60 + s + ms / 1000;
}

export function parseSrtCues(srtContent: string): SrtCue[] {
  const normalized = srtContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map(l => l.trimEnd())
      .filter(l => l.length > 0);
    if (lines.length < 2) continue;

    let timeLineIdx = lines.findIndex(l => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const timeParts = lines[timeLineIdx].split('-->');
    if (timeParts.length < 2) continue;

    const startRaw = timeParts[0].trim().replace(',', '.');
    const endRaw = timeParts[1].trim().split(/\s+/)[0].replace(',', '.');
    const startSec = parseSrtTimestamp(startRaw);
    const endSec = parseSrtTimestamp(endRaw);
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();

    if (text && endSec > startSec) {
      cues.push({ startSec, endSec, startRaw, endRaw, text });
    }
  }
  return cues;
}

/**
 * Filter SRT cues intersecting [rangeStart, rangeEnd], KEEP original timestamps,
 * and prepend WEBVTT + X-TIMESTAMP-MAP=MPEGTS:<firstPtsVideo>,LOCAL:<partVideoStartSec>.
 */
export function buildPartWebVtt(params: {
  srtContent: string;
  rangeStart: number;
  rangeEnd: number;
  firstPtsVideo: number;
  partVideoStartSec: number;
}): { vttContent: string; cueCount: number } {
  const { srtContent, rangeStart, rangeEnd, firstPtsVideo, partVideoStartSec } =
    params;
  const allCues = parseSrtCues(srtContent);
  const filtered = allCues.filter(
    cue => cue.endSec >= rangeStart && cue.startSec <= rangeEnd,
  );

  const localRef = formatTimeHours(partVideoStartSec);
  const header = `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${Math.round(firstPtsVideo)},LOCAL:${localRef}\n\n`;

  const body = filtered
    .map(
      cue =>
        `${formatTimeHours(cue.startSec)} --> ${formatTimeHours(cue.endSec)}\n${cue.text}`,
    )
    .join('\n\n');

  return {
    vttContent: header + body + (body ? '\n' : ''),
    cueCount: filtered.length,
  };
}

export function buildSubtitleMediaPlaylist(partDurationSec: number): string {
  const dur = Math.max(1, partDurationSec);
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${Math.ceil(dur)}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    `#EXTINF:${dur.toFixed(3)},`,
    'sub_vi.vtt',
    '#EXT-X-ENDLIST',
  ].join('\n');
}
