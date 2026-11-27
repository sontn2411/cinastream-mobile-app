import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  ArrowLeft,
  List,
  Maximize,
  Minimize,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react-native';
import Video, {
  OnProgressData,
  SelectedTrackType,
  VideoRef,
} from 'react-native-video';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import { setImmersiveMode, setScreenOrientation } from '../services/ttrgNative';
import { showAppAlert } from '../store/useDialogStore';
import { useTutienhoiDownloadStore } from '../store/useTutienhoiDownloadStore';
import { useResponsive } from '../utils/responsive';

type Props = NativeStackScreenProps<RootStackParamList, 'TutienhoiPlayer'>;

function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export default function TutienhoiPlayerScreen({ route, navigation }: Props) {
  const { partId } = route.params;
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const videoRef = useRef<VideoRef>(null);

  useEffect(() => {
    setImmersiveMode(true);
    return () => {
      setImmersiveMode(false);
      setScreenOrientation('auto');
    };
  }, []);

  const handleToggleRotate = useCallback(() => {
    setScreenOrientation(isLandscape ? 'portrait' : 'landscape');
  }, [isLandscape]);

  const part = useTutienhoiDownloadStore(s => s.parts[partId]);
  const allParts = useTutienhoiDownloadStore(s => s.parts);
  const movie = useTutienhoiDownloadStore(s =>
    part ? s.movies[part.movieId] : undefined,
  );
  const updateLastPosition = useTutienhoiDownloadStore(s => s.updateLastPosition);

  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [showEpisodeList, setShowEpisodeList] = useState(false);

  const hasInitialSavedProgress = useMemo(() => {
    if (!part) return false;
    const lastEp = part.episodes[part.episodes.length - 1];
    const partEndSec = lastEp ? lastEp.localStart + lastEp.duration : Infinity;
    const isNearEnd =
      Number.isFinite(partEndSec) && part.lastPositionSec >= partEndSec - 5;
    return !isNearEnd && part.lastPositionSec > part.trimStart + 5;
  }, [part]);

  const [awaitingResumeChoice, setAwaitingResumeChoice] = useState(
    hasInitialSavedProgress,
  );
  const awaitingResumeChoiceRef = useRef(hasInitialSavedProgress);

  const hasInitialSeeked = useRef(false);
  const lastSavedTimeRef = useRef(0);
  const latestTimeRef = useRef(0);

  const nextPart = useMemo(() => {
    if (!part) return null;
    return (
      Object.values(allParts).find(
        p =>
          p.movieId === part.movieId &&
          p.mode === part.mode &&
          p.voice === part.voice &&
          p.status === 'completed' &&
          p.fromEp === part.toEp + 1,
      ) || null
    );
  }, [allParts, part]);

  const currentEpisodeIndex = useMemo(() => {
    if (!part || !part.episodes.length) return 0;
    const idx = part.episodes.findIndex(
      ep => currentTime >= ep.localStart && currentTime < ep.localStart + ep.duration,
    );
    if (idx !== -1) return idx;
    if (currentTime < part.episodes[0].localStart) return 0;
    return part.episodes.length - 1;
  }, [part, currentTime]);

  const currentEpisode = part?.episodes[currentEpisodeIndex];

  useEffect(() => {
    return () => {
      if (!awaitingResumeChoiceRef.current && latestTimeRef.current > 0) {
        updateLastPosition(partId, latestTimeRef.current);
      }
    };
  }, [partId, updateLastPosition]);

  const handleLoad = useCallback(() => {
    setIsLoading(false);
    if (!hasInitialSeeked.current && part) {
      hasInitialSeeked.current = true;
      const lastEp = part.episodes[part.episodes.length - 1];
      const partEndSec = lastEp ? lastEp.localStart + lastEp.duration : Infinity;
      const isNearEnd =
        Number.isFinite(partEndSec) && part.lastPositionSec >= partEndSec - 5;
      const hasSavedProgress =
        !isNearEnd && part.lastPositionSec > part.trimStart + 5;

      if (hasSavedProgress) {
        const savedPos = part.lastPositionSec;
        const savedEp = part.episodes.find(
          ep => savedPos >= ep.localStart && savedPos < ep.localStart + ep.duration,
        );
        const epText = savedEp
          ? `Tập ${savedEp.no} (${formatPlayerTime(savedPos - savedEp.localStart)})`
          : formatPlayerTime(savedPos - part.trimStart);

        awaitingResumeChoiceRef.current = true;
        setAwaitingResumeChoice(true);
        showAppAlert(
          'Tiếp tục xem?',
          `Bạn đã xem dở ở ${epText}. Bạn muốn xem tiếp từ đoạn này hay bắt đầu lại từ đầu?`,
          [
            {
              text: 'Bắt đầu lại',
              style: 'cancel',
              onPress: () => {
                videoRef.current?.seek(part.trimStart);
                setCurrentTime(part.trimStart);
                latestTimeRef.current = part.trimStart;
                lastSavedTimeRef.current = part.trimStart;
                updateLastPosition(part.id, part.trimStart);
                awaitingResumeChoiceRef.current = false;
                setAwaitingResumeChoice(false);
              },
            },
            {
              text: 'Xem tiếp',
              style: 'default',
              onPress: () => {
                videoRef.current?.seek(savedPos);
                setCurrentTime(savedPos);
                latestTimeRef.current = savedPos;
                lastSavedTimeRef.current = savedPos;
                awaitingResumeChoiceRef.current = false;
                setAwaitingResumeChoice(false);
              },
            },
          ],
          'info',
        );
      } else {
        awaitingResumeChoiceRef.current = false;
        setAwaitingResumeChoice(false);
        if (part.trimStart > 0) {
          videoRef.current?.seek(part.trimStart);
        }
      }
    }
  }, [part, updateLastPosition]);

  const handleProgress = useCallback(
    (data: OnProgressData) => {
      if (awaitingResumeChoiceRef.current) return;
      const t = data.currentTime;
      setCurrentTime(t);
      latestTimeRef.current = t;
      if (part && Math.abs(t - lastSavedTimeRef.current) >= 5) {
        lastSavedTimeRef.current = t;
        updateLastPosition(part.id, t);
      }
    },
    [part, updateLastPosition],
  );

  const handleEnd = useCallback(() => {
    if (nextPart) {
      Alert.alert(
        'Đã xem hết phần này',
        `Bạn có muốn chuyển sang Tập ${nextPart.fromEp}–${nextPart.toEp} đã tải sẵn không?`,
        [
          { text: 'Ở lại', style: 'cancel' },
          {
            text: 'Xem tiếp',
            onPress: () =>
              navigation.replace('TutienhoiPlayer', { partId: nextPart.id }),
          },
        ],
      );
    }
  }, [nextPart, navigation]);

  const seekToEpisode = useCallback(
    (index: number) => {
      if (!part || index < 0 || index >= part.episodes.length) return;
      const target = part.episodes[index];
      videoRef.current?.seek(target.localStart);
      setCurrentTime(target.localStart);
      latestTimeRef.current = target.localStart;
      lastSavedTimeRef.current = target.localStart;
      setShowEpisodeList(false);
    },
    [part],
  );

  const videoSource = useMemo(
    () => (part?.masterUri ? { uri: part.masterUri } : undefined),
    [part?.masterUri],
  );

  const selectedTextTrack = useMemo(
    () =>
      part?.mode === 'vietsub'
        ? { type: SelectedTrackType.LANGUAGE, value: 'vi' }
        : { type: SelectedTrackType.DISABLED },
    [part?.mode],
  );

  if (!part || !videoSource) {
    return (
      <View style={[styles.container, styles.center]}>
        <AlertCircle color={COLORS.danger} size={rs(36)} />
        <Text style={[styles.whiteBoldText, { fontSize: rs(15), marginTop: rs(10) }]}>
          Không tìm thấy dữ liệu phần phim offline này
        </Text>
        <Pressable
          onPress={() => navigation.goBack()}
          style={[
            styles.backPill,
            {
              marginTop: rs(16),
              paddingHorizontal: rs(18),
              paddingVertical: rs(10),
              borderRadius: rs(12),
            },
          ]}
        >
          <Text style={styles.whiteBoldText}>Quay lại</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar hidden />

      <Video
        ref={videoRef}
        source={videoSource}
        style={StyleSheet.absoluteFill}
        resizeMode="contain"
        controls
        paused={awaitingResumeChoice}
        ignoreSilentSwitch="ignore"
        selectedTextTrack={selectedTextTrack}
        onLoadStart={() => {
          setIsLoading(true);
          setHasError(false);
        }}
        onLoad={handleLoad}
        onProgress={handleProgress}
        onEnd={handleEnd}
        onError={() => {
          setIsLoading(false);
          setHasError(true);
        }}
      />

      {isLoading && !hasError && (
        <View pointerEvents="none" style={styles.centerOverlay}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      )}

      {hasError && (
        <View style={styles.centerOverlay}>
          <AlertCircle color={COLORS.danger} size={rs(36)} />
          <Text style={[styles.whiteBoldText, { fontSize: rs(14), marginTop: rs(8) }]}>
            Không thể phát file HLS cục bộ
          </Text>
        </View>
      )}

      {/* Top Overlay */}
      <View
        style={[
          styles.topBar,
          { top: insets.top + rs(8), left: rs(12), right: rs(12), gap: rs(8) },
        ]}
      >
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={10}
          style={[
            styles.overlayBtn,
            { width: rs(36), height: rs(36), borderRadius: rs(18) },
          ]}
        >
          <ArrowLeft color="#FFF" size={rs(18)} />
        </Pressable>

        <View style={styles.flexOne}>
          <Text numberOfLines={1} style={[styles.movieTitle, { fontSize: rs(14) }]}>
            {movie?.title || 'Phim Offline'}
          </Text>
          {currentEpisode && (
            <Text style={[styles.epBadgeText, { fontSize: rs(11) }]}>
              Đang xem Tập {currentEpisode.no} (Phần Tập {part.fromEp}–{part.toEp})
            </Text>
          )}
        </View>

        <Pressable
          disabled={currentEpisodeIndex <= 0}
          onPress={() => seekToEpisode(currentEpisodeIndex - 1)}
          style={[
            styles.overlayBtn,
            { width: rs(34), height: rs(34), borderRadius: rs(17) },
            currentEpisodeIndex <= 0 && styles.btnDimmed,
          ]}
        >
          <SkipBack color="#FFF" size={rs(16)} />
        </Pressable>

        <Pressable
          disabled={currentEpisodeIndex >= part.episodes.length - 1}
          onPress={() => seekToEpisode(currentEpisodeIndex + 1)}
          style={[
            styles.overlayBtn,
            { width: rs(34), height: rs(34), borderRadius: rs(17) },
            currentEpisodeIndex >= part.episodes.length - 1 && styles.btnDimmed,
          ]}
        >
          <SkipForward color="#FFF" size={rs(16)} />
        </Pressable>

        <Pressable
          onPress={handleToggleRotate}
          hitSlop={8}
          style={[
            styles.overlayBtn,
            { width: rs(34), height: rs(34), borderRadius: rs(17) },
          ]}
          accessibilityLabel="Xoay màn hình"
        >
          {isLandscape ? (
            <Minimize color="#FFF" size={rs(15)} />
          ) : (
            <Maximize color="#FFF" size={rs(15)} />
          )}
        </Pressable>

        <Pressable
          onPress={() => setShowEpisodeList(true)}
          style={[
            styles.overlayBtn,
            styles.epListBtn,
            {
              paddingHorizontal: rs(10),
              height: rs(34),
              borderRadius: rs(17),
              gap: rs(4),
            },
          ]}
        >
          <List color="#FFF" size={rs(15)} />
          <Text style={[styles.whiteBoldText, { fontSize: rs(12) }]}>Tập</Text>
        </Pressable>
      </View>

      {/* Episode Picker Modal */}
      <Modal
        visible={showEpisodeList}
        transparent
        animationType="fade"
        onRequestClose={() => setShowEpisodeList(false)}
      >
        <View style={styles.epModalBackdrop}>
          <View style={[styles.epModalCard, { padding: rs(16), borderRadius: rs(18) }]}>
            <View style={[styles.epModalHeader, { marginBottom: rs(12) }]}>
              <Text style={[styles.epModalTitle, { fontSize: rs(15) }]}>
                Chọn tập trong phần này
              </Text>
              <Pressable onPress={() => setShowEpisodeList(false)} hitSlop={8}>
                <X color={COLORS.inkMuted} size={rs(20)} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={[styles.epGrid, { gap: rs(8) }]}>
              {part.episodes.map((ep, idx) => {
                const active = idx === currentEpisodeIndex;
                return (
                  <Pressable
                    key={ep.no}
                    onPress={() => seekToEpisode(idx)}
                    style={[
                      styles.epPill,
                      active && styles.epPillActive,
                      { width: rs(56), paddingVertical: rs(9), borderRadius: rs(10) },
                    ]}
                  >
                    <Text
                      style={[
                        active ? styles.epPillTextActive : styles.epPillText,
                        { fontSize: rs(13) },
                      ]}
                    >
                      Tập {ep.no}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.playerBg,
  },
  flexOne: {
    flex: 1,
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  whiteBoldText: {
    color: '#FFF',
    fontWeight: '800',
  },
  topBar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 20,
  },
  overlayBtn: {
    backgroundColor: 'rgba(28, 17, 22, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnDimmed: {
    opacity: 0.35,
  },
  epListBtn: {
    flexDirection: 'row',
  },
  movieTitle: {
    color: '#FFFFFF',
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  epBadgeText: {
    color: '#FFE0E9',
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  backPill: {
    backgroundColor: COLORS.primary,
  },
  epModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 20,
  },
  epModalCard: {
    backgroundColor: COLORS.card,
    maxHeight: '70%',
  },
  epModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  epModalTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  epGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  epPill: {
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  epPillActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primaryDark,
  },
  epPillText: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  epPillTextActive: {
    color: '#FFF',
    fontWeight: '800',
  },
});
