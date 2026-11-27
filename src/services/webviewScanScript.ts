export interface WebViewScanSuccessMessage {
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
    default_audio_id: string | null;
    media_version: string | null;
    episodes: Array<{ no: number; start: number; duration: number }>;
  };
  userAgent: string;
  capturedFallback?: { m3u8Urls: string[]; srtUrls: string[] };
}

export interface WebViewScanErrorMessage {
  type: 'SCAN_RESULT';
  ok: false;
  reason: 'NOT_A_MOVIE_PAGE' | 'NO_PLAYBACK_FOUND' | 'FETCH_ERROR';
  message: string;
  userAgent?: string;
  capturedFallback?: { m3u8Urls: string[]; srtUrls: string[] };
}

export type WebViewScanMessage =
  | WebViewScanSuccessMessage
  | WebViewScanErrorMessage;

/**
 * Passive Hook: injected before content loaded to capture .m3u8 and .srt URLs
 * requested by the web player as a fallback if SSR RSC parsing fails.
 */
export const PASSIVE_HOOK_SCRIPT = `
(function() {
  if (window.__TUTIENHOI_HOOKED__) return;
  window.__TUTIENHOI_HOOKED__ = true;
  window.__CAPTURED_MEDIA__ = { href: location.href, m3u8Urls: [], srtUrls: [] };

  function resetIfUrlChanged() {
    if (!window.__CAPTURED_MEDIA__ || window.__CAPTURED_MEDIA__.href !== location.href) {
      window.__CAPTURED_MEDIA__ = { href: location.href, m3u8Urls: [], srtUrls: [] };
    }
  }

  var origPushState = history.pushState;
  if (origPushState) {
    history.pushState = function() {
      var res = origPushState.apply(this, arguments);
      resetIfUrlChanged();
      return res;
    };
  }
  var origReplaceState = history.replaceState;
  if (origReplaceState) {
    history.replaceState = function() {
      var res = origReplaceState.apply(this, arguments);
      resetIfUrlChanged();
      return res;
    };
  }
  window.addEventListener('popstate', resetIfUrlChanged);

  function recordUrl(url) {
    try {
      if (typeof url !== 'string') return;
      resetIfUrlChanged();
      if (url.indexOf('.m3u8') !== -1 && window.__CAPTURED_MEDIA__.m3u8Urls.indexOf(url) === -1) {
        window.__CAPTURED_MEDIA__.m3u8Urls.push(url);
      }
      if (url.indexOf('.srt') !== -1 && window.__CAPTURED_MEDIA__.srtUrls.indexOf(url) === -1) {
        window.__CAPTURED_MEDIA__.srtUrls.push(url);
      }
    } catch (e) {}
  }

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function() {
      try {
        var first = arguments[0];
        var url = typeof first === 'string' ? first : (first && first.url);
        recordUrl(url);
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
  }

  var origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    recordUrl(url);
    return origOpen.apply(this, arguments);
  };
})();
true;
`;

/**
 * Active Scan Script: fetches current URL's SSR HTML with credentials,
 * extracts Next.js Flight payload "playback" via balanced-brace parser + $ref resolution,
 * and posts ONLY the extracted structured JSON back to React Native.
 */
export const ACTIVE_SCAN_SCRIPT = `
(function() {
  function post(payload) {
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    }
  }

  function extractBalancedObject(src, startIdx) {
    var depth = 0;
    var inStr = false;
    var esc = false;
    for (var i = startIdx; i < src.length; i++) {
      var ch = src[i];
      if (inStr) {
        if (esc) { esc = false; }
        else if (ch === '\\\\') { esc = true; }
        else if (ch === '"') { inStr = false; }
      } else {
        if (ch === '"') { inStr = true; }
        else if (ch === '{' || ch === '[') { depth++; }
        else if (ch === '}' || ch === ']') {
          depth--;
          if (depth === 0) return src.substring(startIdx, i + 1);
        }
      }
    }
    return null;
  }

  function resolveRscRef(rsc, val) {
    if (typeof val !== 'string' || val.charAt(0) !== '$') return val;
    var refId = val.replace(/^[$@]+/, '');
    if (!refId) return val;
    var marker = '\\n' + refId + ':';
    var idx = rsc.indexOf(marker);
    var lineStart = idx !== -1 ? idx + marker.length : (rsc.indexOf(refId + ':') === 0 ? refId.length + 1 : -1);
    if (lineStart === -1) return val;
    var lineEnd = rsc.indexOf('\\n', lineStart);
    var rawLine = (lineEnd === -1 ? rsc.substring(lineStart) : rsc.substring(lineStart, lineEnd)).trim();
    try { return JSON.parse(rawLine); } catch (e) { return val; }
  }

  var fallback = window.__CAPTURED_MEDIA__ || { m3u8Urls: [], srtUrls: [] };
  var ua = navigator.userAgent || '';
  var pageUrl = location.href;

  fetch(pageUrl, { credentials: 'include' })
    .then(function(res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    })
    .then(function(html) {
      var re = /self\\.__next_f\\.push\\(\\[1,"((?:[^"\\\\]|\\\\.)*)"\\]\\)/g;
      var m;
      var rsc = '';
      while ((m = re.exec(html)) !== null) {
        try { rsc += JSON.parse('"' + m[1] + '"'); } catch (e) {}
      }
      if (!rsc) rsc = html;

      var pbKeyIdx = rsc.indexOf('"playback":');
      if (pbKeyIdx === -1) {
        post({
          type: 'SCAN_RESULT',
          ok: false,
          reason: 'NO_PLAYBACK_FOUND',
          message: 'Hãy mở vào trang xem phim trước khi quét',
          userAgent: ua,
          capturedFallback: fallback
        });
        return;
      }

      var braceStart = rsc.indexOf('{', pbKeyIdx);
      var rawPb = braceStart !== -1 ? extractBalancedObject(rsc, braceStart) : null;
      if (!rawPb) {
        post({
          type: 'SCAN_RESULT',
          ok: false,
          reason: 'NO_PLAYBACK_FOUND',
          message: 'Không thể phân tích dữ liệu phát phim trên trang này',
          userAgent: ua,
          capturedFallback: fallback
        });
        return;
      }

      var playback = JSON.parse(rawPb);
      playback.episodes = resolveRscRef(rsc, playback.episodes);
      playback.audio_tracks = resolveRscRef(rsc, playback.audio_tracks);
      playback.subtitles = resolveRscRef(rsc, playback.subtitles);

      if (!Array.isArray(playback.episodes)) playback.episodes = [];
      if (!Array.isArray(playback.audio_tracks)) playback.audio_tracks = [];
      if (!Array.isArray(playback.subtitles)) playback.subtitles = [];

      var movieIdMatch = rsc.match(/"movieId":"([^"]+)"/);
      var urlIdMatch = pageUrl.match(/-(hg-\\d+|\\d+)(?:\\/|\\?|$)/);
      var movieId = movieIdMatch ? movieIdMatch[1] : (urlIdMatch ? urlIdMatch[1] : ('tt-' + Date.now()));

      var posterUrl = null;
      var jsonLdMatch = html.match(/"@type"\\s*:\\s*"VideoObject"[\\s\\S]*?"thumbnailUrl"\\s*:\\s*\\["([^"]+)"/);
      if (jsonLdMatch) {
        posterUrl = jsonLdMatch[1];
      } else {
        var ogImg = html.match(/<meta\\s+property="og:image"\\s+content="([^"]+)"/i);
        if (ogImg) posterUrl = ogImg[1];
      }

      var title = (document.title || 'Phim Tu Tiên').replace(/\\s*[-|]\\s*Tu Tiên.*$/i, '').trim();
      var ogTitle = html.match(/<meta\\s+property="og:title"\\s+content="([^"]+)"/i);
      if (ogTitle && ogTitle[1]) {
        title = ogTitle[1].replace(/\\s*[-|]\\s*Tu Tiên.*$/i, '').trim();
      }

      post({
        type: 'SCAN_RESULT',
        ok: true,
        pageUrl: pageUrl,
        title: title,
        posterUrl: posterUrl,
        movieId: movieId,
        mediaVersion: playback.media_version || null,
        playback: {
          hls_url: playback.hls_url || null,
          mp4_url: playback.mp4_url || null,
          audio_tracks: playback.audio_tracks,
          subtitles: playback.subtitles,
          default_audio_id: playback.default_audio_id || null,
          media_version: playback.media_version || null,
          episodes: playback.episodes
        },
        userAgent: ua,
        capturedFallback: fallback
      });
    })
    .catch(function(err) {
      post({
        type: 'SCAN_RESULT',
        ok: false,
        reason: 'FETCH_ERROR',
        message: 'Lỗi tải trang: ' + String(err),
        userAgent: ua,
        capturedFallback: fallback
      });
    });
})();
true;
`;
