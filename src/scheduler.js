import { scrapeListing } from './scraper.js';
import { scrapeGkstreams } from './gkstreams.js';
import { extractStreamUrl } from './extractor.js';
import { fetchSchedule } from './schedule.js';
import { setChannels, state } from './store.js';
import { createLogger } from './logger.js';

export function createScheduler({ config, logger }) {
  const log = logger || createLogger(config.logLevel);

  async function runOnce(force = false) {
    if (state.scraping) return;
    state.scraping = true;
    const errors = [];
    try {
      // Race-window gate: only scrape/extract around an F1 weekend
      if (!force && config.raceWindowHours > 0) {
        try {
          const races = await fetchSchedule(fetch, config.scheduleApi);
          const now = new Date();
          const windowMs = config.raceWindowHours * 60 * 60 * 1000;
          const inWindow = races.some((r) => {
            const d = new Date(r.datetime);
            if (isNaN(d.getTime())) return false;
            const diff = d.getTime() - now.getTime();
            // within window before race, or up to 6h after race start
            return diff <= windowMs && diff >= -6 * 60 * 60 * 1000;
          });
          if (!inWindow) {
            log.info('no F1 race within race window; skipping scrape (use force to override)');
            state.lastScrape = new Date().toISOString();
            state.errors = [];
            return;
          }
        } catch (e) {
          log.warn('schedule check failed, proceeding with scrape:', e.message);
        }
      }

      state.sources = (config.sources || []).map((s) => `${s.type}:${s.url}`);
      const candidates = [];
      for (const src of (config.sources || [])) {
        try {
          if (src.type === 'vipbox') {
            const vb = await scrapeListing(src.url, fetch, config.userAgent);
            log.info('vipbox: found', vb.length, 'F1 links');
            candidates.push(...vb);
          } else if (src.type === 'gkstreams') {
            const gk = await scrapeGkstreams(fetch, config.userAgent, src.url);
            log.info('gkstreams: found', gk.length, 'F1 source links');
            candidates.push(...gk);
          } else {
            log.warn('unknown source type', src.type);
          }
        } catch (e) {
          log.warn(`${src.type} scrape failed`, e.message);
          errors.push(`${src.type}: ${e.message}`);
        }
      }

      const seen = new Set();
      const unique = candidates.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));

      const channels = [];
      const CONC = 2;
      for (let i = 0; i < unique.length; i += CONC) {
        const batch = unique.slice(i, i + CONC);
        const results = await Promise.all(batch.map(async (link) => {
          let stream = null;
          let error = null;
          try {
            stream = await extractStreamUrl(link.url, {
              userAgent: config.userAgent,
              referer: link.referer || link.url,
              logger: log,
              timeoutMs: config.extractTimeoutMs,
              blockAds: config.extractBlockAds,
            });
          } catch (e) {
            error = e.message;
          }
          return { link, stream, error };
        }));
        for (const { link, stream, error } of results) {
          channels.push({
            id: link.id,
            title: link.title,
            url: link.url,
            streamUrl: stream ? stream.url : null,
            type: stream ? stream.type : null,
            referer: (stream && stream.referer) || link.referer || link.url,
            logo: link.logo || '',
            group: link.group || 'Motorsport',
            description: link.description || link.title,
            resolution: link.resolution || '',
            scheduleStart: link.scheduleStart || '',
            scheduleEnd: link.scheduleEnd || '',
            extractedAt: new Date().toISOString(),
            error,
          });
          if (stream && stream.url) log.info('extracted', link.id, stream.url);
          else log.info('no working stream:', link.id, error || '');
        }
      }

      const working = channels.filter((c) => c.streamUrl);
      // Publish once, at the end: publishing inside the batch loop made the
      // channel list flicker and could leave it empty if the first batch failed.
      // If a scrape produced no candidates at all (all sources down) keep the
      // previous good list rather than wiping it.
      if (unique.length > 0) {
        setChannels(working);
      } else {
        log.warn('scrape returned no candidates; keeping previous channels');
      }
      state.errors = errors;
      state.lastScrape = new Date().toISOString();
      log.info('total working channels:', working.length);
    } catch (e) {
      log.error('scrape failed', e.message);
      errors.push(`fatal: ${e.message}`);
      state.errors = errors;
    } finally {
      state.scraping = false;
    }
  }

  function start() {
    runOnce();
    const ms = config.scrapeIntervalMin * 60 * 1000;
    setInterval(runOnce, ms);
  }

  return { runOnce, start };
}
