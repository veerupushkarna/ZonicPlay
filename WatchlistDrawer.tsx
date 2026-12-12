import React from 'react';
import { motion } from 'motion/react';
import { Bookmark, Clock, Play, Trash2, X } from 'lucide-react';
import type { MediaItem, WatchHistoryEntry } from '../types/media';

interface WatchlistDrawerProps {
  watchlist: MediaItem[];
  history: WatchHistoryEntry[];
  onSelectMedia: (item: MediaItem, season?: number, episode?: number) => void;
  onRemoveWatchlist: (id: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

export const WatchlistDrawer: React.FC<WatchlistDrawerProps> = ({
  watchlist,
  history,
  onSelectMedia,
  onRemoveWatchlist,
  onClearHistory,
  onClose,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0D0E12]"
      >
        <div className="flex items-center justify-between border-b border-white/8 px-6 py-4">
          <h2 className="font-display text-lg font-semibold text-white">Library &amp; History</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-8">
          {/* Saved Watchlist */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                <Bookmark className="h-3.5 w-3.5 text-rose-500" />
                <span>Saved Watchlist ({watchlist.length})</span>
              </div>
            </div>

            {watchlist.length === 0 ? (
              <p className="rounded-xl border border-white/6 bg-zinc-900/40 p-4 text-xs text-zinc-500">
                Save movies, shows, anime, or open files while browsing to access them here instantly.
              </p>
            ) : (
              <div className="space-y-2">
                {watchlist.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-zinc-900/50 p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectMedia(item);
                        onClose();
                      }}
                      className="flex flex-1 items-center gap-3 text-left min-w-0"
                    >
                      <div className="h-14 w-10 overflow-hidden rounded-md bg-zinc-800 shrink-0">
                        {item.poster && (
                          <img
                            src={item.poster}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-zinc-100 truncate">{item.title}</p>
                        <p className="text-xs font-mono-tabular text-zinc-400">
                          {item.category} {item.year ? `· ${item.year}` : ''}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveWatchlist(item.id)}
                      aria-label={`Remove ${item.title}`}
                      className="rounded-md p-2 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent History */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                <Clock className="h-3.5 w-3.5 text-zinc-400" />
                <span>Recently Played ({history.length})</span>
              </div>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={onClearHistory}
                  className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
                >
                  Clear
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="rounded-xl border border-white/6 bg-zinc-900/40 p-4 text-xs text-zinc-500">
                Titles and episodes you play will appear here so you can resume in one click.
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((entry) => (
                  <button
                    key={`${entry.item.id}-${entry.updatedAt}`}
                    type="button"
                    onClick={() => {
                      onSelectMedia(entry.item, entry.season, entry.episode);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/8 bg-zinc-900/50 p-2.5 text-left hover:bg-zinc-900 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-100 truncate">{entry.item.title}</p>
                      <p className="text-xs font-mono-tabular text-zinc-400 truncate">
                        {entry.season && entry.episode
                          ? `S${String(entry.season).padStart(2, '0')} E${String(entry.episode).padStart(2, '0')}`
                          : entry.item.category}
                        {entry.episodeTitle ? ` · ${entry.episodeTitle}` : ''}
                      </p>
                    </div>
                    <Play className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </motion.aside>
    </motion.div>
  );
};
