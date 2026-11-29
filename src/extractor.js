import { chromium } from 'playwright';

// Runs in the page before any site script. Removes the obvious headless tells and
// makes navigator.userAgentData look like desktop Chrome (the embed reads client hints).
function stealthInit() {
  try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch {}
  try {
    const brands = [
      { brand: 'Chromium', version: '124' },
      { brand: 'Google Chrome', version: '124' },
      { brand: 'Not-A.Brand', version: '99' },
    ];
    const fullVersionList = [
      { brand: 'Chromium', version: '124.0.6367.60' },
      { brand: 'Google Chrome', version: '124.0.6367.60' },
      { brand: 'Not-A.Brand', version: '99.0.0.0' },
    ];
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      get: () => ({
        brands, mobile: false, platform: 'Windows',
        getHighEntropyValues: async () => ({
          brands, fullVersionList, mobile: false, model: '', platform: 'Windows',
          platformVersion: '10.0.0', architecture: 'x86', bitness: '64',
          uaFullVersion: '124.0.6367.60', wow64: false,
        }),
      }),
    });
  } catch {}
  try { Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] }); } catch {}
  try { Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] }); } catch {}
  try { window.chrome = window.chrome || { runtime: {} }; } catch {}
}

// Runs in the page before any site script. Records every place a player might
// surface the stream URL (fetch/xhr/websocket/eventstream/video.src).
function captureInit() {
  const cap = (window.__CAP__ = window.__CAP__ || []);
  const rep = (u, tag) => { try { cap.push({ u: String(u).slice(0, 4000), tag }); } catch {} };
  try {
    const of = window.fetch;
    window.fetch = function (...args) {
      const url = (args[0] && args[0].url) || args[0];
      rep(url, 'fetch-req');
      return of.apply(this, args).then((res) => {
        try {
          const clone = res.clone();
          const p = clone.text().then((b) => { if (b) rep('BODY:' + b, 'fetch-res'); }).catch(() => {});
          void p;
        } catch {}
        return res;
      }).catch((e) => { rep('ERR:' + e.message, 'fetch-err'); throw e; });
    };
  } catch {}
  try {
    const xo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u, ...r) {
      rep(u, 'xhr'); const self = this;
      this.addEventListener('load', () => {
        try {
          let body = '';
          if (this.responseType === '' || this.responseType === 'text') body = this.responseText;
          else if (this.responseType === 'json') body = JSON.stringify(this.response);
          else if (this.responseType === 'arraybuffer') { try { body = new TextDecoder().decode(new Uint8Array(this.response)); } catch {} }
          if (body) rep('BODY:' + body, 'xhr-res:' + u);
        } catch {}
      });
      return xo.call(self, m, u, ...r);
    };
  } catch {}
  try {
    const OW = window.WebSocket;
    window.WebSocket = function (...a) {
      rep(a[0], 'ws');
      const ws = new OW(...a);
      ws.addEventListener('message', (e) => rep('MSG:' + (typeof e.data === 'string' ? e.data : ''), 'ws-msg'));
      return ws;
    };
    window.WebSocket.prototype = OW.prototype;
  } catch {}
  try {
    const OE = window.EventSource;
    if (OE) {
      window.EventSource = function (...a) {
        rep(a[0], 'es');
        const es = new OE(...a);
        es.addEventListener('message', (e) => rep('MSG:' + e.data, 'es-msg'));
        return es;
      };
      window.EventSource.prototype = OE.prototype;
    }
  } catch {}
  try {
    const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      get: d.get,
      set(v) { rep(v, 'video.src'); return d.set.call(this, v); },
      configurable: true,
    });
  } catch {}
  try {
    const os = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (n, v) {
      if (String(n).toLowerCase() === 'src') rep(v, 'src-attr');
      return os.call(this, n, v);
    };
  } catch {}
}

export function isEmbedPageUrl(url) {
  try {
    const u = new URL(url);
    if (u.searchParams.has('embed') || u.searchParams.has('player')) return true;
  } catch {}
  return /\/(?:embed|cv-embed|live-embed|player|play|iframe|video)(?:\/|$)|[?&](?:embed|is_embed|player)=/i.test(String(url || ''));
}

// Virtual, same-origin loader page. The browser requests it from the real embed
// host (so Sec-Fetch-Dest / document.referrer / window.top are all correct) but
// we fulfil it locally; the iframe then loads the actual embed.
export function embedLoaderUrlFor(url) {
  const u = new URL(url);
  return `${u.origin}/__f1sp_embed_loader.html`;
}

export function buildEmbedLoaderHtml(embedUrl) {
  const attr = String(embedUrl)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1.0">'
    + '<title>Live Stream</title></head>'
    + '<body style="margin:0;padding:0;overflow:hidden;background:#000;">'
    + `<iframe src="${attr}" width="100%" height="100%" loading="eager" `
    + 'style="border:none;width:100vw;height:100vh;" '
    + 'allow="autoplay *; fullscreen *; encrypted-media *; picture-in-picture *"></iframe>'
    + '</body></html>';
}

const AD_PREROLL_RE = /(?:preroll|pre-roll|ad[-_]?break|vast|vpaid|doubleclick|googlesyndication|imasdk|spotx|springserve|adsystem)(?:[/_.-]|$)/i;

function isAdPlaylist(u) {
  return AD_PREROLL_RE.test(String(u || ''));
}

// Runs inside every frame: remove click-jacking overlays, nudge play buttons and
// player APIs. Kept self-contained because Playwright serialises this function.
function playInFrame() {
  try { window.open = () => null; } catch {}
  try {
    document.querySelectorAll('[id*="banner"],[class*="banner"],[class*="overlay"],[class*="popup"],[id*="ad-"],[class*="ad-"],[id^="aclib"]').forEach((el) => {
      try { el.remove(); } catch { try { el.style.display = 'none'; } catch {} }
    });
  } catch {}
  try {
    const selectors = [
      '.vjs-big-play-button', '.player-play-button', '#play-button', '.play-button',
      '[aria-label="Play"]', '.play-icon', '.jw-display-icon-container',
      '.jw-icon-display', '.jw-preview', '.jw-button-color', '.jwplayer',
      '[onclick]', '[class*="play"]', 'button',
    ];
    for (const btn of document.querySelectorAll(selectors.join(', '))) {
      try {
        const st = getComputedStyle(btn);
        if (st.display !== 'none' && st.visibility !== 'hidden') btn.click();
      } catch {}
    }
  } catch {}
  try {
    const v = document.querySelector('video');
    if (v) { v.muted = true; const p = v.play(); if (p && p.catch) p.catch(() => {}); }
  } catch {}
  try {
    if (typeof window.jwplayer === 'function') {
      const p = window.jwplayer('player') || window.jwplayer('jwplayer') || window.jwplayer();
      if (p && typeof p.play === 'function') {
        const state = typeof p.getState === 'function' ? p.getState() : '';
        if (state !== 'playing' && state !== 'buffering') p.play();
      }
    }
  } catch {}
  try { if (window.player && typeof window.player.play === 'function') window.player.play(); } catch {}
}

export async function extractStreamUrl(streamPageUrl, opts = {}) {
  const ua = opts.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  const logger = opts.logger;
  const timeoutMs = Number(opts.timeoutMs || process.env.EXTRACT_TIMEOUT_MS || 50000);
  const blockAds = opts.blockAds != null ? opts.blockAds : process.env.EXTRACT_BLOCK_ADS !== 'false';
  let browser;
  const found = { m3u8: [], mp4: [], other: [], body: [] };
  const allUrls = [];
  const add = (u, fromBody = false) => {
    if (!u || typeof u !== 'string') return;
    if (/\.m3u8(\?|$)/i.test(u)) {
      if (isAdPlaylist(u)) return;
      const list = fromBody ? found.body : found.m3u8;
      if (!list.includes(u)) list.push(u);
    } else if (/\.mp4(\?|$)/i.test(u)) {
      if (!found.mp4.includes(u)) found.mp4.push(u);
    } else if (/indianservers|secure\/|\.ts(\?|$)/i.test(u)) {
      if (!found.other.includes(u)) found.other.push(u);
    }
  };
  // Pull any stream-looking URLs out of an arbitrary text blob (response bodies,
  // websocket frames, player config, etc).
  const scanText = (text, fromBody = true) => {
    if (!text || typeof text !== 'string') return;
    let m;
    const r1 = /https?:\/\/[^\s"'\\<>]+?\.m3u8[^\s"'\\<>]*/gi;
    while ((m = r1.exec(text)) !== null) add(m[0], fromBody);
    const r2 = /https?:\/\/[^\s"'\\<>]+?\.(mp4|ts)[^\s"'\\<>]*/gi;
    while ((m = r2.exec(text)) !== null) add(m[0], fromBody);
    const r3 = /https?:\/\/[^\s"'\\<>]*indianservers[^\s"'\\<>]*/gi;
    while ((m = r3.exec(text)) !== null) add(m[0], fromBody);
    const r4 = /https?:\/\/[^\s"'\\<>]*\/secure\/[^\s"'\\<>]*/gi;
    while ((m = r4.exec(text)) !== null) add(m[0], fromBody);
  };

  try {
    // Full Chromium's new headless mode is much less detectable than the
    // headless shell; fall back to the default if that binary isn't installed.
    const launchOpts = {
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled', '--autoplay-policy=no-user-gesture-required'],
    };
    try {
      browser = await chromium.launch({ ...launchOpts, channel: 'chromium' });
    } catch (e) {
      logger?.debug?.('full Chromium unavailable, using headless shell:', e.message);
      browser = await chromium.launch(launchOpts);
    }
    const referer = opts.referer;
    let refererHost = null;
    try { refererHost = referer ? new URL(referer).hostname : null; } catch {}
    let pageHost = null;
    try { pageHost = new URL(streamPageUrl).hostname; } catch {}
    const extraHTTPHeaders = {
      'Sec-CH-UA': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
      'Sec-CH-UA-Mobile': '?0',
      'Sec-CH-UA-Platform': '"Windows"',
      'Sec-CH-UA-Full-Version-List': '"Chromium";v="124.0.6367.60", "Google Chrome";v="124.0.6367.60", "Not-A.Brand";v="99.0.0.0"',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    // Embedded players often check the referer of the site that linked them.
    if (referer && refererHost && refererHost !== pageHost) extraHTTPHeaders.Referer = referer;
    const context = await browser.newContext({
      userAgent: ua,
      viewport: { width: 1280, height: 720 },
      locale: 'en-US',
      extraHTTPHeaders,
    });
    await context.addInitScript(stealthInit);
    await context.addInitScript(captureInit);

    // Many embeds refuse to play when navigated to directly: they check
    // `window.self !== window.top`. Load them inside a same-origin synthetic
    // iframe instead, which also produces the expected Sec-Fetch-Dest: iframe.
    const useLoader = opts.iframe !== false && isEmbedPageUrl(streamPageUrl) && !!pageHost;
    let loaderUrl = null;
    if (useLoader) {
      try { loaderUrl = embedLoaderUrlFor(streamPageUrl); } catch {}
    }
    const loaderHtml = loaderUrl ? buildEmbedLoaderHtml(streamPageUrl) : null;

    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (loaderUrl && (url === loaderUrl || url.startsWith(`${loaderUrl}?`))) {
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: loaderHtml });
      }
      if (blockAds && /aclib|adcash|velocecdn|popads|popcash|propellerads|doubleclick|googlesyndication|adnxs/i.test(url)) {
        return route.abort();
      }
      // Real media segments waste bandwidth during discovery.
      if (/\.(ts|m4s)(\?|$)/i.test(url)) return route.abort();
      return route.continue();
    });

    // Capture at context level too, so requests from any page/frame are seen.
    context.on('request', (r) => { allUrls.push(r.url()); scanText(r.url(), false); });
    context.on('response', async (r) => {
      allUrls.push(r.url());
      scanText(r.url(), false);
      try {
        const ct = r.headers()['content-type'] || '';
        const len = Number(r.headers()['content-length'] || 0);
        if (len > 1024 * 1024) return;
        if (/json|text|javascript|html|mpegurl/i.test(ct) || /\/fetch|m3u8|secure|indian|stream|playlist/i.test(r.url())) {
          const body = await Promise.race([r.text(), new Promise((res) => setTimeout(() => res(''), 2000))]);
          scanText(body, true);
        }
      } catch {}
    });
    context.on('serviceworker', (w) => { try { allUrls.push('SW:' + w.url()); } catch {} });

    const page = await context.newPage();
    page.on('popup', async (p) => { try { await p.close(); } catch {} });

    await page.goto(loaderUrl || streamPageUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((e) => {
      logger?.warn?.('goto failed', e.message);
    });
    await page.waitForTimeout(1000);

    const deadline = Date.now() + timeoutMs;
    let trustedClicks = 0;
    let lastClick = 0;
    while (Date.now() < deadline && !found.m3u8.length && !found.mp4.length) {
      // Work every non-loader frame: the actual player lives inside the
      // synthetic iframe when loader mode is on.
      for (const frame of page.frames()) {
        if (loaderUrl && frame === page.mainFrame()) continue;
        try { await frame.evaluate(playInFrame); } catch {}
      }
      // A real mouse click is needed by players that check Event.isTrusted.
      if (useLoader && !found.m3u8.length && trustedClicks < 3 && Date.now() - lastClick >= 2500) {
        trustedClicks++;
        lastClick = Date.now();
        await page.mouse.click(640, 360).catch(() => {});
      }
      await page.waitForTimeout(750);
    }

    // Pull everything the in-page hooks captured.
    for (const frame of page.frames()) {
      try {
        const caps = await frame.evaluate(() => (window.__CAP__ || []).map((c) => c.u)).catch(() => []);
        for (const c of caps) scanText(c, /^BODY:/.test(c) ? true : false);
      } catch {}
    }

    // Player APIs, performance entries and inline player config, per frame.
    for (const frame of page.frames()) {
      try {
        const fromApi = await frame.evaluate(() => {
          const out = [];
          try {
            for (const v of document.querySelectorAll('video')) {
              if (v.currentSrc) out.push(v.currentSrc);
              if (v.src) out.push(v.src);
            }
          } catch {}
          try {
            if (window.jwplayer) {
              const p = window.jwplayer();
              if (p) {
                if (typeof p.getPlaylist === 'function') {
                  const pl = p.getPlaylist();
                  if (Array.isArray(pl)) for (const e of pl) { if (e.file) out.push(e.file); if (e.sources) for (const s of e.sources) { if (s.file) out.push(s.file); if (s.src) out.push(s.src); } }
                }
                if (typeof p.getConfig === 'function') {
                  const c = p.getConfig();
                  if (c) {
                    if (c.file) out.push(c.file);
                    if (Array.isArray(c.sources)) for (const s of c.sources) { if (s.file) out.push(s.file); if (s.src) out.push(s.src); }
                    if (c.playlist && Array.isArray(c.playlist)) for (const e of c.playlist) { if (e.file) out.push(e.file); if (e.sources) for (const s of e.sources) { if (s.file) out.push(s.file); if (s.src) out.push(s.src); } }
                  }
                }
              }
            }
          } catch {}
          try {
            for (const e of performance.getEntriesByType('resource')) {
              if (e.name && /m3u8|indianservers|secure\/|\.ts\b/i.test(e.name)) out.push(e.name);
            }
          } catch {}
          try {
            const txt = JSON.stringify(window);
            const rx = /https?:\/\/[^\s"'\\<>]+?\.m3u8[^\s"'\\<>]*/gi;
            let m; while ((m = rx.exec(txt)) !== null) out.push(m[0]);
          } catch {}
          return out;
        });
        for (const u of (fromApi || [])) scanText(u, false);
      } catch {}
    }

    // Frame HTML may contain inline config not visible through the APIs above.
    for (const frame of page.frames()) {
      try { scanText(await frame.content(), true); } catch {}
    }
  } catch (e) {
    logger?.error?.('extract error', e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  if (!found.m3u8.length && !found.body.length && !found.mp4.length) {
    const domains = [...new Set(allUrls.map((u) => { try { return new URL(u).host; } catch { return u; } }))];
    logger?.warn?.('no stream found. captured domains:', domains.slice(0, 25).join(', '));
    logger?.warn?.('all urls:', allUrls.slice(-25).join(' | '));
  }
  // Prefer real HLS/MP4 seen on the network; body-scan hits are lower confidence.
  const other = found.other.find((u) => /\.ts(\?|$)|indianservers|\/secure\//i.test(u)) || null;
  const m3u8 = found.m3u8[0] || found.body[0] || null;
  const pick = m3u8 || found.mp4[0] || other;
  return {
    url: pick,
    type: pick && /\.m3u8/i.test(pick) ? 'hls' : pick && /\.mp4/i.test(pick) ? 'mp4' : 'unknown',
    candidates: { m3u8: [...found.m3u8, ...found.body], mp4: found.mp4, other: found.other },
    referer: streamPageUrl,
  };
}
