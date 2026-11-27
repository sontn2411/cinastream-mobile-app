import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Pause, Play, RotateCcw, Trash2 } from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { extractResolutionTag } from '../services/localHlsBuilder';
import {
  TutienhoiDownloadedMovie,
  TutienhoiDownloadPart,
} from '../store/useTutienhoiDownloadStore';
import { formatBytes } from '../utils/format';

export interface TutienhoiMovieGroup {
  movie: TutienhoiDownloadedMovie;
  parts: TutienhoiDownloadPart[];
  totalBytes: number;
}

interface Props {
  group: TutienhoiMovieGroup;
  rs: (size: number) => number;
  onPlayPart: (part: TutienhoiDownloadPart) => void;
  onPausePart: (partId: string) => void;
  onResumePart: (partId: string) => void;
  onDeletePart: (part: TutienhoiDownloadPart) => void;
  onDeleteMovie: (movie: TutienhoiDownloadedMovie) => void;
}

function formatSpeed(bps: number): string {
  if (bps <= 0) return '';
  const mbps = bps / (1024 * 1024);
  if (mbps >= 1) return `${mbps.toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export const TutienhoiMovieDownloadCard: React.FC<Props> = ({
  group,
  rs,
  onPlayPart,
  onPausePart,
  onResumePart,
  onDeletePart,
  onDeleteMovie,
}) => {
  const { movie, parts, totalBytes } = group;

  return (
    <View style={[styles.movieCard, { padding: rs(12), borderRadius: rs(18) }]}>
      {/* Movie Header */}
      <View style={[styles.movieHeaderRow, { gap: rs(12), marginBottom: rs(10) }]}>
        {movie.localPosterUri || movie.posterUrl ? (
          <Image
            source={{ uri: movie.localPosterUri || movie.posterUrl! }}
            style={[
              styles.posterImage,
              { width: rs(52), height: rs(72), borderRadius: rs(10) },
            ]}
          />
        ) : null}
        <View style={styles.flexOne}>
          <Text numberOfLines={2} style={[styles.movieTitle, { fontSize: rs(15) }]}>
            {movie.title}
          </Text>
          <Text style={[styles.movieMeta, { fontSize: rs(12), marginTop: rs(4) }]}>
            {parts.length} phần · {formatBytes(totalBytes)}
          </Text>
        </View>
        <Pressable
          onPress={() => onDeleteMovie(movie)}
          hitSlop={8}
          style={[styles.deleteMovieBtn, { padding: rs(8), borderRadius: rs(10) }]}
        >
          <Trash2 color={COLORS.danger} size={rs(18)} />
        </Pressable>
      </View>

      {/* Parts List */}
      <View style={{ gap: rs(8) }}>
        {parts.map(part => {
          const resTag = extractResolutionTag(part.resolution);
          const epLabel =
            part.fromEp === part.toEp
              ? `Tập ${part.fromEp}`
              : `Tập ${part.fromEp}–${part.toEp}`;
          const isCompleted = part.status === 'completed';
          const isDownloading = part.status === 'downloading';
          const isPausedOrFailed =
            part.status === 'paused' ||
            part.status === 'failed' ||
            part.status === 'needs_redownload';
          const isError =
            part.status === 'failed' || part.status === 'needs_redownload';

          return (
            <View
              key={part.id}
              style={[styles.partCard, { padding: rs(10), borderRadius: rs(14) }]}
            >
              <View style={styles.partTopRow}>
                <View style={[styles.flexOne, { marginRight: rs(8) }]}>
                  <Text style={[styles.partTitle, { fontSize: rs(13) }]}>
                    {epLabel} · {resTag}
                  </Text>
                  <Text style={[styles.partSubtitle, { fontSize: rs(11), marginTop: rs(2) }]}>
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

                <View style={[styles.actionsRow, { gap: rs(6) }]}>
                  {isCompleted && (
                    <Pressable
                      onPress={() => onPlayPart(part)}
                      style={[
                        styles.playBtn,
                        {
                          paddingVertical: rs(7),
                          paddingHorizontal: rs(12),
                          borderRadius: rs(10),
                        },
                      ]}
                    >
                      <Play
                        color="#FFF"
                        size={rs(14)}
                        fill="#FFF"
                        style={{ marginRight: rs(4) }}
                      />
                      <Text style={[styles.playBtnText, { fontSize: rs(12) }]}>
                        Xem
                      </Text>
                    </Pressable>
                  )}

                  {isDownloading && (
                    <Pressable
                      onPress={() => onPausePart(part.id)}
                      style={[styles.ctrlBtn, { padding: rs(8), borderRadius: rs(10) }]}
                    >
                      <Pause color={COLORS.ink} size={rs(15)} />
                    </Pressable>
                  )}

                  {isPausedOrFailed && (
                    <Pressable
                      onPress={() => onResumePart(part.id)}
                      style={[
                        styles.ctrlBtn,
                        styles.resumeBtn,
                        { padding: rs(8), borderRadius: rs(10) },
                      ]}
                    >
                      <RotateCcw color={COLORS.secondaryDark} size={rs(15)} />
                    </Pressable>
                  )}

                  <Pressable
                    onPress={() => onDeletePart(part)}
                    style={[styles.ctrlBtn, { padding: rs(8), borderRadius: rs(10) }]}
                  >
                    <Trash2 color={COLORS.danger} size={rs(15)} />
                  </Pressable>
                </View>
              </View>

              {!isCompleted && (
                <View
                  style={[
                    styles.progressTrack,
                    { height: rs(5), borderRadius: rs(3), marginTop: rs(8) },
                  ]}
                >
                  <View
                    style={[
                      isError ? styles.progressError : styles.progressNormal,
                      { width: `${part.progress}%`, height: rs(5), borderRadius: rs(3) },
                    ]}
                  />
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  movieCard: {
    backgroundColor: COLORS.card,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderBottomWidth: 4,
    borderBottomColor: COLORS.borderStrong,
  },
  movieHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  posterImage: {
    backgroundColor: '#EEE',
  },
  movieTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  movieMeta: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  deleteMovieBtn: {
    backgroundColor: COLORS.dangerSoft,
  },
  partCard: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  partTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  partTitle: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  partSubtitle: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  playBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.success,
  },
  playBtnText: {
    color: '#FFF',
    fontWeight: '800',
  },
  ctrlBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  resumeBtn: {
    backgroundColor: COLORS.secondarySoft,
  },
  progressTrack: {
    backgroundColor: '#E5E7EB',
    overflow: 'hidden',
  },
  progressNormal: {
    backgroundColor: COLORS.primary,
  },
  progressError: {
    backgroundColor: COLORS.danger,
  },
});
