import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  FileAudio,
  FileVideo,
  Layers,
  Loader2,
  Play,
  Server,
  X,
} from 'lucide-react';
import type {
  EpisodeItem,
  MediaDetailsResponse,
  MediaItem,
  PlayableSource,
} from '../types/media';
import { UniversalPlayer } from './UniversalPlayer';

interface TheaterWorkspaceProps {
  item: MediaItem;
  initialSeason?: number;
  initialEpisode?: number;
  isSaved: boolean;
  onToggleSave: (item: MediaItem) => void;
  onRecordHistory: (
    item: MediaItem,
    season?: number,
    episode?: number,
    episodeTitle?: string,
    sourceId?: string
  ) => void;
  onClose: () => void;
}

export const TheaterWorkspace: React.FC<TheaterWorkspaceProps> = ({
  item,
  initialSeason = 1,
  initialEpisode = 1,
  isSaved,
  onToggleSave,
  onRecordHistory,
  onClose,
}) => {
  const [details, setDetails] = useState<MediaDetailsResponse | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [sources, setSources] = useState<PlayableSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(true);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [season, setSeason] = useState(initialSeason);
  const [episode, setEpisode] = useState(initialEpisode);
  const [animeAudioFilter, setAnimeAudioFilter] = useState<'all' | 'Sub' | 'Dub'>('all');
  const [dimLights, setDimLights] = useState(false);

  // Lock body scroll & Escape handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Fetch full details, seasons, episodes, and archive files
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoadingDetails(true);

    const params = new URLSearchParams({
      category: item.category,
      title: item.title,
    });
    if (item.imdbId) params.set('imdbId', item.imdbId);
    if (item.anilistId) params.set('anilistId', String(item.anilistId));
    if (item.malId) params.set('malId', String(item.malId));
    if (item.tvmazeId) params.set('tvmazeId', String(item.tvmazeId));
    if (item.archiveId) params.set('archiveId', item.archiveId);

    fetch(`/api/details?${params.toString()}`, { signal: controller.signal }).then((r) => { if (!r.ok) throw new Error(`Details failed (${r.status})`); return r; })
      .then((r) => r.json())
      .then((data: MediaDetailsResponse) => {
        if (cancelled) return;
        setDetails(data);
        if (data.seasons?.length && !data.seasons.includes(initialSeason)) {
          setSeason(data.seasons[0]);
          const firstEp = data.episodesBySeason[data.seasons[0]]?.[0]?.episode || 1;
          setEpisode(firstEp);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [item.id]);

  const enrichedItem = details?.item ? { ...item, ...details.item } : item;

  // Fetch playable sources immediately in parallel (server resolves TMDB ID automatically)
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoadingSources(true);

    const params = new URLSearchParams({
      category: item.category,
      title: item.title,
      season: String(season),
      episode: String(episode),
    });
    if (item.imdbId) params.set('imdbId', item.imdbId);
    if (item.tmdbId) params.set('tmdbId', item.tmdbId);
    if (item.format) params.set('format', item.format);
    if (item.anilistId) params.set('anilistId', String(item.anilistId));
    if (item.malId) params.set('malId', String(item.malId));
    if (item.archiveId) params.set('archiveId', item.archiveId);
    if (item.trailerYoutubeId) params.set('trailerYoutubeId', item.trailerYoutubeId);

    fetch(`/api/sources?${params.toString()}`, { signal: controller.signal }).then((r) => { if (!r.ok) throw new Error(`Sources failed (${r.status})`); return r; })
      .then((r) => r.json())
      .then((data: { sources?: PlayableSource[] }) => {
        if (cancelled) return;
        const list = data.sources || [];
        setSources(list);
        if (list.length > 0) {
          const preferred = list.find((s) => s.reachable) || list[0];
          setActiveSourceId(preferred.id);
        } else {
          setActiveSourceId(null);
        }
      })
      .catch(() => {
        if (!cancelled) setSources([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSources(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [item.id, season, episode]);

  const filteredSources = useMemo(() => {
    if (enrichedItem.category !== 'anime' || animeAudioFilter === 'all') return sources;
    return sources.filter((s) => !s.language || s.language.includes(animeAudioFilter));
  }, [sources, enrichedItem.category, animeAudioFilter]);

  const activeSource = useMemo(() => {
    return (
      filteredSources.find((s) => s.id === activeSourceId) ||
      sources.find((s) => s.id === activeSourceId) ||
      filteredSources[0] ||
      sources[0] ||
      null
    );
  }, [filteredSources, sources, activeSourceId]);

  const currentSeasonEpisodes: EpisodeItem[] = useMemo(() => {
    if (!details?.episodesBySeason) return [];
    return details.episodesBySeason[season] || [];
  }, [details, season]);

  const currentEpisodeObj = useMemo(() => {
    return currentSeasonEpisodes.find((e) => e.episode === episode);
  }, [currentSeasonEpisodes, episode]);

  useEffect(() => {
    if (activeSource) {
      onRecordHistory(
        enrichedItem,
        enrichedItem.category === 'series' || enrichedItem.category === 'anime' ? season : undefined,
        enrichedItem.category === 'series' || enrichedItem.category === 'anime' ? episode : undefined,
        currentEpisodeObj?.title,
        activeSource.id
      );
    }
  }, [activeSource?.id, season, episode]);

  const handleNextSource = () => {
    if (!filteredSources.length || !activeSource) return;
    const idx = filteredSources.findIndex((s) => s.id === activeSource.id);
    const next = filteredSources[(idx + 1) % filteredSources.length];
    if (next) setActiveSourceId(next.id);
  };

  const handlePrevEpisode = () => {
    const idx = currentSeasonEpisodes.findIndex((e) => e.episode === episode);
    if (idx > 0) setEpisode(currentSeasonEpisodes[idx - 1].episode);
  };

  const handleNextEpisode = () => {
    const idx = currentSeasonEpisodes.findIndex((e) => e.episode === episode);
    if (idx >= 0 && idx < currentSeasonEpisodes.length - 1) {
      setEpisode(currentSeasonEpisodes[idx + 1].episode);
    }
  };

  const showEpisodes = enrichedItem.category === 'series' || enrichedItem.category === 'anime';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className={`fixed inset-0 z-50 overflow-y-auto backdrop-blur-md transition-colors duration-300 ${
        dimLights ? 'bg-black/98' : 'bg-black/90'
      }`}
    >
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Top Theater Action Row */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-6"
        >
          <div className={`flex items-start justify-between gap-4 transition-opacity duration-300 ${dimLights ? 'opacity-40 hover:opacity-100' : 'opacity-100'}`}>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 font-mono-tabular">
                <span className="text-rose-400 uppercase tracking-wider">{enrichedItem.category}</span>
                {enrichedItem.year && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{enrichedItem.year}</span>
                  </>
                )}
                {enrichedItem.rating && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-200">Rating {enrichedItem.rating}</span>
                  </>
                )}
                {enrichedItem.runtime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{enrichedItem.runtime}</span>
                  </>
                )}
                {showEpisodes && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-100">
                      S{String(season).padStart(2, '0')} E{String(episode).padStart(2, '0')}
                    </span>
                  </>
                )}
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight truncate">
                {enrichedItem.title}
              </h2>
              {currentEpisodeObj && (
                <p className="text-sm text-zinc-300">
                  Episode {currentEpisodeObj.episode}: {currentEpisodeObj.title}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onToggleSave(enrichedItem)}
                className={`flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isSaved
                    ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                    : 'border-white/10 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                }`}
              >
                {isSaved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
                <span>{isSaved ? 'Saved' : 'Watchlist'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close player"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Primary Video / Iframe Stage */}
          {loadingSources && !activeSource ? (
            <div className="aspect-video w-full rounded-xl border border-white/10 bg-[#111216] flex flex-col items-center justify-center gap-3">
              <Loader2 className="h-7 w-7 animate-spin text-rose-500" />
              <p className="text-xs text-zinc-400">Connecting best stream…</p>
            </div>
          ) : (
            <UniversalPlayer
              source={activeSource}
              poster={enrichedItem.backdrop || enrichedItem.poster}
              title={
                currentEpisodeObj
                  ? `${enrichedItem.title} · S${season}E${episode} — ${currentEpisodeObj.title}`
                  : enrichedItem.title
              }
              onTryNextSource={handleNextSource}
              hasNextSource={filteredSources.length > 1}
              dimLights={dimLights}
              onToggleDimLights={() => setDimLights((d) => !d)}
            />
          )}

          {/* Multi-Server Mirror Selector */}
          <div className="rounded-xl border border-white/8 bg-[#121318] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                <Server className="h-4 w-4 text-rose-500" />
                <span>Available Playback Mirrors ({filteredSources.length})</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {enrichedItem.category === 'anime' && (
                  <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-1">
                    {(['all', 'Sub', 'Dub'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setAnimeAudioFilter(mode)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          animeAudioFilter === mode
                            ? 'bg-zinc-800 text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {mode === 'all' ? 'All Audio' : mode}
                      </button>
                    ))}
                  </div>
                )}

                {showEpisodes && currentSeasonEpisodes.length > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handlePrevEpisode}
                      disabled={episode <= (currentSeasonEpisodes[0]?.episode || 1)}
                      className="flex items-center gap-1 rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Prev Ep</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleNextEpisode}
                      disabled={
                        episode >= (currentSeasonEpisodes[currentSeasonEpisodes.length - 1]?.episode || 1)
                      }
                      className="flex items-center gap-1 rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Next Ep</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {filteredSources.length === 0 && !loadingSources ? (
              <p className="text-xs text-zinc-400">
                No mirrors matched for this filter. Try switching audio filter or reloading.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {filteredSources.map((src, srcIdx) => {
                  const isActive = activeSource?.id === src.id;
                  return (
                    <button
                      key={`${src.id}-${srcIdx}`}
                      type="button"
                      onClick={() => setActiveSourceId(src.id)}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-all ${
                        isActive
                          ? 'border-rose-500/60 bg-rose-500/12 text-white'
                          : 'border-white/8 bg-zinc-900/70 text-zinc-300 hover:border-white/20 hover:bg-zinc-900'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">{src.label}</p>
                        <p className="mt-0.5 text-[11px] text-zinc-400 font-mono-tabular truncate">
                          {src.quality || src.provider}
                          {src.language ? ` · ${src.language}` : ''}
                        </p>
                      </div>
                      {typeof src.latencyMs === 'number' && (
                        <span
                          className={`text-[11px] font-mono-tabular shrink-0 ${
                            src.reachable ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        >
                          {src.reachable ? `${src.latencyMs}ms` : 'Fallback'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Episodes / Archive Files + Synopsis Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left / Main column: Episodes or Archive File Explorer */}
            {(showEpisodes || (details?.archiveFiles && details.archiveFiles.length > 0)) && (
              <div className="lg:col-span-8 rounded-xl border border-white/8 bg-[#121318] p-4 space-y-4">
                {showEpisodes && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4 text-rose-500" />
                        <h3 className="font-display text-sm font-semibold text-white">
                          Episodes ({currentSeasonEpisodes.length})
                        </h3>
                      </div>

                      {details?.seasons && details.seasons.length > 1 && (
                        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-900 p-1">
                          {details.seasons.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => {
                                setSeason(s);
                                const first = details.episodesBySeason[s]?.[0]?.episode || 1;
                                setEpisode(first);
                              }}
                              className={`rounded-md px-3 py-1 text-xs font-medium font-mono-tabular transition-colors whitespace-nowrap shrink-0 ${
                                season === s
                                  ? 'bg-rose-600 text-white'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              Season {s}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {loadingDetails ? (
                      <div className="space-y-2">
                        {[1, 2, 3, 4].map((n) => (
                          <div key={n} className="h-14 rounded-lg bg-zinc-900/80 animate-pulse" />
                        ))}
                      </div>
                    ) : (
                      <div className="max-h-[380px] overflow-y-auto space-y-1.5 pr-1">
                        {currentSeasonEpisodes.map((ep, epIdx) => {
                          const isCurrent = ep.episode === episode;
                          return (
                            <button
                              key={`${season}-${ep.id}-${epIdx}`}
                              type="button"
                              onClick={() => setEpisode(ep.episode)}
                              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                                isCurrent
                                  ? 'border-rose-500/50 bg-rose-500/12 text-white'
                                  : 'border-white/6 bg-zinc-900/50 text-zinc-300 hover:bg-zinc-900'
                              }`}
                            >
                              <span className="w-9 text-xs font-mono-tabular text-zinc-400 shrink-0">
                                E{String(ep.episode).padStart(2, '0')}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium truncate">{ep.title}</p>
                                {ep.overview && (
                                  <p className="mt-0.5 text-xs text-zinc-400 line-clamp-1">{ep.overview}</p>
                                )}
                              </div>
                              {ep.airDate && (
                                <span className="hidden sm:inline text-xs font-mono-tabular text-zinc-500 shrink-0">
                                  {ep.airDate}
                                </span>
                              )}
                              <Play className={`h-3.5 w-3.5 shrink-0 ${isCurrent ? 'text-rose-400 fill-current' : 'text-zinc-500'}`} />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}

                {details?.archiveFiles && details.archiveFiles.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="font-display text-sm font-semibold text-white">
                      Available Archive Media Files ({details.archiveFiles.length})
                    </h3>
                    <div className="max-h-[320px] overflow-y-auto space-y-1.5 pr-1">
                      {details.archiveFiles.map((file) => {
                        const isPlaying = activeSource?.url === file.url;
                        const sizeMb = file.sizeBytes
                          ? `${(file.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                          : undefined;
                        return (
                          <div
                            key={file.url}
                            className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 ${
                              isPlaying
                                ? 'border-rose-500/50 bg-rose-500/12'
                                : 'border-white/6 bg-zinc-900/50'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {file.kind === 'audio' ? (
                                <FileAudio className="h-4 w-4 text-zinc-400 shrink-0" />
                              ) : (
                                <FileVideo className="h-4 w-4 text-zinc-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-zinc-200 truncate">
                                  {file.name.split('/').pop()}
                                </p>
                                <p className="text-[11px] font-mono-tabular text-zinc-500">
                                  {file.format}
                                  {sizeMb ? ` · ${sizeMb}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {(file.kind === 'video' || file.kind === 'audio') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const customSource: PlayableSource = {
                                      id: `file-${file.name}`,
                                      label: file.name.split('/').pop() || file.format,
                                      provider: 'Internet Archive',
                                      type: file.kind === 'audio' ? 'direct-audio' : 'direct-video',
                                      url: file.url,
                                      proxyUrl: file.proxyUrl,
                                      format: file.format,
                                      reachable: true,
                                    };
                                    setSources((prev) =>
                                      prev.some((s) => s.url === file.url) ? prev : [customSource, ...prev]
                                    );
                                    setActiveSourceId(customSource.id);
                                  }}
                                  className="rounded-md bg-rose-600 px-3 py-1 text-xs font-medium text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
                                >
                                  Play
                                </button>
                              )}
                              <a
                                href={file.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-md border border-white/10 p-1.5 text-zinc-400 hover:text-white transition-colors"
                                title="Open raw file"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Right / Full Info Card */}
            <div
              className={`${
                showEpisodes || (details?.archiveFiles && details.archiveFiles.length > 0)
                  ? 'lg:col-span-4'
                  : 'lg:col-span-12'
              } rounded-xl border border-white/8 bg-[#121318] p-4 space-y-3`}
            >
              <h3 className="font-display text-sm font-semibold text-white">Overview &amp; Credits</h3>
              <p className="text-sm leading-relaxed text-zinc-300">
                {enrichedItem.overview || 'No synopsis available for this title.'}
              </p>

              {enrichedItem.genres && enrichedItem.genres.length > 0 && (
                <div className="pt-2 text-xs text-zinc-400">
                  <span className="text-zinc-500">Genres: </span>
                  <span>{enrichedItem.genres.join(' · ')}</span>
                </div>
              )}

              {details?.director && (
                <div className="text-xs text-zinc-400">
                  <span className="text-zinc-500">Director: </span>
                  <span>{details.director}</span>
                </div>
              )}

              {details?.cast && details.cast.length > 0 && (
                <div className="text-xs text-zinc-400">
                  <span className="text-zinc-500">Cast: </span>
                  <span>{details.cast.slice(0, 6).join(', ')}</span>
                </div>
              )}

              <div className="pt-2 border-t border-white/6 flex flex-wrap gap-3 text-[11px] font-mono-tabular text-zinc-500">
                {enrichedItem.imdbId && <span>IMDb: {enrichedItem.imdbId}</span>}
                {enrichedItem.anilistId && <span>AniList: {enrichedItem.anilistId}</span>}
                {enrichedItem.malId && <span>MAL: {enrichedItem.malId}</span>}
                {enrichedItem.archiveId && <span>Archive: {enrichedItem.archiveId}</span>}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
};
