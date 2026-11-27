import React, { useMemo } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, Compass, FolderDown } from 'lucide-react-native';
import {
  TutienhoiMovieDownloadCard,
  TutienhoiMovieGroup,
} from '../components/TutienhoiMovieDownloadCard';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import {
  TutienhoiDownloadedMovie,
  TutienhoiDownloadPart,
  useTutienhoiDownloadStore,
} from '../store/useTutienhoiDownloadStore';
import { useResponsive } from '../utils/responsive';

type Props = NativeStackScreenProps<RootStackParamList, 'TutienhoiDownloads'>;

export default function TutienhoiDownloadsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();

  const movies = useTutienhoiDownloadStore(s => s.movies);
  const parts = useTutienhoiDownloadStore(s => s.parts);
  const pausePart = useTutienhoiDownloadStore(s => s.pausePart);
  const resumePart = useTutienhoiDownloadStore(s => s.resumePart);
  const deletePart = useTutienhoiDownloadStore(s => s.deletePart);
  const deleteMovie = useTutienhoiDownloadStore(s => s.deleteMovie);

  const groupedMovies = useMemo<TutienhoiMovieGroup[]>(() => {
    const movieList = Object.values(movies).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
    return movieList
      .map(m => {
        const movieParts = Object.values(parts)
          .filter(p => p.movieId === m.movieId)
          .sort((a, b) => a.fromEp - b.fromEp);
        const totalBytes = movieParts.reduce((acc, p) => acc + p.bytesWritten, 0);
        return { movie: m, parts: movieParts, totalBytes };
      })
      .filter(g => g.parts.length > 0);
  }, [movies, parts]);

  const confirmDeletePart = (part: TutienhoiDownloadPart) => {
    const epLabel =
      part.fromEp === part.toEp
        ? `Tập ${part.fromEp}`
        : `Tập ${part.fromEp}–${part.toEp}`;
    Alert.alert(
      'Xóa phần phim',
      `Bạn muốn xóa ${epLabel} (${part.voiceLabel}) khỏi bộ nhớ máy?`,
      [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa', style: 'destructive', onPress: () => deletePart(part.id) },
      ],
    );
  };

  const confirmDeleteMovie = (movie: TutienhoiDownloadedMovie) => {
    Alert.alert(
      'Xóa toàn bộ phim',
      `Xóa tất cả các phần đã tải của "${movie.title}" khỏi máy?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa hết',
          style: 'destructive',
          onPress: () => deleteMovie(movie.movieId),
        },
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
          style={[
            styles.iconBtn,
            { width: rs(38), height: rs(38), borderRadius: rs(19) },
          ]}
        >
          <ChevronLeft color={COLORS.ink} size={rs(22)} />
        </Pressable>

        <Text style={[styles.headerTitle, { fontSize: rs(17) }]}>
          Phim Tu Tiên Offline
        </Text>

        <Pressable
          onPress={() => navigation.navigate('TutienhoiBrowser')}
          hitSlop={8}
          style={[
            styles.iconBtn,
            { width: rs(38), height: rs(38), borderRadius: rs(19) },
          ]}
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
            style={[
              styles.emptyCta,
              {
                marginTop: rs(18),
                paddingVertical: rs(12),
                paddingHorizontal: rs(20),
                borderRadius: rs(16),
              },
            ]}
          >
            <Compass color="#FFF" size={rs(18)} style={{ marginRight: rs(8) }} />
            <Text style={[styles.emptyCtaText, { fontSize: rs(14) }]}>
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
          {groupedMovies.map(group => (
            <TutienhoiMovieDownloadCard
              key={group.movie.movieId}
              group={group}
              rs={rs}
              onPlayPart={part =>
                navigation.navigate('TutienhoiPlayer', { partId: part.id })
              }
              onPausePart={pausePart}
              onResumePart={resumePart}
              onDeletePart={confirmDeletePart}
              onDeleteMovie={confirmDeleteMovie}
            />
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
  emptyCtaText: {
    color: '#FFF',
    fontWeight: '800',
  },
});
