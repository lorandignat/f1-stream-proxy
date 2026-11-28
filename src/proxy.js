import { LruCache } from './cache.js';

export function createProxy({ segmentCacheMax, userAgent, logger, prebufferSegments = 8, prefetchConcurrency = 4 }) {
  const segCache = new LruCache(segmentCacheMax);
  // id -> last time a client requested that channel's playlist
  const lastSeen = new Map();
  // id -> hostnames that appeared in that channel's playlist. The `/fetch`
  // endpoint only proxies to these, so it can't be used as an open proxy.
  const allowedHosts = new Map();

  function hostOf(u) {
    try { return new URL(u).hostname.toLowerCase(); } catch { return null; }
  }

  function allowHost(id, absUrl) {
    if (!id) return;
    const host = hostOf(absUrl);
    if (!host) return;
    let set = allowedHosts.get(id);
    if (!set) { set = new Set(); allowedHosts.set(id, set); }
    set.add(host);
  }

  function isAllowed(id, absUrl) {
    if (!id) return false;
    const host = hostOf(absUrl);
    if (!host) return false;
    const set = allowedHosts.get(id);
    return !!set && set.has(host);
  }

  const headersFor = (referer) => ({
    'User-Agent': userAgent,
    Referer: referer || '',
    Accept: '*/*',
  });

  async function fetchUpstream(url, referer) {
    const res = await fetch(url, {
      headers: headersFor(referer),
      // Don't let a hung upstream stall a player indefinitely.
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`upstream ${res.status} for ${url}`);
    return res;
  }

  function isM3u8(text, contentType) {
    if (contentType && /mpegurl|m3u8/i.test(contentType)) return true;
    return /#EXTM3U|#EXTINF/.test(text.slice(0, 200));
  }

  function resolveUrl(u, base) {
    try { return new URL(u, base).href; } catch { return u; }
  }

  function segmentUrls(text, baseUrl) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      out.push(resolveUrl(t, baseUrl));
    }
    return out;
  }

  async function mapLimit(items, limit, fn) {
    const ret = new Array(items.length);
    let i = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      while (i < items.length) {
        const idx = i++;
        try { ret[idx] = await fn(items[idx], idx); } catch (e) { ret[idx] = undefined; }
      }
    });
    await Promise.all(workers);
    return ret;
  }

  function rewriteM3u8(text, baseUrl, id, origin) {
    allowHost(id, baseUrl);
    const lines = text.split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        // rewrite URI="..." attributes inside tags
        out.push(line.replace(/URI="([^"]+)"/g, (_, u) => {
          const abs = resolveUrl(u, baseUrl);
          allowHost(id, abs);
          return `URI="${origin}/stream/${id}/fetch?u=${encodeURIComponent(abs)}"`;
        }));
        continue;
      }
      const abs = resolveUrl(trimmed, baseUrl);
      allowHost(id, abs);
      out.push(`${origin}/stream/${id}/fetch?u=${encodeURIComponent(abs)}`);
    }
    return out.join('\n');
  }

  // Fetch one URL: cache it if it's a media segment, recurse (up to `depth`)
  // into nested playlists (master -> variant -> segments).
  async function prefetchUrl(url, referer, depth) {
    if (segCache.get(url)) return;
    const res = await fetchUpstream(url, referer);
    const buf = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const text = buf.toString('utf8');
    if (isM3u8(text, contentType)) {
      if (depth > 0) {
        const urls = segmentUrls(text, url);
        await mapLimit(urls, prefetchConcurrency, (u) => prefetchUrl(u, referer, depth - 1).catch(() => {}));
      }
      return;
    }
    segCache.set(url, { buf, contentType });
  }

  async function fetchPlaylist(upstreamUrl, referer, id, origin) {
    if (id) lastSeen.set(id, Date.now());
    allowHost(id, upstreamUrl);
    const res = await fetchUpstream(upstreamUrl, referer);
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    if (!isM3u8(text, ct)) {
      return { text, contentType: ct || 'application/octet-stream', rewritten: false };
    }

    const urls = segmentUrls(text, upstreamUrl);
    const isMaster = /#EXT-X-STREAM-INF/i.test(text);
    if (isMaster) {
      // Warm the variant playlists + their segments in the background.
      for (const u of urls) prefetchUrl(u, referer, 2).catch(() => {});
    } else if (urls.length) {
      // Fetch every segment into the cache (bounded concurrency), and wait for
      // the newest `prebufferSegments` so playback can start without stalling.
      const tasks = urls.map((u) => prefetchUrl(u, referer, 0).catch(() => {}));
      const tailCount = Math.min(prebufferSegments, urls.length);
      const tail = tasks.slice(urls.length - tailCount);
      await Promise.allSettled(tail);
    }

    const rewritten = rewriteM3u8(text, upstreamUrl, id, origin);
    return { text: rewritten, contentType: 'application/vnd.apple.mpegurl', rewritten: true };
  }

  async function fetchSegment(url, referer) {
    const cached = segCache.get(url);
    if (cached) return cached;
    const res = await fetchUpstream(url, referer);
    const buf = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const item = { buf, contentType };
    segCache.set(url, item);
    return item;
  }

  async function fetchResource(url, referer, id, origin) {
    if (!isAllowed(id, url)) {
      const err = new Error('upstream host not allowed');
      err.status = 403;
      throw err;
    }
    const cached = segCache.get(url);
    let buf, contentType;
    if (cached) {
      buf = cached.buf; contentType = cached.contentType;
    } else {
      const res = await fetchUpstream(url, referer);
      buf = Buffer.from(await res.arrayBuffer());
      contentType = res.headers.get('content-type') || 'application/octet-stream';
      if (!/mpegurl|m3u8/i.test(contentType) && !/#EXTM3U/.test(buf.toString('utf8', 0, 200))) {
        segCache.set(url, { buf, contentType });
      }
    }
    const text = buf.toString('utf8');
    if (isM3u8(text, contentType)) {
      const rewritten = rewriteM3u8(text, url, id, origin);
      return { kind: 'm3u8', body: rewritten, contentType: 'application/vnd.apple.mpegurl' };
    }
    return { kind: 'binary', body: buf, contentType };
  }

  // Background warm-up: refresh playlists and prefetch segments for channels
  // a client has watched recently. Keeps the next segment ready before the
  // player asks for it, which is what removes the periodic stalls.
  async function prefetchActive(channels, activeMs = 120000) {
    const now = Date.now();
    const active = (channels || []).filter((c) => c.streamUrl && lastSeen.has(c.id) && now - lastSeen.get(c.id) < activeMs);
    await mapLimit(active, 2, (ch) => prefetchUrl(ch.streamUrl, ch.referer || ch.url, 2).catch(() => {}));
    return active.length;
  }

  return { fetchPlaylist, fetchSegment, fetchResource, prefetchUrl, prefetchActive, segCache, headersFor, lastSeen };
}
