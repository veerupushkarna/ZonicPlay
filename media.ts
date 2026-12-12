export type MediaCategory = 'movie' | 'series' | 'anime' | 'file';

export interface MediaItem {
  id: string;
  title: string;
  originalTitle?: string;
  category: MediaCategory;
  year?: string;
  rating?: string;
  poster?: string;
  backdrop?: string;
  overview?: string;
  genres?: string[];
  runtime?: string;
  episodesCount?: number;
  imdbId?: string;
  tmdbId?: string;
  anilistId?: number;
  malId?: number;
  tvmazeId?: number;
  archiveId?: string;
  sourceName: string;
  format?: string;
  directStreamUrl?: string;
  directFormat?: string;
  trailerYoutubeId?: string;
}

export interface EpisodeItem {
  id: string;
  season: number;
  episode: number;
  title: string;
  overview?: string;
  airDate?: string;
  thumbnail?: string;
  runtime?: string;
  isFiller?: boolean;
}

export interface PlayableSource {
  id: string;
  label: string;
  provider: string;
  type: 'iframe' | 'direct-video' | 'direct-hls' | 'direct-audio' | 'youtube';
  url: string;
  proxyUrl?: string;
  quality?: string;
  language?: string;
  format?: string;
  reachable?: boolean;
  latencyMs?: number;
  note?: string;
}

export interface MediaDetailsResponse {
  item: MediaItem;
  seasons: number[];
  episodesBySeason: Record<number, EpisodeItem[]>;
  archiveFiles?: Array<{
    name: string;
    format: string;
    sizeBytes?: number;
    url: string;
    proxyUrl: string;
    kind: 'video' | 'audio' | 'subtitle' | 'document' | 'other';
  }>;
  cast?: string[];
  director?: string;
}

export interface DiscoverPayload {
  featured: MediaItem[];
  movies: MediaItem[];
  series: MediaItem[];
  anime: MediaItem[];
  openFiles: MediaItem[];
}

export interface ScrapedMediaResult {
  pageUrl: string;
  pageTitle?: string;
  streams: PlayableSource[];
}

export interface WatchHistoryEntry {
  item: MediaItem;
  season?: number;
  episode?: number;
  episodeTitle?: string;
  sourceId?: string;
  updatedAt: number;
  progressSeconds?: number;
}
