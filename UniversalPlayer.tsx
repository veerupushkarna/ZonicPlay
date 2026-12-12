import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Captions,
  Check,
  ExternalLink,
  Gauge,
  Loader2,
  Maximize2,
  Moon,
  Music2,
  PictureInPicture2,
  RefreshCw,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import type { PlayableSource } from '../types/media';

interface UniversalPlayerProps {
  source: PlayableSource | null;
  poster?: string;
  title?: string;
  onTryNextSource?: () => void;
  hasNextSource?: boolean;
  dimLights?: boolean;
  onToggleDimLights?: () => void;
}

function isSafeHttpOrBlobUrl(urlStr?: string): boolean {
  if (!urlStr) return false;
  if (urlStr.startsWith('blob:') || urlStr.startsWith('/api/')) return true;
  try {
    const u = new URL(urlStr);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function convertSrtToVtt(srtText: string): string {
  const normalized = srtText.replace(/\r\n|\r/g, '\n');
  const vttBody = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4'
  );
  return `WEBVTT\n\n${vttBody}`;
}

export const UniversalPlayer: React.FC<UniversalPlayerProps> = ({
  source,
  poster,
  title,
  onTryNextSource,
  hasNextSource,
  dimLights = false,
  onToggleDimLights,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);

  const [useProxy, setUseProxy] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [iframeSlow, setIframeSlow] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [bufferAheadSec, setBufferAheadSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedLevel, setSelectedLevel] = useState(-1);
  const [subtitleUrl, setSubtitleUrl] = useState<string | null>(null);
  const [subtitleLabel, setSubtitleLabel] = useState<string | null>(null);

  useEffect(() => {
    setUseProxy(false);
    setStreamError(null);
    setIsBuffering(false);
    setBufferAheadSec(0);
    setHlsLevels([]);
    setSelectedLevel(-1);
    setIframeKey((k) => k + 1);

    if (source && (source.type === 'iframe' || source.type === 'youtube')) {
      setIframeLoading(true);
      setIframeSlow(false);
      const slowTimer = window.setTimeout(() => {
        setIframeSlow(true);
      }, 5500);
      return () => window.clearTimeout(slowTimer);
    } else {
      setIframeLoading(false);
      setIframeSlow(false);
    }
  }, [source?.id, source?.url]);

  // Attach HLS.js (tuned for fast startup & fluid playback) or direct video stream
  useEffect(() => {
    if (!source) return;
    if (source.type !== 'direct-hls' && source.type !== 'direct-video') return;

    const videoEl = videoRef.current;
    if (!videoEl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();

    const activeUrl = useProxy && source.proxyUrl ? source.proxyUrl : source.url;
    if (!isSafeHttpOrBlobUrl(activeUrl)) {
      setStreamError('Unsupported stream protocol.');
      return;
    }

    if (source.type === 'direct-hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startFragPrefetch: true,
          maxBufferLength: 45,
          maxMaxBufferLength: 120,
          backBufferLength: 30,
          maxBufferHole: 0.5,
          abrEwmaDefaultEstimate: 5_000_000,
          startLevel: -1,
          fragLoadingMaxRetry: 4,
          manifestLoadingMaxRetry: 3,
        });

        hlsRef.current = hls;
        hls.loadSource(activeUrl);
        hls.attachMedia(videoEl);

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          const levels = data.levels.map((lvl, idx) => ({
            index: idx,
            label: lvl.height ? `${lvl.height}p` : `Tier ${idx + 1}`,
          }));
          setHlsLevels(levels);
          videoEl.play().catch(() => {});
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            if (!useProxy && source.proxyUrl) {
              setUseProxy(true);
              setStreamError(null);
            } else if (hasNextSource && onTryNextSource) {
              onTryNextSource();
            } else {
              setStreamError('Stream unavailable on this mirror. Switch servers to continue.');
              hls.destroy();
            }
          }
        });

        return () => {
          hls.destroy();
          hlsRef.current = null;
        };
      } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        videoEl.src = activeUrl;
        videoEl.play().catch(() => {});
      } else {
        setStreamError('This browser cannot play HLS streams. Try another mirror or browser.');
      }
    } else {
      videoEl.src = activeUrl;
      videoEl.playbackRate = playbackRate;
      videoEl.play().catch(() => {});
    }
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    };
  }, [source, useProxy]);

  // Smooth keyboard shortcuts for native video & theater fullscreen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      const video = videoRef.current;
      if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (video) {
        if (e.key === ' ') {
          e.preventDefault();
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        } else if (e.key === 'ArrowRight') {
          video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
        } else if (e.key === 'ArrowLeft') {
          video.currentTime = Math.max(0, video.currentTime - 10);
        } else if (e.key === 'm' || e.key === 'M') {
          video.muted = !video.muted;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (audioRef.current) audioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    return () => {
      if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    };
  }, [subtitleUrl]);

  const handleTimeUpdate = (el: HTMLMediaElement) => {
    if (!el.buffered || el.buffered.length === 0) return;
    const current = el.currentTime;
    for (let i = 0; i < el.buffered.length; i++) {
      if (el.buffered.start(i) <= current && el.buffered.end(i) >= current) {
        setBufferAheadSec(Math.max(0, Math.round(el.buffered.end(i) - current)));
        break;
      }
    }
  };

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const vttContent = file.name.toLowerCase().endsWith('.srt') ? convertSrtToVtt(raw) : raw;
    const blob = new Blob([vttContent], { type: 'text/vtt' });
    if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    const url = URL.createObjectURL(blob);
    setSubtitleUrl(url);
    setSubtitleLabel(file.name);
  };

  const handleQualityChange = (levelIndex: number) => {
    setSelectedLevel(levelIndex);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
  };

  const togglePictureInPicture = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore unsupported PiP
    }
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  if (!source) {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-[#111216] flex items-center justify-center">
        <img
          src="/src/assets/images/cinema_hero_theater_1797046659375.jpg"
          alt="Screening stage"
          className="absolute inset-0 h-full w-full object-cover opacity-35"
          referrerPolicy="no-referrer"
        />
        <div className="relative z-10 text-center px-6">
          <p className="font-display text-lg font-medium text-zinc-100">Ready to Play</p>
          <p className="mt-1 text-sm text-zinc-400">
            Choose a server, paste a stream link, or open a local video.
          </p>
        </div>
      </div>
    );
  }

  const safeExternalUrl = isSafeHttpOrBlobUrl(source.url) ? source.url : undefined;

  return (
    <div ref={containerRef} className="w-full space-y-3">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl">
        {(source.type === 'iframe' || source.type === 'youtube') && safeExternalUrl && (
          <>
            <iframe
              key={`${source.id}-${iframeKey}`}
              src={safeExternalUrl}
              title={title || source.label}
              className="h-full w-full border-0"
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture; accelerometer; gyroscope; clipboard-write"
              allowFullScreen
              referrerPolicy="origin"
              onLoad={() => {
                setIframeLoading(false);
                setIframeSlow(false);
              }}
              onError={() => {
                if (hasNextSource && onTryNextSource) {
                  onTryNextSource();
                }
              }}
            />

            <AnimatePresence>
              {iframeLoading && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-zinc-950/82 backdrop-blur-[2px]"
                >
                  <Loader2 className="h-7 w-7 animate-spin text-rose-500" />
                  <p className="mt-2.5 text-xs font-medium text-zinc-200">
                    Starting {source.provider}…
                  </p>
                  {iframeSlow && hasNextSource && onTryNextSource && (
                    <button
                      type="button"
                      onClick={onTryNextSource}
                      className="pointer-events-auto mt-3 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 transition-colors"
                    >
                      Switch to Faster Server
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        {(source.type === 'direct-video' || source.type === 'direct-hls') && (
          <>
            <video
              ref={videoRef}
              controls
              playsInline
              preload="auto"
              poster={poster}
              crossOrigin="anonymous"
              className="h-full w-full bg-black object-contain"
              onWaiting={() => setIsBuffering(true)}
              onPlaying={() => {
                setIsBuffering(false);
                setStreamError(null);
              }}
              onCanPlay={() => setIsBuffering(false)}
              onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
              onError={() => {
                if (!useProxy && source.proxyUrl) {
                  setUseProxy(true);
                  setStreamError(null);
                } else if (hasNextSource && onTryNextSource) {
                  onTryNextSource();
                } else {
                  setStreamError('Unable to play this stream. Switch to another server.');
                }
              }}
            >
              {subtitleUrl && (
                <track
                  kind="subtitles"
                  src={subtitleUrl}
                  srcLang="en"
                  label={subtitleLabel || 'Custom Subtitles'}
                  default
                />
              )}
            </video>

            <AnimatePresence>
              {isBuffering && !streamError && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40"
                >
                  <div className="flex items-center gap-2.5 rounded-lg border border-white/10 bg-zinc-950/90 px-4 py-2 text-xs font-medium text-zinc-200">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-rose-500" />
                    <span>Buffering…</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        {source.type === 'direct-audio' && (
          <div className="relative flex h-full w-full flex-col items-center justify-center p-6">
            <img
              src="/src/assets/images/universal_stream_backdrop_1797046660438.jpg"
              alt="Audio playback backdrop"
              className="absolute inset-0 h-full w-full object-cover opacity-55"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />
            <div className="relative z-10 w-full max-w-xl space-y-5 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-zinc-900/80 text-rose-400">
                <Music2 className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-display text-lg font-semibold text-white truncate">{title || source.label}</h3>
                <p className="mt-1 text-xs text-zinc-400 font-mono-tabular">
                  {source.format || 'AUDIO'} · {source.provider}
                </p>
              </div>
              <audio
                ref={audioRef}
                controls
                autoPlay
                preload="auto"
                src={useProxy && source.proxyUrl ? source.proxyUrl : source.url}
                className="w-full"
                onTimeUpdate={(e) => handleTimeUpdate(e.currentTarget)}
                onError={() => {
                  if (!useProxy && source.proxyUrl) {
                    setUseProxy(true);
                  } else {
                    setStreamError('Unable to play this audio file.');
                  }
                }}
              />
            </div>
          </div>
        )}

        {streamError && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-zinc-950/92 p-6 text-center">
            <AlertCircle className="h-8 w-8 text-rose-500" />
            <p className="mt-3 max-w-md text-sm text-zinc-200">{streamError}</p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              {source.proxyUrl && !useProxy && (
                <button
                  type="button"
                  onClick={() => {
                    setUseProxy(true);
                    setStreamError(null);
                  }}
                  className="rounded-lg bg-zinc-800 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Retry via Stream Proxy
                </button>
              )}
              {hasNextSource && onTryNextSource && (
                <button
                  type="button"
                  onClick={onTryNextSource}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
                >
                  Switch to Next Server
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Player Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#121318] px-4 py-2.5 text-xs text-zinc-300">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-zinc-100 truncate max-w-[240px]">{source.label}</span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span className="font-mono-tabular text-zinc-400">
            {source.quality || source.provider}
          </span>

          {(source.type === 'direct-video' || source.type === 'direct-hls' || source.type === 'direct-audio') && (
            <>
              <span className="text-zinc-600" aria-hidden="true">·</span>
              <span className="font-mono-tabular text-zinc-400">
                Buffer {bufferAheadSec}s
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onToggleDimLights && (
            <button
              type="button"
              onClick={onToggleDimLights}
              className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                dimLights
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
              title="Toggle Theater Lights"
            >
              {dimLights ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{dimLights ? 'Lights On' : 'Dim Theater'}</span>
            </button>
          )}

          {(source.type === 'direct-video' || source.type === 'direct-hls') && (
            <>
              {source.proxyUrl && (
                <button
                  type="button"
                  onClick={() => setUseProxy((p) => !p)}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    useProxy
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                      : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {useProxy ? <Check className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
                  <span>Stream Boost</span>
                </button>
              )}

              {hlsLevels.length > 0 && (
                <select
                  aria-label="Stream Quality"
                  value={selectedLevel}
                  onChange={(e) => handleQualityChange(Number(e.target.value))}
                  className="rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-rose-500"
                >
                  <option value={-1}>Quality: Auto</option>
                  {hlsLevels.map((lvl) => (
                    <option key={lvl.index} value={lvl.index}>
                      {lvl.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setPlaybackRate((r) => (r >= 2 ? 1 : Number((r + 0.25).toFixed(2))))}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-mono-tabular text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                <Gauge className="h-3.5 w-3.5" />
                <span>{playbackRate}x</span>
              </button>

              <input
                ref={subtitleInputRef}
                type="file"
                accept=".vtt,.srt"
                onChange={handleSubtitleUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                <Captions className="h-3.5 w-3.5" />
                <span>{subtitleLabel ? 'Subtitles Loaded' : 'Subtitles'}</span>
              </button>

              <button
                type="button"
                onClick={togglePictureInPicture}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
                title="Picture in Picture"
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {source.type === 'iframe' && (
            <>
              {hasNextSource && onTryNextSource && (
                <button
                  type="button"
                  onClick={onTryNextSource}
                  className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Next Server</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIframeLoading(true);
                  setIframeSlow(false);
                  setIframeKey((k) => k + 1);
                }}
                className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Reload</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            className="flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
            title="Fullscreen (F)"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          {safeExternalUrl && !safeExternalUrl.startsWith('blob:') && !safeExternalUrl.startsWith('/api/') && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Pop Out</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
};
