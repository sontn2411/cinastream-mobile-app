import React, { useMemo } from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft,
  Compass,
  FolderDown,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  TutienhoiDownloadPart,
  useTutienhoiDownloadStore,
} from '../store/useTutienhoiDownloadStore';
import { useResponsive } from '../utils/responsive';

type Props = NativeStackScreenProps<RootStackParamList, 'TutienhoiDownloads'>;

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bps: number): string {
  if (bps <= 0) return '';
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) return `${mbps.toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export default function TutienhoiDownloadsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();

  const movies = useTutienhoiDownloadStore(s => s.movies);
  const parts = useTutienhoiDownloadStore(s => s.parts);
  const pausePart = useTutienhoiDownloadStore(s => s.pausePart);
  const resumePart = useTutienhoiDownloadStore(s => s.resumePart);
  const deletePart = useTutienhoiDownloadStore(s => s.deletePart);
  const deleteMovie = useTutienhoiDownloadStore(s => s.deleteMovie);

  const groupedMovies = useMemo(() => {
    const movieList = Object.values(movies).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    return movieList.map(m => {
      const movieParts = Object.values(parts)
        .filter(p => p.movieId === m.movieId)
        .sort((a, b) => a.fromEp - b.fromEp);
      const totalBytes = movieParts.reduce((acc, p) => acc + p.bytesWritten, 0);
      return { movie: m, parts: movieParts, totalBytes };
    });
  }, [movies, parts]);

  const confirmDeletePart = (part: TutienhoiDownloadPart) => {
    Alert.alert(
      'Xóa phần phim',
      `Bạn muốn xóa Tập ${part.fromEp}–${part.toEp} (${part.voiceLabel}) khỏi bộ nhớ máy?`,
      [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa', style: 'destructive', onPress: () => deletePart(part.id) },
      ],
    );
  };

  const confirmDeleteMovie = (movieId: string, title: string) => {
    Alert.alert(
      'Xóa toàn bộ phim',
      `Xóa tất cả các phần đã tải của "${title}" khỏi máy?`,
      [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa hết', style: 'destructive', onPress: () => deleteMovie(movieId) },
      ],
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + rs(8),
            paddingHorizontal: rs(16),
            paddingBottom: rs(12),
          },
        ]}
      >
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={[styles.iconBtn, { width: rs(38), height: rs(38), borderRadius: rs(19) }]}
        >
          <ChevronLeft color={COLORS.ink} size={rs(22)} />
        </Pressable>

        <Text style={[styles.headerTitle, { fontSize: rs(17) }]}>
          Phim Tu Tiên Offline
        </Text>

        <Pressable
          onPress={() => navigation.navigate('TutienhoiBrowser')}
          hitSlop={8}
          style={[styles.iconBtn, { width: rs(38), height: rs(38), borderRadius: rs(19) }]}
          accessibilityLabel="Mở trình duyệt tutienhoi.com"
        >
          <Compass color={COLORS.primary} size={rs(20)} />
        </Pressable>
      </View>

      {groupedMovies.length === 0 ? (
        <View style={styles.emptyBox}>
          <FolderDown color={COLORS.borderStrong} size={rs(52)} />
          <Text style={[styles.emptyTitle, { fontSize: rs(16), marginTop: rs(12) }]}>
            Chưa có phim nào được tải xuống
          </Text>
          <Text style={[styles.emptySub, { fontSize: rs(13), marginTop: rs(6) }]}>
            Mở trình duyệt tutienhoi.com, chọn phim và tải từng phần để xem offline mượt mà không cần mạng.
          </Text>
          <Pressable
            onPress={() => navigation.navigate('TutienhoiBrowser')}
            style={[styles.emptyCta, { marginTop: rs(18), paddingVertical: rs(12), paddingHorizontal: rs(20), borderRadius: rs(16) }]}
          >
            <Compass color="#FFF" size={rs(18)} style={{ marginRight: rs(8) }} />
            <Text style={{ color: '#FFF', fontSize: rs(14), fontWeight: '800' }}>
              Duyệt tutienhoi.com ngay
            </Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{
            padding: rs(14),
            paddingBottom: insets.bottom + rs(24),
            gap: rs(14),
          }}
        >
          {groupedMovies.map(({ movie, parts: movieParts, totalBytes }) => (
            <View key={movie.movieId} style={[styles.movieCard, { padding: rs(12), borderRadius: rs(18) }]}>
              {/* Movie Header */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: rs(12), marginBottom: rs(10) }}>
                {movie.localPosterUri || movie.posterUrl ? (
                  <Image
                    source={{ uri: movie.localPosterUri || movie.posterUrl! }}
                    style={{ width: rs(52), height: rs(72), borderRadius: rs(10), backgroundColor: '#EEE' }}
                  />
                ) : null}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={{ color: COLORS.ink, fontSize: rs(15), fontWeight: '900' }}>
                    {movie.title}
                  </Text>
                  <Text style={{ color: COLORS.inkSoft, fontSize: rs(12), marginTop: rs(4), fontWeight: '600' }}>
                    {movieParts.length} phần · {formatBytes(totalBytes)}
                  </Text>
                </View>
                <Pressable
                  onPress={() => confirmDeleteMovie(movie.movieId, movie.title)}
                  hitSlop={8}
                  style={[styles.deleteMovieBtn, { padding: rs(8), borderRadius: rs(10) }]}
                >
                  <Trash2 color={COLORS.danger} size={rs(18)} />
                </Pressable>
              </View>

              {/* Parts List */}
              <View style={{ gap: rs(8) }}>
                {movieParts.map(part => {
                  const resTag = part.resolution.includes('480') ? '480p' : '1080p';
                  const isCompleted = part.status === 'completed';
                  const isDownloading = part.status === 'downloading';
                  const isPausedOrFailed =
                    part.status === 'paused' ||
                    part.status === 'failed' ||
                    part.status === 'needs_redownload';

                  return (
                    <View
                      key={part.id}
                      style={[styles.partCard, { padding: rs(10), borderRadius: rs(14) }]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <View style={{ flex: 1, marginRight: rs(8) }}>
                          <Text style={{ color: COLORS.ink, fontSize: rs(13), fontWeight: '800' }}>
                            Tập {part.fromEp}–{part.toEp} · {resTag}
                          </Text>
                          <Text style={{ color: COLORS.inkSoft, fontSize: rs(11), marginTop: rs(2), fontWeight: '600' }}>
                            {part.voiceLabel} ·{' '}
                            {isCompleted
                              ? `${formatBytes(part.bytesWritten)} · Đã xong`
                              : isDownloading
                                ? `${part.progress}% (${part.completedCount}/${part.totalCount}) ${formatSpeed(part.speedBytesPerSec)}`
                                : part.status === 'queued'
                                  ? 'Đang chờ trong hàng đợi...'
                                  : part.status === 'paused'
                                    ? `Tạm dừng (${part.progress}%)`
                                    : part.error || 'Tải lỗi'}
                          </Text>
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: rs(6) }}>
                          {isCompleted && (
                            <Pressable
                              onPress={() =>
                                navigation.navigate('TutienhoiPlayer', { partId: part.id })
                              }
                              style={[styles.playBtn, { paddingVertical: rs(7), paddingHorizontal: rs(12), borderRadius: rs(10) }]}
                            >
                              <Play color="#FFF" size={rs(14)} fill="#FFF" style={{ marginRight: rs(4) }} />
                              <Text style={{ color: '#FFF', fontSize: rs(12), fontWeight: '800' }}>
                                Xem
                              </Text>
                            </Pressable>
                          )}

                          {isDownloading && (
                            <Pressable
                              onPress={() => pausePart(part.id)}
                              style={[styles.ctrlBtn, { padding: rs(8), borderRadius: rs(10) }]}
                            >
                              <Pause color={COLORS.ink} size={rs(15)} />
                            </Pressable>
                          )}

                          {isPausedOrFailed && (
                            <Pressable
                              onPress={() => resumePart(part.id)}
                              style={[styles.ctrlBtn, { padding: rs(8), borderRadius: rs(10), backgroundColor: COLORS.secondarySoft }]}
                            >
                              <RotateCcw color={COLORS.secondaryDark} size={rs(15)} />
                            </Pressable>
                          )}

                          <Pressable
                            onPress={() => confirmDeletePart(part)}
                            style={[styles.ctrlBtn, { padding: rs(8), borderRadius: rs(10) }]}
                          >
                            <Trash2 color={COLORS.danger} size={rs(15)} />
                          </Pressable>
                        </View>
                      </View>

                      {!isCompleted && (
                        <View style={[styles.progressTrack, { height: rs(5), borderRadius: rs(3), marginTop: rs(8) }]}>
                          <View
                            style={[
                              styles.progressFill,
                              {
                                width: `${part.progress}%`,
                                height: rs(5),
                                borderRadius: rs(3),
                                backgroundColor:
                                  part.status === 'failed' || part.status === 'needs_redownload'
                                    ? COLORS.danger
                                    : COLORS.primary,
                              },
                            ]}
                          />
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.border,
  },
  iconBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderBottomWidth: 3,
    borderBottomColor: COLORS.borderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  emptyBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: COLORS.ink,
    fontWeight: '800',
    textAlign: 'center',
  },
  emptySub: {
    color: COLORS.inkSoft,
    textAlign: 'center',
    lineHeight: 20,
  },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primary,
    borderWidth: 1.5,
    borderColor: COLORS.primaryDark,
    borderBottomWidth: 4,
  },
  movieCard: {
    backgroundColor: COLORS.card,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderBottomWidth: 4,
    borderBottomColor: COLORS.borderStrong,
  },
  deleteMovieBtn: {
    backgroundColor: COLORS.dangerSoft,
  },
  partCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  playBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.success,
  },
  ctrlBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  progressTrack: {
    backgroundColor: '#E5E7EB',
    overflow: 'hidden',
  },
  progressFill: {},
});
