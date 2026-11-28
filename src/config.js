import 'dotenv/config';

// Defaults must make the app fully functional with an empty environment.
const DEFAULT_SOURCES = 'vipbox:https://vipbox1.com/,gkstreams:https://api.reedstreams.link/api/matches/all';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Treat unset/empty/invalid env vars as "use the default".
function num(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Infer a source type when the entry is a bare URL (no "type:" prefix).
function inferSourceType(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('gkstreams') || host.includes('reedstreams')) return 'gkstreams';
  } catch {}
  return 'vipbox';
}

export function parseSources(str) {
  const out = [];
  for (const part of (str || '').split(',')) {
    const t = part.trim();
    if (!t) continue;
    // A bare URL must not be split on its scheme's colon ("https:").
    if (/^https?:\/\//i.test(t)) {
      out.push({ type: inferSourceType(t), url: t });
      continue;
    }
    const idx = t.indexOf(':');
    if (idx < 0) { out.push({ type: 'vipbox', url: t }); continue; }
    const type = t.slice(0, idx).trim().toLowerCase();
    const url = t.slice(idx + 1).trim();
    if (url) out.push({ type, url });
  }
  return out.length ? out : parseSources(DEFAULT_SOURCES);
}

export const config = {
  // --- essentials (sensible defaults; override only if needed) ---
  port: num(process.env.PORT, 9080),
  scrapeIntervalMin: Math.max(1, num(process.env.SCRAPE_INTERVAL_MIN, 15)),
  sources: parseSources(process.env.SOURCES || DEFAULT_SOURCES),
  raceWindowHours: num(process.env.RACE_WINDOW_HOURS, 48),
  scheduleApi: process.env.SCHEDULE_API || 'https://api.jolpi.ca/ergast/f1/current.json',
  publicUrl: process.env.PUBLIC_URL || null,
  logLevel: process.env.LOG_LEVEL || 'info',
  userAgent: process.env.USER_AGENT || DEFAULT_UA,

  // --- buffering (advanced) ---
  segmentCacheMax: Math.max(1, num(process.env.SEGMENT_CACHE_MAX, 300)),
  prebufferSegments: Math.max(0, num(process.env.PREBUFFER_SEGMENTS, 8)),
  prefetchConcurrency: Math.max(1, num(process.env.PREFETCH_CONCURRENCY, 4)),
  prefetchIntervalSec: Math.max(0, num(process.env.PREFETCH_INTERVAL_SEC, 2)),

  // --- extraction (advanced) ---
  extractTimeoutMs: Math.max(1000, num(process.env.EXTRACT_TIMEOUT_MS, 50000)),
  extractBlockAds: process.env.EXTRACT_BLOCK_ADS !== 'false',
};
