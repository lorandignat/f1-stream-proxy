# F1 Stream Proxy

Scrape vipbox1.com/moto_gp for F1 links, extract the upstream video stream, and
re-serve it ad-free and buffered to Jellyfin via an M3U playlist.

| | |
| --- | --- |
| **Status** | build |
| **Phase** | build |
| **Platform** | Linux container (Docker Compose) |
| **v1** | in progress |

## What it is

A small Node.js service that runs in Docker. It periodically scrapes the vipbox
motorsports page for Formula 1 links, uses a headless browser to extract the
underlying stream URL (preferring HLS/m3u8), and re-serves the stream through a
caching proxy. It exposes an M3U playlist that Jellyfin can consume as a Live TV
source, plus a health endpoint.

## Running it

```sh
# configure (optional)
cp .env.example .env

# build and run
docker compose up -d --build

# health
curl http://localhost:9080/healthz

# playlist (add this URL in Jellyfin -> Live TV -> Tuner)
curl http://localhost:9080/playlist.m3u

# EPG guide (add in Jellyfin -> Live TV -> Guide -> XMLTV)
curl http://localhost:9080/epg.xml
```

### Jellyfin setup

1. **Live TV → Tuner hosts → Add → M3U**: set the URL to
   `http://192.168.1.5:9080/playlist.m3u`.
2. **Live TV → Guide data providers → Add → XMLTV**: set the URL to
   `http://192.168.1.5:9080/epg.xml`. Enable it for the M3U tuner above.
3. If the guide channels are not matched automatically, open the XMLTV
   provider's **Map Channels** menu and pair each tuner channel with the
   identically named EPG channel.
4. Run **Refresh Guide** once (Scheduled Tasks) to load the first listings.

The EPG currently generates 3-hour blocks aligned to the clock (00:00, 03:00,
06:00, …) covering the next 24 hours, so there is always a programme in the
current guide slot. Real event times from the sources are used when available.

## Layout

```
src/        application source
test/       node:test tests
Dockerfile  container image (Playwright base)
docker-compose.yml
```

## Configuration (env)

Everything has a default, so the app works with **no environment at all**. The
only settings most people touch are `SOURCES` and `SCRAPE_INTERVAL_MIN`.

### Essentials

| Var | Default | Meaning |
| --- | --- | --- |
| PORT | 9080 | HTTP port |
| SCRAPE_INTERVAL_MIN | 15 | minutes between listing scrapes |
| SOURCES | vipbox:https://vipbox1.com/,gkstreams:https://api.reedstreams.link/api/matches/all | comma-separated `type:url` sources (vipbox, gkstreams) |
| RACE_WINDOW_HOURS | 48 | only scrape/extract when a race is within this many hours (0 = always) |

### Optional / advanced (defaults are fine)

| Var | Default | Meaning |
| --- | --- | --- |
| SCHEDULE_API | https://api.jolpi.ca/ergast/f1/current.json | F1 schedule API (Jolpi/Ergast) |
| PUBLIC_URL | (auto) | external base URL used in playlist/EPG links |
| LOG_LEVEL | info | debug/info/warn/error |
| SEGMENT_CACHE_MAX | 300 | max cached segments (raise for a bigger buffer) |
| PREBUFFER_SEGMENTS | 8 | segments fetched before a playlist is returned (startup buffer) |
| PREFETCH_CONCURRENCY | 4 | parallel segment downloads |
| PREFETCH_INTERVAL_SEC | 2 | how often watched channels are warmed ahead (0 = off) |
| EXTRACT_TIMEOUT_MS | 50000 | how long to wait for a player to load during extraction |
| EXTRACT_BLOCK_ADS | true | block known ad/popup domains while extracting |

## Decisions and questions

- Decisions: docs/DECISIONS.md
- Questions: docs/QUESTIONS.md
- Design: docs/DESIGN.md
