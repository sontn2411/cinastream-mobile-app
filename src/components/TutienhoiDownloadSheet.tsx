import axios from 'axios';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  ListRenderItemInfo,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Check,
  Download,
  Film,
  HardDrive,
  Subtitles,
  Volume2,
  X,
} from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { getVariantKey, TutienhoiMode } from '../services/localHlsBuilder';
import {
  estimateStreamBytesPerSec,
  PlannedPart,
  planMovieParts,
} from '../services/partPlanner';
import { getFreeDiskSpaceBytes } from '../services/ttrgNative';
import { ChunkSizeOption, TUTIENHOI_CONFIG } from '../services/tutienhoiConfig';
import {
  HlsAudioRendition,
  HlsStreamRendition,
  MasterPlaylistInfo,
  parseMasterPlaylist,
  parseMediaPlaylist,
  resolveUrl,
  TutienhoiMovieMeta,
} from '../services/tutienhoiParser';
import { useTutienhoiDownloadStore } from '../store/useTutienhoiDownloadStore';
import { useResponsive } from '../utils/responsive';

interface Props {
  visible: boolean;
  movie: TutienhoiMovieMeta | null;
  onClose: () => void;
  onEnqueued: () => void;
}

interface VoiceOption {
  key: string;
  label: string;
  audioTrackId?: string;
  audioName: string;
  hlsUrl?: string | null;
  isDefault: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export default function TutienhoiDownloadSheet({
  visible,
  movie,
  onClose,
  onEnqueued,
}: Props) {
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();
  const existingParts = useTutienhoiDownloadStore(s => s.parts);
  const enqueueParts = useTutienhoiDownloadStore(s => s.enqueueParts);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [masterInfo, setMasterInfo] = useState<MasterPlaylistInfo | null>(null);
  const [freeDiskBytes, setFreeDiskBytes] = useState<number>(0);

  const [mode, setMode] = useState<TutienhoiMode>('dub');
  const [selectedVoiceKey, setSelectedVoiceKey] = useState<string>('');
  const [selectedResolution, setSelectedResolution] = useState<string>('1920x1080');
  const [chunkSize, setChunkSize] = useState<ChunkSizeOption>(
    TUTIENHOI_CONFIG.DEFAULT_CHUNK_SIZE,
  );
  const [bytesPerSec, setBytesPerSec] = useState<number>(320_000);
  const [selectedPartNos, setSelectedPartNos] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const voiceOptions = useMemo<VoiceOption[]>(() => {
    if (!movie || !masterInfo) return [];
    const viAudios = masterInfo.audioRenditions.filter(
      a => a.language.toLowerCase() === 'vi',
    );
    const list: VoiceOption[] = [];

    for (const a of viAudios) {
      const matchedTrack = movie.playback.audio_tracks.find(
        t => a.stableRenditionId && t.id === a.stableRenditionId,
      );
      const label = matchedTrack?.label || a.name;
      const lower = label.toLowerCase();
      const key = lower.includes('nữ')
        ? 'nu'
        : lower.includes('nam')
          ? 'nam'
          : a.stableRenditionId || a.name;
      list.push({
        key,
        label,
        audioTrackId: a.stableRenditionId || matchedTrack?.id,
        audioName: a.name,
        hlsUrl: matchedTrack?.hls_url || null,
        isDefault: a.isDefault || Boolean(matchedTrack?.is_default),
      });
    }

    for (const t of movie.playback.audio_tracks) {
      if (t.lang === 'vi' && t.hls_url && !list.some(v => v.audioTrackId === t.id)) {
        const lower = t.label.toLowerCase();
        list.push({
          key: lower.includes('nữ') ? 'nu' : lower.includes('nam') ? 'nam' : t.id,
          label: t.label,
          audioTrackId: t.id,
          audioName: t.label,
          hlsUrl: t.hls_url,
          isDefault: t.is_default,
        });
      }
    }

    return list;
  }, [movie, masterInfo]);

  const originalAudio = useMemo<HlsAudioRendition | undefined>(() => {
    if (!masterInfo) return undefined;
    return (
      masterInfo.audioRenditions.find(
        a => a.name.toLowerCase() === 'original' || a.language.toLowerCase() !== 'vi',
      ) || masterInfo.audioRenditions[0]
    );
  }, [masterInfo]);

  const viSubtitle = useMemo(() => {
    if (!movie) return null;
    return movie.playback.subtitles.find(s => s.lang === 'vi') || null;
  }, [movie]);

  const hasDub = voiceOptions.length > 0;
  const hasVietsub = Boolean(viSubtitle && originalAudio);

  const resolutionOptions = useMemo<HlsStreamRendition[]>(() => {
    if (!masterInfo) return [];
    return [...masterInfo.videoRenditions].sort(
      (a, b) => (b.height || b.bandwidth) - (a.height || a.bandwidth),
    );
  }, [masterInfo]);

  useEffect(() => {
    if (!visible || !movie) {
      setMasterInfo(null);
      return;
    }
    let cancelled = false;

    const analyze = async () => {
      setIsAnalyzing(true);
      setAnalyzeError(null);
      setMasterInfo(null);
      setSelectedPartNos([]);

      try {
        const [freeBytes] = await Promise.all([getFreeDiskSpaceBytes()]);
        if (cancelled) return;
        setFreeDiskBytes(freeBytes);

        if (!movie.playback.hls_url) {
          setAnalyzeError('Phim này không có luồng HLS để tải.');
          return;
        }

        const headers: Record<string, string> = {
          'User-Agent': movie.userAgent || TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
        };
        const masterUrl = resolveUrl(
          TUTIENHOI_CONFIG.ORIGIN,
          movie.playback.hls_url,
        );
        const masterRes = await axios.get<string>(masterUrl, {
          timeout: 15000,
          headers,
        });
        if (cancelled) return;

        const parsed = parseMasterPlaylist(masterRes.data, masterUrl);
        setMasterInfo(parsed);

        const sortedVideo = [...parsed.videoRenditions].sort(
          (a, b) => (b.height || b.bandwidth) - (a.height || a.bandwidth),
        );
        const defaultRes = sortedVideo[0]?.resolution || '1920x1080';
        setSelectedResolution(defaultRes);

        const viAudios = parsed.audioRenditions.filter(
          a => a.language.toLowerCase() === 'vi',
        );
        const directViTracks = movie.playback.audio_tracks.filter(
          t => t.lang === 'vi' && Boolean(t.hls_url),
        );
        const hasViSub = movie.playback.subtitles.some(s => s.lang === 'vi');

        if (viAudios.length > 0) {
          setMode('dub');
          const defVoice = viAudios.find(a => a.isDefault) || viAudios[0];
          const matched = movie.playback.audio_tracks.find(
            t => defVoice.stableRenditionId && t.id === defVoice.stableRenditionId,
          );
          const lbl = (matched?.label || defVoice.name).toLowerCase();
          setSelectedVoiceKey(
            lbl.includes('nữ')
              ? 'nu'
              : lbl.includes('nam')
                ? 'nam'
                : defVoice.stableRenditionId || defVoice.name,
          );
        } else if (directViTracks.length > 0) {
          setMode('dub');
          const defTrack =
            directViTracks.find(t => t.is_default) || directViTracks[0];
          const lbl = defTrack.label.toLowerCase();
          setSelectedVoiceKey(
            lbl.includes('nữ')
              ? 'nu'
              : lbl.includes('nam')
                ? 'nam'
                : defTrack.id,
          );
        } else if (hasViSub) {
          setMode('vietsub');
        }
      } catch (err: any) {
        if (!cancelled) {
          setAnalyzeError(err?.message || 'Không thể phân tích luồng phim.');
        }
      } finally {
        if (!cancelled) setIsAnalyzing(false);
      }
    };

    analyze();
    return () => {
      cancelled = true;
    };
  }, [visible, movie]);

  useEffect(() => {
    if (!visible || !movie || !masterInfo) return;
    let cancelled = false;

    const estimate = async () => {
      const videoRend =
        masterInfo.videoRenditions.find(v => v.resolution === selectedResolution) ||
        masterInfo.videoRenditions[0];
      if (!videoRend) return;

      const headers: Record<string, string> = {
        'User-Agent': movie.userAgent || TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
      };
      try {
        const videoMediaRes = await axios.get<string>(videoRend.uri, {
          timeout: 15000,
          headers,
        });
        if (cancelled) return;
        const videoMedia = parseMediaPlaylist(videoMediaRes.data, videoRend.uri);
        const bps = await estimateStreamBytesPerSec({
          movieId: movie.movieId,
          videoRendition: videoRend,
          videoMedia,
          headers,
        });
        if (!cancelled) setBytesPerSec(bps);
      } catch {
        // keep default estimate
      }
    };

    estimate();
    return () => {
      cancelled = true;
    };
  }, [visible, movie, masterInfo, selectedResolution]);

  const plannedParts = useMemo<PlannedPart[]>(() => {
    if (!movie) return [];
    return planMovieParts(movie.playback.episodes, chunkSize, bytesPerSec);
  }, [movie, chunkSize, bytesPerSec]);

  const activeVoice = useMemo<VoiceOption | undefined>(() => {
    if (mode !== 'dub') return undefined;
    return (
      voiceOptions.find(v => v.key === selectedVoiceKey) || voiceOptions[0]
    );
  }, [mode, voiceOptions, selectedVoiceKey]);

  const getPartExistingStatus = useCallback(
    (part: PlannedPart) => {
      if (!movie) return null;
      const variantKey = getVariantKey({
        mode,
        voice: mode === 'dub' ? activeVoice?.key || 'dub' : 'orig',
        resolution: selectedResolution,
        fromEp: part.fromEp,
        toEp: part.toEp,
      });
      const id = `${movie.movieId}::${variantKey}`;
      return existingParts[id]?.status || null;
    },
    [movie, mode, activeVoice?.key, selectedResolution, existingParts],
  );

  const togglePart = useCallback((partNo: number) => {
    setSelectedPartNos(prev =>
      prev.includes(partNo)
        ? prev.filter(n => n !== partNo)
        : [...prev, partNo],
    );
  }, []);

  const renderPartItem = useCallback(
    ({ item: part }: ListRenderItemInfo<PlannedPart>) => {
      const existingStatus = getPartExistingStatus(part);
      const isLocked =
        existingStatus === 'completed' ||
        existingStatus === 'downloading' ||
        existingStatus === 'queued';
      const isSelected = selectedPartNos.includes(part.partNo);

      return (
        <Pressable
          disabled={isLocked}
          onPress={() => togglePart(part.partNo)}
          style={[
            styles.partRow,
            isSelected && styles.partRowSelected,
            isLocked && styles.partRowLocked,
            { padding: rs(11), borderRadius: rs(12), marginBottom: rs(8) },
          ]}
        >
          <View
            style={[
              styles.checkbox,
              isSelected && styles.checkboxSelected,
              isLocked && styles.checkboxDone,
              { width: rs(20), height: rs(20), borderRadius: rs(6) },
            ]}
          >
            {(isSelected || existingStatus === 'completed') && (
              <Check color="#FFF" size={rs(13)} strokeWidth={3} />
            )}
          </View>
          <View style={[styles.flexOne, { marginLeft: rs(10) }]}>
            <Text style={[styles.partRowTitle, { fontSize: rs(13) }]}>
              {part.fromEp === part.toEp
                ? `Tập ${part.fromEp}`
                : `Phần ${part.partNo}: Tập ${part.fromEp}–${part.toEp}`}
            </Text>
            <Text style={[styles.partRowSub, { fontSize: rs(11), marginTop: rs(2) }]}>
              ~{Math.max(1, Math.round(part.durationSec / 60))} phút · Ước tính{' '}
              {formatBytes(part.estimatedBytes)}
            </Text>
          </View>
          {existingStatus ? (
            <View
              style={[
                styles.statusBadge,
                {
                  paddingHorizontal: rs(8),
                  paddingVertical: rs(3),
                  borderRadius: rs(8),
                },
              ]}
            >
              <Text style={[styles.statusBadgeText, { fontSize: rs(10) }]}>
                {existingStatus === 'completed'
                  ? 'Đã tải'
                  : existingStatus === 'downloading'
                    ? 'Đang tải'
                    : existingStatus === 'queued'
                      ? 'Chờ tải'
                      : 'Tạm dừng'}
              </Text>
            </View>
          ) : null}
        </Pressable>
      );
    },
    [getPartExistingStatus, selectedPartNos, togglePart, rs],
  );

  const selectedPartsList = useMemo(
    () => plannedParts.filter(p => selectedPartNos.includes(p.partNo)),
    [plannedParts, selectedPartNos],
  );

  const totalSelectedBytes = useMemo(
    () => selectedPartsList.reduce((acc, p) => acc + p.estimatedBytes, 0),
    [selectedPartsList],
  );

  const isInsufficientSpace =
    totalSelectedBytes > 0 &&
    freeDiskBytes - totalSelectedBytes <
      TUTIENHOI_CONFIG.MIN_FREE_SPACE_BUFFER_BYTES;

  const canStartDownload =
    !isAnalyzing &&
    !isSubmitting &&
    selectedPartsList.length > 0 &&
    !isInsufficientSpace &&
    ((mode === 'dub' && hasDub) || (mode === 'vietsub' && hasVietsub));

  const handleStartDownload = async () => {
    if (!movie || !canStartDownload) return;
    setIsSubmitting(true);
    try {
      await enqueueParts({
        movie,
        mode,
        voice: mode === 'dub' ? activeVoice?.key || 'dub' : 'orig',
        voiceLabel:
          mode === 'dub'
            ? activeVoice?.label || 'Lồng tiếng'
            : 'Vietsub (Tiếng gốc)',
        resolution: selectedResolution,
        audioTrackId:
          mode === 'dub'
            ? activeVoice?.audioTrackId
            : originalAudio?.stableRenditionId,
        audioName: mode === 'dub' ? activeVoice?.audioName : originalAudio?.name,
        audioHlsUrl: mode === 'dub' ? activeVoice?.hlsUrl : null,
        subtitleUrl: mode === 'vietsub' ? viSubtitle?.url || null : null,
        parts: selectedPartsList,
      });
      setSelectedPartNos([]);
      onEnqueued();
    } catch (err: any) {
      Alert.alert(
        'Không thể thêm vào hàng đợi',
        err?.message || 'Lỗi không xác định',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            {
              paddingTop: rs(14),
              paddingHorizontal: rs(16),
              paddingBottom: insets.bottom + rs(14),
            },
          ]}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={[styles.rowCenter, { gap: rs(8) }]}>
              <Film color={COLORS.primary} size={rs(20)} />
              <Text style={[styles.headerTitle, { fontSize: rs(16) }]}>
                Tùy chọn tải phim offline
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8}>
              <X color={COLORS.inkMuted} size={rs(22)} />
            </Pressable>
          </View>

          {isAnalyzing ? (
            <View style={[styles.centerBox, { paddingVertical: rs(40), gap: rs(10) }]}>
              <ActivityIndicator size="large" color={COLORS.primary} />
              <Text style={[styles.analyzingText, { fontSize: rs(13) }]}>
                Đang phân tích luồng video, âm thanh và ước tính dung lượng...
              </Text>
            </View>
          ) : analyzeError ? (
            <View style={[styles.centerBox, { paddingVertical: rs(32), gap: rs(10) }]}>
              <AlertTriangle color={COLORS.danger} size={rs(32)} />
              <Text style={[styles.errorText, { fontSize: rs(14) }]}>
                {analyzeError}
              </Text>
            </View>
          ) : (
            <FlatList
              data={plannedParts}
              keyExtractor={item => String(item.partNo)}
              renderItem={renderPartItem}
              showsVerticalScrollIndicator={false}
              initialNumToRender={12}
              maxToRenderPerBatch={15}
              windowSize={5}
              contentContainerStyle={{ paddingBottom: rs(12) }}
              ListHeaderComponent={
                <View style={{ gap: rs(14), marginBottom: rs(8) }}>
                  {/* Movie Info Card */}
                  {movie && (
                    <View
                      style={[
                        styles.movieCard,
                        { padding: rs(10), borderRadius: rs(14), gap: rs(10) },
                      ]}
                    >
                      {movie.posterUrl ? (
                        <Image
                          source={{ uri: movie.posterUrl }}
                          style={[
                            styles.posterThumb,
                            { width: rs(48), height: rs(68), borderRadius: rs(8) },
                          ]}
                        />
                      ) : null}
                      <View style={styles.movieInfoCol}>
                        <Text
                          numberOfLines={2}
                          style={[styles.movieTitle, { fontSize: rs(14) }]}
                        >
                          {movie.title}
                        </Text>
                        <Text
                          style={[
                            styles.movieEpCount,
                            { fontSize: rs(12), marginTop: rs(3) },
                          ]}
                        >
                          Tổng cộng {movie.playback.episodes.length} tập
                        </Text>
                      </View>
                    </View>
                  )}

                  {/* 1. Mode */}
                  <View>
                    <Text style={[styles.label, { fontSize: rs(13), marginBottom: rs(6) }]}>
                      1. Loại bản phim
                    </Text>
                    <View style={[styles.row, { gap: rs(8) }]}>
                      <Pressable
                        disabled={!hasDub}
                        onPress={() => {
                          setMode('dub');
                          setSelectedPartNos([]);
                        }}
                        style={[
                          styles.chip,
                          styles.flexOne,
                          mode === 'dub' && styles.chipActive,
                          !hasDub && styles.chipDisabled,
                          { paddingVertical: rs(10), borderRadius: rs(12) },
                        ]}
                      >
                        <Volume2
                          size={rs(15)}
                          color={mode === 'dub' ? '#FFF' : COLORS.ink}
                          style={{ marginRight: rs(6) }}
                        />
                        <Text
                          style={[
                            styles.chipText,
                            mode === 'dub' && styles.chipTextActive,
                            { fontSize: rs(13) },
                          ]}
                        >
                          Lồng tiếng {!hasDub ? '(Không có)' : ''}
                        </Text>
                      </Pressable>

                      <Pressable
                        disabled={!hasVietsub}
                        onPress={() => {
                          setMode('vietsub');
                          setSelectedPartNos([]);
                        }}
                        style={[
                          styles.chip,
                          styles.flexOne,
                          mode === 'vietsub' && styles.chipActive,
                          !hasVietsub && styles.chipDisabled,
                          { paddingVertical: rs(10), borderRadius: rs(12) },
                        ]}
                      >
                        <Subtitles
                          size={rs(15)}
                          color={mode === 'vietsub' ? '#FFF' : COLORS.ink}
                          style={{ marginRight: rs(6) }}
                        />
                        <Text
                          style={[
                            styles.chipText,
                            mode === 'vietsub' && styles.chipTextActive,
                            { fontSize: rs(13) },
                          ]}
                        >
                          Vietsub {!hasVietsub ? '(Không có)' : ''}
                        </Text>
                      </Pressable>
                    </View>

                    {mode === 'dub' && voiceOptions.length > 0 && (
                      <View style={[styles.wrapRow, { gap: rs(8), marginTop: rs(8) }]}>
                        {voiceOptions.map(v => {
                          const active = (activeVoice?.key || '') === v.key;
                          return (
                            <Pressable
                              key={v.key}
                              onPress={() => {
                                setSelectedVoiceKey(v.key);
                                setSelectedPartNos([]);
                              }}
                              style={[
                                styles.subChip,
                                active && styles.subChipActive,
                                {
                                  paddingVertical: rs(7),
                                  paddingHorizontal: rs(12),
                                  borderRadius: rs(12),
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  active && styles.chipTextActive,
                                  { fontSize: rs(12) },
                                ]}
                              >
                                {v.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>

                  {/* 2. Quality */}
                  <View>
                    <Text style={[styles.label, { fontSize: rs(13), marginBottom: rs(6) }]}>
                      2. Chất lượng hình ảnh
                    </Text>
                    <View style={[styles.row, { gap: rs(8) }]}>
                      {resolutionOptions.map(res => {
                        const resKey = res.resolution || `${res.height}p`;
                        const label = res.height ? `${res.height}p` : resKey;
                        const active = selectedResolution === resKey;
                        return (
                          <Pressable
                            key={resKey}
                            onPress={() => {
                              setSelectedResolution(resKey);
                              setSelectedPartNos([]);
                            }}
                            style={[
                              styles.chip,
                              active && styles.chipActive,
                              {
                                paddingVertical: rs(8),
                                paddingHorizontal: rs(16),
                                borderRadius: rs(12),
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.chipText,
                                active && styles.chipTextActive,
                                { fontSize: rs(13) },
                              ]}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {/* 3. Chunk size */}
                  <View>
                    <Text style={[styles.label, { fontSize: rs(13), marginBottom: rs(6) }]}>
                      3. Chia phần theo số tập
                    </Text>
                    <View style={[styles.row, { gap: rs(8) }]}>
                      {TUTIENHOI_CONFIG.CHUNK_SIZES.map(size => {
                        const active = chunkSize === size;
                        return (
                          <Pressable
                            key={size}
                            onPress={() => {
                              setChunkSize(size);
                              setSelectedPartNos([]);
                            }}
                            style={[
                              styles.chip,
                              styles.flexOne,
                              active && styles.chipActive,
                              { paddingVertical: rs(8), borderRadius: rs(12) },
                            ]}
                          >
                            <Text
                              style={[
                                styles.chipText,
                                active && styles.chipTextActive,
                                { fontSize: rs(12) },
                              ]}
                            >
                              {size} tập
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {/* 4. Parts list header */}
                  <Text style={[styles.label, { fontSize: rs(13) }]}>
                    4. Chọn các phần muốn tải ({selectedPartNos.length} phần đã chọn)
                  </Text>
                </View>
              }
            />
          )}

          {/* Footer */}
          {!isAnalyzing && !analyzeError && (
            <View style={[styles.footer, { paddingTop: rs(10), gap: rs(8) }]}>
              <View style={styles.footerInfoRow}>
                <View style={[styles.rowCenter, { gap: rs(5) }]}>
                  <HardDrive
                    size={rs(14)}
                    color={isInsufficientSpace ? COLORS.danger : COLORS.inkSoft}
                  />
                  <Text
                    style={[
                      isInsufficientSpace ? styles.diskDanger : styles.diskNormal,
                      { fontSize: rs(12) },
                    ]}
                  >
                    Còn trống: {formatBytes(freeDiskBytes)}
                  </Text>
                </View>
                <Text style={[styles.selectedSizeText, { fontSize: rs(12) }]}>
                  Đã chọn: {formatBytes(totalSelectedBytes)}
                </Text>
              </View>

              {isInsufficientSpace && (
                <Text style={[styles.diskDanger, { fontSize: rs(11) }]}>
                  Không đủ dung lượng trống (cần chừa tối thiểu 500 MB an toàn).
                </Text>
              )}

              <Pressable
                disabled={!canStartDownload}
                onPress={handleStartDownload}
                style={({ pressed }) => [
                  styles.submitBtn,
                  !canStartDownload && styles.submitBtnDisabled,
                  {
                    paddingVertical: rs(13),
                    borderRadius: rs(16),
                    transform: [{ translateY: pressed ? 2 : 0 }],
                  },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator
                    color="#FFF"
                    size="small"
                    style={{ marginRight: rs(8) }}
                  />
                ) : (
                  <Download
                    color="#FFF"
                    size={rs(18)}
                    style={{ marginRight: rs(8) }}
                  />
                )}
                <Text style={[styles.submitBtnText, { fontSize: rs(15) }]}>
                  {selectedPartNos.length > 0
                    ? `Bắt đầu tải (${selectedPartNos.length} phần)`
                    : 'Chọn ít nhất 1 phần để tải'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
  },
  rowCenter: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  wrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  centerBox: {
    alignItems: 'center',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    borderTopWidth: 2,
    borderTopColor: COLORS.border,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  analyzingText: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  errorText: {
    color: COLORS.ink,
    fontWeight: '700',
    textAlign: 'center',
  },
  movieCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  posterThumb: {
    backgroundColor: '#EEE',
  },
  movieInfoCol: {
    flex: 1,
    justifyContent: 'center',
  },
  movieTitle: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  movieEpCount: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  label: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primaryDark,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  subChip: {
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  subChipActive: {
    backgroundColor: COLORS.secondaryDark,
    borderColor: COLORS.secondaryDark,
  },
  chipText: {
    color: COLORS.ink,
    fontWeight: '700',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  partRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  partRowSelected: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },
  partRowLocked: {
    opacity: 0.65,
  },
  partRowTitle: {
    color: COLORS.ink,
    fontWeight: '700',
  },
  partRowSub: {
    color: COLORS.inkSoft,
  },
  checkbox: {
    borderWidth: 2,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF',
  },
  checkboxSelected: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primaryDark,
  },
  checkboxDone: {
    backgroundColor: COLORS.success,
    borderColor: COLORS.success,
  },
  statusBadge: {
    backgroundColor: COLORS.primarySoft,
  },
  statusBadgeText: {
    fontWeight: '800',
    color: COLORS.primaryDark,
  },
  footer: {
    borderTopWidth: 1.5,
    borderTopColor: COLORS.border,
  },
  footerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  diskNormal: {
    fontWeight: '700',
    color: COLORS.inkSoft,
  },
  diskDanger: {
    fontWeight: '700',
    color: COLORS.danger,
  },
  selectedSizeText: {
    fontWeight: '800',
    color: COLORS.ink,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.primary,
    borderWidth: 1.5,
    borderColor: COLORS.primaryDark,
    borderBottomWidth: 4,
  },
  submitBtnDisabled: {
    opacity: 0.45,
  },
  submitBtnText: {
    color: '#FFF',
    fontWeight: '800',
  },
});
