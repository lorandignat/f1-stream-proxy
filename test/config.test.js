import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSources } from '../src/config.js';

test('parseSources handles explicit type:url', () => {
  const out = parseSources('vipbox:https://vipbox1.com/,gkstreams:https://api.reedstreams.link/api/matches/all');
  assert.deepEqual(out, [
    { type: 'vipbox', url: 'https://vipbox1.com/' },
    { type: 'gkstreams', url: 'https://api.reedstreams.link/api/matches/all' },
  ]);
});

test('parseSources handles a bare https URL without mistaking the scheme for a type', () => {
  const out = parseSources('https://vipbox1.com/moto_gp');
  assert.deepEqual(out, [{ type: 'vipbox', url: 'https://vipbox1.com/moto_gp' }]);
});

test('parseSources infers gkstreams from a bare URL', () => {
  const out = parseSources('https://api.reedstreams.link/api/matches/all');
  assert.deepEqual(out, [{ type: 'gkstreams', url: 'https://api.reedstreams.link/api/matches/all' }]);
});

test('parseSources falls back to defaults for an empty string', () => {
  const out = parseSources('');
  assert.ok(out.length >= 2);
  assert.equal(out[0].type, 'vipbox');
});
