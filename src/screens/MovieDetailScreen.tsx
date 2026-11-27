import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import {
  Check,
  Clock,
  Download,
  Globe,
  Heart,
  Pause,
  Play,
  Share2,
  Star,
} from 'lucide-react-native';
import VideoPlayer from '../components/VideoPlayer';
import { DownloadPickerModal } from '../components/DownloadPickerModal';
import { EpisodeSelector } from '../components/EpisodeSelector';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import { fetchMovieDetail } from '../services/movieApi';
import { setImmersiveMode, setScreenOrientation } from '../services/ttrgNative';
import {
  buildDownloadId,
  StartDownloadPayload,
  useDownloadStore,
} from '../store/useDownloadStore';
import { showAppAlert } from '../store/useDialogStore';
import { useFavoriteStore } from '../store/useFavoriteStore';
import { useHistoryStore } from '../store/useHistoryStore';
import { EpisodeItem, EpisodeServer } from '../types/movie';
import { getImageSrc } from '../utils/image';
import { useResponsive } from '../utils/responsive';

type Props = NativeStackScreenProps<RootStackParamList, 'MovieDetail'>;

function formatEpisodeLabel(name?: string, episodeIndex?: number): string {
  const trimmed = name?.trim() ?? '';
  if (!trimmed) {
    return episodeIndex !== undefined ? `Tập ${episodeIndex + 1}` : '';
  }
  if (/^tập\s/i.test(trimmed)) {
    return trimmed;
  }
  if (/^\d+$/.test(trimmed)) {
    return `Tập ${parseInt(trimmed, 10)}`;
  }
  return trimmed;
}

function cleanHtml(raw?: string): string {
  if (!raw) {
    return '';
  }
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;/gi, "'")
    .replace(/\n{2,}/g, '\n\n')
    .trim();
}

export default function MovieDetailScreen({ navigation, route }: Props) {
  const {
    slug,
    movie: initialMovie,
    resumeEpisodeIndex,
    resumeServerIndex,
    resumeTime,
    localUri,
  } = route.params;
  const { width, isTablet, rs } = useResponsive();
  const { height: windowHeight } = useWindowDimensions();
  const isLandscape = width > windowHeight;
  const insets = useSafeAreaInsets();
  const orientationResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // Sync immersive system bars with landscape orientation & restore on unmount
  useEffect(() => {
    setImmersiveMode(isLandscape);
  }, [isLandscape]);

  useEffect(() => {
    return () => {
      if (orientationResetTimerRef.current) {
        clearTimeout(orientationResetTimerRef.current);
      }
      setImmersiveMode(false);
      setScreenOrientation('auto');
    };
  }, []);

  const exitLandscapeSmoothly = useCallback(() => {
    if (orientationResetTimerRef.current) {
      clearTimeout(orientationResetTimerRef.current);
    }
    setScreenOrientation('portrait');
    // Release lock after 1.5s so natural auto-rotate works again like YouTube
    orientationResetTimerRef.current = setTimeout(() => {
      setScreenOrientation('auto');
    }, 1500);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (isLandscape) {
      exitLandscapeSmoothly();
    } else {
      if (orientationResetTimerRef.current) {
        clearTimeout(orientationResetTimerRef.current);
      }
      setScreenOrientation('landscape');
    }
  }, [isLandscape, exitLandscapeSmoothly]);

  // Android hardware back exits landscape fullscreen first (like YouTube)
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isLandscape) {
        exitLandscapeSmoothly();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isLandscape, exitLandscapeSmoothly]);

  const historyItem = useMemo(
    () => useHistoryStore.getState().getHistoryItem(slug),
    [slug],
  );
  const saveProgress = useHistoryStore(state => state.saveProgress);

  const [selectedServerIdx, setSelectedServerIdx] = useState(
    resumeServerIndex ?? historyItem?.serverIndex ?? 0,
  );
  const [selectedEpisodeIdx, setSelectedEpisodeIdx] = useState(
    resumeEpisodeIndex ?? historyItem?.episodeIndex ?? 0,
  );

  // Only apply route's resumeTime when on the exact episode/server it was meant for;
  // otherwise look up saved watch progress specifically for the selected episode.
  const episodeInitialTime = useMemo(() => {
    const targetResumeServer =
      resumeServerIndex ?? historyItem?.serverIndex ?? 0;
    const targetResumeEpisode =
      resumeEpisodeIndex ?? historyItem?.episodeIndex ?? 0;
    if (
      resumeTime !== undefined &&
      selectedServerIdx === targetResumeServer &&
      selectedEpisodeIdx === targetResumeEpisode
    ) {
      return resumeTime;
    }
    return useHistoryStore
      .getState()
      .getEpisodeProgress(slug, selectedServerIdx, selectedEpisodeIdx)
      ?.currentTime;
  }, [
    slug,
    selectedServerIdx,
    selectedEpisodeIdx,
    resumeTime,
    resumeServerIndex,
    resumeEpisodeIndex,
    historyItem?.serverIndex,
    historyItem?.episodeIndex,
  ]);
  const [isPlaying, setIsPlaying] = useState(
    Boolean(
      resumeTime !== undefined ||
        resumeEpisodeIndex !== undefined ||
        localUri !== undefined,
    ),
  );
  const [hasStarted, setHasStarted] = useState(
    Boolean(
      resumeTime !== undefined ||
        resumeEpisodeIndex !== undefined ||
        localUri !== undefined,
    ),
  );

  const isFavorite = useFavoriteStore(state =>
    state.favorites.some(item => item.slug === slug),
  );
  const toggleFavorite = useFavoriteStore(state => state.toggleFavorite);

  // Select only downloads relevant to this movie to prevent re-renders when other movies are downloading
  const downloads = useDownloadStore(
    useShallow(
      useCallback(
        state => state.downloads.filter(d => d.movie.slug === slug),
        [slug],
      ),
    ),
  );
  const startDownload = useDownloadStore(state => state.startDownload);
  const startBatchDownloads = useDownloadStore(
    state => state.startBatchDownloads,
  );
  const pauseDownload = useDownloadStore(state => state.pauseDownload);
  const resumeDownload = useDownloadStore(state => state.resumeDownload);
  const removeDownload = useDownloadStore(state => state.removeDownload);

  const [expandSynopsis, setExpandSynopsis] = useState(false);
  const [showDownloadPicker, setShowDownloadPicker] = useState(false);
  const [pickedEpisodeIndices, setPickedEpisodeIndices] = useState<number[]>(
    [],
  );

  const { data, isLoading } = useQuery({
    queryKey: ['movieDetail', slug],
    queryFn: ({ signal }) => fetchMovieDetail(slug, signal),
  });

  const movie = data?.movie ?? initialMovie;
  const servers: EpisodeServer[] = useMemo(() => {
    if (data?.episodes && data.episodes.length > 0) {
      return data.episodes;
    }
    if (downloads.length === 0) {
      return [];
    }
    const serverMap = new Map<number, EpisodeServer>();
    const sortedDownloads = [...downloads].sort((a, b) =>
      a.serverIndex !== b.serverIndex
        ? a.serverIndex - b.serverIndex
        : a.episodeIndex - b.episodeIndex,
    );
    for (const d of sortedDownloads) {
      let srv = serverMap.get(d.serverIndex);
      if (!srv) {
        srv = {
          server_name: d.serverName || 'Đã tải về',
          serverIndex: d.serverIndex,
          server_data: [],
        };
        serverMap.set(d.serverIndex, srv);
      }
      srv.server_data.push({
        name: d.episodeName || `Tập ${d.episodeIndex + 1}`,
        slug: d.episodeSlug,
        filename: d.episodeName,
        link_m3u8:
          d.status === 'completed' && d.localManifestPath
            ? d.localManifestPath
            : d.remoteUri,
        episodeIndex: d.episodeIndex,
      });
    }
    return Array.from(serverMap.values());
  }, [data?.episodes, downloads]);

  const activeServer = useMemo(
    () =>
      servers.find(
        (srv, idx) => (srv.serverIndex ?? idx) === selectedServerIdx,
      ) ?? servers[0],
    [servers, selectedServerIdx],
  );
  const currentServerName = activeServer?.server_name || 'Vietsub';
  const episodes: EpisodeItem[] = useMemo(
    () => activeServer?.server_data ?? [],
    [activeServer],
  );
  const currentEpisode: EpisodeItem | undefined = useMemo(
    () =>
      episodes.find(
        (ep, idx) => (ep.episodeIndex ?? idx) === selectedEpisodeIdx,
      ) ?? episodes[0],
    [episodes, selectedEpisodeIdx],
  );

  // Lookup download item for currently selected episode
  const currentEpisodeDownload = useMemo(() => {
    if (currentEpisode) {
      const id = buildDownloadId(slug, selectedServerIdx, currentEpisode.slug);
      const byId = downloads.find(d => d.id === id);
      if (byId) {
        return byId;
      }
    }
    return downloads.find(
      d =>
        d.serverIndex === selectedServerIdx &&
        d.episodeIndex === selectedEpisodeIdx,
    );
  }, [downloads, slug, selectedServerIdx, selectedEpisodeIdx, currentEpisode]);

  const currentEpisodeLabel = useMemo(
    () =>
      formatEpisodeLabel(
        currentEpisode?.name ??
          currentEpisodeDownload?.episodeName ??
          historyItem?.episodeName,
        currentEpisode?.episodeIndex ??
          currentEpisodeDownload?.episodeIndex ??
          selectedEpisodeIdx,
      ),
    [
      currentEpisode,
      currentEpisodeDownload,
      historyItem?.episodeName,
      selectedEpisodeIdx,
    ],
  );

  // Map of episodeSlug -> download item for the current server
  const serverDownloadMap = useMemo(() => {
    const map = new Map<string, (typeof downloads)[number]>();
    for (const d of downloads) {
      if (d.movie.slug === slug && d.serverIndex === selectedServerIdx) {
        map.set(d.episodeSlug, d);
      }
    }
    return map;
  }, [downloads, slug, selectedServerIdx]);

  // Prefer playing local manifest when episode is already downloaded,
  // but avoid abruptly swapping URI mid-playback if user is already streaming it online
  const activeStreamingKeyRef = useRef<string>('');
  const activeStreamingUriRef = useRef<string | undefined>(undefined);

  const playbackUri = useMemo(() => {
    const epKey = `${selectedServerIdx}:${selectedEpisodeIdx}`;
    const candidateLocal =
      currentEpisodeDownload?.status === 'completed' &&
      currentEpisodeDownload.localManifestPath
        ? currentEpisodeDownload.localManifestPath
        : localUri &&
            selectedEpisodeIdx === (resumeEpisodeIndex ?? 0) &&
            selectedServerIdx === (resumeServerIndex ?? 0)
          ? localUri
          : undefined;

    if (
      hasStarted &&
      activeStreamingKeyRef.current === epKey &&
      activeStreamingUriRef.current &&
      activeStreamingUriRef.current.startsWith('http')
    ) {
      return activeStreamingUriRef.current;
    }

    const chosen = candidateLocal ?? currentEpisode?.link_m3u8;
    activeStreamingKeyRef.current = epKey;
    activeStreamingUriRef.current = chosen;
    return chosen;
  }, [
    currentEpisodeDownload,
    hasStarted,
    localUri,
    selectedEpisodeIdx,
    resumeEpisodeIndex,
    selectedServerIdx,
    resumeServerIndex,
    currentEpisode,
  ]);

  const handleStartPlay = useCallback(() => {
    setHasStarted(true);
    setIsPlaying(true);
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying(prev => !prev);
  }, []);

  const handleSelectEpisode = useCallback((idx: number) => {
    setSelectedEpisodeIdx(idx);
    setHasStarted(true);
    setIsPlaying(true);
  }, []);

  const handleSelectServer = useCallback(
    (idx: number) => {
      setSelectedServerIdx(idx);
      const targetServer = servers.find(
        (srv, sIdx) => (srv.serverIndex ?? sIdx) === idx,
      );
      const firstEp = targetServer?.server_data[0];
      setSelectedEpisodeIdx(firstEp?.episodeIndex ?? 0);
    },
    [servers],
  );

  const handleProgressUpdate = useCallback(
    (currTime: number, dur: number) => {
      if (!movie || !currentEpisode) {
        return;
      }
      saveProgress({
        movie,
        episodeName: currentEpisode.name,
        episodeSlug: currentEpisode.slug,
        episodeIndex: selectedEpisodeIdx,
        serverIndex: selectedServerIdx,
        currentTime: currTime,
        duration: dur,
      });
    },
    [movie, currentEpisode, selectedEpisodeIdx, selectedServerIdx, saveProgress],
  );

  const handleEnd = useCallback(() => {
    const currentArrayIdx = episodes.findIndex(
      (ep, idx) => (ep.episodeIndex ?? idx) === selectedEpisodeIdx,
    );
    if (currentArrayIdx >= 0 && currentArrayIdx + 1 < episodes.length) {
      const nextEp = episodes[currentArrayIdx + 1];
      setSelectedEpisodeIdx(nextEp.episodeIndex ?? currentArrayIdx + 1);
    } else {
      setIsPlaying(false);
    }
  }, [selectedEpisodeIdx, episodes]);

  const handleBack = useCallback(() => navigation.goBack(), [navigation]);

  const handleShare = useCallback(() => {
    if (!movie) {
      return;
    }
    Share.share({
      message: `${movie.name} (${movie.origin_name}) - Xem trên CINASTREAM`,
    }).catch(() => {});
  }, [movie]);

  const handlePressDownloadButton = useCallback(() => {
    if (!movie || episodes.length === 0) {
      showAppAlert(
        'Đang tải dữ liệu',
        'Vui lòng đợi thông tin tập phim tải xong trước khi tải về.',
      );
      return;
    }

    // Phim bộ (nhiều tập) -> mở hộp chọn tập tải về
    if (episodes.length > 1) {
      const canPreselect =
        currentEpisode &&
        currentEpisode.link_m3u8 &&
        !currentEpisodeDownload;
      setPickedEpisodeIndices(canPreselect ? [selectedEpisodeIdx] : []);
      setShowDownloadPicker(true);
      return;
    }

    // Phim lẻ (1 tập)
    if (!currentEpisode?.link_m3u8) {
      showAppAlert('Không hỗ trợ', 'Tập phim này chưa có luồng M3U8 để tải về.');
      return;
    }

    if (!currentEpisodeDownload || currentEpisodeDownload.status === 'failed') {
      startDownload({
        movie,
        episodeName: currentEpisode.name || 'Full',
        episodeSlug: currentEpisode.slug || 'full',
        episodeIndex: selectedEpisodeIdx,
        serverIndex: selectedServerIdx,
        serverName: currentServerName,
        remoteUri: currentEpisode.link_m3u8,
      });
      return;
    }

    if (
      currentEpisodeDownload.status === 'downloading' ||
      currentEpisodeDownload.status === 'queued'
    ) {
      const msg =
        currentEpisodeDownload.status === 'downloading'
          ? `Phim đang tải (${currentEpisodeDownload.progress}%). Bạn có thể quản lý tiến trình trong tab Tải về.`
          : 'Tập phim đang trong hàng đợi tải xuống.';
      showAppAlert(
        currentEpisodeDownload.status === 'downloading'
          ? 'Đang tải về'
          : 'Đang trong hàng đợi',
        msg,
        [
          {
            text: 'Tạm dừng',
            onPress: () => pauseDownload(currentEpisodeDownload.id),
          },
          {
            text: 'Hủy tải',
            style: 'destructive',
            onPress: () => removeDownload(currentEpisodeDownload.id),
          },
          { text: 'Đóng', style: 'cancel' },
        ],
      );
      return;
    }

    if (currentEpisodeDownload.status === 'paused') {
      showAppAlert(
        'Tạm dừng tải',
        `Bản tải đang tạm dừng ở ${currentEpisodeDownload.progress}%.`,
        [
          {
            text: 'Tiếp tục tải',
            onPress: () => resumeDownload(currentEpisodeDownload.id),
          },
          {
            text: 'Hủy tải',
            style: 'destructive',
            onPress: () => removeDownload(currentEpisodeDownload.id),
          },
          { text: 'Đóng', style: 'cancel' },
        ],
      );
      return;
    }

    // Completed
    showAppAlert(
      'Đã tải về',
      'Phim này đã được tải hoàn tất trong tab Tải về.',
      [
        { text: 'Đóng', style: 'cancel' },
        {
          text: 'Xóa bản tải',
          style: 'destructive',
          onPress: () => removeDownload(currentEpisodeDownload.id),
        },
      ],
    );
  }, [
    movie,
    episodes,
    currentEpisode,
    currentEpisodeDownload,
    selectedEpisodeIdx,
    selectedServerIdx,
    currentServerName,
    startDownload,
    pauseDownload,
    resumeDownload,
    removeDownload,
  ]);

  const togglePickEpisode = useCallback((idx: number) => {
    setPickedEpisodeIndices(prev =>
      prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx],
    );
  }, []);

  const handleSelectAllDownloadable = useCallback(() => {
    const downloadableIndices: number[] = [];
    episodes.forEach((ep, idx) => {
      const existing = serverDownloadMap.get(ep.slug);
      if (
        ep.link_m3u8 &&
        (!existing || existing.status === 'failed' || existing.status === 'paused')
      ) {
        downloadableIndices.push(idx);
      }
    });
    if (pickedEpisodeIndices.length === downloadableIndices.length) {
      setPickedEpisodeIndices([]);
    } else {
      setPickedEpisodeIndices(downloadableIndices);
    }
  }, [episodes, serverDownloadMap, pickedEpisodeIndices.length]);

  const handleConfirmBatchDownload = useCallback(() => {
    if (!movie || pickedEpisodeIndices.length === 0) {
      return;
    }
    const payloads: StartDownloadPayload[] = [];
    for (const idx of pickedEpisodeIndices) {
      const ep = episodes[idx];
      if (ep && ep.link_m3u8) {
        payloads.push({
          movie,
          episodeName: ep.name || `Tập ${idx + 1}`,
          episodeSlug: ep.slug || `tap-${idx + 1}`,
          episodeIndex: idx,
          serverIndex: selectedServerIdx,
          serverName: currentServerName,
          remoteUri: ep.link_m3u8,
        });
      }
    }
    if (payloads.length > 0) {
      startBatchDownloads(payloads);
    }
    setShowDownloadPicker(false);
  }, [
    movie,
    pickedEpisodeIndices,
    episodes,
    selectedServerIdx,
    currentServerName,
    startBatchDownloads,
  ]);

  const playerHeight = isLandscape
    ? windowHeight
    : Math.round(width * (isTablet ? 0.48 : 0.5625));
  const localPosterPath = useMemo(
    () =>
      currentEpisodeDownload?.localPosterPath ||
      downloads.find(d => d.movie.slug === slug && d.localPosterPath)
        ?.localPosterPath,
    [currentEpisodeDownload, downloads, slug],
  );
  const backdropUri =
    localPosterPath || getImageSrc(movie?.thumb_url || movie?.poster_url);
  const synopsis = useMemo(
    () => cleanHtml(data?.movie?.content),
    [data?.movie?.content],
  );
  const rating =
    movie?.tmdb?.vote_average && movie.tmdb.vote_average > 0
      ? movie.tmdb.vote_average.toFixed(1)
      : movie?.imdb?.vote_average && movie.imdb.vote_average > 0
        ? movie.imdb.vote_average.toFixed(1)
        : null;

  const epColumns = isTablet ? 8 : 4;
  const horizontalPad = rs(16);
  const epGap = rs(8);
  const epWidth = Math.floor(
    (width - horizontalPad * 2 - epGap * (epColumns - 1)) / epColumns,
  );

  const isCurrentDownloaded = currentEpisodeDownload?.status === 'completed';
  const isCurrentDownloading =
    currentEpisodeDownload?.status === 'downloading' ||
    currentEpisodeDownload?.status === 'queued' ||
    currentEpisodeDownload?.status === 'paused';

  return (
    <View
      style={[
        styles.container,
        { paddingTop: isLandscape ? 0 : insets.top },
        isLandscape && { backgroundColor: COLORS.playerBg },
      ]}
    >
      <StatusBar hidden={isLandscape} />
      {/* 1. Khung Video Player: 16:9 khi dọc, toàn màn hình khi xoay ngang như YouTube */}
      <VideoPlayer
        uri={playbackUri}
        backdropUri={backdropUri}
        title={`${movie?.name ?? ''}${currentEpisodeLabel ? ` • ${currentEpisodeLabel}` : ''}`}
        height={playerHeight}
        started={hasStarted}
        playing={isPlaying}
        initialTime={episodeInitialTime}
        isFullscreen={isLandscape}
        onToggleFullscreen={handleToggleFullscreen}
        onProgressUpdate={handleProgressUpdate}
        onStart={handleStartPlay}
        onTogglePlay={handleTogglePlay}
        onBack={() => {
          if (isLandscape) {
            exitLandscapeSmoothly();
          } else {
            handleBack();
          }
        }}
        onEnd={handleEnd}
      />

      {/* 2. Phần thông tin chi tiết & chọn tập (ẩn khi đang xem toàn màn hình ngang) */}
      {!isLandscape && (
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: horizontalPad,
          paddingTop: rs(16),
          paddingBottom: insets.bottom + rs(32),
          gap: rs(18),
        }}
      >
        {/* Tiêu đề & Hàng thông số */}
        <View style={{ gap: rs(6) }}>
          <Text style={[styles.movieTitle, { fontSize: rs(20) }]}>
            {movie?.name}
          </Text>
          {movie?.origin_name ? (
            <Text style={[styles.originTitle, { fontSize: rs(13) }]}>
              {movie.origin_name}
            </Text>
          ) : null}

          <View style={[styles.metaWrap, { gap: rs(8), marginTop: rs(6) }]}>
            {rating ? (
              <View
                style={[
                  styles.ratingBadge,
                  {
                    paddingHorizontal: rs(9),
                    paddingVertical: rs(3.5),
                    borderRadius: rs(10),
                    gap: rs(4),
                  },
                ]}
              >
                <Star color={COLORS.accent} fill={COLORS.accent} size={rs(12)} />
                <Text style={[styles.ratingValue, { fontSize: rs(12) }]}>
                  {rating}
                </Text>
              </View>
            ) : null}

            {movie?.quality ? (
              <View
                style={[
                  styles.qualityTag,
                  {
                    paddingHorizontal: rs(9),
                    paddingVertical: rs(3.5),
                    borderRadius: rs(10),
                  },
                ]}
              >
                <Text style={[styles.qualityTagText, { fontSize: rs(11) }]}>
                  {movie.quality}
                </Text>
              </View>
            ) : null}

            {movie?.lang ? (
              <View
                style={[
                  styles.metaTag,
                  {
                    paddingHorizontal: rs(9),
                    paddingVertical: rs(3.5),
                    borderRadius: rs(10),
                  },
                ]}
              >
                <Text style={[styles.metaTagText, { fontSize: rs(11) }]}>
                  {movie.lang}
                </Text>
              </View>
            ) : null}

            {movie?.year ? (
              <View
                style={[
                  styles.metaTag,
                  {
                    paddingHorizontal: rs(9),
                    paddingVertical: rs(3.5),
                    borderRadius: rs(10),
                  },
                ]}
              >
                <Text style={[styles.yearTagText, { fontSize: rs(11) }]}>
                  {movie.year}
                </Text>
              </View>
            ) : null}

            {movie?.time ? (
              <View
                style={[
                  styles.metaTag,
                  {
                    paddingHorizontal: rs(9),
                    paddingVertical: rs(3.5),
                    borderRadius: rs(10),
                    gap: rs(4),
                  },
                ]}
              >
                <Clock color={COLORS.primary} size={rs(11)} />
                <Text style={[styles.metaTagText, { fontSize: rs(11) }]}>
                  {movie.time}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Hàng nút chức năng: Phát ngay | Yêu thích | Tải về | Chia sẻ */}
        <View style={[styles.actionRow, { gap: rs(10) }]}>
          <Pressable
            onPress={() => {
              if (!hasStarted) {
                handleStartPlay();
              } else {
                setIsPlaying(prev => !prev);
              }
            }}
            style={({ pressed }) => [
              styles.watchNowBtn,
              {
                height: rs(46),
                borderRadius: rs(16),
                paddingHorizontal: rs(18),
                gap: rs(8),
                transform: [{ translateY: pressed ? 2 : 0 }],
              },
            ]}
          >
            {hasStarted && isPlaying ? (
              <Pause color="#FFFFFF" fill="#FFFFFF" size={rs(16)} />
            ) : (
              <Play color="#FFFFFF" fill="#FFFFFF" size={rs(16)} />
            )}
            <Text style={[styles.watchNowText, { fontSize: rs(13) }]}>
              {hasStarted
                ? isPlaying
                  ? `Đang phát${currentEpisodeLabel ? ` • ${currentEpisodeLabel}` : ''}`
                  : `Tiếp tục${currentEpisodeLabel ? ` • ${currentEpisodeLabel}` : ''}`
                : historyItem && historyItem.currentTime > 0
                ? `Xem tiếp (${formatEpisodeLabel(historyItem.episodeName, historyItem.episodeIndex) || 'Đang dở'})`
                : `Xem phim${currentEpisodeLabel ? ` • ${currentEpisodeLabel}` : ''}`}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              if (movie) {
                toggleFavorite(movie);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={
              isFavorite ? 'Bỏ yêu thích phim này' : 'Yêu thích phim này'
            }
            style={({ pressed }) => [
              styles.actionIconBtn,
              {
                width: rs(46),
                height: rs(46),
                borderRadius: rs(16),
                transform: [{ translateY: pressed ? 2 : 0 }],
              },
              isFavorite ? styles.actionIconBtnActive : null,
            ]}
          >
            <Heart
              color={isFavorite ? COLORS.primary : COLORS.ink}
              fill={isFavorite ? COLORS.primary : 'none'}
              size={rs(18)}
            />
          </Pressable>

          <Pressable
            onPress={handlePressDownloadButton}
            accessibilityRole="button"
            accessibilityLabel="Tải về"
            style={({ pressed }) => [
              styles.actionIconBtn,
              {
                width: rs(46),
                height: rs(46),
                borderRadius: rs(16),
                transform: [{ translateY: pressed ? 2 : 0 }],
              },
              isCurrentDownloaded || isCurrentDownloading
                ? styles.actionIconBtnActive
                : null,
            ]}
          >
            {currentEpisodeDownload?.status === 'queued' ? (
              <Clock color={COLORS.primary} size={rs(18)} />
            ) : isCurrentDownloading ? (
              <Text style={[styles.downloadPercentBadge, { fontSize: rs(10) }]}>
                {`${currentEpisodeDownload?.progress ?? 0}%`}
              </Text>
            ) : isCurrentDownloaded ? (
              <Check color={COLORS.success} size={rs(18)} />
            ) : (
              <Download color={COLORS.ink} size={rs(18)} />
            )}
          </Pressable>

          <Pressable
            onPress={handleShare}
            style={({ pressed }) => [
              styles.actionIconBtn,
              {
                width: rs(46),
                height: rs(46),
                borderRadius: rs(16),
                transform: [{ translateY: pressed ? 2 : 0 }],
              },
            ]}
          >
            <Share2 color={COLORS.ink} size={rs(18)} />
          </Pressable>
        </View>

        {isLoading && servers.length === 0 ? (
          <View style={[styles.loadingCenter, { paddingVertical: rs(24) }]}>
            <ActivityIndicator size="large" color={COLORS.primary} />
          </View>
        ) : null}

        {/* Chọn Server & Danh sách Tập phim */}
        <EpisodeSelector
          servers={servers}
          selectedServerIdx={selectedServerIdx}
          onSelectServer={handleSelectServer}
          episodes={episodes}
          selectedEpisodeIdx={selectedEpisodeIdx}
          onSelectEpisode={handleSelectEpisode}
          serverDownloadMap={serverDownloadMap}
          epWidth={epWidth}
          epGap={epGap}
          rs={rs}
        />

        {/* Nội dung phim */}
        {synopsis ? (
          <View style={{ gap: rs(6) }}>
            <Text style={[styles.sectionTitle, { fontSize: rs(14) }]}>
              Nội dung phim
            </Text>
            <Text
              numberOfLines={expandSynopsis ? undefined : 3}
              style={[
                styles.synopsisText,
                { fontSize: rs(13), lineHeight: rs(20) },
              ]}
            >
              {synopsis}
            </Text>
            {synopsis.length > 140 ? (
              <Pressable onPress={() => setExpandSynopsis(prev => !prev)}>
                <Text style={[styles.readMoreText, { fontSize: rs(12) }]}>
                  {expandSynopsis ? 'Thu gọn' : 'Xem thêm'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Thể loại, Quốc gia, Đạo diễn, Diễn viên */}
        <View
          style={[
            styles.infoCard,
            {
              padding: rs(12),
              borderRadius: rs(12),
              gap: rs(8),
            },
          ]}
        >
          {movie?.category?.length ? (
            <View style={[styles.infoRow, { gap: rs(6) }]}>
              <Text style={[styles.infoLabel, { fontSize: rs(12) }]}>
                Thể loại:
              </Text>
              <Text style={[styles.infoValue, { fontSize: rs(12) }]}>
                {movie.category.map(c => c.name).join(', ')}
              </Text>
            </View>
          ) : null}

          {movie?.country?.length ? (
            <View style={[styles.infoRow, { gap: rs(6) }]}>
              <Globe color={COLORS.primary} size={rs(13)} />
              <Text style={[styles.infoLabel, { fontSize: rs(12) }]}>
                Quốc gia:
              </Text>
              <Text style={[styles.infoValue, { fontSize: rs(12) }]}>
                {movie.country.map(c => c.name).join(', ')}
              </Text>
            </View>
          ) : null}

          {data?.movie?.director?.length ? (
            <View style={[styles.infoRow, { gap: rs(6) }]}>
              <Text style={[styles.infoLabel, { fontSize: rs(12) }]}>
                Đạo diễn:
              </Text>
              <Text style={[styles.infoValue, { fontSize: rs(12) }]}>
                {data.movie.director.filter(Boolean).join(', ')}
              </Text>
            </View>
          ) : null}

          {data?.movie?.actor?.length ? (
            <View style={[styles.infoRow, { gap: rs(6) }]}>
              <Text style={[styles.infoLabel, { fontSize: rs(12) }]}>
                Diễn viên:
              </Text>
              <Text style={[styles.infoValue, { fontSize: rs(12) }]}>
                {data.movie.actor.filter(Boolean).join(', ')}
              </Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
      )}

      {/* Modal chọn tập tải về cho Phim Bộ */}
      <DownloadPickerModal
        visible={showDownloadPicker}
        onClose={() => setShowDownloadPicker(false)}
        movieName={movie?.name}
        currentServerName={currentServerName}
        episodes={episodes}
        serverDownloadMap={serverDownloadMap}
        pickedEpisodeIndices={pickedEpisodeIndices}
        onTogglePickEpisode={togglePickEpisode}
        onSelectAllDownloadable={handleSelectAllDownloadable}
        onConfirmBatchDownload={handleConfirmBatchDownload}
        insetsBottom={insets.bottom}
        epWidth={epWidth}
        epGap={epGap}
        rs={rs}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  movieTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  originTitle: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  metaWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1.5,
    borderColor: '#FFD670',
  },
  ratingValue: {
    color: '#B87300',
    fontWeight: '800',
  },
  qualityTag: {
    backgroundColor: COLORS.primary,
  },
  qualityTagText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  metaTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  metaTagText: {
    color: COLORS.ink,
    fontWeight: '700',
  },
  yearTagText: {
    color: COLORS.primary,
    fontWeight: '800',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  watchNowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.primary,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    borderBottomWidth: 4,
    borderBottomColor: COLORS.primaryDark,
  },
  watchNowText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  actionIconBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderBottomWidth: 4,
    borderBottomColor: COLORS.borderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actionIconBtnActive: {
    borderColor: COLORS.primary,
    borderBottomColor: COLORS.primaryDark,
    backgroundColor: COLORS.primarySoft,
  },
  downloadPercentBadge: {
    color: COLORS.primary,
    fontWeight: '800',
  },
  sectionTitle: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  synopsisText: {
    color: COLORS.inkSoft,
    fontWeight: '500',
  },
  readMoreText: {
    color: COLORS.primary,
    fontWeight: '800',
  },
  infoCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
  },
  infoLabel: {
    color: COLORS.inkSoft,
    fontWeight: '700',
  },
  infoValue: {
    flex: 1,
    color: COLORS.ink,
    fontWeight: '600',
  },
  loadingCenter: {
    alignItems: 'center',
  },
});
