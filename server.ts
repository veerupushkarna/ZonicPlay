import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import dns from 'dns/promises';
import net from 'net';
import { Readable } from 'stream';
import * as cheerio from 'cheerio';
import { fileURLToPath } from 'url';
import { probeEmbedHealth, rankMirrorSources } from './server/mirror-engine.js';
import { buildMovieMirrors, buildTvMirrors } from './server/mirror-providers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type MediaCategory = 'movie' | 'series' | 'anime' | 'file';

interface MediaItem {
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

interface EpisodeItem {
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

interface PlayableSource {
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

interface ArchiveFileItem {
  name: string;
  format: string;
  sizeBytes?: number;
  url: string;
  proxyUrl: string;
  kind: 'video' | 'audio' | 'subtitle' | 'document' | 'other';
}

// TTL in-memory cache for instant repeat loads and hover-prefetching
const cacheStore = new Map<string, { expiresAt: number; value: unknown }>();

function getCached<T>(key: string): T | null {
  const entry = cacheStore.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cacheStore.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs: number): T {
  if (cacheStore.size > 700) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey) cacheStore.delete(oldestKey);
  }
  cacheStore.set(key, { expiresAt: Date.now() + ttlMs, value });
  return value;
}

// Strict SSRF validation for user-supplied URLs
function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && (b === 168 || (b === 0 && parts[2] === 0) || (b === 0 && parts[2] === 2))) return true;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && parts[2] === 100))) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (
      lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('ff') || lower.startsWith('2001:db8:')
    ) return true;
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Blocked private or internal hostname');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Blocked private or reserved IP address');
    }
    return parsed;
  }

  const resolved = await dns.lookup(hostname, { all: true }).catch(() => []);
  if (!resolved.length) {
    throw new Error('Unable to resolve target hostname');
  }
  for (const addr of resolved) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error('Target resolves to a restricted private IP');
    }
  }
  return parsed;
}

// Follow a small number of redirects manually so every destination is revalidated.
async function fetchPublicUrl(rawUrl: string, init: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  let current = await assertSafePublicUrl(rawUrl);
  for (let hop = 0; hop <= 4; hop += 1) {
    const response = await fetch(current, {
      ...init,
      redirect: 'manual',
      signal: init.signal || AbortSignal.timeout(timeoutMs),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location || hop === 4) return response;
    const next = new URL(location, current).toString();
    await response.body?.cancel().catch(() => {});
    current = await assertSafePublicUrl(next);
  }
  throw new Error('Too many redirects');
}

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

async function fetchJsonSafe<T>(url: string, options: RequestInit = {}, timeoutMs = 7000): Promise<T | null> {
  try {
    const response = await fetch(url, {
      ...options,
      headers: { ...DEFAULT_HEADERS, ...(options.headers || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function stripHtmlTags(input?: string | null): string {
  if (!input) return '';
  return cheerio.load(input).text().replace(/\s+/g, ' ').trim();
}

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function inferMediaFormat(urlStr: string, contentType = ''): {
  kind: 'direct-hls' | 'direct-video' | 'direct-audio' | 'html' | 'other';
  format: string;
} {
  const lowerUrl = urlStr.split('?')[0].toLowerCase();
  const lowerType = contentType.toLowerCase();

  if (lowerUrl.endsWith('.m3u8') || lowerType.includes('mpegurl') || lowerType.includes('x-mpegurl')) {
    return { kind: 'direct-hls', format: 'HLS' };
  }
  if (lowerUrl.endsWith('.mpd') || lowerType.includes('dash+xml')) {
    return { kind: 'direct-hls', format: 'DASH' };
  }
  const videoExts = ['.mp4', '.webm', '.mkv', '.mov', '.m4v', '.ogv', '.avi', '.ts'];
  for (const ext of videoExts) {
    if (lowerUrl.endsWith(ext)) {
      return { kind: 'direct-video', format: ext.slice(1).toUpperCase() };
    }
  }
  if (lowerType.startsWith('video/')) {
    return { kind: 'direct-video', format: lowerType.split('/')[1]?.toUpperCase() || 'VIDEO' };
  }

  const audioExts = ['.mp3', '.flac', '.wav', '.ogg', '.aac', '.m4a', '.opus'];
  for (const ext of audioExts) {
    if (lowerUrl.endsWith(ext)) {
      return { kind: 'direct-audio', format: ext.slice(1).toUpperCase() };
    }
  }
  if (lowerType.startsWith('audio/')) {
    return { kind: 'direct-audio', format: lowerType.split('/')[1]?.toUpperCase() || 'AUDIO' };
  }
  if (lowerType.includes('text/html') || lowerType.includes('application/xhtml')) {
    return { kind: 'html', format: 'HTML' };
  }
  return { kind: 'other', format: 'FILE' };
}

function buildProxyUrls(rawUrl: string, kind: string) {
  const encoded = encodeURIComponent(rawUrl);
  if (kind === 'direct-hls') {
    return `/api/hls-proxy?url=${encoded}`;
  }
  return `/api/stream-proxy?url=${encoded}`;
}

// --- Upstream Keyless Source Fetchers ---

interface CinemetaMeta {
  id: string;
  imdb_id?: string;
  moviedb_id?: number | string;
  type: 'movie' | 'series';
  name: string;
  poster?: string;
  background?: string;
  releaseInfo?: string;
  year?: string;
  imdbRating?: string;
  description?: string;
  genres?: string[];
  runtime?: string;
  cast?: string[];
  director?: string[];
  trailers?: Array<{ source: string; type: string }>;
  videos?: Array<{
    id: string;
    title?: string;
    name?: string;
    season?: number;
    episode?: number;
    number?: number;
    overview?: string;
    released?: string;
    thumbnail?: string;
  }>;
}

function mapCinemetaItem(m: CinemetaMeta): MediaItem {
  const imdbId = m.imdb_id || (m.id?.startsWith('tt') ? m.id : undefined);
  const category: MediaCategory = m.type === 'series' ? 'series' : 'movie';
  return {
    id: imdbId || m.id,
    title: m.name,
    category,
    year: (m.year || m.releaseInfo || '').slice(0, 4) || undefined,
    rating: m.imdbRating ? String(m.imdbRating) : undefined,
    poster: m.poster || (imdbId ? `https://images.metahub.space/poster/medium/${imdbId}/img` : undefined),
    backdrop: m.background || (imdbId ? `https://images.metahub.space/background/medium/${imdbId}/img` : undefined),
    overview: m.description,
    genres: m.genres,
    runtime: m.runtime,
    imdbId,
    tmdbId: m.moviedb_id ? String(m.moviedb_id) : undefined,
    trailerYoutubeId: m.trailers?.[0]?.source,
    sourceName: 'Cinemeta',
  };
}

// Multi-tier keyless TMDB ID resolver (Cinemeta + AniZip + Wikidata SPARQL fallback)
async function resolveExternalIds(
  category: MediaCategory,
  imdbId?: string,
  anilistId?: number
): Promise<{ tmdbId?: string; imdbId?: string }> {
  const cacheKey = `ext-resolve:${category}:${imdbId || ''}:${anilistId || ''}`;
  const cached = getCached<{ tmdbId?: string; imdbId?: string }>(cacheKey);
  if (cached) return cached;

  let resolvedTmdb: string | undefined;
  let resolvedImdb = imdbId;

  if ((category === 'movie' || category === 'series') && imdbId) {
    const meta = await fetchJsonSafe<{ meta?: CinemetaMeta }>(
      `https://v3-cinemeta.strem.io/meta/${category}/${encodeURIComponent(imdbId)}.json`,
      {},
      3500
    );
    if (meta?.meta?.moviedb_id) {
      resolvedTmdb = String(meta.meta.moviedb_id);
    }

    // Tier 2 fallback: Wikidata SPARQL IMDb -> TMDB mapping
    if (!resolvedTmdb && /^tt\d+$/.test(imdbId)) {
      const prop = category === 'movie' ? 'P4947' : 'P4983';
      const sparql = `SELECT ?tmdb WHERE { ?item wdt:P345 "${imdbId}" ; wdt:${prop} ?tmdb . } LIMIT 1`;
      const wd = await fetchJsonSafe<{
        results?: { bindings?: Array<{ tmdb?: { value?: string } }> };
      }>(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
        { headers: { Accept: 'application/sparql-results+json' } },
        2800
      );
      const val = wd?.results?.bindings?.[0]?.tmdb?.value;
      if (val) resolvedTmdb = val;
    }
  } else if (category === 'anime' && anilistId) {
    const aniZip = await fetchJsonSafe<{
      mappings?: { imdb_id?: string; themoviedb_id?: number };
    }>(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {}, 3500);
    if (aniZip?.mappings?.themoviedb_id) {
      resolvedTmdb = String(aniZip.mappings.themoviedb_id);
    }
    if (aniZip?.mappings?.imdb_id) {
      resolvedImdb = aniZip.mappings.imdb_id;
    }
  }

  return setCached(cacheKey, { tmdbId: resolvedTmdb, imdbId: resolvedImdb }, 30 * 60 * 1000);
}

async function searchCinemeta(query: string, type: 'movie' | 'series'): Promise<MediaItem[]> {
  const url = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(query)}.json`;
  const data = await fetchJsonSafe<{ metas?: CinemetaMeta[] }>(url, {}, 6000);
  if (!data?.metas) return [];
  return data.metas.slice(0, 20).map(mapCinemetaItem);
}

interface ImdbSuggestionItem {
  id: string;
  l: string;
  q?: string;
  qid?: string;
  y?: number;
  s?: string;
  i?: { imageUrl?: string };
}

async function searchImdbSuggestions(query: string): Promise<MediaItem[]> {
  const cleaned = query.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const prefix = cleaned[0] || 'x';
  const url = `https://v3.sg.media-imdb.com/suggestion/${prefix}/${encodeURIComponent(query.trim())}.json`;
  const data = await fetchJsonSafe<{ d?: ImdbSuggestionItem[] }>(url, {}, 5000);
  if (!data?.d) return [];

  const results: MediaItem[] = [];
  for (const row of data.d) {
    if (!row.id || !row.id.startsWith('tt') || !row.l) continue;
    const qid = (row.qid || row.q || '').toLowerCase();
    if (qid.includes('game')) continue;
    const isSeries =
      qid.includes('tvseries') ||
      qid.includes('tvminiseries') ||
      qid.includes('tv series') ||
      qid.includes('tv mini');
    const poster = row.i?.imageUrl
      ? row.i.imageUrl.replace(/\._V1_.*\.jpg$/i, '._V1_SX500.jpg')
      : `https://images.metahub.space/poster/medium/${row.id}/img`;
    results.push({
      id: row.id,
      title: row.l,
      category: isSeries ? 'series' : 'movie',
      year: row.y ? String(row.y) : undefined,
      poster,
      backdrop: `https://images.metahub.space/background/medium/${row.id}/img`,
      overview: row.s ? `Featuring ${row.s}` : undefined,
      imdbId: row.id,
      sourceName: 'IMDb Index',
    });
  }
  return results;
}

interface TvMazeSearchRow {
  score: number;
  show: {
    id: number;
    name: string;
    genres?: string[];
    premiered?: string;
    rating?: { average?: number | null };
    image?: { medium?: string; original?: string };
    summary?: string;
    runtime?: number;
    externals?: { imdb?: string | null; thetvdb?: number | null };
  };
}

async function searchTvMaze(query: string): Promise<MediaItem[]> {
  const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`;
  const rows = await fetchJsonSafe<TvMazeSearchRow[]>(url, {}, 5500);
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 14).map((r) => {
    const s = r.show;
    const imdbId = s.externals?.imdb || undefined;
    return {
      id: imdbId || `tvmaze-${s.id}`,
      title: s.name,
      category: 'series',
      year: s.premiered ? s.premiered.slice(0, 4) : undefined,
      rating: s.rating?.average ? String(s.rating.average) : undefined,
      poster: s.image?.original || s.image?.medium,
      overview: stripHtmlTags(s.summary),
      genres: s.genres,
      runtime: s.runtime ? `${s.runtime} min` : undefined,
      imdbId,
      tvmazeId: s.id,
      sourceName: 'TVMaze',
    };
  });
}

interface AniListMedia {
  id: number;
  idMal?: number;
  title: { romaji?: string; english?: string; native?: string };
  format?: string;
  episodes?: number;
  duration?: number;
  seasonYear?: number;
  averageScore?: number;
  genres?: string[];
  description?: string;
  coverImage?: { extraLarge?: string; large?: string };
  bannerImage?: string;
  trailer?: { id?: string; site?: string };
}

function mapAniListItem(a: AniListMedia): MediaItem {
  const title = a.title.english || a.title.romaji || a.title.native || 'Untitled Anime';
  return {
    id: `ani-${a.id}`,
    title,
    originalTitle: a.title.romaji !== title ? a.title.romaji : a.title.native,
    category: 'anime',
    format: a.format,
    year: a.seasonYear ? String(a.seasonYear) : undefined,
    rating: a.averageScore ? (a.averageScore / 10).toFixed(1) : undefined,
    poster: a.coverImage?.extraLarge || a.coverImage?.large,
    backdrop: a.bannerImage || a.coverImage?.extraLarge,
    overview: stripHtmlTags(a.description),
    genres: a.genres,
    runtime: a.duration ? `${a.duration} min` : undefined,
    episodesCount: a.episodes || undefined,
    anilistId: a.id,
    malId: a.idMal || undefined,
    trailerYoutubeId: a.trailer?.site === 'youtube' ? a.trailer.id : undefined,
    sourceName: 'AniList',
  };
}

async function queryAniList(gql: string, variables: Record<string, unknown>): Promise<AniListMedia[]> {
  const data = await fetchJsonSafe<{ data?: { Page?: { media?: AniListMedia[] } } }>(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: gql, variables }),
    },
    6500
  );
  return data?.data?.Page?.media || [];
}

async function searchAnime(query: string): Promise<MediaItem[]> {
  const gql = `
    query ($search: String) {
      Page(page: 1, perPage: 18) {
        media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
          id
          idMal
          title { romaji english native }
          format
          episodes
          duration
          seasonYear
          averageScore
          genres
          description(asHtml: false)
          coverImage { extraLarge large }
          bannerImage
          trailer { id site }
        }
      }
    }
  `;
  const list = await queryAniList(gql, { search: query });
  if (list.length > 0) {
    return list.map(mapAniListItem);
  }

  interface JikanRow {
    mal_id: number;
    title: string;
    title_english?: string;
    type?: string;
    year?: number;
    score?: number;
    episodes?: number;
    synopsis?: string;
    genres?: Array<{ name: string }>;
    images?: { jpg?: { large_image_url?: string; image_url?: string } };
    trailer?: { youtube_id?: string };
  }
  const jikan = await fetchJsonSafe<{ data?: JikanRow[] }>(
    `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=15&sfw=true`,
    {},
    6000
  );
  return (jikan?.data || []).map((row) => ({
    id: `mal-${row.mal_id}`,
    title: row.title_english || row.title,
    originalTitle: row.title,
    category: 'anime' as const,
    format: row.type?.toUpperCase(),
    year: row.year ? String(row.year) : undefined,
    rating: row.score ? row.score.toFixed(1) : undefined,
    poster: row.images?.jpg?.large_image_url || row.images?.jpg?.image_url,
    overview: row.synopsis,
    genres: row.genres?.map((g) => g.name),
    episodesCount: row.episodes || undefined,
    malId: row.mal_id,
    trailerYoutubeId: row.trailer?.youtube_id,
    sourceName: 'Jikan MAL',
  }));
}

interface ArchiveDoc {
  identifier: string;
  title?: string;
  year?: string | number;
  description?: string | string[];
  mediatype?: string;
  downloads?: number;
  subject?: string | string[];
}

async function searchInternetArchive(query: string, limit = 8, titleOnly = false): Promise<MediaItem[]> {
  const q = titleOnly
    ? `title:(${query}) AND mediatype:(movies OR audio)`
    : `(${query}) AND mediatype:(movies OR audio)`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
    q
  )}&fl[]=identifier&fl[]=title&fl[]=year&fl[]=description&fl[]=mediatype&fl[]=downloads&fl[]=subject&sort[]=downloads+desc&rows=${limit}&page=1&output=json`;

  const data = await fetchJsonSafe<{ response?: { docs?: ArchiveDoc[] } }>(url, {}, 5500);
  const docs = data?.response?.docs || [];

  return docs
    .filter((d) => d.identifier && d.title)
    .map((d) => {
      const desc = Array.isArray(d.description) ? d.description.join(' ') : d.description;
      const genres = Array.isArray(d.subject)
        ? d.subject.slice(0, 3)
        : d.subject
        ? [d.subject]
        : ['Open Archive'];
      return {
        id: `archive-${d.identifier}`,
        title: String(d.title),
        category: 'file' as const,
        year: d.year ? String(d.year).slice(0, 4) : undefined,
        poster: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
        backdrop: `https://archive.org/services/img/${encodeURIComponent(d.identifier)}`,
        overview: stripHtmlTags(desc).slice(0, 320),
        genres,
        archiveId: d.identifier,
        sourceName: 'Internet Archive',
      };
    });
}

async function fetchArchiveDirectFiles(identifier: string): Promise<ArchiveFileItem[]> {
  const cacheKey = `archive-files:${identifier}`;
  const cached = getCached<ArchiveFileItem[]>(cacheKey);
  if (cached) return cached;

  const meta = await fetchJsonSafe<{
    server?: string;
    dir?: string;
    files?: Array<{ name: string; format?: string; size?: string }>;
  }>(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {}, 5500);
  if (!meta?.files) return [];

  const playable: ArchiveFileItem[] = [];
  for (const f of meta.files) {
    if (!f.name) continue;
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.thumbs/') || lower.includes('_thumbs')) continue;

    let kind: ArchiveFileItem['kind'] = 'other';
    if (/\.(mp4|webm|mkv|mov|m4v|ogv|m3u8)$/i.test(lower)) kind = 'video';
    else if (/\.(mp3|ogg|flac|wav|m4a|aac)$/i.test(lower)) kind = 'audio';
    else if (/\.(vtt|srt)$/i.test(lower)) kind = 'subtitle';
    else if (/\.(pdf|epub)$/i.test(lower)) kind = 'document';

    if (kind === 'other') continue;

    const encodedName = f.name
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    const directUrl = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedName}`;
    playable.push({
      name: f.name,
      format: f.format || path.extname(f.name).slice(1).toUpperCase(),
      sizeBytes: f.size ? Number(f.size) : undefined,
      url: directUrl,
      proxyUrl: buildProxyUrls(directUrl, kind === 'video' ? 'direct-video' : 'direct-audio'),
      kind,
    });
  }

  playable.sort((a, b) => {
    const score = (item: ArchiveFileItem) => {
      if (item.kind === 'video' && item.url.toLowerCase().endsWith('.mp4')) return 0;
      if (item.kind === 'video' && item.url.toLowerCase().endsWith('.webm')) return 1;
      if (item.kind === 'video') return 2;
      if (item.kind === 'audio') return 3;
      if (item.kind === 'subtitle') return 4;
      return 5;
    };
    return score(a) - score(b);
  });

  return setCached(cacheKey, playable.slice(0, 30), 15 * 60 * 1000);
}

function deduplicateMedia(items: MediaItem[]): MediaItem[] {
  const seen = new Map<string, MediaItem>();
  for (const item of items) {
    const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const key =
      item.imdbId && item.category !== 'anime'
        ? `${item.category}:${item.imdbId}`
        : item.anilistId
        ? `anime:ani:${item.anilistId}`
        : item.archiveId
        ? `file:${item.archiveId}`
        : `${item.category}:${normTitle}:${item.year || ''}`;

    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
    } else {
      seen.set(key, {
        ...existing,
        poster: existing.poster || item.poster,
        backdrop: existing.backdrop || item.backdrop,
        overview:
          existing.overview && existing.overview.length > (item.overview?.length || 0)
            ? existing.overview
            : item.overview || existing.overview,
        rating: existing.rating || item.rating,
        tmdbId: existing.tmdbId || item.tmdbId,
        tvmazeId: existing.tvmazeId || item.tvmazeId,
        format: existing.format || item.format,
        genres: existing.genres?.length ? existing.genres : item.genres,
        runtime: existing.runtime || item.runtime,
        trailerYoutubeId: existing.trailerYoutubeId || item.trailerYoutubeId,
      });
    }
  }
  return Array.from(seen.values());
}

function scoreTitleRelevance(title: string, originalTitle: string | undefined, query: string): number {
  const q = query.toLowerCase().trim();
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  const candidates = [title, originalTitle].filter(Boolean).map((s) => s!.toLowerCase().trim());

  let best = 0;
  for (const t of candidates) {
    if (t === q) best = Math.max(best, 120);
    else if (t.startsWith(q)) best = Math.max(best, 80);
    else if (tokens.length > 0 && tokens.every((tok) => t.includes(tok))) best = Math.max(best, 50);
    else if (t.includes(q)) best = Math.max(best, 35);
    else if (tokens.some((tok) => t.includes(tok))) best = Math.max(best, 15);
  }
  return best;
}

// --- Express App Setup ---
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '1mb', strict: true }));

// 1. Live Home Page Discovery Catalog
app.get('/api/discover', async (_req: Request, res: Response) => {
  try {
    const cached = getCached<Record<string, unknown>>('discover:home');
    if (cached) {
      return res.json(cached);
    }

    const animeTrendingGql = `
      query {
        Page(page: 1, perPage: 16) {
          media(type: ANIME, sort: TRENDING_DESC) {
            id
            idMal
            title { romaji english native }
            format
            episodes
            duration
            seasonYear
            averageScore
            genres
            description(asHtml: false)
            coverImage { extraLarge large }
            bannerImage
            trailer { id site }
          }
        }
      }
    `;

    const [moviesRaw, seriesRaw, animeRaw, archiveRaw] = await Promise.allSettled([
      fetchJsonSafe<{ metas?: CinemetaMeta[] }>('https://v3-cinemeta.strem.io/catalog/movie/top.json', {}, 6500),
      fetchJsonSafe<{ metas?: CinemetaMeta[] }>('https://v3-cinemeta.strem.io/catalog/series/top.json', {}, 6500),
      queryAniList(animeTrendingGql, {}),
      searchInternetArchive(
        '(Blender Foundation OR Sintel OR Big Buck Bunny OR Tears of Steel OR Night of the Living Dead OR Nosferatu)',
        12,
        false
      ),
    ]);

    const movies =
      moviesRaw.status === 'fulfilled' && moviesRaw.value?.metas
        ? moviesRaw.value.metas.slice(0, 18).map(mapCinemetaItem)
        : [];
    const series =
      seriesRaw.status === 'fulfilled' && seriesRaw.value?.metas
        ? seriesRaw.value.metas.slice(0, 18).map(mapCinemetaItem)
        : [];
    const anime = animeRaw.status === 'fulfilled' ? animeRaw.value.map(mapAniListItem) : [];
    const openFiles = archiveRaw.status === 'fulfilled' ? archiveRaw.value : [];

    const featured = [movies[0], anime[0], series[0], movies[1], anime[1]].filter(Boolean) as MediaItem[];

    const payload = { featured, movies, series, anime, openFiles };
    setCached('discover:home', payload, 10 * 60 * 1000);
    return res.json(payload);
  } catch {
    return res.status(500).json({ error: 'Failed to load discovery catalogs' });
  }
});

// 2. Priority-Ranked Universal Search (Movies & Anime -> TV Shows -> Open Files last)
app.get('/api/search', async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  const type = String(req.query.type || 'all').toLowerCase();

  if (!q || q.length < 2) {
    return res.json({ query: q, results: [], counts: { all: 0, movie: 0, anime: 0, series: 0, file: 0 } });
  }

  const cacheKey = `search:v2:${type}:${q.toLowerCase()}`;
  const cached = getCached<Record<string, unknown>>(cacheKey);
  if (cached) {
    return res.json(cached);
  }

  try {
    const tasks: Array<Promise<MediaItem[]>> = [];

    if (type === 'all' || type === 'movie') {
      tasks.push(searchCinemeta(q, 'movie'));
      tasks.push(searchImdbSuggestions(q).then((items) => items.filter((i) => i.category === 'movie')));
    }
    if (type === 'all' || type === 'anime') {
      tasks.push(searchAnime(q));
    }
    if (type === 'all' || type === 'series') {
      tasks.push(searchCinemeta(q, 'series'));
      tasks.push(searchTvMaze(q));
      tasks.push(searchImdbSuggestions(q).then((items) => items.filter((i) => i.category === 'series')));
    }
    if (type === 'all' || type === 'file') {
      tasks.push(searchInternetArchive(q, type === 'file' ? 14 : 6, true));
    }

    const settled = await Promise.allSettled(tasks);
    const merged: MediaItem[] = [];
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        merged.push(...s.value);
      }
    }

    let deduped = deduplicateMedia(merged);

    // Filter out noisy open-file matches when searching 'all' unless title actually relates to query
    const qTokens = q.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    deduped = deduped.filter((item) => {
      if (item.category === 'file' && type === 'all') {
        const t = item.title.toLowerCase();
        return qTokens.some((tok) => t.includes(tok));
      }
      return true;
    });

    // Strict Category Tier Priority: Movies & Anime (3) -> TV Shows (2) -> Open Files (0, ALWAYS last)
    const categoryTier = (cat: MediaCategory): number => {
      if (cat === 'movie' || cat === 'anime') return 3;
      if (cat === 'series') return 2;
      return 0;
    };

    deduped.sort((a, b) => {
      // 1. Category tier always keeps Open Files last
      const tierDiff = categoryTier(b.category) - categoryTier(a.category);
      if (tierDiff !== 0) return tierDiff;

      // 2. Title relevance within top tiers
      const aRel = scoreTitleRelevance(a.title, a.originalTitle, q);
      const bRel = scoreTitleRelevance(b.title, b.originalTitle, q);
      if (bRel !== aRel) return bRel - aRel;

      // 3. Poster & rating tie-breakers
      const aPoster = a.poster ? 1 : 0;
      const bPoster = b.poster ? 1 : 0;
      if (bPoster !== aPoster) return bPoster - aPoster;

      const aScore = a.rating ? parseFloat(a.rating) : 0;
      const bScore = b.rating ? parseFloat(b.rating) : 0;
      return bScore - aScore;
    });

    const filtered = type === 'all' ? deduped : deduped.filter((item) => item.category === type);
    const counts = {
      all: deduped.length,
      movie: deduped.filter((i) => i.category === 'movie').length,
      anime: deduped.filter((i) => i.category === 'anime').length,
      series: deduped.filter((i) => i.category === 'series').length,
      file: deduped.filter((i) => i.category === 'file').length,
    };

    const payload = { query: q, results: filtered, counts };
    setCached(cacheKey, payload, 5 * 60 * 1000);
    return res.json(payload);
  } catch {
    return res.status(500).json({ error: 'Search aggregation failed' });
  }
});

// 3. Full Details, Seasons, Episodes & Archive Files Resolver
app.get('/api/details', async (req: Request, res: Response) => {
  const category = String(req.query.category || 'movie') as MediaCategory;
  const imdbId = req.query.imdbId ? String(req.query.imdbId) : undefined;
  const anilistId = req.query.anilistId ? Number(req.query.anilistId) : undefined;
  const malId = req.query.malId ? Number(req.query.malId) : undefined;
  const tvmazeId = req.query.tvmazeId ? Number(req.query.tvmazeId) : undefined;
  const archiveId = req.query.archiveId ? String(req.query.archiveId) : undefined;
  const title = req.query.title ? String(req.query.title) : 'Media Item';

  const cacheKey = `details:v2:${category}:${imdbId || ''}:${anilistId || ''}:${malId || ''}:${tvmazeId || ''}:${archiveId || ''}`;
  const cached = getCached<Record<string, unknown>>(cacheKey);
  if (cached) {
    return res.json(cached);
  }

  try {
    const episodesBySeason: Record<number, EpisodeItem[]> = {};
    let item: MediaItem = {
      id: imdbId || archiveId || `ani-${anilistId}` || slugifyTitle(title),
      title,
      category,
      imdbId,
      anilistId,
      malId,
      tvmazeId,
      archiveId,
      sourceName: 'Zonic Play',
    };
    let archiveFiles: ArchiveFileItem[] | undefined;
    let cast: string[] | undefined;
    let director: string | undefined;

    if ((category === 'movie' || category === 'series') && imdbId) {
      const metaResp = await fetchJsonSafe<{ meta?: CinemetaMeta }>(
        `https://v3-cinemeta.strem.io/meta/${category}/${encodeURIComponent(imdbId)}.json`,
        {},
        6000
      );
      if (metaResp?.meta) {
        const m = metaResp.meta;
        item = { ...item, ...mapCinemetaItem(m) };
        cast = m.cast;
        director = m.director?.[0];

        if (category === 'series' && Array.isArray(m.videos)) {
          for (const v of m.videos) {
            const season = typeof v.season === 'number' ? v.season : 1;
            const epNum = typeof v.episode === 'number' ? v.episode : v.number || 1;
            if (season === 0) continue;
            if (!episodesBySeason[season]) episodesBySeason[season] = [];
            episodesBySeason[season].push({
              id: v.id || `${season}-${epNum}`,
              season,
              episode: epNum,
              title: v.title || v.name || `Episode ${epNum}`,
              overview: v.overview,
              airDate: v.released ? v.released.slice(0, 10) : undefined,
              thumbnail: v.thumbnail,
            });
          }
        }
      }
    }

    if (category === 'series' && Object.keys(episodesBySeason).length === 0) {
      let resolvedTvMazeId = tvmazeId;
      if (!resolvedTvMazeId && imdbId) {
        const lookup = await fetchJsonSafe<{ id: number }>(
          `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`,
          {},
          5000
        );
        resolvedTvMazeId = lookup?.id;
      }
      if (resolvedTvMazeId) {
        const tvShow = await fetchJsonSafe<{
          id: number;
          name: string;
          summary?: string;
          genres?: string[];
          image?: { original?: string; medium?: string };
          externals?: { imdb?: string };
          _embedded?: {
            episodes?: Array<{
              id: number;
              season: number;
              number: number;
              name: string;
              airdate?: string;
              runtime?: number;
              summary?: string;
              image?: { medium?: string; original?: string };
            }>;
          };
        }>(`https://api.tvmaze.com/shows/${resolvedTvMazeId}?embed=episodes`, {}, 6000);

        if (tvShow) {
          item.tvmazeId = tvShow.id;
          item.imdbId = item.imdbId || tvShow.externals?.imdb;
          item.overview = item.overview || stripHtmlTags(tvShow.summary);
          item.poster = item.poster || tvShow.image?.original || tvShow.image?.medium;
          for (const ep of tvShow._embedded?.episodes || []) {
            if (!episodesBySeason[ep.season]) episodesBySeason[ep.season] = [];
            episodesBySeason[ep.season].push({
              id: String(ep.id),
              season: ep.season,
              episode: ep.number,
              title: ep.name || `Episode ${ep.number}`,
              overview: stripHtmlTags(ep.summary),
              airDate: ep.airdate,
              thumbnail: ep.image?.original || ep.image?.medium,
              runtime: ep.runtime ? `${ep.runtime} min` : undefined,
            });
          }
        }
      }
    }

    if (category === 'anime') {
      let totalEps = 12;
      if (anilistId) {
        const gql = `
          query ($id: Int) {
            Media(id: $id, type: ANIME) {
              id
              idMal
              title { romaji english native }
              format
              episodes
              duration
              seasonYear
              averageScore
              genres
              description(asHtml: false)
              coverImage { extraLarge large }
              bannerImage
              trailer { id site }
              nextAiringEpisode { episode }
            }
          }
        `;
        const aniResp = await fetchJsonSafe<{
          data?: { Media?: AniListMedia & { nextAiringEpisode?: { episode: number } } };
        }>(
          'https://graphql.anilist.co',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: gql, variables: { id: anilistId } }),
          },
          6000
        );
        if (aniResp?.data?.Media) {
          const media = aniResp.data.Media;
          item = { ...item, ...mapAniListItem(media) };
          if (media.episodes) {
            totalEps = media.episodes;
          } else if (media.nextAiringEpisode?.episode) {
            totalEps = Math.max(1, media.nextAiringEpisode.episode - 1);
          }
        }
      }

      const aniZipUrl = anilistId
        ? `https://api.ani.zip/mappings?anilist_id=${anilistId}`
        : malId
        ? `https://api.ani.zip/mappings?mal_id=${malId}`
        : null;
      const aniZip = aniZipUrl
        ? await fetchJsonSafe<{
            mappings?: { imdb_id?: string; themoviedb_id?: number };
            episodes?: Record<
              string,
              {
                episode?: string;
                episodeNumber?: number;
                title?: { en?: string; 'x-jat'?: string };
                overview?: string;
                airDate?: string;
                image?: string;
                runtime?: number;
              }
            >;
          }>(aniZipUrl, {}, 5000)
        : null;

      if (aniZip?.mappings?.imdb_id) item.imdbId = aniZip.mappings.imdb_id;
      if (aniZip?.mappings?.themoviedb_id) item.tmdbId = String(aniZip.mappings.themoviedb_id);

      const epList: EpisodeItem[] = [];
      const seenEpNums = new Set<number>();
      if (aniZip?.episodes) {
        for (const [key, ep] of Object.entries(aniZip.episodes)) {
          // Only map regular numbered episodes; skip specials like S1/S2 that share episodeNumber
          if (!/^\d+$/.test(key)) continue;
          const num = ep.episodeNumber || Number(key);
          if (!Number.isFinite(num) || num <= 0 || seenEpNums.has(num)) continue;
          seenEpNums.add(num);
          epList.push({
            id: `ep-${num}`,
            season: 1,
            episode: num,
            title: ep.title?.en || ep.title?.['x-jat'] || `Episode ${num}`,
            overview: ep.overview,
            airDate: ep.airDate,
            thumbnail: ep.image,
            runtime: ep.runtime ? `${ep.runtime} min` : item.runtime,
          });
        }
      }

      if (epList.length === 0 && (item.malId || malId)) {
        const resolvedMal = item.malId || malId;
        const jikanEps = await fetchJsonSafe<{
          data?: Array<{ mal_id: number; title?: string; aired?: string; filler?: boolean }>;
        }>(`https://api.jikan.moe/v4/anime/${resolvedMal}/episodes`, {}, 5000);
        if (jikanEps?.data?.length) {
          for (const ep of jikanEps.data) {
            if (seenEpNums.has(ep.mal_id)) continue;
            seenEpNums.add(ep.mal_id);
            epList.push({
              id: `mal-ep-${ep.mal_id}`,
              season: 1,
              episode: ep.mal_id,
              title: ep.title || `Episode ${ep.mal_id}`,
              airDate: ep.aired ? ep.aired.slice(0, 10) : undefined,
              isFiller: ep.filler,
            });
          }
        }
      }

      if (epList.length === 0) {
        const count = Math.min(Math.max(totalEps, 1), 150);
        for (let i = 1; i <= count; i++) {
          epList.push({
            id: `ep-${i}`,
            season: 1,
            episode: i,
            title: `Episode ${i}`,
          });
        }
      }

      epList.sort((a, b) => a.episode - b.episode);
      episodesBySeason[1] = epList;
    }

    if (category === 'file' && archiveId) {
      archiveFiles = await fetchArchiveDirectFiles(archiveId);
      const bestVideo = archiveFiles.find((f) => f.kind === 'video') || archiveFiles.find((f) => f.kind === 'audio');
      if (bestVideo) {
        item.directStreamUrl = bestVideo.url;
        item.directFormat = bestVideo.format;
      }
    }

    for (const s of Object.keys(episodesBySeason)) {
      const seasonNum = Number(s);
      const uniqueMap = new Map<number, EpisodeItem>();
      for (const ep of episodesBySeason[seasonNum]) {
        if (!uniqueMap.has(ep.episode)) {
          uniqueMap.set(ep.episode, ep);
        }
      }
      episodesBySeason[seasonNum] = Array.from(uniqueMap.values()).sort((a, b) => a.episode - b.episode);
    }

    const seasons = Object.keys(episodesBySeason)
      .map(Number)
      .sort((a, b) => a - b);

    const payload = { item, seasons, episodesBySeason, archiveFiles, cast, director };
    setCached(cacheKey, payload, 15 * 60 * 1000);
    return res.json(payload);
  } catch {
    return res.status(500).json({ error: 'Failed to load media details' });
  }
});

// 4. Multi-Source Verified Mirror & Direct Stream Resolver
app.get('/api/sources', async (req: Request, res: Response) => {
  const category = String(req.query.category || 'movie') as MediaCategory;
  const title = String(req.query.title || '').trim();
  const format = req.query.format ? String(req.query.format).toUpperCase() : '';
  const initialImdbId = req.query.imdbId ? String(req.query.imdbId).trim() : '';
  const initialTmdbId = req.query.tmdbId ? String(req.query.tmdbId).trim() : '';
  const anilistId = req.query.anilistId ? String(req.query.anilistId).trim() : '';
  const malId = req.query.malId ? String(req.query.malId).trim() : '';
  const archiveId = req.query.archiveId ? String(req.query.archiveId).trim() : '';
  const trailerYoutubeId = req.query.trailerYoutubeId ? String(req.query.trailerYoutubeId).trim() : '';
  const season = Number(req.query.season || 1);
  const episode = Number(req.query.episode || 1);

  const cacheKey = `sources:v2:${category}:${format}:${initialImdbId}:${initialTmdbId}:${anilistId}:${archiveId}:${season}:${episode}`;
  const cached = getCached<{ sources: PlayableSource[] }>(cacheKey);
  if (cached) {
    return res.json(cached);
  }

  const sources: PlayableSource[] = [];

  try {
    let tmdbId = initialTmdbId;
    let imdbId = initialImdbId;
    if (!tmdbId && (imdbId || anilistId)) {
      const resolved = await resolveExternalIds(
        category,
        imdbId || undefined,
        anilistId ? Number(anilistId) : undefined
      );
      if (resolved.tmdbId) tmdbId = resolved.tmdbId;
      if (!imdbId && resolved.imdbId) imdbId = resolved.imdbId;
    }

    // A. Open Archive Direct Files
    if (category === 'file' && archiveId) {
      const files = await fetchArchiveDirectFiles(archiveId);
      files
        .filter((f) => f.kind === 'video' || f.kind === 'audio')
        .slice(0, 8)
        .forEach((f, idx) => {
          sources.push({
            id: `archive-file-${idx}`,
            label: `${f.name.split('/').pop()} (${f.format})`,
            provider: 'Direct CDN',
            type: f.kind === 'audio' ? 'direct-audio' : 'direct-video',
            url: f.url,
            proxyUrl: f.proxyUrl,
            format: f.format,
            quality: 'Direct Stream',
            reachable: true,
            latencyMs: 35,
          });
        });

      sources.push({
        id: 'archive-embed',
        label: 'Archive Player',
        provider: 'Internet Archive',
        type: 'iframe',
        url: `https://archive.org/embed/${encodeURIComponent(archiveId)}`,
        quality: 'Adaptive',
        reachable: true,
      });
    }

    // B. Movies & TV Series
    if (category === 'movie') {
      sources.push(...buildMovieMirrors(tmdbId, imdbId));
      if (title) {
        const archiveMatches = await searchInternetArchive(`"${title}"`, 2, true).catch(() => []);
        if (archiveMatches[0]?.archiveId) {
          const files = await fetchArchiveDirectFiles(archiveMatches[0].archiveId).catch(() => []);
          const mp4 = files.find((f) => f.kind === 'video');
          if (mp4) {
            sources.unshift({
              id: `archive-match-${archiveMatches[0].archiveId}`,
              label: `Direct MP4 Stream (${mp4.format})`,
              provider: 'Direct CDN',
              type: 'direct-video',
              url: mp4.url,
              proxyUrl: mp4.proxyUrl,
              format: mp4.format,
              quality: 'Direct Stream',
              reachable: true,
              latencyMs: 40,
            });
          }
        }
      }
    } else if (category === 'series') {
      sources.push(...buildTvMirrors(tmdbId, imdbId, season, episode));
    }

    // C. Anime (Sub, Dub, and Movie/Series Cross-Mirrors)
    if (category === 'anime') {
      if (anilistId) {
        sources.push(
          {
            id: 'vidnest-ani-sub',
            label: 'VidNest Anime (Sub)',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/anime/${encodeURIComponent(anilistId)}/${episode}/sub`,
            language: 'Sub',
            quality: '1080p · Fast',
          },
          {
            id: 'vidlink-ani-sub',
            label: 'VidLink Anime (Sub)',
            provider: 'VidLink',
            type: 'iframe',
            url: `https://vidlink.pro/anime/${encodeURIComponent(anilistId)}/${episode}/sub?autoplay=true`,
            language: 'Sub',
            quality: '1080p · Fast',
          },
          {
            id: 'vidnest-ani-dub',
            label: 'VidNest Anime (Dub)',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/anime/${encodeURIComponent(anilistId)}/${episode}/dub`,
            language: 'Dub',
            quality: '1080p · Fast',
          },
          {
            id: 'vidlink-ani-dub',
            label: 'VidLink Anime (Dub)',
            provider: 'VidLink',
            type: 'iframe',
            url: `https://vidlink.pro/anime/${encodeURIComponent(anilistId)}/${episode}/dub?autoplay=true`,
            language: 'Dub',
            quality: '1080p · Fast',
          }
        );
      } else if (malId) {
        sources.push(
          {
            id: 'vidnest-mal-sub',
            label: 'VidNest Anime (Sub)',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/anime/${encodeURIComponent(malId)}/${episode}/sub`,
            language: 'Sub',
            quality: 'HD',
          },
          {
            id: 'vidnest-mal-dub',
            label: 'VidNest Anime (Dub)',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/anime/${encodeURIComponent(malId)}/${episode}/dub`,
            language: 'Dub',
            quality: 'HD',
          }
        );
      }

      // Cross-resolve Anime Movies or Episodic Anime via TMDB/IMDb mirrors
      if (format === 'MOVIE') {
        sources.push(...buildMovieMirrors(tmdbId, imdbId, 'ani-movie-'));
      } else if (tmdbId || imdbId) {
        sources.push(...buildTvMirrors(tmdbId, imdbId, season, episode, 'ani-tv-'));
      }
    }

    // D. Official Trailer fallback
    if (trailerYoutubeId) {
      sources.push({
        id: 'official-trailer',
        label: 'Official Trailer',
        provider: 'YouTube',
        type: 'youtube',
        url: `https://www.youtube.com/embed/${encodeURIComponent(trailerYoutubeId)}?autoplay=1&rel=0`,
        quality: '1080p',
        reachable: true,
        latencyMs: 180,
      });
    }

    // Parallel health & sandbox-free verification
    await Promise.all(
      sources.map(async (src) => {
        if (src.reachable !== undefined) return;
        const probe = await probeEmbedHealth(src.url, 2200);
        src.reachable = probe.reachable;
        src.latencyMs = probe.latencyMs;
      })
    );

    // Mirror ranking/filtering lives in its own module; ranking semantics are unchanged.
    const finalSources = rankMirrorSources(sources);

    const result = { sources: finalSources };
    setCached(cacheKey, result, 10 * 60 * 1000);
    return res.json(result);
  } catch {
    return res.status(500).json({ error: 'Failed to resolve playable sources' });
  }
});

// 5. Deep Universal Web Page, Open Directory & Stream URL Scraper
app.post('/api/scrape-media', async (req: Request, res: Response) => {
  const rawUrl = String(req.body?.url || '').trim();
  if (!rawUrl) {
    return res.status(400).json({ error: 'Please provide a valid http:// or https:// media or webpage URL.' });
  }

  try {
    const parsedUrl = await assertSafePublicUrl(rawUrl);

    const extCheck = inferMediaFormat(parsedUrl.toString());
    if (extCheck.kind === 'direct-hls' || extCheck.kind === 'direct-video' || extCheck.kind === 'direct-audio') {
      return res.json({
        pageUrl: parsedUrl.toString(),
        pageTitle: (() => { try { return decodeURIComponent(path.basename(parsedUrl.pathname) || parsedUrl.hostname); } catch { return parsedUrl.hostname; } })(),
        streams: [
          {
            id: 'direct-target',
            label: `Direct ${extCheck.format} Stream`,
            provider: parsedUrl.hostname,
            type: extCheck.kind,
            url: parsedUrl.toString(),
            proxyUrl: buildProxyUrls(parsedUrl.toString(), extCheck.kind),
            format: extCheck.format,
            quality: 'Original',
            reachable: true,
          },
        ],
      });
    }

    const response = await fetchPublicUrl(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        ...DEFAULT_HEADERS,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      return res.status(422).json({ error: `Target returned HTTP ${response.status}` });
    }

    const contentType = response.headers.get('content-type') || '';
    const ctCheck = inferMediaFormat(parsedUrl.toString(), contentType);

    if (ctCheck.kind === 'direct-hls' || ctCheck.kind === 'direct-video' || ctCheck.kind === 'direct-audio') {
      return res.json({
        pageUrl: parsedUrl.toString(),
        pageTitle: (() => { try { return decodeURIComponent(path.basename(parsedUrl.pathname) || parsedUrl.hostname); } catch { return parsedUrl.hostname; } })(),
        streams: [
          {
            id: 'direct-ct-target',
            label: `Direct ${ctCheck.format} Stream`,
            provider: parsedUrl.hostname,
            type: ctCheck.kind,
            url: parsedUrl.toString(),
            proxyUrl: buildProxyUrls(parsedUrl.toString(), ctCheck.kind),
            format: ctCheck.format,
            quality: 'Original',
            reachable: true,
          },
        ],
      });
    }

    const rawText = (await response.text()).slice(0, 2_500_000);
    const $ = cheerio.load(rawText);
    const pageTitle = $('title').first().text().trim() || parsedUrl.hostname;

    const discovered = new Map<string, PlayableSource>();

    const addStream = (candidateUrl: string, hintLabel: string, forceIframe = false) => {
      try {
        const resolved = new URL(candidateUrl.replace(/\\\//g, '/'), parsedUrl).toString();
        if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) return;
        if (discovered.has(resolved)) return;

        if (forceIframe) {
          discovered.set(resolved, {
            id: `scraped-iframe-${discovered.size}`,
            label: hintLabel || `Embedded Player (${new URL(resolved).hostname})`,
            provider: new URL(resolved).hostname,
            type: 'iframe',
            url: resolved,
            quality: 'Embed',
            reachable: true,
          });
          return;
        }

        const fmt = inferMediaFormat(resolved);
        if (fmt.kind === 'direct-hls' || fmt.kind === 'direct-video' || fmt.kind === 'direct-audio') {
          const filename = decodeURIComponent(path.basename(new URL(resolved).pathname)) || fmt.format;
          discovered.set(resolved, {
            id: `scraped-media-${discovered.size}`,
            label: hintLabel ? `${hintLabel} · ${filename}` : filename,
            provider: new URL(resolved).hostname,
            type: fmt.kind,
            url: resolved,
            proxyUrl: buildProxyUrls(resolved, fmt.kind),
            format: fmt.format,
            quality: 'Extracted Stream',
            reachable: true,
          });
        }
      } catch {
        // ignore invalid URLs
      }
    };

    $('video, audio, source').each((_i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-file');
      if (src) addStream(src, 'HTML5 Media');
    });

    $(
      'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player:stream"]'
    ).each((_i, el) => {
      const content = $(el).attr('content');
      if (content) addStream(content, 'OpenGraph Stream');
    });

    $('script[type="application/ld+json"]').each((_i, el) => {
      try {
        const json = JSON.parse($(el).text());
        const objects = Array.isArray(json) ? json : [json];
        for (const obj of objects) {
          if (obj?.contentUrl) addStream(String(obj.contentUrl), obj.name || 'Structured Video');
          if (obj?.embedUrl) addStream(String(obj.embedUrl), obj.name || 'Structured Embed', true);
        }
      } catch {
        // ignore malformed JSON-LD
      }
    });

    $('a[href]').each((_i, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim();
      if (!href) return;
      if (/\.(mp4|m3u8|mpd|webm|mkv|mov|mp3|flac|wav|ogg|aac)(\?|$)/i.test(href)) {
        addStream(href, text || 'Directory File');
      }
    });

    const normalizedText = rawText.replace(/\\\//g, '/');
    const regexMatches =
      normalizedText.match(/https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4|webm|mpd|mp3|ogg)(?:\?[^\s"'<>\\]*)?/gi) || [];
    for (const m of regexMatches.slice(0, 35)) {
      addStream(m, 'Extracted Script Stream');
    }

    const playerFileRegex = /["']?(?:file|source|streamUrl|videoUrl)["']?\s*[:=]\s*["'](https?:\/\/[^"']+)["']/gi;
    let match: RegExpExecArray | null;
    while ((match = playerFileRegex.exec(normalizedText)) !== null) {
      addStream(match[1], 'Player Config Stream');
    }

    $('iframe[src], iframe[data-src]').each((_i, el) => {
      const src = $(el).attr('src') || $(el).attr('data-src');
      if (src && !src.includes('googletagmanager') && !src.includes('doubleclick')) {
        addStream(src, $(el).attr('title') || 'Page Iframe Player', true);
      }
    });

    return res.json({
      pageUrl: parsedUrl.toString(),
      pageTitle,
      streams: Array.from(discovered.values()),
    });
  } catch (err) {
    return res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to scrape target URL',
    });
  }
});

// 6. Fast Range-Supporting Media Stream Proxy
app.get('/api/stream-proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  try {
    const targetUrl = await assertSafePublicUrl(rawUrl);
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_HEADERS['User-Agent'],
      Accept: '*/*',
    };
    if (req.headers.range) {
      headers['Range'] = req.headers.range;
    }

    const upstream = await fetchPublicUrl(targetUrl.toString(), {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
    }, 25000);

    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).end();
    }

    const forwardHeaders: Record<string, string> = {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
    };

    const passthroughKeys = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
    for (const k of passthroughKeys) {
      const val = upstream.headers.get(k);
      if (val) forwardHeaders[k] = val;
    }
    if (!forwardHeaders['accept-ranges']) {
      forwardHeaders['accept-ranges'] = 'bytes';
    }

    res.writeHead(upstream.status, forwardHeaders);
    if (!upstream.body) {
      return res.end();
    }

    const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    res.on('close', () => {
      if (!res.writableEnded) nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch {
    if (!res.headersSent) {
      return res.status(502).json({ error: 'Upstream stream error' });
    }
  }
});

// 7. HLS Manifest (.m3u8) Rewriting Proxy
app.get('/api/hls-proxy', async (req: Request, res: Response) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) {
    return res.status(400).json({ error: 'Missing url parameter' });
  }

  try {
    const targetUrl = await assertSafePublicUrl(rawUrl);
    const upstream = await fetchPublicUrl(targetUrl.toString(), {
      headers: { 'User-Agent': DEFAULT_HEADERS['User-Agent'], Accept: '*/*' },
    }, 10000);
    if (!upstream.ok) {
      return res.status(upstream.status).end();
    }

    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist =
      targetUrl.pathname.toLowerCase().endsWith('.m3u8') ||
      contentType.toLowerCase().includes('mpegurl');

    if (!isPlaylist) {
      res.writeHead(upstream.status, {
        'Content-Type': contentType || 'video/MP2T',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=3600',
      });
      if (!upstream.body) return res.end();
      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream);
      res.on('close', () => {
        if (!res.writableEnded) nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      return nodeStream.pipe(res);
    }

    const text = (await upstream.text()).slice(0, 2_000_000);
    const rewritten = text
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
            try {
              const abs = new URL(uri, targetUrl).toString();
              const endpoint = abs.toLowerCase().includes('.m3u8') ? '/api/hls-proxy' : '/api/stream-proxy';
              return `URI="${endpoint}?url=${encodeURIComponent(abs)}"`;
            } catch {
              return `URI="${uri}"`;
            }
          });
        }
        try {
          const abs = new URL(trimmed, targetUrl).toString();
          const endpoint = abs.toLowerCase().includes('.m3u8') ? '/api/hls-proxy' : '/api/stream-proxy';
          return `${endpoint}?url=${encodeURIComponent(abs)}`;
        } catch {
          return line;
        }
      })
      .join('\n');

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.send(rewritten);
  } catch {
    return res.status(502).json({ error: 'HLS playlist proxy failed' });
  }
});

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const distDir = path.resolve(__dirname, 'dist');

  if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir, {
      etag: true,
      lastModified: true,
      maxAge: '1y',
      immutable: true,
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zonic Play server listening on http://0.0.0.0:${PORT}`);
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
}

startServer().catch((error) => {
  console.error('Zonic Play failed to start:', error);
  process.exitCode = 1;
});
