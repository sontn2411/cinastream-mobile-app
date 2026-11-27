import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { WebViewNavigation } from 'react-native-webview';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Compass,
  FolderDown,
  RefreshCw,
  Sparkles,
} from 'lucide-react-native';
import TutienhoiDownloadSheet from '../components/TutienhoiDownloadSheet';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  isAllowedTutienhoiUrl,
  isMovieWatchUrl,
  TUTIENHOI_CONFIG,
} from '../services/tutienhoiConfig';
import { TutienhoiMovieMeta } from '../services/tutienhoiParser';
import {
  ACTIVE_SCAN_SCRIPT,
  PASSIVE_HOOK_SCRIPT,
  WebViewScanMessage,
} from '../services/webviewScanScript';
import { useTutienhoiDownloadStore } from '../store/useTutienhoiDownloadStore';
import { useResponsive } from '../utils/responsive';

type Props = NativeStackScreenProps<RootStackParamList, 'TutienhoiBrowser'>;

const SafeWebView = WebView as any;

export default function TutienhoiBrowserScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();
  const webViewRef = useRef<any>(null);

  const partsMap = useTutienhoiDownloadStore(s => s.parts);
  const activeCount = useMemo(
    () =>
      Object.values(partsMap).filter(
        p => p.status === 'downloading' || p.status === 'queued',
      ).length,
    [partsMap],
  );

  const [currentUrl, setCurrentUrl] = useState<string>(TUTIENHOI_CONFIG.ORIGIN);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [pageTitle, setPageTitle] = useState('tutienhoi.com');
  const [isLoading, setIsLoading] = useState(true);

  const [isScanning, setIsScanning] = useState(false);
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [scannedMovie, setScannedMovie] = useState<TutienhoiMovieMeta | null>(null);
  const [isSheetVisible, setIsSheetVisible] = useState(false);

  // Draggable floating button state (anchored at bottom-right)
  const baseBottom = insets.bottom + rs(20);
  const baseRight = rs(16);
  const dragMargin = rs(12);
  const dragMetricsRef = useRef({
    baseBottom,
    baseRight,
    dragMargin,
    minBottom: insets.bottom + rs(12),
    containerW: 0,
    containerH: 0,
    btnW: 0,
    btnH: 0,
  });
  dragMetricsRef.current.baseBottom = baseBottom;
  dragMetricsRef.current.baseRight = baseRight;
  dragMetricsRef.current.dragMargin = dragMargin;
  dragMetricsRef.current.minBottom = insets.bottom + rs(12);

  const pan = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const panOffsetRef = useRef({ x: 0, y: 0 });

  const clampPan = useCallback((rawX: number, rawY: number) => {
    const {
      baseBottom: bBottom,
      baseRight: bRight,
      dragMargin: margin,
      minBottom,
      containerW,
      containerH,
      btnW,
      btnH,
    } = dragMetricsRef.current;

    if (containerW <= 0 || containerH <= 0 || btnW <= 0 || btnH <= 0) {
      return { x: rawX, y: rawY };
    }

    const minX = Math.min(0, -(containerW - bRight - btnW - margin));
    const maxX = Math.max(0, bRight - margin);
    const minY = Math.min(0, -(containerH - bBottom - btnH - margin));
    const maxY = Math.max(0, bBottom - minBottom);

    return {
      x: Math.max(minX, Math.min(maxX, rawX)),
      y: Math.max(minY, Math.min(maxY, rawY)),
    };
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, gestureState) =>
        Math.abs(gestureState.dx) > 6 || Math.abs(gestureState.dy) > 6,
      onPanResponderMove: (_, gestureState) => {
        const next = clampPan(
          panOffsetRef.current.x + gestureState.dx,
          panOffsetRef.current.y + gestureState.dy,
        );
        pan.setValue(next);
      },
      onPanResponderRelease: (_, gestureState) => {
        const next = clampPan(
          panOffsetRef.current.x + gestureState.dx,
          panOffsetRef.current.y + gestureState.dy,
        );
        panOffsetRef.current = next;
        pan.setValue(next);
      },
      onPanResponderTerminate: (_, gestureState) => {
        const next = clampPan(
          panOffsetRef.current.x + gestureState.dx,
          panOffsetRef.current.y + gestureState.dy,
        );
        panOffsetRef.current = next;
        pan.setValue(next);
      },
    }),
  ).current;

  const handleWebViewContainerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      dragMetricsRef.current.containerW = width;
      dragMetricsRef.current.containerH = height;
      const clamped = clampPan(panOffsetRef.current.x, panOffsetRef.current.y);
      panOffsetRef.current = clamped;
      pan.setValue(clamped);
    },
    [clampPan, pan],
  );

  const handleFloatingBtnLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      dragMetricsRef.current.btnW = width;
      dragMetricsRef.current.btnH = height;
      const clamped = clampPan(panOffsetRef.current.x, panOffsetRef.current.y);
      panOffsetRef.current = clamped;
      pan.setValue(clamped);
    },
    [clampPan, pan],
  );

  const clearScanTimeout = useCallback(() => {
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => clearScanTimeout, [clearScanTimeout]);

  const isWatchPage = isMovieWatchUrl(currentUrl);

  // Android hardware back: go back inside WebView before exiting screen
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isSheetVisible) {
        setIsSheetVisible(false);
        return true;
      }
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [canGoBack, isSheetVisible]);

  const handleNavigationStateChange = useCallback((navState: WebViewNavigation) => {
    setCurrentUrl(navState.url);
    setCanGoBack(navState.canGoBack);
    setCanGoForward(navState.canGoForward);
    if (navState.title) {
      setPageTitle(navState.title.replace(/\s*[-|]\s*Tu Tiên.*$/i, '').trim());
    }
    setIsLoading(navState.loading);
  }, []);

  const handleScanMovie = useCallback(() => {
    if (!webViewRef.current) return;
    clearScanTimeout();
    setIsScanning(true);
    scanTimeoutRef.current = setTimeout(() => {
      setIsScanning(false);
      Alert.alert(
        'Quét quá thời gian',
        'Trang phản hồi chậm hoặc vừa chuyển trang. Vui lòng thử quét lại.',
      );
    }, 15000);
    // Pause any playing HTML5 video in WebView to prevent UI lag while scanning/downloading
    webViewRef.current.injectJavaScript(
      `(function(){try{document.querySelectorAll('video').forEach(function(v){v.pause();});}catch(e){}})();true;`,
    );
    webViewRef.current.injectJavaScript(ACTIVE_SCAN_SCRIPT);
  }, [clearScanTimeout]);

  const handleMessage = useCallback((event: any) => {
    try {
      const msg: WebViewScanMessage = JSON.parse(event.nativeEvent.data);
      if (msg.type !== 'SCAN_RESULT') return;
      clearScanTimeout();
      setIsScanning(false);

      if (msg.ok && msg.playback.hls_url) {
        setScannedMovie({
          movieId: msg.movieId,
          title: msg.title,
          posterUrl: msg.posterUrl,
          pageUrl: msg.pageUrl,
          mediaVersion: msg.mediaVersion,
          userAgent: msg.userAgent,
          playback: msg.playback,
        });
        setIsSheetVisible(true);
        return;
      }

      // Passive fallback check if active scan didn't find SSR playback
      const capturedM3u8 = msg.capturedFallback?.m3u8Urls?.[0];
      if (capturedM3u8) {
        setScannedMovie({
          movieId: `tt-${Date.now()}`,
          title: pageTitle || 'Phim Tu Tiên',
          posterUrl: null,
          pageUrl: currentUrl,
          mediaVersion: null,
          userAgent: msg.userAgent,
          playback: {
            hls_url: capturedM3u8,
            mp4_url: null,
            audio_tracks: [],
            subtitles: (msg.capturedFallback?.srtUrls || []).map((u, idx) => ({
              id: `sub-${idx}`,
              label: 'Tiếng Việt',
              lang: 'vi',
              url: u,
              format: 'srt',
            })),
            default_audio_id: null,
            media_version: null,
            episodes: [{ no: 1, start: 0, duration: 1200 }],
          },
        });
        setIsSheetVisible(true);
        return;
      }

      Alert.alert(
        'Chưa phát hiện phim',
        msg.ok
          ? 'Trang này chưa có luồng HLS để tải.'
          : msg.message || 'Hãy mở vào trang xem phim trước khi quét.',
      );
    } catch {
      setIsScanning(false);
    }
  }, [clearScanTimeout, currentUrl, pageTitle]);

  const handleOpenDownloads = useCallback(() => {
    navigation.navigate('TutienhoiDownloads');
  }, [navigation]);

  const handleEnqueued = useCallback(() => {
    setIsSheetVisible(false);
    navigation.navigate('TutienhoiDownloads');
  }, [navigation]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.surface} />

      {/* Top Navigation Bar */}
      <View
        style={[
          styles.navBar,
          {
            paddingTop: insets.top + rs(6),
            paddingHorizontal: rs(8),
            paddingBottom: rs(8),
          },
        ]}
      >
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={[styles.navBtn, { width: rs(34), height: rs(34), borderRadius: rs(17) }]}
          accessibilityLabel="Đóng trình duyệt"
        >
          <ArrowLeft color={COLORS.ink} size={rs(18)} />
        </Pressable>

        <Pressable
          onPress={() => webViewRef.current?.goBack()}
          disabled={!canGoBack}
          hitSlop={8}
          style={[
            styles.navBtn,
            { width: rs(32), height: rs(34), borderRadius: rs(16) },
            !canGoBack && styles.btnDisabled,
          ]}
        >
          <ChevronLeft color={canGoBack ? COLORS.ink : COLORS.inkMuted} size={rs(18)} />
        </Pressable>

        <Pressable
          onPress={() => webViewRef.current?.goForward()}
          disabled={!canGoForward}
          hitSlop={8}
          style={[
            styles.navBtn,
            { width: rs(32), height: rs(34), borderRadius: rs(16) },
            !canGoForward && styles.btnDisabled,
          ]}
        >
          <ChevronRight color={canGoForward ? COLORS.ink : COLORS.inkMuted} size={rs(18)} />
        </Pressable>

        <View style={[styles.urlBar, { height: rs(34), borderRadius: rs(17), paddingHorizontal: rs(10) }]}>
          <Compass color={COLORS.primary} size={rs(14)} style={{ marginRight: rs(6) }} />
          <Text numberOfLines={1} style={[styles.urlText, { fontSize: rs(12) }]}>
            {pageTitle || currentUrl}
          </Text>
        </View>

        <Pressable
          onPress={() => webViewRef.current?.reload()}
          hitSlop={8}
          style={[styles.navBtn, { width: rs(34), height: rs(34), borderRadius: rs(17) }]}
        >
          <RefreshCw color={COLORS.ink} size={rs(15)} />
        </Pressable>

        <Pressable
          onPress={handleOpenDownloads}
          hitSlop={8}
          style={[styles.navBtn, styles.downloadsNavBtn, { width: rs(36), height: rs(34), borderRadius: rs(17) }]}
          accessibilityLabel="Mở danh sách tải xuống"
        >
          <FolderDown color={COLORS.primary} size={rs(17)} />
          {activeCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{activeCount}</Text>
            </View>
          )}
        </Pressable>
      </View>

      {/* Main WebView */}
      <View style={styles.webViewContainer} onLayout={handleWebViewContainerLayout}>
        <SafeWebView
          ref={webViewRef}
          source={{ uri: TUTIENHOI_CONFIG.ORIGIN }}
          onNavigationStateChange={handleNavigationStateChange}
          injectedJavaScriptBeforeContentLoaded={PASSIVE_HOOK_SCRIPT}
          onMessage={handleMessage}
          setSupportMultipleWindows={false}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction
          onShouldStartLoadWithRequest={(req: { url: string }) =>
            isAllowedTutienhoiUrl(req.url)
          }
          style={styles.webView}
        />

        {isLoading && (
          <View style={styles.loadingBar}>
            <ActivityIndicator size="small" color={COLORS.primary} />
          </View>
        )}

        {/* Draggable Floating Scan Button */}
        <Animated.View
          {...panResponder.panHandlers}
          onLayout={handleFloatingBtnLayout}
          style={[
            styles.floatingActionContainer,
            {
              bottom: baseBottom,
              right: baseRight,
              transform: pan.getTranslateTransform(),
            },
          ]}
        >
          <Pressable
            onPress={handleScanMovie}
            disabled={isScanning}
            style={({ pressed }) => [
              styles.floatingBtn,
              isWatchPage ? styles.floatingBtnActive : styles.floatingBtnDefault,
              {
                paddingVertical: rs(12),
                paddingHorizontal: rs(16),
                borderRadius: rs(24),
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            {isScanning ? (
              <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: rs(8) }} />
            ) : (
              <Sparkles color="#FFFFFF" size={rs(18)} style={{ marginRight: rs(8) }} />
            )}
            <Text style={[styles.floatingBtnText, { fontSize: rs(14) }]}>
              {isScanning ? 'Đang quét...' : 'Quét phim'}
            </Text>
          </Pressable>
        </Animated.View>
      </View>

      {/* Download Options Bottom Sheet */}
      <TutienhoiDownloadSheet
        visible={isSheetVisible}
        movie={scannedMovie}
        onClose={() => setIsSheetVisible(false)}
        onEnqueued={handleEnqueued}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1.5,
    borderBottomColor: COLORS.border,
    gap: 5,
  },
  navBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  downloadsNavBtn: {
    backgroundColor: COLORS.primarySoft,
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: COLORS.danger,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: '900',
  },
  btnDisabled: {
    opacity: 0.4,
  },
  urlBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  urlText: {
    flex: 1,
    color: COLORS.ink,
    fontWeight: '600',
  },
  webViewContainer: {
    flex: 1,
    position: 'relative',
  },
  webView: {
    flex: 1,
  },
  loadingBar: {
    position: 'absolute',
    top: 4,
    right: 8,
    zIndex: 10,
  },
  floatingActionContainer: {
    position: 'absolute',
    zIndex: 99,
  },
  floatingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 6,
    elevation: 8,
  },
  floatingBtnDefault: {
    backgroundColor: COLORS.inkSoft,
  },
  floatingBtnActive: {
    backgroundColor: COLORS.primary,
  },
  floatingBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});
