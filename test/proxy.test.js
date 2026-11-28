import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createProxy } from '../src/proxy.js';

const logger = { debug() {}, info() {}, warn() {}, error() {} };

function makeProxy() {
  return createProxy({ segmentCacheMax: 8, userAgent: 'test', logger });
}

test('fetchResource refuses a host that was not in the channel playlist', async () => {
  const proxy = makeProxy();
  await assert.rejects(
    () => proxy.fetchResource('https://evil.example/secret', 'https://ok.example/', 'ch1', 'http://localhost'),
    (e) => e.status === 403,
  );
});

test('fetchResource rejects a malformed/relative URL', async () => {
  const proxy = makeProxy();
  await assert.rejects(
    () => proxy.fetchResource('/relative/segment.ts', 'https://ok.example/', 'ch1', 'http://localhost'),
    (e) => e.status === 403,
  );
});

test('fetchPlaylist registers hosts so fetchResource can fetch its segments', async () => {
  const playlist = '#EXTM3U\n#EXTINF:2,\nseg1.ts\n';
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('.m3u8')) {
      res.setHeader('content-type', 'application/vnd.apple.mpegurl');
      res.end(playlist);
    } else {
      res.setHeader('content-type', 'video/mp2t');
      res.end(Buffer.from('segment-bytes'));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const proxy = makeProxy();
    const p = await proxy.fetchPlaylist(`http://127.0.0.1:${port}/live.m3u8`, '', 'ch1', 'http://localhost');
    assert.match(p.text, /\/stream\/ch1\/fetch\?u=/);
    assert.equal(p.rewritten, true);

    const segUrl = `http://127.0.0.1:${port}/seg1.ts`;
    const r = await proxy.fetchResource(segUrl, '', 'ch1', 'http://localhost');
    assert.equal(r.kind, 'binary');
    assert.equal(r.body.toString(), 'segment-bytes');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
