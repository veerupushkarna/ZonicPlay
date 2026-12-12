import type { PlayableSource } from '../src/types/media.js';

// Provider URL catalog. Keep provider identities and URL templates stable.
export function buildMovieMirrors(tId: string, iId: string, prefix = ''): PlayableSource[] {
  const sources: PlayableSource[] = [];
      if (tId) {
        sources.push(
          {
            id: `${prefix}vidnest-m`,
            label: 'VidNest Ultra',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/movie/${encodeURIComponent(tId)}`,
            quality: '1080p · Fast',
          },
          {
            id: `${prefix}primesrc-m`,
            label: 'PrimeSrc Multi',
            provider: 'PrimeSrc',
            type: 'iframe',
            url: `https://primesrc.me/embed/movie?tmdb=${encodeURIComponent(tId)}`,
            quality: '1080p / Multi-Host',
          },
          {
            id: `${prefix}vidlink-m`,
            label: 'VidLink Pro',
            provider: 'VidLink',
            type: 'iframe',
            url: `https://vidlink.pro/movie/${encodeURIComponent(tId)}?autoplay=true`,
            quality: '4K / HD',
          },
          {
            id: `${prefix}autoembed-m`,
            label: 'AutoEmbed HD',
            provider: 'AutoEmbed',
            type: 'iframe',
            url: `https://autoembed.co/movie/tmdb/${encodeURIComponent(tId)}`,
            quality: '1080p / Multi-Audio',
          },
          {
            id: `${prefix}mapple-m`,
            label: 'Mapple Stream',
            provider: 'Mapple',
            type: 'iframe',
            url: `https://mapple.uk/watch/movie/${encodeURIComponent(tId)}`,
            quality: 'HD / Subtitles',
          },
          {
            id: `${prefix}vidsrc-su-m`,
            label: 'VidSrc SU',
            provider: 'VidSrc SU',
            type: 'iframe',
            url: `https://vidsrc.su/embed/movie/${encodeURIComponent(tId)}`,
            quality: 'HD',
          },
          {
            id: `${prefix}vidfast-m`,
            label: 'VidFast Pro',
            provider: 'VidFast',
            type: 'iframe',
            url: `https://vidfast.pro/movie/${encodeURIComponent(tId)}?autoPlay=true`,
            quality: '1080p',
          },
          {
            id: `${prefix}smashy-m`,
            label: 'SmashyStream',
            provider: 'SmashyStream',
            type: 'iframe',
            url: `https://embed.smashystream.com/playere.php?tmdb=${encodeURIComponent(tId)}`,
            quality: 'HD',
          }
        );
      }
      if (iId) {
        sources.push(
          {
            id: `${prefix}vidsrc-to-m`,
            label: 'VidSrc TO',
            provider: 'VidSrc TO',
            type: 'iframe',
            url: `https://vidsrc.to/embed/movie/${encodeURIComponent(iId)}`,
            quality: 'HD',
          },
          {
            id: `${prefix}nontongo-m`,
            label: 'NontonGo Mirror',
            provider: 'NontonGo',
            type: 'iframe',
            url: `https://www.nontongo.win/embed/movie/${encodeURIComponent(iId)}`,
            quality: 'HD',
          }
        );
      }
      return sources;
}

export function buildTvMirrors(tId: string, iId: string, s: number, e: number, prefix = ''): PlayableSource[] {
  const sources: PlayableSource[] = [];
      if (tId) {
        sources.push(
          {
            id: `${prefix}vidnest-tv`,
            label: 'VidNest Ultra',
            provider: 'VidNest',
            type: 'iframe',
            url: `https://vidnest.fun/tv/${encodeURIComponent(tId)}/${s}/${e}`,
            quality: '1080p · Fast',
          },
          {
            id: `${prefix}primesrc-tv`,
            label: 'PrimeSrc Multi',
            provider: 'PrimeSrc',
            type: 'iframe',
            url: `https://primesrc.me/embed/tv?tmdb=${encodeURIComponent(tId)}&season=${s}&episode=${e}`,
            quality: '1080p / Multi-Host',
          },
          {
            id: `${prefix}vidlink-tv`,
            label: 'VidLink Pro',
            provider: 'VidLink',
            type: 'iframe',
            url: `https://vidlink.pro/tv/${encodeURIComponent(tId)}/${s}/${e}?autoplay=true`,
            quality: '4K / HD',
          },
          {
            id: `${prefix}autoembed-tv`,
            label: 'AutoEmbed HD',
            provider: 'AutoEmbed',
            type: 'iframe',
            url: `https://autoembed.co/tv/tmdb/${encodeURIComponent(tId)}-${s}-${e}`,
            quality: '1080p / Multi-Audio',
          },
          {
            id: `${prefix}mapple-tv`,
            label: 'Mapple Stream',
            provider: 'Mapple',
            type: 'iframe',
            url: `https://mapple.uk/watch/tv/${encodeURIComponent(tId)}-${s}-${e}`,
            quality: 'HD / Subtitles',
          },
          {
            id: `${prefix}vidsrc-su-tv`,
            label: 'VidSrc SU',
            provider: 'VidSrc SU',
            type: 'iframe',
            url: `https://vidsrc.su/embed/tv/${encodeURIComponent(tId)}/${s}/${e}`,
            quality: 'HD',
          },
          {
            id: `${prefix}vidfast-tv`,
            label: 'VidFast Pro',
            provider: 'VidFast',
            type: 'iframe',
            url: `https://vidfast.pro/tv/${encodeURIComponent(tId)}/${s}/${e}?autoPlay=true`,
            quality: '1080p',
          },
          {
            id: `${prefix}smashy-tv`,
            label: 'SmashyStream',
            provider: 'SmashyStream',
            type: 'iframe',
            url: `https://embed.smashystream.com/playere.php?tmdb=${encodeURIComponent(tId)}&season=${s}&episode=${e}`,
            quality: 'HD',
          }
        );
      }
      if (iId) {
        sources.push(
          {
            id: `${prefix}vidsrc-to-tv`,
            label: 'VidSrc TO',
            provider: 'VidSrc TO',
            type: 'iframe',
            url: `https://vidsrc.to/embed/tv/${encodeURIComponent(iId)}/${s}/${e}`,
            quality: 'HD',
          },
          {
            id: `${prefix}nontongo-tv`,
            label: 'NontonGo Mirror',
            provider: 'NontonGo',
            type: 'iframe',
            url: `https://www.nontongo.win/embed/tv/${encodeURIComponent(iId)}/${s}/${e}`,
            quality: 'HD',
          }
        );
      }
      return sources;
}
