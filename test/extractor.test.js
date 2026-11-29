import test from 'node:test';
import assert from 'node:assert/strict';
import { isEmbedPageUrl, embedLoaderUrlFor, buildEmbedLoaderHtml } from '../src/extractor.js';

test('detects embed player URLs', () => {
  assert.equal(isEmbedPageUrl('https://taifood-blog.asia/embed/f1/2026/qatar/race'), true);
  assert.equal(isEmbedPageUrl('https://example.com/player/abc'), true);
  assert.equal(isEmbedPageUrl('https://example.com/watch?v=1&embed=1'), true);
  assert.equal(isEmbedPageUrl('https://vipboxi.net/moto_gp/notch-abc'), false);
});

test('builds an origin-matched virtual loader URL', () => {
  assert.equal(embedLoaderUrlFor('https://taifood-blog.asia/embed/f1/2026/qatar/race'), 'https://taifood-blog.asia/__f1sp_embed_loader.html');
});

test('loader HTML iframes the real embed and escapes attributes', () => {
  const embed = 'https://taifood-blog.asia/embed/x?a=1&b="2"';
  const html = buildEmbedLoaderHtml(embed);
  assert.match(html, /<iframe /);
  assert.match(html, /src="https:\/\/taifood-blog\.asia\/embed\/x\?a=1&amp;b=&quot;2&quot;"/);
  assert.match(html, /window\.top|autoplay/);
});
