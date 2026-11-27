import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Video, { VideoRef } from 'react-native-video';
import {
  ArrowLeft,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { showAppAlert } from '../store/useDialogStore';
import { useResponsive } from '../utils/responsive';

interface Props {
  uri?: string;
  backdropUri?: string;
  title: string;
  height: number;
  started: boolean;
  playing: boolean;
  initialTime?: number;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onProgressUpdate?: (currentTime: number, duration: number) => void;
  onStart: () => void;
  onTogglePlay: () => void;
  onBack: () => void;
  onEnd: () => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

// Playback state (progress, buffering, controls) lives here so the 500ms progress ticks
// re-render only the player, not the whole detail screen with its episode grid.
function VideoPlayer({
  uri,
  backdropUri,
  title,
  height,
  started,
  playing,
  initialTime,
  isFullscreen,
  onToggleFullscreen,
  onProgressUpdate,
  onStart,
  onTogglePlay,
  onBack,
  onEnd,
}: Props) {
  const { rs } = useResponsive();
  const videoRef = useRef<VideoRef>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasInitialSeeked = useRef(false);
  const isLoadedRef = useRef(false);
  const lastSavedTime = useRef(0);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const onProgressUpdateRef = useRef(onProgressUpdate);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [seekBarWidth, setSeekBarWidth] = useState(1);
  const [error, setError] = useState(false);
  const [awaitingResumeChoice, setAwaitingResumeChoice] = useState(false);
  const awaitingResumeChoiceRef = useRef(false);
  const episodeSessionRef = useRef(0);

  // New episode → flush previous episode progress, then reset state for the new episode
  useEffect(() => {
    episodeSessionRef.current += 1;
    if (
      isLoadedRef.current &&
      !awaitingResumeChoiceRef.current &&
      currentTimeRef.current > 0 &&
      onProgressUpdateRef.current
    ) {
      onProgressUpdateRef.current(currentTimeRef.current, durationRef.current);
    }
    const startAt = initialTime && initialTime > 0 ? initialTime : 0;
    isLoadedRef.current = false;
    awaitingResumeChoiceRef.current = false;
    currentTimeRef.current = startAt;
    durationRef.current = 0;
    hasInitialSeeked.current = false;
    lastSavedTime.current = startAt;
    setCurrentTime(startAt);
    setDuration(0);
    setError(false);
    setBuffering(false);
    setShowControls(true);
    setAwaitingResumeChoice(false);
  }, [uri, initialTime]);

  // Keep callback ref updated after episode transition effect
  useEffect(() => {
    onProgressUpdateRef.current = onProgressUpdate;
  }, [onProgressUpdate]);

  // Flush progress on unmount if user was watching
  useEffect(() => {
    return () => {
      if (
        isLoadedRef.current &&
        !awaitingResumeChoiceRef.current &&
        currentTimeRef.current > 0 &&
        onProgressUpdateRef.current
      ) {
        onProgressUpdateRef.current(
          currentTimeRef.current,
          durationRef.current,
        );
      }
    };
  }, []);

  useEffect(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
    }
    if (playing && showControls) {
      hideTimer.current = setTimeout(() => setShowControls(false), 3500);
    }
    return () => {
      if (hideTimer.current) {
        clearTimeout(hideTimer.current);
      }
    };
  }, [playing, showControls]);

  const seekTo = useCallback(
    (target: number) => {
      const next = Math.max(0, Math.min(duration, target));
      videoRef.current?.seek(next);
      currentTimeRef.current = next;
      setCurrentTime(next);
      lastSavedTime.current = next;
      onProgressUpdateRef.current?.(next, durationRef.current);
      setShowControls(true);
    },
    [duration],
  );

  const handleSeekBarLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) {
      setSeekBarWidth(w);
    }
  }, []);

  const effectiveFullscreen = isFullscreen ?? fullscreen;

  const handleToggleFullscreen = useCallback(() => {
    if (onToggleFullscreen) {
      onToggleFullscreen();
      return;
    }
    if (fullscreen) {
      videoRef.current?.dismissFullscreenPlayer();
      setFullscreen(false);
    } else {
      videoRef.current?.presentFullscreenPlayer();
      setFullscreen(true);
    }
  }, [fullscreen, onToggleFullscreen]);

  const handleMainPress = useCallback(() => {
    if (error) {
      setError(false);
      onStart();
      return;
    }
    if (!started) {
      onStart();
    } else {
      onTogglePlay();
    }
  }, [error, started, onStart, onTogglePlay]);

  const videoSource = useMemo(() => (uri ? { uri } : undefined), [uri]);
  const backdropSource = useMemo(
    () => (backdropUri ? { uri: backdropUri } : undefined),
    [backdropUri],
  );

  const progressPercent =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const overlayVisible = !started || showControls || error;
  const circle = (size: number) => ({
    width: rs(size),
    height: rs(size),
    borderRadius: rs(size / 2),
  });

  return (
    <View style={[styles.container, { height }]}>
      {started && videoSource && !error ? (
        <Video
          key={uri}
          ref={videoRef}
          source={videoSource}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          paused={!playing || awaitingResumeChoice}
          muted={muted}
          ignoreSilentSwitch="ignore"
          mixWithOthers="duck"
          progressUpdateInterval={500}
          onLoad={meta => {
            isLoadedRef.current = true;
            durationRef.current = meta.duration;
            setDuration(meta.duration);
            setBuffering(false);
            if (initialTime && initialTime > 0 && !hasInitialSeeked.current) {
              hasInitialSeeked.current = true;
              const isNearEnd =
                meta.duration > 0 && initialTime >= meta.duration - 5;
              if (initialTime >= 5 && !isNearEnd) {
                const sessionAtPrompt = episodeSessionRef.current;
                awaitingResumeChoiceRef.current = true;
                setAwaitingResumeChoice(true);
                showAppAlert(
                  'Tiếp tục xem?',
                  `Bạn đã xem tới ${formatTime(initialTime)}. Bạn muốn xem tiếp từ đoạn này hay bắt đầu lại từ đầu?`,
                  [
                    {
                      text: 'Bắt đầu lại',
                      style: 'cancel',
                      onPress: () => {
                        if (episodeSessionRef.current !== sessionAtPrompt) {
                          return;
                        }
                        videoRef.current?.seek(0);
                        currentTimeRef.current = 0;
                        setCurrentTime(0);
                        lastSavedTime.current = 0;
                        onProgressUpdateRef.current?.(0, meta.duration);
                        awaitingResumeChoiceRef.current = false;
                        setAwaitingResumeChoice(false);
                      },
                    },
                    {
                      text: 'Xem tiếp',
                      style: 'default',
                      onPress: () => {
                        if (episodeSessionRef.current !== sessionAtPrompt) {
                          return;
                        }
                        videoRef.current?.seek(initialTime);
                        currentTimeRef.current = initialTime;
                        setCurrentTime(initialTime);
                        lastSavedTime.current = initialTime;
                        awaitingResumeChoiceRef.current = false;
                        setAwaitingResumeChoice(false);
                      },
                    },
                  ],
                  'info',
                );
              } else {
                videoRef.current?.seek(0);
                currentTimeRef.current = 0;
                setCurrentTime(0);
              }
            }
          }}
          onProgress={prog => {
            if (!isLoadedRef.current || awaitingResumeChoiceRef.current) {
              return;
            }
            currentTimeRef.current = prog.currentTime;
            setCurrentTime(prog.currentTime);
            if (Math.abs(prog.currentTime - lastSavedTime.current) >= 3) {
              lastSavedTime.current = prog.currentTime;
              onProgressUpdateRef.current?.(
                prog.currentTime,
                durationRef.current,
              );
            }
          }}
          onBuffer={({ isBuffering }) => setBuffering(isBuffering)}
          onError={() => {
            setError(true);
            setBuffering(false);
          }}
          onFullscreenPlayerWillPresent={() => setFullscreen(true)}
          onFullscreenPlayerWillDismiss={() => setFullscreen(false)}
          onEnd={onEnd}
        />
      ) : backdropSource ? (
        <Image
          source={backdropSource}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      ) : null}

      <Pressable
        onPress={started ? () => setShowControls(prev => !prev) : onStart}
        style={[StyleSheet.absoluteFill, overlayVisible ? styles.overlay : null]}>
        {overlayVisible ? (
          <View style={styles.inner}>
            {/* Top bar */}
            <View
              style={[
                styles.row,
                styles.spaceBetween,
                { paddingHorizontal: rs(12), paddingTop: rs(10) },
              ]}>
              <Pressable
                onPress={onBack}
                hitSlop={10}
                accessibilityLabel="Quay lại"
                style={[styles.iconCircle, circle(36)]}>
                <ArrowLeft color="#FFFFFF" size={rs(20)} />
              </Pressable>
              <Text
                numberOfLines={1}
                style={[styles.title, { fontSize: rs(13), marginHorizontal: rs(10) }]}>
                {title}
              </Text>
              {started ? (
                <Pressable
                  onPress={() => setMuted(prev => !prev)}
                  hitSlop={10}
                  accessibilityLabel={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
                  style={[styles.iconCircle, circle(36)]}>
                  {muted ? (
                    <VolumeX color="#FFFFFF" size={rs(18)} />
                  ) : (
                    <Volume2 color="#FFFFFF" size={rs(18)} />
                  )}
                </Pressable>
              ) : (
                <View style={{ width: rs(36) }} />
              )}
            </View>

            {/* Center controls */}
            <View style={[styles.row, styles.center, { gap: rs(28) }]}>
              {started && !error ? (
                <Pressable
                  onPress={() => seekTo(currentTime - 10)}
                  hitSlop={10}
                  accessibilityLabel="Tua lùi 10 giây"
                  style={[styles.seekCircle, circle(40)]}>
                  <RotateCcw color="#FFFFFF" size={rs(20)} />
                </Pressable>
              ) : null}

              {buffering && !error ? (
                <ActivityIndicator size="large" color={COLORS.primary} />
              ) : (
                <Pressable
                  onPress={handleMainPress}
                  disabled={!uri}
                  accessibilityLabel={started && playing ? 'Tạm dừng' : 'Phát'}
                  style={[styles.mainBtn, circle(56), !uri ? styles.disabled : null]}>
                  {error ? (
                    <RotateCw color="#FFFFFF" size={rs(24)} />
                  ) : started && playing ? (
                    <Pause color="#FFFFFF" fill="#FFFFFF" size={rs(24)} />
                  ) : (
                    <Play color="#FFFFFF" fill="#FFFFFF" size={rs(24)} />
                  )}
                </Pressable>
              )}

              {started && !error ? (
                <Pressable
                  onPress={() => seekTo(currentTime + 10)}
                  hitSlop={10}
                  accessibilityLabel="Tua tới 10 giây"
                  style={[styles.seekCircle, circle(40)]}>
                  <RotateCw color="#FFFFFF" size={rs(20)} />
                </Pressable>
              ) : null}
            </View>

            {/* Bottom bar */}
            {error ? (
              <Text style={[styles.errorText, { fontSize: rs(12), paddingBottom: rs(12) }]}>
                (｡•́︿•̀｡) Không phát được tập này rồi. Bấm để thử lại hoặc đổi nguồn phát nhé!
              </Text>
            ) : started ? (
              <View
                style={[
                  styles.row,
                  { paddingHorizontal: rs(12), paddingBottom: rs(10), gap: rs(10) },
                ]}>
                <Text style={[styles.time, { fontSize: rs(11) }]}>
                  {formatTime(currentTime)}
                </Text>
                <Pressable
                  onLayout={handleSeekBarLayout}
                  onPress={e =>
                    duration > 0 &&
                    seekTo((e.nativeEvent.locationX / seekBarWidth) * duration)
                  }
                  style={[styles.seekWrap, { height: rs(24) }]}>
                  <View style={[styles.seekTrack, { height: rs(4) }]}>
                    <View
                      style={[styles.seekFill, { width: `${progressPercent}%`, height: rs(4) }]}
                    />
                  </View>
                </Pressable>
                <Text style={[styles.time, { fontSize: rs(11) }]}>
                  {formatTime(duration)}
                </Text>
                <Pressable
                  onPress={handleToggleFullscreen}
                  hitSlop={10}
                  accessibilityLabel="Toàn màn hình"
                  style={{ padding: rs(4) }}>
                  {effectiveFullscreen ? (
                    <Minimize color="#FFFFFF" size={rs(18)} />
                  ) : (
                    <Maximize color="#FFFFFF" size={rs(18)} />
                  )}
                </Pressable>
              </View>
            ) : (
              <View style={{ height: rs(28) }} />
            )}
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

export default memo(VideoPlayer);

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: COLORS.playerBg,
  },
  overlay: {
    backgroundColor: 'rgba(28, 17, 22, 0.42)',
  },
  inner: {
    flex: 1,
    justifyContent: 'space-between',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  spaceBetween: {
    justifyContent: 'space-between',
  },
  center: {
    justifyContent: 'center',
  },
  iconCircle: {
    backgroundColor: 'rgba(74, 46, 53, 0.72)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.35)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontWeight: '800',
  },
  seekCircle: {
    backgroundColor: 'rgba(74, 46, 53, 0.68)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  mainBtn: {
    backgroundColor: COLORS.primary,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  disabled: {
    opacity: 0.5,
  },
  time: {
    color: '#FFF8F6',
    fontWeight: '700',
  },
  seekWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  seekTrack: {
    width: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  seekFill: {
    backgroundColor: COLORS.primary,
    borderRadius: 6,
  },
  errorText: {
    color: '#FFE0E9',
    textAlign: 'center',
    fontWeight: '700',
  },
});
