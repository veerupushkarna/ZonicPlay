import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Film, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';

interface MediaCardProps {
  item: MediaItem;
  onSelect: (item: MediaItem) => void;
  index?: number;
}

const CATEGORY_LABEL: Record<MediaItem['category'], string> = {
  movie: 'Movie',
  series: 'Series',
  anime: 'Anime',
  file: 'Open File',
};

const prefetchedIds = new Set<string>();

function prefetchMedia(item: MediaItem) {
  if (prefetchedIds.has(item.id)) return;
  prefetchedIds.add(item.id);

  const srcParams = new URLSearchParams({
    category: item.category,
    title: item.title,
    season: '1',
    episode: '1',
  });
  if (item.imdbId) srcParams.set('imdbId', item.imdbId);
  if (item.tmdbId) srcParams.set('tmdbId', item.tmdbId);
  if (item.format) srcParams.set('format', item.format);
  if (item.anilistId) srcParams.set('anilistId', String(item.anilistId));
  if (item.malId) srcParams.set('malId', String(item.malId));
  if (item.archiveId) srcParams.set('archiveId', item.archiveId);
  if (item.trailerYoutubeId) srcParams.set('trailerYoutubeId', item.trailerYoutubeId);

  const detailParams = new URLSearchParams({
    category: item.category,
    title: item.title,
  });
  if (item.imdbId) detailParams.set('imdbId', item.imdbId);
  if (item.anilistId) detailParams.set('anilistId', String(item.anilistId));
  if (item.malId) detailParams.set('malId', String(item.malId));
  if (item.tvmazeId) detailParams.set('tvmazeId', String(item.tvmazeId));
  if (item.archiveId) detailParams.set('archiveId', item.archiveId);

  Promise.all([
    fetch(`/api/sources?${srcParams.toString()}`),
    fetch(`/api/details?${detailParams.toString()}`),
  ]).then((responses) => {
    if (responses.some((response) => !response.ok)) prefetchedIds.delete(item.id);
  }).catch(() => prefetchedIds.delete(item.id));
}

export const MediaCard: React.FC<MediaCardProps> = ({ item, onSelect, index = 0 }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);

  const handleMouseEnter = () => {
    hoverTimerRef.current = window.setTimeout(() => {
      prefetchMedia(item);
    }, 120);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  return (
    <motion.button
      type="button"
      onClick={() => onSelect(item)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.24,
        delay: Math.min(index * 0.02, 0.2),
        ease: [0.16, 1, 0.3, 1],
      }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.98 }}
      className="group text-left w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-xl"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-white/8 bg-[#131419]">
        {item.poster && !imgFailed ? (
          <img
            src={item.poster}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-950 to-zinc-900 p-4 text-center">
            <Film className="h-8 w-8 text-zinc-600" />
            <span className="mt-3 font-display text-sm font-medium text-zinc-300 line-clamp-3">
              {item.title}
            </span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-60 transition-opacity duration-200 group-hover:opacity-95" />

        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg transition-transform duration-200 group-hover:scale-100 scale-90">
            <Play className="h-5 w-5 fill-current ml-0.5" />
          </div>
        </div>
      </div>

      <div className="mt-2.5 space-y-1 px-0.5">
        <h3 className="font-display text-sm font-medium text-zinc-100 line-clamp-1 group-hover:text-white transition-colors">
          {item.title}
        </h3>
        <div className="flex items-center gap-1.5 text-xs text-zinc-400 font-mono-tabular">
          <span>{CATEGORY_LABEL[item.category]}</span>
          {item.year && (
            <>
              <span aria-hidden="true">·</span>
              <span>{item.year}</span>
            </>
          )}
          {item.rating && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-zinc-200">{item.rating}</span>
            </>
          )}
          {item.episodesCount && (
            <>
              <span aria-hidden="true">·</span>
              <span>{item.episodesCount} Eps</span>
            </>
          )}
        </div>
      </div>
    </motion.button>
  );
};
