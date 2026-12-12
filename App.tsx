import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bookmark,
  ChevronRight,
  Film,
  Play,
  Search,
  X,
} from 'lucide-react';
import type {
  DiscoverPayload,
  MediaCategory,
  MediaItem,
  WatchHistoryEntry,
} from './types/media';
import { MediaCard } from './components/MediaCard';
import { TheaterWorkspace } from './components/TheaterWorkspace';
import { UniversalFileDeck } from './components/UniversalFileDeck';
import { WatchlistDrawer } from './components/WatchlistDrawer';

type FilterTab = 'all' | MediaCategory;

const WATCHLIST_STORAGE_KEY = 'zonicplay_watchlist_v1';
const HISTORY_STORAGE_KEY = 'zonicplay_history_v1';

// Top Priority: Movies & Anime -> TV Shows -> Open Files (strictly last)
const TAB_LABELS: Array<{ key: FilterTab; label: string }> = [
  { key: 'all', label: 'All Results' },
  { key: 'movie', label: 'Movies' },
  { key: 'anime', label: 'Anime' },
  { key: 'series', label: 'TV Shows' },
  { key: 'file', label: 'Open Files' },
];

export default function App() {
  const [discover, setDiscover] = useState<DiscoverPayload | null>(null);
  const [loadingDiscover, setLoadingDiscover] = useState(true);
  const [featuredIndex, setFeaturedIndex] = useState(0);

  // Search state
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<FilterTab>('all');
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [searchCounts, setSearchCounts] = useState<Record<FilterTab, number>>({
    all: 0,
    movie: 0,
    anime: 0,
    series: 0,
    file: 0,
  });
  const [searching, setSearching] = useState(false);

  // Active section filter when browsing home without query
  const [homeFocus, setHomeFocus] = useState<'discover' | MediaCategory>('discover');

  // Active player theater state
  const [selectedMedia, setSelectedMedia] = useState<{
    item: MediaItem;
    season?: number;
    episode?: number;
  } | null>(null);

  // Library drawer & persistence
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [watchlist, setWatchlist] = useState<MediaItem[]>(() => {
    try {
      const raw =
        localStorage.getItem(WATCHLIST_STORAGE_KEY) ||
        localStorage.getItem('kinogrid_watchlist_v1');
      return raw ? (JSON.parse(raw) as MediaItem[]) : [];
    } catch {
      return [];
    }
  });
  const [history, setHistory] = useState<WatchHistoryEntry[]>(() => {
    try {
      const raw =
        localStorage.getItem(HISTORY_STORAGE_KEY) ||
        localStorage.getItem('kinogrid_history_v1');
      return raw ? (JSON.parse(raw) as WatchHistoryEntry[]) : [];
    } catch {
      return [];
    }
  });

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      // ignore storage quota errors
    }
  }, [watchlist]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // ignore storage quota errors
    }
  }, [history]);

  // Initial Home Page Live Catalog Load
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoadingDiscover(true);
    fetch('/api/discover', { signal: controller.signal })
      .then((r) => { if (!r.ok) throw new Error(`Discovery failed (${r.status})`); return r.json(); })
      .then((data: DiscoverPayload) => {
        if (!cancelled) setDiscover(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDiscover(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  // Rotate featured hero smoothly
  useEffect(() => {
    if (!discover?.featured?.length) return;
    const id = window.setInterval(() => {
      setFeaturedIndex((idx) => (idx + 1) % discover.featured.length);
    }, 9000);
    return () => window.clearInterval(id);
  }, [discover?.featured?.length]);

  // Execute live multi-source search whenever activeQuery changes
  useEffect(() => {
    const q = activeQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setSearching(true);

    fetch(`/api/search?q=${encodeURIComponent(q)}&type=all`, { signal: controller.signal })
      .then((r) => { if (!r.ok) throw new Error(`Search failed (${r.status})`); return r.json(); })
      .then((data: { results?: MediaItem[]; counts?: Record<FilterTab, number> }) => {
        if (cancelled) return;
        setSearchResults(data.results || []);
        if (data.counts) setSearchCounts(data.counts);
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeQuery]);

  // Debounced search as user types
  useEffect(() => {
    const trimmed = queryInput.trim();
    if (!trimmed) {
      setActiveQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      if (trimmed.length >= 2) {
        setActiveQuery(trimmed);
      }
    }, 340);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (queryInput.trim().length >= 2) {
      setActiveQuery(queryInput.trim());
    }
  };

  const clearSearch = () => {
    setQueryInput('');
    setActiveQuery('');
    setSearchResults([]);
    setSearchFilter('all');
  };

  const filteredSearchResults = useMemo(() => {
    if (searchFilter === 'all') return searchResults;
    return searchResults.filter((r) => r.category === searchFilter);
  }, [searchResults, searchFilter]);

  const toggleWatchlist = (item: MediaItem) => {
    setWatchlist((prev) => {
      const exists = prev.some((w) => w.id === item.id);
      if (exists) return prev.filter((w) => w.id !== item.id);
      return [item, ...prev].slice(0, 60);
    });
  };

  const recordHistory = (
    item: MediaItem,
    season?: number,
    episode?: number,
    episodeTitle?: string,
    sourceId?: string
  ) => {
    setHistory((prev) => {
      const next: WatchHistoryEntry = {
        item,
        season,
        episode,
        episodeTitle,
        sourceId,
        updatedAt: Date.now(),
      };
      const filtered = prev.filter((h) => h.item.id !== item.id);
      return [next, ...filtered].slice(0, 24);
    });
  };

  const featuredItem = discover?.featured?.[featuredIndex] || null;
  const isSearchMode = activeQuery.trim().length >= 2;

  const scrollToSection = (id: string, focus?: 'discover' | MediaCategory) => {
    if (focus) setHomeFocus(focus);
    clearSearch();
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col">
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-white/8 bg-[#09090B]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              clearSearch();
              setHomeFocus('discover');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus:outline-none hover:opacity-90 transition-opacity"
          >
            Zonic Play
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <button
              type="button"
              onClick={() => scrollToSection('top-stage', 'discover')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                !isSearchMode && homeFocus === 'discover' ? 'text-white' : ''
              }`}
            >
              Discover
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('section-movies', 'movie')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                !isSearchMode && homeFocus === 'movie' ? 'text-white' : ''
              }`}
            >
              Movies
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('section-anime', 'anime')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                !isSearchMode && homeFocus === 'anime' ? 'text-white' : ''
              }`}
            >
              Anime
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('section-series', 'series')}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                !isSearchMode && homeFocus === 'series' ? 'text-white' : ''
              }`}
            >
              TV Shows
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('universal-player', 'discover')}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Stream Deck
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex items-center gap-2 rounded-lg bg-zinc-900 border border-white/12 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Bookmark className="h-3.5 w-3.5 text-rose-500" />
              <span>Library ({watchlist.length})</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top-stage" className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-12">
        {/* Search Bar + Hero Stage */}
        <section className="space-y-6">
          <form onSubmit={handleSearchSubmit} className="relative">
            <div className="flex items-center gap-3 rounded-xl border border-white/12 bg-[#111217] px-4 py-2.5 focus-within:border-rose-500/70 transition-colors">
              <Search className="h-4 w-4 text-zinc-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Search movies, anime, TV shows, or episodes…"
                className="w-full bg-transparent text-sm sm:text-base text-white placeholder:text-zinc-500 focus:outline-none"
              />
              {queryInput && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              <button
                type="submit"
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
              >
                Search
              </button>
            </div>
          </form>

          {/* Featured Hero Banner */}
          {!isSearchMode && (
            <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#111216] min-h-[380px] sm:min-h-[430px] flex items-end">
              <AnimatePresence mode="wait">
                <motion.div
                  key={featuredItem?.id || 'default-hero'}
                  initial={{ opacity: 0, scale: 1.02 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-0"
                >
                  <img
                    src={
                      featuredItem?.backdrop ||
                      featuredItem?.poster ||
                      '/src/assets/images/cinema_hero_theater_1797046659375.jpg'
                    }
                    alt={featuredItem?.title || 'Zonic Play'}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover object-center opacity-55"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/65 to-transparent" />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/95 via-[#09090B]/55 to-transparent" />
                </motion.div>
              </AnimatePresence>

              <div className="relative z-10 w-full p-6 sm:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-3">
                  {featuredItem ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular text-zinc-300">
                        <span className="text-rose-400 uppercase tracking-wider">
                          Featured {featuredItem.category}
                        </span>
                        {featuredItem.year && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{featuredItem.year}</span>
                          </>
                        )}
                        {featuredItem.rating && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{featuredItem.rating}</span>
                          </>
                        )}
                        {featuredItem.genres?.slice(0, 2).map((g) => (
                          <React.Fragment key={g}>
                            <span aria-hidden="true">·</span>
                            <span>{g}</span>
                          </React.Fragment>
                        ))}
                      </div>

                      <h1
                        className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight"
                        style={{ textWrap: 'balance' }}
                      >
                        {featuredItem.title}
                      </h1>

                      {featuredItem.overview && (
                        <p className="text-sm sm:text-base text-zinc-300 line-clamp-2 max-w-xl">
                          {featuredItem.overview}
                        </p>
                      )}

                      <div className="pt-2 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedMedia({ item: featuredItem })}
                          className="flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Play className="h-4 w-4 fill-current" />
                          <span>Watch Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleWatchlist(featuredItem)}
                          className="flex items-center gap-2 rounded-lg border border-white/15 bg-zinc-900/80 px-4 py-2.5 text-sm font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Bookmark className="h-4 w-4" />
                          <span>
                            {watchlist.some((w) => w.id === featuredItem.id)
                              ? 'In Watchlist'
                              : 'Save to Watchlist'}
                          </span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <h1
                        className="font-display text-3xl sm:text-5xl font-bold text-white tracking-tight"
                        style={{ textWrap: 'balance' }}
                      >
                        Stream movies, anime, and series seamlessly
                      </h1>
                      <p className="text-sm sm:text-base text-zinc-300 max-w-xl">
                        Instant playback across high-speed mirrors and direct web streams.
                      </p>
                    </>
                  )}
                </div>

                {discover?.featured && discover.featured.length > 1 && (
                  <div className="flex items-center gap-2 shrink-0">
                    {discover.featured.map((f, idx) => (
                      <button
                        key={f.id}
                        type="button"
                        aria-label={`Feature ${f.title}`}
                        onClick={() => setFeaturedIndex(idx)}
                        className={`h-1.5 rounded-full transition-all duration-300 ${
                          idx === featuredIndex ? 'w-8 bg-rose-500' : 'w-2.5 bg-white/25 hover:bg-white/50'
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Active Search Results View */}
        {isSearchMode ? (
          <section className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/8 pb-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  Results for “{activeQuery}”
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400 font-mono-tabular">
                  {searching ? 'Searching Zonic Play…' : `${filteredSearchResults.length} matches`}
                </p>
              </div>

              {/* Priority Ordered Filter Tabs (Open Files always last) */}
              <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#121318] p-1 border border-white/8">
                {TAB_LABELS.map((tab) => {
                  const active = searchFilter === tab.key;
                  const count = searchCounts[tab.key] || 0;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSearchFilter(tab.key)}
                      className={`relative rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="search-filter-pill"
                          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                          className="absolute inset-0 rounded-lg bg-zinc-800"
                        />
                      )}
                      <span className="relative z-10 font-mono-tabular">
                        {tab.label} ({count})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {searching ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={i} className="space-y-2">
                    <div className="aspect-[2/3] w-full rounded-xl bg-zinc-900 animate-pulse" />
                    <div className="h-3.5 w-3/4 rounded bg-zinc-900 animate-pulse" />
                    <div className="h-3 w-1/2 rounded bg-zinc-900 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : filteredSearchResults.length === 0 ? (
              <div className="rounded-2xl border border-white/8 bg-[#101116] p-12 text-center space-y-3">
                <Film className="mx-auto h-9 w-9 text-zinc-600" />
                <h3 className="font-display text-lg font-medium text-white">
                  No matches in this tab
                </h3>
                <div className="pt-2 flex justify-center gap-3">
                  {searchFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setSearchFilter('all')}
                      className="rounded-lg bg-zinc-800 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-700 transition-colors"
                    >
                      Show All ({searchCounts.all})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="rounded-lg border border-white/12 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-900 transition-colors"
                  >
                    Return Home
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
                {filteredSearchResults.map((item, idx) => (
                  <MediaCard
                    key={`${item.category}-${item.id}-${idx}`}
                    item={item}
                    index={idx}
                    onSelect={(chosen) => setSelectedMedia({ item: chosen })}
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {/* Continue Watching */}
            {history.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-semibold text-white">Continue Watching</h2>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    className="flex items-center gap-1 text-xs font-medium text-zinc-400 hover:text-white transition-colors"
                  >
                    <span>View Library</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
                  {history.slice(0, 6).map((h, idx) => (
                    <MediaCard
                      key={`${h.item.id}-${h.updatedAt}`}
                      item={h.item}
                      index={idx}
                      onSelect={() =>
                        setSelectedMedia({
                          item: h.item,
                          season: h.season,
                          episode: h.episode,
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Home Live Catalog Sections */}
            {loadingDiscover ? (
              <div className="space-y-10">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="space-y-4">
                    <div className="h-6 w-48 rounded bg-zinc-900 animate-pulse" />
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="aspect-[2/3] rounded-xl bg-zinc-900 animate-pulse" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-12">
                {(homeFocus === 'discover' || homeFocus === 'movie') &&
                  discover?.movies &&
                  discover.movies.length > 0 && (
                    <section id="section-movies" className="space-y-4 scroll-mt-20">
                      <div className="flex items-center justify-between">
                        <h2 className="font-display text-xl font-semibold text-white">
                          Trending Movies
                        </h2>
                        <span className="text-xs font-mono-tabular text-zinc-500">
                          {discover.movies.length} titles
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
                        {discover.movies
                          .slice(0, homeFocus === 'movie' ? 18 : 12)
                          .map((item, idx) => (
                            <MediaCard
                              key={item.id}
                              item={item}
                              index={idx}
                              onSelect={(chosen) => setSelectedMedia({ item: chosen })}
                            />
                          ))}
                      </div>
                    </section>
                  )}

                {(homeFocus === 'discover' || homeFocus === 'anime') &&
                  discover?.anime &&
                  discover.anime.length > 0 && (
                    <section id="section-anime" className="space-y-4 scroll-mt-20">
                      <div className="flex items-center justify-between">
                        <h2 className="font-display text-xl font-semibold text-white">
                          Popular Anime · Sub &amp; Dub
                        </h2>
                        <span className="text-xs font-mono-tabular text-zinc-500">
                          {discover.anime.length} series
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
                        {discover.anime
                          .slice(0, homeFocus === 'anime' ? 18 : 12)
                          .map((item, idx) => (
                            <MediaCard
                              key={item.id}
                              item={item}
                              index={idx}
                              onSelect={(chosen) => setSelectedMedia({ item: chosen })}
                            />
                          ))}
                      </div>
                    </section>
                  )}

                {(homeFocus === 'discover' || homeFocus === 'series') &&
                  discover?.series &&
                  discover.series.length > 0 && (
                    <section id="section-series" className="space-y-4 scroll-mt-20">
                      <div className="flex items-center justify-between">
                        <h2 className="font-display text-xl font-semibold text-white">
                          Featured TV Shows
                        </h2>
                        <span className="text-xs font-mono-tabular text-zinc-500">
                          {discover.series.length} shows
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 sm:gap-5">
                        {discover.series
                          .slice(0, homeFocus === 'series' ? 18 : 12)
                          .map((item, idx) => (
                            <MediaCard
                              key={item.id}
                              item={item}
                              index={idx}
                              onSelect={(chosen) => setSelectedMedia({ item: chosen })}
                            />
                          ))}
                      </div>
                    </section>
                  )}
              </div>
            )}
          </>
        )}

        {/* Home Page Stream Deck */}
        <UniversalFileDeck />

        {/* Open Reels Section kept last */}
        {!isSearchMode && discover?.openFiles && discover.openFiles.length > 0 && (
          <section className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch rounded-2xl border border-white/8 bg-[#101116] p-5 sm:p-6">
              <div className="lg:col-span-5 relative overflow-hidden rounded-xl min-h-[200px]">
                <img
                  src="/src/assets/images/archive_reel_editorial_1797046660584.jpg"
                  alt="Open cinema reels"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover lg:h-full"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                <div className="absolute bottom-4 left-4 right-4 space-y-1">
                  <span className="text-xs font-mono-tabular text-rose-400">Open Reels</span>
                  <h2 className="font-display text-xl font-semibold text-white">
                    Classic &amp; Open Cinema
                  </h2>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-4">
                {discover.openFiles.slice(0, 6).map((item, idx) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    index={idx}
                    onSelect={(chosen) => setSelectedMedia({ item: chosen })}
                  />
                ))}
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="mt-16 border-t border-white/8 bg-[#09090B]">
        <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-4 px-4 py-6 sm:px-6 lg:px-8 text-xs text-zinc-500">
          <p className="font-display text-zinc-300">Zonic Play</p>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => scrollToSection('section-movies', 'movie')}
              className="hover:text-zinc-300 transition-colors"
            >
              Movies
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('section-anime', 'anime')}
              className="hover:text-zinc-300 transition-colors"
            >
              Anime
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('section-series', 'series')}
              className="hover:text-zinc-300 transition-colors"
            >
              TV Shows
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('universal-player', 'discover')}
              className="hover:text-zinc-300 transition-colors"
            >
              Stream Deck
            </button>
          </div>
        </div>
      </footer>

      {/* Theater Playback Modal */}
      <AnimatePresence>
        {selectedMedia && (
          <TheaterWorkspace
            item={selectedMedia.item}
            initialSeason={selectedMedia.season}
            initialEpisode={selectedMedia.episode}
            isSaved={watchlist.some((w) => w.id === selectedMedia.item.id)}
            onToggleSave={toggleWatchlist}
            onRecordHistory={recordHistory}
            onClose={() => setSelectedMedia(null)}
          />
        )}
      </AnimatePresence>

      {/* Library & History Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <WatchlistDrawer
            watchlist={watchlist}
            history={history}
            onSelectMedia={(item, season, episode) =>
              setSelectedMedia({ item, season, episode })
            }
            onRemoveWatchlist={(id) =>
              setWatchlist((prev) => prev.filter((w) => w.id !== id))
            }
            onClearHistory={() => setHistory([])}
            onClose={() => setDrawerOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
