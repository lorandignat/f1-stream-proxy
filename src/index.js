import { config } from './config.js';
import { createLogger } from './logger.js';
import { createServer } from './server.js';
import { createProxy } from './proxy.js';
import { createScheduler } from './scheduler.js';
import { getChannels } from './store.js';

const logger = createLogger(config.logLevel);
const proxy = createProxy({
  segmentCacheMax: config.segmentCacheMax,
  userAgent: config.userAgent,
  logger,
  prebufferSegments: config.prebufferSegments,
  prefetchConcurrency: config.prefetchConcurrency,
});
const scheduler = createScheduler({ config, logger });
const app = createServer({ config, proxy, logger, scheduler });

// Keep recently-watched channels buffered ahead of the player.
let warming = false;
if (config.prefetchIntervalSec > 0) {
  setInterval(async () => {
    if (warming) return;
    warming = true;
    try {
      await proxy.prefetchActive(getChannels());
    } catch (e) {
      logger.warn('prefetch failed', e.message);
    } finally {
      warming = false;
    }
  }, config.prefetchIntervalSec * 1000);
}

app.listen(config.port, () => {
  logger.info(`listening on ${config.port}`);
  scheduler.start();
});
