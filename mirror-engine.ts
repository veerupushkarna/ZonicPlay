import type { PlayableSource } from '../src/types/media.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Isolated mirror health engine. Keep provider selection and ranking semantics stable.
export async function probeEmbedHealth(
  url: string,
  timeoutMs = 2200
): Promise<{ reachable: boolean; latencyMs: number }> {
  const start = Date.now();
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - start;
    const xfo = (resp.headers.get('x-frame-options') || '').toUpperCase();
    if (xfo.includes('DENY') || xfo.includes('SAMEORIGIN')) {
      await resp.body?.cancel().catch(() => {});
      return { reachable: false, latencyMs };
    }
    if (resp.status >= 400) {
      await resp.body?.cancel().catch(() => {});
      return { reachable: false, latencyMs };
    }
    let sample = '';
    if (resp.body) {
      const reader = resp.body.getReader();
      try {
        while (sample.length < 12000) {
          const { done, value } = await reader.read();
          if (done) break;
          sample += new TextDecoder().decode(value, { stream: true });
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
    }
    if (/sbx\.js|disable sandbox|sandbox detected/i.test(sample)) {
      return { reachable: false, latencyMs };
    }
    return { reachable: true, latencyMs };
  } catch {
    return { reachable: false, latencyMs: Date.now() - start };
  }
}

export function rankMirrorSources<T extends PlayableSource>(sources: T[]): T[] {
  const healthy = sources.filter((source) => source.reachable);
  const ranked = healthy.length > 0 ? healthy : sources.slice(0, 4);
  return ranked.sort((a, b) => {
    const aDirect = a.type.startsWith('direct-') ? 2 : a.type === 'youtube' ? -1 : 0;
    const bDirect = b.type.startsWith('direct-') ? 2 : b.type === 'youtube' ? -1 : 0;
    if (bDirect !== aDirect) return bDirect - aDirect;
    return (a.latencyMs || 9999) - (b.latencyMs || 9999);
  });
}
