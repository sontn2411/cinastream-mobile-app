import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import { PermissionsAndroid, Platform } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  ensureBaseDownloadDirs,
  getMovieDir,
  getPartDir,
  getVariantKey,
  PartMetaJson,
  saveMoviePoster,
  TutienhoiMode,
  writeLocalHlsFiles,
} from '../services/localHlsBuilder';
import {
  LocalEpisodeInfo,
  PlannedPart,
  selectSegmentsForPart,
} from '../services/partPlanner';
import {
  buildPartWebVtt,
  buildSubtitleMediaPlaylist,
} from '../services/subtitleService';
import {
  cancelNativeBatch,
  SegmentJob,
  startNativeBatch,
  subscribeTtrgProgress,
} from '../services/ttrgNative';
import { TUTIENHOI_CONFIG } from '../services/tutienhoiConfig';
import {
  MediaPlaylistInfo,
  parseMasterPlaylist,
  parseMediaPlaylist,
  resolveUrl,
  TutienhoiEpisode,
  TutienhoiMovieMeta,
} from '../services/tutienhoiParser';
import { refreshMovieStreamUrls } from '../services/urlRefresher';

export type PartDownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'needs_redownload';

export interface TutienhoiDownloadedMovie {
  movieId: string;
  title: string;
  posterUrl: string | null;
  localPosterUri: string | null;
  pageUrl: string;
  mediaVersion: string | null;
  episodes: TutienhoiEpisode[];
  updatedAt: string;
}

export interface TutienhoiDownloadPart {
  id: string; // `${movieId}::${variantKey}`
  movieId: string;
  variantKey: string;
  mode: TutienhoiMode;
  voice: string;
  voiceLabel: string;
  resolution: string;
  fromEp: number;
  toEp: number;
  status: PartDownloadStatus;
  progress: number; // 0..100
  completedCount: number;
  totalCount: number;
  bytesWritten: number;
  estimatedBytes: number;
  speedBytesPerSec: number;
  error?: string;
  masterUri?: string;
  partDir: string;
  trimStart: number;
  partVideoStartSec: number;
  firstPtsVideo?: number;
  firstPtsAudio?: number;
  episodes: LocalEpisodeInfo[];
  lastPositionSec: number;
  createdAt: string;
  mediaVersion: string | null;
  hlsUrl: string;
  audioTrackId?: string;
  audioName?: string;
  audioHlsUrl?: string | null;
  subtitleUrl?: string | null;
  userAgent?: string;
}

export interface EnqueuePartsPayload {
  movie: TutienhoiMovieMeta;
  mode: TutienhoiMode;
  voice: string;
  voiceLabel: string;
  resolution: string;
  audioTrackId?: string;
  audioName?: string;
  audioHlsUrl?: string | null;
  subtitleUrl?: string | null;
  parts: PlannedPart[];
}

interface TutienhoiDownloadState {
  movies: Record<string, TutienhoiDownloadedMovie>;
  parts: Record<string, TutienhoiDownloadPart>;
  activePartId: string | null;

  enqueueParts: (payload: EnqueuePartsPayload) => Promise<void>;
  processQueue: () => Promise<void>;
  pausePart: (partId: string) => Promise<void>;
  resumePart: (partId: string) => Promise<void>;
  deletePart: (partId: string) => Promise<void>;
  deleteMovie: (movieId: string) => Promise<void>;
  updateLastPosition: (partId: string, positionSec: number) => void;
}

let isWorkerRunning = false;

async function requestNotificationPermissionIfNeeded(): Promise<void> {
  if (Platform.OS !== 'android' || Platform.Version < 33) return;
  try {
    await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    );
  } catch {
    // Non-fatal
  }
}

async function fetchMediaPlaylistsForPart(
  part: TutienhoiDownloadPart,
): Promise<{ videoMedia: MediaPlaylistInfo; audioMedia: MediaPlaylistInfo }> {
  const headers: Record<string, string> = {
    'User-Agent': part.userAgent || TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
  };
  const masterUrl = resolveUrl(TUTIENHOI_CONFIG.ORIGIN, part.hlsUrl);
  const masterRes = await axios.get<string>(masterUrl, {
    timeout: 15000,
    headers,
  });
  const masterInfo = parseMasterPlaylist(masterRes.data, masterUrl);

  const videoRendition =
    masterInfo.videoRenditions.find(v => v.resolution === part.resolution) ||
    masterInfo.videoRenditions.find(v =>
      part.resolution.includes('480')
        ? v.resolution?.includes('480') || (v.height && v.height <= 480)
        : v.resolution?.includes('1080') || (v.height && v.height >= 1080),
    ) ||
    masterInfo.videoRenditions[0];

  if (!videoRendition) {
    throw new Error('Không tìm thấy luồng video trong Master Playlist.');
  }

  let audioUri: string | undefined = part.audioHlsUrl
    ? resolveUrl(TUTIENHOI_CONFIG.ORIGIN, part.audioHlsUrl)
    : undefined;

  if (!audioUri) {
    let audioRendition = masterInfo.audioRenditions.find(
      a => part.audioTrackId && a.stableRenditionId === part.audioTrackId,
    );
    if (!audioRendition && part.audioName) {
      audioRendition = masterInfo.audioRenditions.find(
        a => a.name === part.audioName,
      );
    }
    if (!audioRendition && part.mode === 'vietsub') {
      audioRendition = masterInfo.audioRenditions.find(
        a => a.name.toLowerCase() === 'original' || a.language !== 'vi',
      );
    }
    if (!audioRendition) {
      audioRendition =
        masterInfo.audioRenditions.find(a => a.isDefault) ||
        masterInfo.audioRenditions[0];
    }
    audioUri = audioRendition?.uri;
  }

  if (!audioUri) {
    throw new Error('Không tìm thấy luồng âm thanh trong Master Playlist.');
  }

  const [videoRes, audioRes] = await Promise.all([
    axios.get<string>(videoRendition.uri, { timeout: 15000, headers }),
    axios.get<string>(audioUri, { timeout: 15000, headers }),
  ]);

  return {
    videoMedia: parseMediaPlaylist(videoRes.data, videoRendition.uri),
    audioMedia: parseMediaPlaylist(audioRes.data, audioUri),
  };
}

export const useTutienhoiDownloadStore = create<TutienhoiDownloadState>()(
  persist(
    (set, get) => ({
      movies: {},
      parts: {},
      activePartId: null,

      enqueueParts: async payload => {
        const {
          movie,
          mode,
          voice,
          voiceLabel,
          resolution,
          audioTrackId,
          audioName,
          audioHlsUrl,
          subtitleUrl,
          parts,
        } = payload;

        if (!movie.playback.hls_url) {
          throw new Error('Phim chưa có luồng HLS để tải.');
        }

        await requestNotificationPermissionIfNeeded();

        const nowIso = new Date().toISOString();
        set(state => {
          const updatedMovies: Record<string, TutienhoiDownloadedMovie> = {
            ...state.movies,
            [movie.movieId]: {
              movieId: movie.movieId,
              title: movie.title,
              posterUrl: movie.posterUrl,
              localPosterUri:
                state.movies[movie.movieId]?.localPosterUri || null,
              pageUrl: movie.pageUrl,
              mediaVersion: movie.mediaVersion,
              episodes: movie.playback.episodes,
              updatedAt: nowIso,
            },
          };

          const updatedParts = { ...state.parts };
          for (const p of parts) {
            const variantKey = getVariantKey({
              mode,
              voice,
              resolution,
              fromEp: p.fromEp,
              toEp: p.toEp,
            });
            const id = `${movie.movieId}::${variantKey}`;
            const existing = updatedParts[id];
            if (existing && (existing.status === 'completed' || existing.status === 'downloading')) {
              continue;
            }
            updatedParts[id] = {
              id,
              movieId: movie.movieId,
              variantKey,
              mode,
              voice,
              voiceLabel,
              resolution,
              fromEp: p.fromEp,
              toEp: p.toEp,
              status: 'queued',
              progress: existing?.progress || 0,
              completedCount: existing?.completedCount || 0,
              totalCount: existing?.totalCount || 0,
              bytesWritten: existing?.bytesWritten || 0,
              estimatedBytes: p.estimatedBytes,
              speedBytesPerSec: 0,
              error: undefined,
              partDir: getPartDir(movie.movieId, variantKey),
              trimStart: 0,
              partVideoStartSec: 0,
              episodes: [],
              lastPositionSec: existing?.lastPositionSec || 0,
              createdAt: existing?.createdAt || nowIso,
              mediaVersion: movie.mediaVersion,
              hlsUrl: movie.playback.hls_url!,
              audioTrackId,
              audioName,
              audioHlsUrl,
              subtitleUrl,
              userAgent: movie.userAgent,
            };
          }

          return { movies: updatedMovies, parts: updatedParts };
        });

        // Download poster in the background so UI navigates immediately
        if (movie.posterUrl) {
          saveMoviePoster(movie.movieId, movie.posterUrl)
            .then(localPosterUri => {
              if (!localPosterUri) return;
              set(state => {
                const curMovie = state.movies[movie.movieId];
                if (!curMovie || curMovie.localPosterUri === localPosterUri) {
                  return state;
                }
                return {
                  movies: {
                    ...state.movies,
                    [movie.movieId]: {
                      ...curMovie,
                      localPosterUri,
                    },
                  },
                };
              });
            })
            .catch(() => {});
        }

        // Fire and forget queue processing
        get().processQueue();
      },

      processQueue: async () => {
        if (isWorkerRunning) return;
        isWorkerRunning = true;

        try {
          while (true) {
            const state = get();
            const nextPart = Object.values(state.parts)
              .filter(p => p.status === 'queued')
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

            if (!nextPart) {
              set({ activePartId: null });
              break;
            }

            const movie = state.movies[nextPart.movieId];
            if (!movie) {
              set(s => ({
                parts: {
                  ...s.parts,
                  [nextPart.id]: {
                    ...nextPart,
                    status: 'failed',
                    error: 'Thiếu thông tin phim gốc.',
                  },
                },
              }));
              continue;
            }

            set(s => ({
              activePartId: nextPart.id,
              parts: {
                ...s.parts,
                [nextPart.id]: {
                  ...s.parts[nextPart.id],
                  status: 'downloading',
                  error: undefined,
                  speedBytesPerSec: 0,
                },
              },
            }));

            let progressSub = subscribeTtrgProgress(evt => {
              if (evt.taskId !== nextPart.id) return;
              const pct =
                evt.totalCount > 0
                  ? Math.min(99, Math.round((evt.completedCount / evt.totalCount) * 100))
                  : 0;
              set(s => {
                const cur = s.parts[nextPart.id];
                if (!cur || cur.status !== 'downloading') return s;
                return {
                  parts: {
                    ...s.parts,
                    [nextPart.id]: {
                      ...cur,
                      completedCount: evt.completedCount,
                      totalCount: evt.totalCount,
                      bytesWritten: evt.bytesWritten,
                      speedBytesPerSec: evt.speedBytesPerSec,
                      progress: pct,
                    },
                  },
                };
              });
            });

            const isStillDownloading = () =>
              get().parts[nextPart.id]?.status === 'downloading';

            try {
              const { partDir, segmentsDir } = await ensureBaseDownloadDirs(
                nextPart.movieId,
                nextPart.variantKey,
              );
              if (!isStillDownloading()) continue;

              let videoMedia: MediaPlaylistInfo;
              let audioMedia: MediaPlaylistInfo;
              let subtitleUrl = nextPart.subtitleUrl || null;
              let activeEpisodes = movie.episodes;

              const applyRefreshedUrls = (refreshed: Awaited<ReturnType<typeof refreshMovieStreamUrls>>) => {
                if (refreshed.episodes && refreshed.episodes.length > 0) {
                  activeEpisodes = refreshed.episodes;
                }
                set(s => {
                  const cur = s.parts[nextPart.id];
                  if (!cur) return s;
                  const curMovie = s.movies[nextPart.movieId];
                  return {
                    movies: curMovie && refreshed.episodes?.length
                      ? {
                          ...s.movies,
                          [nextPart.movieId]: {
                            ...curMovie,
                            mediaVersion: refreshed.mediaVersion ?? curMovie.mediaVersion,
                            episodes: refreshed.episodes,
                          },
                        }
                      : s.movies,
                    parts: {
                      ...s.parts,
                      [nextPart.id]: {
                        ...cur,
                        hlsUrl: refreshed.hlsUrl || cur.hlsUrl,
                        audioHlsUrl:
                          refreshed.audioHlsUrl !== undefined
                            ? refreshed.audioHlsUrl
                            : cur.audioHlsUrl,
                        subtitleUrl:
                          refreshed.subtitleUrl !== undefined
                            ? refreshed.subtitleUrl
                            : cur.subtitleUrl,
                        mediaVersion: refreshed.mediaVersion ?? cur.mediaVersion,
                      },
                    },
                  };
                });
              };

              try {
                const fetched = await fetchMediaPlaylistsForPart(nextPart);
                videoMedia = fetched.videoMedia;
                audioMedia = fetched.audioMedia;
              } catch (fetchErr: any) {
                const status = fetchErr?.response?.status;
                if (status === 403 || status === 404 || status === 410) {
                  const refreshed = await refreshMovieStreamUrls({
                    pageUrl: movie.pageUrl,
                    expectedMediaVersion: nextPart.mediaVersion,
                    resolution: nextPart.resolution,
                    audioTrackId: nextPart.audioTrackId,
                    audioName: nextPart.audioName,
                    mode: nextPart.mode,
                    userAgent: nextPart.userAgent,
                  });
                  if (!isStillDownloading()) continue;
                  if (!refreshed.ok) {
                    if (refreshed.versionChanged) {
                      set(s => {
                        const cur = s.parts[nextPart.id];
                        if (!cur) return s;
                        return {
                          parts: {
                            ...s.parts,
                            [nextPart.id]: {
                              ...cur,
                              status: 'needs_redownload',
                              error: refreshed.message,
                            },
                          },
                        };
                      });
                      continue;
                    }
                    throw new Error(
                      refreshed.message || 'Link playlist đã hết hạn và không thể làm mới.',
                    );
                  }
                  videoMedia = refreshed.videoMedia!;
                  audioMedia = refreshed.audioMedia!;
                  if (refreshed.subtitleUrl !== undefined) {
                    subtitleUrl = refreshed.subtitleUrl;
                  }
                  applyRefreshedUrls(refreshed);
                } else {
                  throw fetchErr;
                }
              }

              if (!isStillDownloading()) continue;

              let selection = selectSegmentsForPart(
                videoMedia,
                audioMedia,
                activeEpisodes,
                nextPart.fromEp,
                nextPart.toEp,
              );

              const buildJobs = (
                vSegs: typeof selection.videoSegments,
                aSegs: typeof selection.audioSegments,
              ): SegmentJob[] => {
                const jobs: SegmentJob[] = [];
                vSegs.forEach((seg, idx) => {
                  jobs.push({
                    index: seg.index,
                    url: seg.uri,
                    outputPath: `${segmentsDir}/v_${String(seg.index).padStart(6, '0')}.ts`,
                    readPts: idx === 0,
                  });
                });
                aSegs.forEach((seg, idx) => {
                  jobs.push({
                    index: 10_000_000 + seg.index, // offset index to distinguish audio in results
                    url: seg.uri,
                    outputPath: `${segmentsDir}/a_${String(seg.index).padStart(6, '0')}.ts`,
                    readPts: idx === 0,
                  });
                });
                return jobs;
              };

              const headers: Record<string, string> = {
                'User-Agent':
                  nextPart.userAgent || TUTIENHOI_CONFIG.DEFAULT_USER_AGENT,
              };

              let batchJobs = buildJobs(
                selection.videoSegments,
                selection.audioSegments,
              );

              set(s => {
                const cur = s.parts[nextPart.id];
                if (!cur || cur.status !== 'downloading') return s;
                return {
                  parts: {
                    ...s.parts,
                    [nextPart.id]: {
                      ...cur,
                      totalCount: batchJobs.length,
                    },
                  },
                };
              });

              if (!isStillDownloading()) continue;

              let batchRes = await startNativeBatch({
                taskId: nextPart.id,
                jobs: batchJobs,
                concurrency: TUTIENHOI_CONFIG.DEFAULT_CONCURRENCY,
                maxRetries: TUTIENHOI_CONFIG.DEFAULT_MAX_RETRIES,
                headers,
                notificationTitle: `${movie.title} (Tập ${nextPart.fromEp}–${nextPart.toEp})`,
              });

              if (!isStillDownloading()) continue;

              // Check for expired token (403/404/410) -> auto refresh URL once
              const expired = batchRes.results.some(
                r =>
                  !r.ok &&
                  (r.httpStatus === 403 ||
                    r.httpStatus === 404 ||
                    r.httpStatus === 410),
              );

              if (expired) {
                const refreshed = await refreshMovieStreamUrls({
                  pageUrl: movie.pageUrl,
                  expectedMediaVersion: nextPart.mediaVersion,
                  resolution: nextPart.resolution,
                  audioTrackId: nextPart.audioTrackId,
                  audioName: nextPart.audioName,
                  mode: nextPart.mode,
                  userAgent: nextPart.userAgent,
                });

                if (!isStillDownloading()) continue;

                if (!refreshed.ok) {
                  if (refreshed.versionChanged) {
                    set(s => {
                      const cur = s.parts[nextPart.id];
                      if (!cur) return s;
                      return {
                        parts: {
                          ...s.parts,
                          [nextPart.id]: {
                            ...cur,
                            status: 'needs_redownload',
                            error: refreshed.message,
                          },
                        },
                      };
                    });
                    continue;
                  }
                  throw new Error(
                    refreshed.message || 'Link tải đã hết hạn và không thể làm mới.',
                  );
                }

                videoMedia = refreshed.videoMedia!;
                audioMedia = refreshed.audioMedia!;
                if (refreshed.subtitleUrl !== undefined) {
                  subtitleUrl = refreshed.subtitleUrl;
                }
                applyRefreshedUrls(refreshed);

                selection = selectSegmentsForPart(
                  videoMedia,
                  audioMedia,
                  activeEpisodes,
                  nextPart.fromEp,
                  nextPart.toEp,
                );
                batchJobs = buildJobs(
                  selection.videoSegments,
                  selection.audioSegments,
                );

                if (!isStillDownloading()) continue;

                batchRes = await startNativeBatch({
                  taskId: nextPart.id,
                  jobs: batchJobs,
                  concurrency: TUTIENHOI_CONFIG.DEFAULT_CONCURRENCY,
                  maxRetries: TUTIENHOI_CONFIG.DEFAULT_MAX_RETRIES,
                  headers,
                  notificationTitle: `${movie.title} (Tập ${nextPart.fromEp}–${nextPart.toEp})`,
                });

                if (!isStillDownloading()) continue;
              }

              const failedList = batchRes.results.filter(r => !r.ok);
              if (failedList.length > 0) {
                throw new Error(
                  `Có ${failedList.length}/${batchRes.results.length} đoạn bị lỗi (${failedList[0].error || 'Network error'}). Bấm Tiếp tục để tải bù.`,
                );
              }

              const firstVideoSegIndex = selection.videoSegments[0].index;
              const firstAudioSegIndex = 10_000_000 + selection.audioSegments[0].index;
              const firstVideoRes = batchRes.results.find(
                r => r.index === firstVideoSegIndex,
              );
              const firstAudioRes = batchRes.results.find(
                r => r.index === firstAudioSegIndex,
              );

              const firstPtsVideo = firstVideoRes?.firstPts ?? 0;
              const firstPtsAudio = firstAudioRes?.firstPts ?? firstPtsVideo;
              const totalBytes = batchRes.results.reduce(
                (acc, r) => acc + (r.bytes || 0),
                0,
              );

              // Subtitle (only for vietsub mode)
              let hasSubtitle = false;
              let subVttContent: string | undefined;
              let subM3u8Content: string | undefined;

              if (nextPart.mode === 'vietsub' && subtitleUrl) {
                try {
                  const fullSubUrl = resolveUrl(
                    TUTIENHOI_CONFIG.ORIGIN,
                    subtitleUrl,
                  );
                  const srtRes = await axios.get<string>(fullSubUrl, {
                    timeout: 15000,
                    headers,
                  });
                  const firstEpObj = selection.localEpisodes[0];
                  const lastEpObj =
                    selection.localEpisodes[selection.localEpisodes.length - 1];
                  const rangeStart =
                    selection.partVideoStartSec + firstEpObj.localStart;
                  const rangeEnd =
                    selection.partVideoStartSec +
                    lastEpObj.localStart +
                    lastEpObj.duration;
                  const partTotalDur = selection.videoSegments.reduce(
                    (acc, s) => acc + s.duration,
                    0,
                  );

                  const built = buildPartWebVtt({
                    srtContent: srtRes.data,
                    rangeStart,
                    rangeEnd,
                    firstPtsVideo,
                    partVideoStartSec: selection.partVideoStartSec,
                  });
                  subVttContent = built.vttContent;
                  subM3u8Content = buildSubtitleMediaPlaylist(partTotalDur);
                  hasSubtitle = true;
                } catch {
                  // Non-fatal if subtitle fails
                }
              }

              if (!isStillDownloading()) continue;

              const meta: PartMetaJson = {
                movieId: nextPart.movieId,
                mode: nextPart.mode,
                voice: nextPart.voice,
                voiceLabel: nextPart.voiceLabel,
                resolution: nextPart.resolution,
                fromEp: nextPart.fromEp,
                toEp: nextPart.toEp,
                mediaVersion: get().parts[nextPart.id]?.mediaVersion ?? nextPart.mediaVersion,
                partVideoStartSec: selection.partVideoStartSec,
                firstPtsVideo,
                firstPtsAudio,
                trimStart: selection.trimStart,
                episodes: selection.localEpisodes,
                status: 'completed',
                totalBytes,
                lastPositionSec: nextPart.lastPositionSec || 0,
                createdAt: nextPart.createdAt,
              };

              const masterUri = await writeLocalHlsFiles({
                partDir,
                videoSegments: selection.videoSegments,
                audioSegments: selection.audioSegments,
                videoTargetDuration: videoMedia.targetDuration,
                audioTargetDuration: audioMedia.targetDuration,
                resolution: nextPart.resolution,
                hasSubtitle,
                subVttContent,
                subM3u8Content,
                meta,
              });

              set(s => {
                const cur = s.parts[nextPart.id];
                if (!cur || cur.status !== 'downloading') return s;
                return {
                  parts: {
                    ...s.parts,
                    [nextPart.id]: {
                      ...cur,
                      status: 'completed',
                      progress: 100,
                      completedCount: batchJobs.length,
                      totalCount: batchJobs.length,
                      bytesWritten: totalBytes,
                      speedBytesPerSec: 0,
                      masterUri,
                      trimStart: selection.trimStart,
                      partVideoStartSec: selection.partVideoStartSec,
                      firstPtsVideo,
                      firstPtsAudio,
                      episodes: selection.localEpisodes,
                      error: undefined,
                    },
                  },
                };
              });
            } catch (err: any) {
              const curStatus = get().parts[nextPart.id]?.status;
              if (curStatus === 'paused') {
                // User explicitly paused
              } else if (err?.code === 'CANCELLED') {
                set(s => {
                  const p = s.parts[nextPart.id];
                  if (!p) return s;
                  return {
                    parts: {
                      ...s.parts,
                      [nextPart.id]: {
                        ...p,
                        status: 'paused',
                        speedBytesPerSec: 0,
                      },
                    },
                  };
                });
              } else {
                set(s => {
                  const p = s.parts[nextPart.id];
                  if (!p) return s;
                  return {
                    parts: {
                      ...s.parts,
                      [nextPart.id]: {
                        ...p,
                        status: 'failed',
                        speedBytesPerSec: 0,
                        error: err?.message || 'Lỗi tải xuống',
                      },
                    },
                  };
                });
              }
            } finally {
              progressSub?.remove();
            }
          }
        } finally {
          isWorkerRunning = false;
        }
      },

      pausePart: async partId => {
        set(s => {
          const p = s.parts[partId];
          if (!p) return s;
          return {
            parts: {
              ...s.parts,
              [partId]: {
                ...p,
                status: 'paused',
                speedBytesPerSec: 0,
              },
            },
          };
        });
        await cancelNativeBatch(partId);
      },

      resumePart: async partId => {
        const current = get().parts[partId];
        if (!current || current.status === 'completed' || current.status === 'downloading') {
          return;
        }

        if (current.status === 'needs_redownload') {
          const movie = get().movies[current.movieId];
          try {
            if (await ReactNativeBlobUtil.fs.exists(current.partDir)) {
              await ReactNativeBlobUtil.fs.unlink(current.partDir);
            }
          } catch {
            // Ignore cleanup failure
          }

          if (movie) {
            const refreshed = await refreshMovieStreamUrls({
              pageUrl: movie.pageUrl,
              expectedMediaVersion: null,
              skipVersionCheck: true,
              resolution: current.resolution,
              audioTrackId: current.audioTrackId,
              audioName: current.audioName,
              mode: current.mode,
              userAgent: current.userAgent,
            });
            if (refreshed.ok) {
              set(s => {
                const p = s.parts[partId];
                if (!p) return s;
                const m = s.movies[p.movieId];
                return {
                  movies: m && refreshed.episodes?.length
                    ? {
                        ...s.movies,
                        [p.movieId]: {
                          ...m,
                          mediaVersion: refreshed.mediaVersion ?? m.mediaVersion,
                          episodes: refreshed.episodes,
                        },
                      }
                    : s.movies,
                  parts: {
                    ...s.parts,
                    [partId]: {
                      ...p,
                      status: 'queued',
                      progress: 0,
                      completedCount: 0,
                      bytesWritten: 0,
                      error: undefined,
                      hlsUrl: refreshed.hlsUrl || p.hlsUrl,
                      audioHlsUrl:
                        refreshed.audioHlsUrl !== undefined
                          ? refreshed.audioHlsUrl
                          : p.audioHlsUrl,
                      subtitleUrl:
                        refreshed.subtitleUrl !== undefined
                          ? refreshed.subtitleUrl
                          : p.subtitleUrl,
                      mediaVersion: refreshed.mediaVersion ?? p.mediaVersion,
                    },
                  },
                };
              });
              get().processQueue();
              return;
            }
          }
        }

        set(s => {
          const p = s.parts[partId];
          if (!p) return s;
          return {
            parts: {
              ...s.parts,
              [partId]: {
                ...p,
                status: 'queued',
                error: undefined,
              },
            },
          };
        });
        get().processQueue();
      },

      deletePart: async partId => {
        const part = get().parts[partId];
        if (!part) return;
        if (part.status === 'downloading') {
          await cancelNativeBatch(partId);
        }
        try {
          if (await ReactNativeBlobUtil.fs.exists(part.partDir)) {
            await ReactNativeBlobUtil.fs.unlink(part.partDir);
          }
        } catch {
          // Ignore fs cleanup error
        }

        set(s => {
          const nextParts = { ...s.parts };
          delete nextParts[partId];

          const hasOtherParts = Object.values(nextParts).some(
            p => p.movieId === part.movieId,
          );
          const nextMovies = { ...s.movies };
          if (!hasOtherParts) {
            delete nextMovies[part.movieId];
            ReactNativeBlobUtil.fs
              .unlink(getMovieDir(part.movieId))
              .catch(() => {});
          }
          return {
            parts: nextParts,
            movies: nextMovies,
            activePartId: s.activePartId === partId ? null : s.activePartId,
          };
        });
      },

      deleteMovie: async movieId => {
        const movieParts = Object.values(get().parts).filter(
          p => p.movieId === movieId,
        );
        for (const p of movieParts) {
          if (p.status === 'downloading') {
            await cancelNativeBatch(p.id);
          }
        }
        try {
          const dir = getMovieDir(movieId);
          if (await ReactNativeBlobUtil.fs.exists(dir)) {
            await ReactNativeBlobUtil.fs.unlink(dir);
          }
        } catch {
          // Ignore
        }
        set(s => {
          const nextParts = { ...s.parts };
          for (const p of movieParts) {
            delete nextParts[p.id];
          }
          const nextMovies = { ...s.movies };
          delete nextMovies[movieId];
          const deletedIds = new Set(movieParts.map(p => p.id));
          return {
            parts: nextParts,
            movies: nextMovies,
            activePartId:
              s.activePartId && deletedIds.has(s.activePartId)
                ? null
                : s.activePartId,
          };
        });
      },

      updateLastPosition: (partId, positionSec) => {
        set(s => {
          const p = s.parts[partId];
          if (!p || Math.abs((p.lastPositionSec || 0) - positionSec) < 0.5) {
            return s;
          }
          return {
            parts: {
              ...s.parts,
              [partId]: {
                ...p,
                lastPositionSec: positionSec,
              },
            },
          };
        });
      },
    }),
    {
      name: 'tutienhoi-downloads-v1',
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persistedState, currentState) => {
        const typed = persistedState as Partial<TutienhoiDownloadState> | undefined;
        const rebuiltMovies: Record<string, TutienhoiDownloadedMovie> = {};
        for (const [id, m] of Object.entries(typed?.movies ?? {})) {
          rebuiltMovies[id] = {
            ...m,
            localPosterUri: m.localPosterUri
              ? `file://${getMovieDir(m.movieId)}/poster.jpg`
              : null,
          };
        }
        const rebuiltParts: Record<string, TutienhoiDownloadPart> = {};
        for (const [id, p] of Object.entries(typed?.parts ?? {})) {
          const partDir = getPartDir(p.movieId, p.variantKey);
          rebuiltParts[id] = {
            ...p,
            partDir,
            masterUri:
              p.status === 'completed'
                ? `file://${partDir}/master.m3u8`
                : undefined,
            status:
              p.status === 'downloading' || p.status === 'queued'
                ? 'paused'
                : p.status,
            speedBytesPerSec: 0,
          };
        }
        return {
          ...currentState,
          movies: rebuiltMovies,
          parts: rebuiltParts,
        };
      },
      partialize: state => ({
        movies: state.movies,
        parts: Object.fromEntries(
          Object.entries(state.parts).map(([k, v]) => [
            k,
            // If app was killed mid-download or while queued, restore as paused so user can resume cleanly
            v.status === 'downloading' || v.status === 'queued'
              ? { ...v, status: 'paused' as const, speedBytesPerSec: 0 }
              : v,
          ]),
        ),
      }),
    },
  ),
);
