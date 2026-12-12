import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  FileAudio,
  FileVideo,
  Globe,
  Link2,
  Loader2,
  Play,
  Upload,
} from 'lucide-react';
import type { PlayableSource, ScrapedMediaResult } from '../types/media';
import { UniversalPlayer } from './UniversalPlayer';

const QUICK_OPEN_STREAMS: Array<{ label: string; meta: string; source: PlayableSource }> = [
  {
    label: 'Sintel — Open Film (HLS Adaptive)',
    meta: 'HLS .m3u8 · Multi-Bitrate',
    source: {
      id: 'open-sintel-hls',
      label: 'Sintel Open Movie (HLS Adaptive)',
      provider: 'Bitmovin / Blender Foundation',
      type: 'direct-hls',
      url: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
      proxyUrl: `/api/hls-proxy?url=${encodeURIComponent(
        'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
      )}`,
      format: 'HLS',
      quality: 'Adaptive 1080p',
    },
  },
  {
    label: 'Big Buck Bunny — 60fps MP4',
    meta: 'MP4 · Range Streaming',
    source: {
      id: 'open-bbb-mp4',
      label: 'Big Buck Bunny (Direct MP4)',
      provider: 'Blender Foundation CDN',
      type: 'direct-video',
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      proxyUrl: `/api/stream-proxy?url=${encodeURIComponent(
        'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'
      )}`,
      format: 'MP4',
      quality: '1080p',
    },
  },
  {
    label: 'Tears of Steel — Sci-Fi Short (HLS)',
    meta: 'HLS .m3u8 · Blender Studio',
    source: {
      id: 'open-tos-hls',
      label: 'Tears of Steel (HLS Adaptive)',
      provider: 'Unified Streaming / Blender',
      type: 'direct-hls',
      url: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
      proxyUrl: `/api/hls-proxy?url=${encodeURIComponent(
        'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8'
      )}`,
      format: 'HLS',
      quality: 'Adaptive HD',
    },
  },
];

export const UniversalFileDeck: React.FC = () => {
  const [urlInput, setUrlInput] = useState('');
  const [scraping, setScraping] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scrapedTitle, setScrapedTitle] = useState<string | null>(null);
  const [streams, setStreams] = useState<PlayableSource[]>([]);
  const [activeSource, setActiveSource] = useState<PlayableSource | null>(
    QUICK_OPEN_STREAMS[0].source
  );
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleScrapeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = urlInput.trim();
    if (!target) return;

    setScraping(true);
    setErrorMsg(null);

    try {
      const resp = await fetch('/api/scrape-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const data = (await resp.json()) as ScrapedMediaResult & { error?: string };

      if (!resp.ok) {
        setErrorMsg(data.error || 'Could not inspect this URL.');
        return;
      }

      if (!data.streams || data.streams.length === 0) {
        setErrorMsg('No direct video, audio, HLS, or iframe streams were found on that page.');
        setStreams([]);
        return;
      }

      setScrapedTitle(data.pageTitle || target);
      setStreams(data.streams);
      setActiveSource(data.streams[0]);
    } catch {
      setErrorMsg('Network error while inspecting URL.');
    } finally {
      setScraping(false);
    }
  };

  const handleLocalFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const created: PlayableSource[] = [];
    for (const file of Array.from(fileList)) {
      const blobUrl = URL.createObjectURL(file);
      const isAudio =
        file.type.startsWith('audio/') || /\.(mp3|flac|wav|ogg|aac|m4a)$/i.test(file.name);
      const isHls = file.name.toLowerCase().endsWith('.m3u8');
      created.push({
        id: `local-${file.name}-${file.size}`,
        label: file.name,
        provider: 'Local Device',
        type: isHls ? 'direct-hls' : isAudio ? 'direct-audio' : 'direct-video',
        url: blobUrl,
        format: file.name.split('.').pop()?.toUpperCase() || 'FILE',
        quality: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
        reachable: true,
      });
    }
    if (created.length > 0) {
      setScrapedTitle('Local Media Queue');
      setStreams((prev) => [...created, ...prev]);
      setActiveSource(created[0]);
      setErrorMsg(null);
    }
  };

  return (
    <section
      id="universal-player"
      className="rounded-2xl border border-white/8 bg-[#101116] p-5 sm:p-7 space-y-6"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-mono-tabular text-rose-400">
            <Globe className="h-3.5 w-3.5" />
            <span>Stream Deck</span>
          </div>
          <h2 className="font-display text-2xl font-semibold text-white tracking-tight">
            Play any link or local media file
          </h2>
          <p className="text-sm text-zinc-400">
            Paste a direct video, audio, or page URL to extract and stream immediately.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="video/*,audio/*,.mkv,.m3u8,.mp4,.webm,.mp3,.flac,.ogg"
            onChange={(e) => handleLocalFiles(e.target.files)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-2 rounded-lg border border-white/12 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Open Local File</span>
          </button>
        </div>
      </div>

      {/* URL Scraper Input + Dropzone */}
      <form
        onSubmit={handleScrapeSubmit}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleLocalFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col sm:flex-row gap-2.5 rounded-xl border p-2 transition-colors ${
          isDragging
            ? 'border-rose-500 bg-rose-500/10'
            : 'border-white/10 bg-[#0A0B0E]'
        }`}
      >
        <div className="flex flex-1 items-center gap-2.5 px-3">
          <Link2 className="h-4 w-4 text-zinc-500 shrink-0" />
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Paste any .m3u8, .mp4, .mp3, Archive.org link, or webpage URL to scrape & play…"
            className="w-full bg-transparent py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={scraping || !urlInput.trim()}
          className="flex items-center justify-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          {scraping ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Extracting…</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Extract &amp; Play</span>
            </>
          )}
        </button>
      </form>

      {errorMsg && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Player + Discovered Streams Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <UniversalPlayer
            source={activeSource}
            title={activeSource?.label}
          />
        </div>

        <div className="lg:col-span-4 space-y-4">
          {streams.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-2"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-200 truncate">
                  {scrapedTitle || 'Extracted Streams'}
                </span>
                <span className="font-mono-tabular text-zinc-500">{streams.length} found</span>
              </div>
              <div className="max-h-[240px] overflow-y-auto space-y-1.5 pr-1">
                {streams.map((st) => {
                  const selected = activeSource?.id === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setActiveSource(st)}
                      className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'border-rose-500/50 bg-rose-500/12 text-white'
                          : 'border-white/8 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-900'
                      }`}
                    >
                      {st.type === 'direct-audio' ? (
                        <FileAudio className="h-4 w-4 text-rose-400 shrink-0" />
                      ) : (
                        <FileVideo className="h-4 w-4 text-rose-400 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium truncate">{st.label}</p>
                        <p className="text-[11px] font-mono-tabular text-zinc-400 truncate">
                          {st.format || st.type} · {st.provider}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400">Instant Open-Stream Samples</p>
            <div className="space-y-1.5">
              {QUICK_OPEN_STREAMS.map((sample) => {
                const selected = activeSource?.id === sample.source.id;
                return (
                  <button
                    key={sample.source.id}
                    type="button"
                    onClick={() => setActiveSource(sample.source)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-rose-500/50 bg-rose-500/12 text-white'
                        : 'border-white/8 bg-zinc-900/50 text-zinc-300 hover:bg-zinc-900'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{sample.label}</p>
                      <p className="mt-0.5 text-[11px] font-mono-tabular text-zinc-500">
                        {sample.meta}
                      </p>
                    </div>
                    <Play className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
